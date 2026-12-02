import { createHash } from "node:crypto";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";

export const METADATA_FRAGMENT_TABLE = "analysis_compatibility_metadata_fragments";
const fragmentBytes = 64 * 1024;
const maximumBytes = 24 * 1024 * 1024;
const maximumFragments = maximumBytes / fragmentBytes;
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const fields = ["coverage_json", "layout_json"] as const;
export type MetadataFragment = { field_name: string; fragment_no: number; payload: string };

/** Only large object-valued header fields use this versioned representation. */
export function fragmentMetadata(header: Record<string, string>) {
  const fragments: MetadataFragment[] = [];
  const encoded = { ...header };
  if (Buffer.byteLength(JSON.stringify(header)) <= 256 * 1024) return { header: encoded, fragments };
  for (const field of fields) {
    const bytes = Buffer.from(header[field], "utf8");
    if (bytes.length <= fragmentBytes) continue;
    if (bytes.length > maximumBytes) throw Error("metadata reconstruction budget exceeded");
    const count = Math.ceil(bytes.length / fragmentBytes);
    for (let ordinal = 0; ordinal < count; ordinal++) {
      const part = bytes.subarray(ordinal * fragmentBytes, (ordinal + 1) * fragmentBytes);
      fragments.push({
        field_name: field,
        fragment_no: ordinal,
        payload: brotliCompressSync(part, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).toString("base64"),
      });
    }
    encoded[field] = JSON.stringify({ format: "anatomy.metadata.brotli.v1", bytes: bytes.length, count, sha256: hash(bytes) });
  }
  return { header: encoded, fragments };
}

/** Validate framing and lengths before allocation and require exact original UTF-8. */
export function restoreMetadata(header: Record<string, unknown>, fragments: readonly Record<string, unknown>[], reserveBytes: (bytes: number) => void = () => {}) {
  const decoded = { ...header };
  const used = new Set<Record<string, unknown>>();
  let totalBytes = 0;
  for (const field of fields) {
    if (typeof header[field] !== "string") throw Error("missing metadata header");
    const marker = JSON.parse(header[field]);
    if (marker?.format !== "anatomy.metadata.brotli.v1") continue;
    if (Object.keys(marker).sort().join(",") !== "bytes,count,format,sha256" ||
      !Number.isSafeInteger(marker.bytes) || marker.bytes < 1 ||
      !Number.isSafeInteger(marker.count) || marker.count < 1 || marker.count > maximumFragments ||
      marker.count !== Math.ceil(marker.bytes / fragmentBytes) || !/^[a-f0-9]{64}$/.test(marker.sha256)) {
      throw Error("invalid metadata fragment manifest");
    }
    totalBytes += marker.bytes;
    if (totalBytes > maximumBytes) throw Error("metadata reconstruction budget exceeded");
    reserveBytes(marker.bytes);
    const selected = fragments.filter((row) => row.field_name === field);
    if (selected.length !== marker.count) throw Error("missing or duplicated metadata fragment");
    const parts = selected.map((row, index) => {
      // Physical readers return primary-key order. Out-of-order frames reject.
      if (row.fragment_no !== index || typeof row.payload !== "string" ||
        row.payload.length > 128 * 1024 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(row.payload)) {
        throw Error("invalid metadata fragment");
      }
      const packed = Buffer.from(row.payload, "base64");
      if (packed.toString("base64") !== row.payload) throw Error("noncanonical metadata fragment");
      const bytes = brotliDecompressSync(packed, { maxOutputLength: fragmentBytes });
      const expected = index === marker.count - 1 ? marker.bytes - index * fragmentBytes : fragmentBytes;
      if (bytes.length !== expected) throw Error("metadata fragment length mismatch");
      used.add(row);
      return bytes;
    });
    const bytes = Buffer.concat(parts, marker.bytes);
    if (hash(bytes) !== marker.sha256) throw Error("metadata fragment digest mismatch");
    const text = bytes.toString("utf8");
    if (!Buffer.from(text).equals(bytes)) throw Error("invalid metadata UTF-8");
    decoded[field] = text;
  }
  if (used.size !== fragments.length) throw Error("unexpected metadata fragments");
  return decoded;
}
