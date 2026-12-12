import type { QAResult } from "../../app/(workspace)/analyses/[id]/actions.ts";

export type QAStage = "searching" | "reading" | "generating" | "verifying";
export type QAActivity =
  | { type: "stage"; stage: QAStage }
  | { type: "reading"; path: string }
  | { type: "read"; path: string }
  | { type: "traversal"; source: string; target: string };
export type QAEvent = QAActivity | { type: "delta"; text: string } | { type: "complete"; result: QAResult };
export type QAObserver = { signal?: AbortSignal; onActivity?: (event: QAActivity) => void;
  /** Opt-in server-side diagnostics only; never transported or logged by default. */
  onRetrievalTrace?: (event: {stage:string;queryId:string;candidates:readonly Record<string,unknown>[];reason?:string})=>void;
  onMetric?: (name: string, value: number) => void };
export type QAOverlay = { paths: string[]; active: string | null; traversals: { source: string; target: string }[]; pending: boolean };
export const EMPTY_OVERLAY: QAOverlay = { paths: [], active: null, traversals: [], pending: false };
export const MAX_DRAFT = 64 * 1024;

/** Handles arbitrary network chunk boundaries; a missing terminal event is failure. */
export async function consumeQAStream(response: Response, onEvent: (event: QAEvent) => void, signal: AbortSignal) {
  if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("application/x-ndjson")) {
    throw new Error("Could not start the answer. Please sign in and retry.");
  }
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder();
  let buffer = "", terminal = false, draftLength = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (line.length > 256 * 1024 || terminal) throw new Error("Invalid answer stream.");
        const event = JSON.parse(line) as QAEvent;
        if (!event || !["stage", "reading", "read", "traversal", "delta", "complete"].includes(event.type)) throw new Error("Invalid answer event.");
        if (event.type === "stage" && !["searching", "reading", "generating", "verifying"].includes(event.stage)) throw new Error("Invalid answer stage.");
        if ((event.type === "reading" || event.type === "read") && (typeof event.path !== "string" || event.path.length > 4096)) throw new Error("Invalid source path.");
        if (event.type === "traversal" && (typeof event.source !== "string" || typeof event.target !== "string" || event.source.length > 4096 || event.target.length > 4096)) throw new Error("Invalid source relationship.");
        if (event.type === "complete" && (!event.result || typeof event.result.ok !== "boolean")) throw new Error("Invalid final answer.");
        if (event.type === "delta") {
          if (typeof event.text !== "string" || (draftLength += event.text.length) > MAX_DRAFT) throw new Error("Answer draft exceeded its size limit.");
        }
        if (event.type === "complete") terminal = true;
        signal.throwIfAborted();
        onEvent(event);
      }
      if (buffer.length > 256 * 1024) throw new Error("Answer event exceeded its size limit.");
      if (done) break;
    }
    if (!terminal || buffer.trim()) throw new Error("Answer connection interrupted. Please retry.");
  } finally {
    signal.removeEventListener("abort", cancel);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
