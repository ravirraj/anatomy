import type { QAResult } from "../../app/(workspace)/analyses/[id]/actions.ts";
import type { QAEvent, QAObserver } from "./progress.ts";

type Ask = (analysisId: string, question: string, publicationId: string | null,
  observer: QAObserver & { onDelta: (text: string) => void }) => Promise<QAResult>;

/** Auth is supplied by the route; ordinary authenticated DB/RLS reads stay in Ask. */
export async function questionResponse(request: Request, analysisId: string, authorize: () => Promise<boolean>, ask: Ask): Promise<Response> {
  const origin = request.headers.get("origin");
  // Next can construct request.url with its bind address (0.0.0.0 in Docker).
  // The browser's Host header identifies the public destination, as it does
  // for the existing server-action origin check. Do not trust forwarded-host.
  const destination = new URL(request.url);
  let validOrigin = false;
  try {
    const source = new URL(origin ?? "");
    validOrigin = source.origin === origin && source.protocol === destination.protocol &&
      source.host === (request.headers.get("host") ?? destination.host);
  } catch {}
  if (!validOrigin) return new Response("Invalid origin", { status: 403 });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return new Response("Expected JSON", { status: 415 });
  if (!await authorize()) return new Response("Sign in required", { status: 401 });
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(analysisId)) return new Response("Invalid analysis", { status: 400 });
  // Read a bounded body even when Content-Length is absent or dishonest.
  const reader = request.body?.getReader();
  let raw = "", bytes = 0;
  const decoder = new TextDecoder();
  try {
    if (!reader) throw new Error("Missing body");
    while (true) {
      request.signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 16 * 1024) throw new Error("Request too large");
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
  } catch {
    await reader?.cancel().catch(() => {});
    return new Response("Invalid question body", { status: 400 });
  } finally { reader?.releaseLock(); }
  let input: unknown;
  try { input = JSON.parse(raw); } catch { return new Response("Invalid JSON", { status: 400 }); }
  if (!input || typeof input !== "object") return new Response("Invalid question", { status: 400 });
  const question: unknown = Reflect.get(input, "question"), publicationId: unknown = Reflect.get(input, "publicationId");
  if (typeof question !== "string" || !question.trim() || question.length > 2000 ||
    !(publicationId === null || (typeof publicationId === "string" && /^[a-zA-Z0-9-]{1,100}$/.test(publicationId)))) {
    return new Response("Invalid question", { status: 400 });
  }
  const abort = new AbortController();
  const disconnect = () => abort.abort();
  request.signal.addEventListener("abort", disconnect, { once: true });
  if (request.signal.aborted) disconnect();
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (event: QAEvent) => {
        abort.signal.throwIfAborted();
        const frame = encoder.encode(JSON.stringify(event) + "\n");
        if (frame.byteLength > 256 * 1024 || (controller.desiredSize ?? 0) < -1024 * 1024) {
          abort.abort();
          throw new Error("Answer stream exceeded its buffer limit.");
        }
        controller.enqueue(frame);
      };
      void (async () => {
        try {
          const result = await ask(analysisId, question.trim(), publicationId, {
            signal: abort.signal, onActivity: emit, onDelta: text => emit({ type: "delta", text }),
          });
          emit({ type: "complete", result });
          controller.close();
        } catch {
          // Includes disconnects and buffer overflow. No partial final result.
          try { controller.error(new Error("Answer interrupted. Please retry.")); } catch {}
        } finally { request.signal.removeEventListener("abort", disconnect); }
      })();
    },
    cancel() { abort.abort(); request.signal.removeEventListener("abort", disconnect); },
  }, { highWaterMark: 64 * 1024, size: chunk => chunk.byteLength });
  return new Response(body, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "private, no-store, no-transform", "x-accel-buffering": "no" } });
}
