export type TreeSitterErrorCode =
  | "runtime-init" | "asset-missing" | "asset-integrity" | "abi-mismatch"
  | "grammar-load" | "not-prepared" | "analysis-required" | "busy" | "queue-full"
  | "cancelled" | "parse-failed" | "extraction-failed" | "source-too-large" | "closed";

export class TreeSitterError extends Error {
  readonly code: TreeSitterErrorCode;
  constructor(code: TreeSitterErrorCode, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "TreeSitterError";
    this.code = code;
  }
}
