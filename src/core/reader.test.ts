import { describe, expect, it } from 'vitest';
import { acceptsFileForm, MAX_BYTES, MAX_FORM_BYTES } from './media';
import { AUDIO_LIMIT, adjacent, audioType, byteRange, fitPages, spread } from './reader';

describe('PDF page layout', () => {
  it('uses one scale for the native sizes of a portrait and rotated landscape spread', () => {
    const boxes = [
      { width: 210, height: 297 },
      { width: 340, height: 250 },
    ];
    expect(fitPages(boxes, { width: 1100, height: 800 })).toEqual([
      { width: 420, height: 594 },
      { width: 680, height: 500 },
    ]);
    expect(fitPages(boxes, { width: 1400, height: 297 })).toEqual(boxes);
    expect(fitPages([boxes[1]], { width: 170, height: 200 })).toEqual([
      { width: 170, height: 125 },
    ]);
  });

  it('uses a single cover and preserves odd right-hand page selections across widths', () => {
    expect(spread(1, 20, false)).toEqual([1]);
    expect(spread(5, 20, false)).toEqual([4, 5]);
    expect(spread(5, 20, true)).toEqual([5]);
    expect(spread(20, 20, false)).toEqual([20]);
    expect(spread(19, 19, false)).toEqual([18, 19]);
  });

  it('traverses long issues both ways without skipping pages', () => {
    for (const count of [1, 2, 19, 20, 1999, 2000]) {
      for (const single of [true, false]) {
        let current = spread(1, count, single);
        const seen = [...current];
        while (!current.includes(count)) {
          current = spread(adjacent(current, count, 1), count, single);
          seen.push(...current);
        }
        expect(seen).toEqual(Array.from({ length: count }, (_, i) => i + 1));
        while (current[0] > 1) {
          current = spread(adjacent(current, count, -1), count, single);
          expect(seen.slice(current[0] - 1, current[0] - 1 + current.length)).toEqual(current);
        }
        expect(current).toEqual([1]);
      }
    }
  });
});

describe('R2 byte ranges', () => {
  it.each([
    ['bytes=0-0', 0, 1],
    ['bytes=5-', 5, 5],
    ['bytes=-3', 7, 3],
    ['bytes=8-999', 8, 2],
    ['bytes=-11', 0, 10],
  ] as const)('serves %s', (value, offset, length) => {
    expect(byteRange(value, 10)).toEqual({ offset, length });
  });
  it.each([
    'bytes=-0',
    'bytes=-',
    'bytes=5-4',
    'bytes=10-',
    'bytes=0-1,4-5',
    'bytes=a-b',
    'units=1-2',
  ])('rejects %s', (value) => expect(byteRange(value, 10)).toBeNull());
});

describe('issue uploads', () => {
  it('reserves large PDFs for streaming, while allowing bounded forms', () => {
    const form = (size: number) =>
      new Request('http://localhost/', { headers: { 'Content-Length': String(size) } });
    expect(MAX_BYTES.pdf).toBeGreaterThan(56.3 * 1024 * 1024);
    expect(acceptsFileForm(form(MAX_FORM_BYTES))).toBe(true);
    expect(acceptsFileForm(form(MAX_FORM_BYTES + 1))).toBe(false);
    expect(acceptsFileForm(form(0))).toBe(false);
  });
  it('recognizes MP3 frames, ID3 lengths and WAV files from bytes', () => {
    const mp3 = new Uint8Array(512);
    mp3.set([255, 251, 144, 0]);
    expect(audioType(mp3)?.mime).toBe('audio/mpeg');
    mp3.set([73, 68, 51, 4, 0, 0, 0, 0, 0, 3, 0, 0, 0, 255, 251, 144, 0]);
    expect(audioType(mp3)?.mime).toBe('audio/mpeg');
    const wave = new Uint8Array(128);
    wave.set(new TextEncoder().encode('RIFF....WAVEfmt '));
    expect(audioType(wave)).toBeNull();
    const view = new DataView(wave.buffer);
    view.setUint32(4, 120, true);
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, 44100, true);
    wave.set(new TextEncoder().encode('data'), 36);
    view.setUint32(40, 84, true);
    expect(audioType(wave)?.mime).toBe('audio/wav');
  });
  it('rejects truncated, renamed, oversized and non-audio files', () => {
    for (const text of [
      'ID3',
      'ID3\u0004\0\0\0\0\0\0some metadata',
      'RIFF....WEBP',
      '<svg onload="oops">',
      '%PDF-1.7\n%%EOF',
    ]) {
      expect(audioType(new TextEncoder().encode(text))).toBeNull();
    }
    const huge = new Uint8Array(AUDIO_LIMIT + 1);
    huge.set([255, 251, 144, 0]);
    expect(audioType(huge)).toBeNull();
  });
});
