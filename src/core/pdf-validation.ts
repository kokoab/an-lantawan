/** One pass over an upload, with fixed-size scratch buffers even for fragmented requests.
 * The declared length is independently enforced by Workers' FixedLengthStream.
 */
export function pdfValidator(length: number) {
  const head = new Uint8Array(8);
  const tail = new Uint8Array(Math.min(length, 1024));
  let seen = 0;
  return (bytes: Uint8Array) => {
    const end = seen + bytes.length;
    if (end > length) throw new Error('Unexpected PDF length');
    if (seen < head.length) {
      head.set(bytes.subarray(0, head.length - seen), seen);
      if (end >= head.length && !/^%PDF-[12]\.\d/.test(new TextDecoder().decode(head))) {
        throw new Error('Invalid PDF header');
      }
    }
    const start = length - tail.length;
    if (end > start) tail.set(bytes.subarray(Math.max(0, start - seen)), Math.max(0, seen - start));
    if (end === length && !new TextDecoder().decode(tail).includes('%%EOF'))
      throw new Error('Incomplete PDF');
    seen = end;
  };
}
