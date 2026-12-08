"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { readCitationSourceAction, type QAResult } from "@/app/(workspace)/analyses/[id]/actions";
import { parseCitation, stripLineSuffix, type ParsedCitation } from "@/lib/ai/citations";
import { consumeQAStream, EMPTY_OVERLAY, type QAOverlay, type QAStage } from "@/lib/qa/progress";
import { ExplanationText } from "./explanation-text";

type Props = {
  analysisId: string;
  publicationId: string | null;
  onReveal: (path: string) => void;
  isPath: (path: string) => boolean;
  onActivity?: (overlay: QAOverlay) => void;
};

const SUGGESTIONS = [
  "How does authentication work?",
  "Where is the database initialized?",
  "What API routes are exposed?",
  "How does request handling flow?",
];

export function QAPanel({ analysisId, publicationId, onReveal, isPath, onActivity }: Props) {
  const [question, setQuestion] = useState("");
  const [activeQuestion, setActiveQuestion] = useState<string | null>(null);
  const [isPending, setPending] = useState(false);
  const [stage, setStage] = useState<QAStage>("searching");
  const [draft, setDraft] = useState("");
  const [activity, setActivity] = useState<QAOverlay>(EMPTY_OVERLAY);
  const [elapsed, setElapsed] = useState(0);
  const flight = useRef<AbortController | null>(null);
  const notify = useRef(onActivity);
  useEffect(() => { notify.current = onActivity; }, [onActivity]);
  useEffect(() => () => {
    flight.current?.abort(); flight.current = null;
    notify.current?.(EMPTY_OVERLAY);
  }, [analysisId, publicationId]);
  useEffect(() => {
    if (!isPending) return;
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [isPending]);
  function stop() {
    flight.current?.abort(); flight.current = null;
    setPending(false); setDraft(""); setError("Stopped. You can ask again.");
    setActivity(EMPTY_OVERLAY); notify.current?.(EMPTY_OVERLAY);
  }
  const [result, setResult] = useState<Extract<QAResult, { ok: true }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<Awaited<ReturnType<typeof readCitationSourceAction>> | null>(null);
  const sourceRequest = useRef(0);
  const sourceFocus = useRef<HTMLElement>(null);
  useEffect(() => {
    if (source) sourceFocus.current?.focus();
  }, [source]);

  const handleSubmit = (qToAsk?: string) => {
    const q = (qToAsk ?? question).trim();
    if (!q || flight.current) return;

    setActiveQuestion(q);
    setError(null);
    setResult(null);
    sourceRequest.current++;
    setSource(null);

    const controller = new AbortController();
    flight.current = controller;
    setPending(true); setElapsed(0); setStage("searching"); setDraft("");
    let overlay: QAOverlay = { ...EMPTY_OVERLAY, pending: true };
    const publish = () => { setActivity(overlay); notify.current?.(overlay); };
    publish();
    void (async () => {
      try {
        const response = await fetch(`/api/analyses/${encodeURIComponent(analysisId)}/question`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ question: q, publicationId }), signal: controller.signal,
        });
        let final: QAResult | null = null;
        await consumeQAStream(response, event => {
          if (flight.current !== controller) return;
          if (event.type === "delta") { setDraft(previous => previous + event.text); return; }
          if (event.type === "complete") { final = event.result; return; }
          if (event.type === "stage") {
            setStage(event.stage);
            overlay = { ...overlay, active: null, pending: event.stage === "searching" || event.stage === "reading" };
          } else if (event.type === "reading") {
            setStage("reading"); overlay = { ...overlay, active: event.path };
          } else if (event.type === "read") {
            overlay = { ...overlay, active: null, paths: [...new Set([...overlay.paths, event.path])].slice(-256) };
          } else if (event.type === "traversal") {
            overlay = { ...overlay, traversals: [...overlay.traversals, { source: event.source, target: event.target }].slice(-256) };
          }
          publish();
        }, controller.signal);
        if (flight.current !== controller) return;
        // Only accept the terminal payload after the whole transport ended cleanly.
        const completed = final as QAResult | null;
        if (!completed) throw new Error("Answer connection interrupted. Please retry.");
        if (completed.ok) {
          setResult(completed);
          overlay = { paths: completed.retrieval.files.map(f => f.path), active: null, traversals: [], pending: false };
          publish();
        } else { setError(completed.error); overlay = EMPTY_OVERLAY; publish(); }
      } catch (error) {
        if (flight.current !== controller) return;
        setError(error instanceof Error ? error.message : "Could not answer. Please retry.");
        overlay = EMPTY_OVERLAY; publish();
      } finally {
        if (flight.current === controller) { flight.current = null; setPending(false); setDraft(""); }
      }
    })();
  };

  const handleForm = (e: FormEvent) => {
    e.preventDefault();
    handleSubmit();
  };

  // Checks whether a path or citation token refers to a known repository file
  const checkIsPath = (token: string): boolean => {
    const base = stripLineSuffix(token);
    return isPath(base) || isPath(token);
  };

  async function openCitation(citation: ParsedCitation) {
    if (citation.startLine === undefined) {
      onReveal(citation.path);
      return;
    }
    const file = result?.retrieval.files.find(f => f.path === citation.path);
    const identity = result?.sourceIdentity;
    if (!file || !identity) return;
    const request = ++sourceRequest.current;
    setSource(null);
    const response = await readCitationSourceAction(analysisId, publicationId, {
      ...identity, path: citation.path, contentHash: file.contentHash,
      startLine: citation.startLine, endLine: citation.endLine ?? citation.startLine,
    }).catch(() => ({ ok: false as const, error: "Could not open the cited source." }));
    if (request === sourceRequest.current) setSource(response);
  }

  const renderCitation = (token: string) => {
    const parsed = result?.citations.find(c => c.raw === token) ?? parseCitation(token);
    return (
      <button
        type="button"
        onClick={() => void openCitation(parsed)}
        className="inline-flex items-center gap-0.5 rounded-[2px] bg-raised px-1 py-0.2 font-mono text-[11px] text-accent hover:underline"
        title={parsed.startLine === undefined ? `Reveal ${parsed.path} on the map` : `Open cited source in ${parsed.path}`}
      >
        <span>{parsed.path}</span>
        {parsed.startLine !== undefined && (
          <span className="font-sans text-[10px] text-fg-muted">
            :{parsed.startLine}
            {parsed.endLine && parsed.endLine !== parsed.startLine ? `-${parsed.endLine}` : ""}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="flex flex-col space-y-3 px-3 py-3 text-[11px]">
      {source && (
        <section ref={sourceFocus} tabIndex={-1} aria-label="Cited source" className="rounded border border-line bg-canvas p-2">
          {source.ok ? (
            <>
              <h3 className="mb-2 font-medium">{source.source.path} · lines {source.source.startLine}–{source.source.endLine}</h3>
              <pre className="overflow-x-auto">
                {source.source.lines.map((line, offset) => {
                  const number = source.source.firstLine + offset;
                  return (
                    <code key={number} data-cited={number >= source.source.startLine && number <= source.source.endLine}
                      className="block data-[cited=true]:bg-raised data-[cited=true]:text-accent">
                      <span className="mr-2 select-none text-fg-muted">{number}</span>{line || " "}
                    </code>
                  );
                })}
              </pre>
            </>
          ) : <p role="alert">{source.error}</p>}
        </section>
      )}
      <form onSubmit={handleForm} className="space-y-1.5">
        <label htmlFor="repo-qa-input" className="block text-fg font-medium">
          Ask this repository
        </label>
        <div className="flex gap-1.5">
          <input
            id="repo-qa-input"
            type="text"
            maxLength={2000}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g. How does authentication work?"
            disabled={isPending}
            className="min-w-0 flex-1 rounded-[3px] border border-line bg-surface px-2 py-1 text-[11px] placeholder:text-fg-muted focus:border-accent focus:outline-none"
          />
          <button
            type="submit"
            disabled={isPending || !question.trim()}
            className="rounded-[3px] border border-line px-2.5 py-1 text-[11px] font-medium hover:bg-raised disabled:opacity-50"
          >
            {isPending ? "Asking…" : "Ask"}
          </button>
        </div>
      </form>

      {!result && !isPending && (
        <div className="space-y-1">
          <p className="text-[10px] text-fg-muted">Suggested questions:</p>
          <div className="flex flex-wrap gap-1">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setQuestion(s);
                  handleSubmit(s);
                }}
                className="rounded-[2px] border border-line/60 bg-raised/50 px-1.5 py-0.5 text-left text-[10px] text-fg-muted hover:border-line hover:text-fg"
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      )}

      {isPending && (
        <div className="rounded-[3px] border border-line bg-raised/30 px-3 py-3">
          <div className="flex items-center justify-between gap-2" role="status" aria-live="polite">
            <span>{({ searching: "Finding repository evidence…", reading: "Reading source windows…", generating: "Writing answer…", verifying: "Checking citations and source version…" })[stage]} · {elapsed}s</span>
            <button type="button" onClick={stop} className="text-accent hover:underline">Stop</button>
          </div>
          <p className="mt-1 text-[10px] text-fg-muted">{activity.paths.length} files read{activity.active ? " · " + activity.active : ""}</p>
          {activity.paths.length > 0 && <ul className="mt-2 max-h-24 overflow-y-auto font-mono text-[10px] text-fg-muted" aria-label="Files read">{activity.paths.slice(-5).map(path => <li key={path} className="truncate" title={path}>{path}</li>)}</ul>}
          {draft && <div className="mt-3 border-t border-line pt-2"><p className="mb-1 text-[10px] text-fg-muted">Draft — verification pending</p><p className="whitespace-pre-wrap break-words">{draft}</p></div>}
        </div>
      )}

      {error && !isPending && (
        <div className="rounded-[3px] border border-line bg-raised px-3 py-2 text-[11px]">
          <p className="font-semibold text-fg">Couldn&apos;t answer question.</p>
          <p className="mt-0.5 break-words text-fg-muted">{error}</p>
          <button
            type="button"
            onClick={() => handleSubmit()}
            className="mt-2 rounded-[3px] border border-line px-2 py-0.5 text-[10px] hover:bg-raised"
          >
            Try again
          </button>
        </div>
      )}

      {result && !isPending && (
        <div className="space-y-3">
          {activeQuestion && (
            <p className="text-[11px] font-medium text-fg border-b border-line pb-1">
              Q: {activeQuestion}
            </p>
          )}

          {result.retrieval.insufficientEvidence && (
            <div className="rounded-[3px] border border-line bg-raised px-2.5 py-1.5 text-[10px] text-fg-muted">
              Note: The stored analysis contains limited evidence matching this query.
            </div>
          )}

          {(result.retrieval.coverage.partial > 0 || result.retrieval.coverage.unknown > 0 || result.retrieval.passes > 0) && (
            <div className="rounded-[3px] border border-line bg-raised/40 px-2.5 py-1.5 text-[10px] text-fg-muted">
              Evidence coverage: {result.retrieval.coverage.found} verified
              {result.retrieval.coverage.partial > 0 ? `, ${result.retrieval.coverage.partial} partial` : ""}
              {result.retrieval.coverage.unknown > 0 ? `, ${result.retrieval.coverage.unknown} unknown (not proof of absence)` : ""}
              {result.retrieval.passes > 0 ? ` · ${result.retrieval.passes} targeted ${result.retrieval.passes === 1 ? "pass" : "passes"}` : ""}
              {result.retrieval.stoppedBecause !== "sufficient-coverage" ? ` · stopped: ${result.retrieval.stoppedBecause}` : ""}
            </div>
          )}

          <ExplanationText
            text={result.body}
            isPath={checkIsPath}
            onPath={renderCitation}
          />

          {result.citations.length > 0 && (
            <div className="border-t border-line pt-2">
              <p className="text-[10px] font-medium text-fg-muted mb-1">Cited evidence:</p>
              <div className="flex flex-wrap gap-1">
                {result.citations.map((c, idx) => (
                  <button
                    key={`${c.raw}-${idx}`}
                    type="button"
                    onClick={() => void openCitation(c)}
                    className="inline-flex items-center gap-1 rounded-[2px] border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-accent hover:bg-raised"
                    title={c.startLine === undefined ? `Reveal ${c.path} on the map` : `Open cited source in ${c.path}`}
                  >
                    <span>{c.path}</span>
                    {c.startLine !== undefined && (
                      <span className="font-sans text-fg-muted">
                        L{c.startLine}{c.endLine && c.endLine !== c.startLine ? `-L${c.endLine}` : ""}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-0.5 border-t border-line pt-2 text-[10px] text-fg-muted">
            <p>
              <span className="font-mono">{result.model}</span> ·{" "}
              {result.cached ? "from cache, no model call" : "new answer"}
            </p>
            <p>
              Examined {result.retrieval.files.length} {result.retrieval.files.length === 1 ? "file" : "files"} ({result.retrieval.totalCharacters.toLocaleString()} characters)
            </p>
            <p>
              {result.tracing.on
                ? `Traced to LangSmith project ${result.tracing.project}`
                : `Not traced: ${result.tracing.reason}`}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
