async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Komprimierte .mxl-Dateien werden von diesem Browser nicht unterstützt.');
  }
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const safeCopy = new Uint8Array(compressed.byteLength);
  safeCopy.set(compressed);
  writer.write(safeCopy);
  writer.close();

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function findEndOfCentralDirectory(bytes: Uint8Array): number {
  const minOffset = Math.max(0, bytes.byteLength - 65557);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = bytes.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      return i;
    }
  }
  return -1;
}

/**
 * Extracts a matching UTF-8 text entry from a standard ZIP archive (used for compressed `.mxl` MusicXML).
 * Supports both Method 0 (stored) and Method 8 (deflate) via Web `DecompressionStream`.
 */
export async function extractTextFileFromZip(
  data: Uint8Array,
  predicate: (filename: string) => boolean
): Promise<string | null> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const decoder = new TextDecoder('utf-8');

  const eocdOffset = findEndOfCentralDirectory(data);
  if (eocdOffset >= 0) {
    const entryCount = view.getUint16(eocdOffset + 10, true);
    let cdOffset = view.getUint32(eocdOffset + 16, true);

    for (let i = 0; i < entryCount && cdOffset + 46 <= data.byteLength; i++) {
      if (view.getUint32(cdOffset, true) !== 0x02014b50) break;

      const method = view.getUint16(cdOffset + 10, true);
      const compSize = view.getUint32(cdOffset + 20, true);
      const nameLen = view.getUint16(cdOffset + 28, true);
      const extraLen = view.getUint16(cdOffset + 30, true);
      const commentLen = view.getUint16(cdOffset + 32, true);
      const localHeaderOffset = view.getUint32(cdOffset + 42, true);

      const nameBytes = data.subarray(cdOffset + 46, cdOffset + 46 + nameLen);
      const filename = decoder.decode(nameBytes);
      cdOffset += 46 + nameLen + extraLen + commentLen;

      if (!predicate(filename)) continue;
      if (localHeaderOffset + 30 > data.byteLength) continue;
      if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;

      const localNameLen = view.getUint16(localHeaderOffset + 26, true);
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const slice = data.subarray(dataStart, dataStart + compSize);

      if (method === 0) {
        return decoder.decode(slice);
      }
      if (method === 8) {
        const inflated = await inflateRaw(slice);
        return decoder.decode(inflated);
      }
    }
    return null;
  }

  // Fallback: scan Local File Headers directly when EOCD is absent
  let offset = 0;
  while (offset + 30 <= data.byteLength) {
    if (view.getUint32(offset, true) !== 0x04034b50) break;
    const method = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const filename = decoder.decode(data.subarray(offset + 30, offset + 30 + nameLen));
    const dataStart = offset + 30 + nameLen + extraLen;
    const slice = data.subarray(dataStart, dataStart + compSize);
    offset = dataStart + compSize;

    if (!predicate(filename)) continue;
    if (method === 0) return decoder.decode(slice);
    if (method === 8) return decoder.decode(await inflateRaw(slice));
  }

  return null;
}
