// Check both ends and the referenced cross-reference table or stream. Keep PDFs opaque:
// no PDF scripting, decompression, or document rendering on the server.
export function isCompletePdf(bytes: Uint8Array) {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!/^%PDF-(1\.[0-7]|2\.0)[\r\n]/.test(data.toString("latin1", 0, 12)))
    return false;
  const end = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(
    data.subarray(-1024).toString("latin1"),
  );
  if (!end) return false;
  const offset = Number(end[1]);
  if (!Number.isSafeInteger(offset) || offset <= 0 || offset >= data.length)
    return false;
  const xref = data.toString(
    "latin1",
    offset,
    Math.min(offset + 1024, data.length),
  );
  return (
    /^xref\s+\d+\s+\d+/.test(xref) ||
    /^\d+\s+\d+\s+obj\s*<<[^]*?\/Type\s*\/XRef\b/.test(xref)
  );
}
