import type { BackfillDeps } from '../content/read.ts';
import { getFileContent, getFileLines } from '../content/read.ts';
import type { QAObserver } from '../qa/progress.ts';
import { type Db, type TargetWindow } from './retrieval-model.ts';
/** Request-local metadata and verified windows; never share across requests. */
export function createRetrievalSnapshot(db: Db, analysisId: string, publication: BackfillDeps["publication"]) {
  const entries = new Map<string, Promise<unknown>>();
  return {
    read<T>(key: string, load: () => Promise<T>): Promise<T> {
      const existing = entries.get(key);
      if (existing)
        return existing as Promise<T>;
      const pending = load();
      entries.set(key, pending);
      // Optional reads use undefined for a failed load, distinct from a
      // successful empty table. Neither failure may poison later passes.
      void pending.then(value => {
        if (value === undefined && entries.get(key) === pending)
          entries.delete(key);
      }, () => {
        if (entries.get(key) === pending)
          entries.delete(key);
      });
      return pending;
    },
    matches(candidate: Db, id: string, pin: BackfillDeps["publication"]) {
      return candidate === db && id === analysisId && pin === publication;
    },
  };
}
/** The request's scope-checked metadata and physical source access. */
export function createRetrievalSource(db: Db, analysisId: string, backfillDeps: BackfillDeps, observer: QAObserver, snapshot?: ReturnType<typeof createRetrievalSnapshot>) {
  const { publication } = backfillDeps;
  if (snapshot && !snapshot.matches(db, analysisId, publication))
    throw new Error("Retrieval snapshot scope mismatch");
  const readMetadata = <T>(key: string, load: () => Promise<T>) => snapshot ? snapshot.read(key, load) : load();
  if (publication && publication.analysisId !== analysisId)
    throw new Error("Retrieval publication does not belong to the analysis");
  const readWindow = async (file: Pick<TargetWindow, "fileId" | "contentHash" | "path">, start: number, end: number) => {
    observer.signal?.throwIfAborted();
    const text = await readMetadata(JSON.stringify(["window", file.fileId, file.contentHash, start, end]), async () => {
      observer.onActivity?.({ type: "reading", path: file.path });
      const text = await getFileLines(db, file.fileId, start, end, publication ? { ...backfillDeps, expectedHash: file.contentHash } : backfillDeps);
      observer.signal?.throwIfAborted();
      if (text !== null)
        observer.onActivity?.({ type: "read", path: file.path });
      return text ?? undefined;
    });
    observer.signal?.throwIfAborted();
    return text ?? null;
  };
  const readContent = async (file: Pick<TargetWindow, 'fileId' | 'contentHash' | 'path'>) => {
    observer.signal?.throwIfAborted();
    observer.onActivity?.({ type: 'reading', path: file.path });
    // Do not memoize authorization or failure. The content service may reuse
    // verified bytes, but rechecks file/publication eligibility on every call.
    const text = await getFileContent(db, file.fileId, { ...backfillDeps, expectedHash: file.contentHash });
    observer.signal?.throwIfAborted();
    if (text !== null) observer.onActivity?.({ type: 'read', path: file.path });
    return text;
  };
  return { publication, readMetadata, readWindow, readContent };
}
