import type { PageBox } from './reader';

export const TURN_COLUMNS = 4;
export const TURN_WIDTH = 384;
export const TURN_HEIGHT = 512;
export const TURN_LIMIT = 48;

const SUFFIX = '.turns.jpg';
export const turnSheetKey = (pdfKey: string) => pdfKey + SUFFIX;
export const isTurnSheetKey = (key: string) => key.toLowerCase().endsWith(`.pdf${SUFFIX}`);

export function turnSheetSize(count: number) {
  if (!Number.isInteger(count) || count < 2 || count > TURN_LIMIT) return null;
  return {
    width: TURN_COLUMNS * TURN_WIDTH,
    height: Math.ceil(count / TURN_COLUMNS) * TURN_HEIGHT,
  };
}

/** One-based PDF page. The rectangle excludes the cell's white margins. */
export function turnSlot(page: number, box: PageBox) {
  const scale = Math.min(TURN_WIDTH / box.width, TURN_HEIGHT / box.height);
  const width = box.width * scale;
  const height = box.height * scale;
  return {
    x: ((page - 1) % TURN_COLUMNS) * TURN_WIDTH + (TURN_WIDTH - width) / 2,
    y: Math.floor((page - 1) / TURN_COLUMNS) * TURN_HEIGHT + (TURN_HEIGHT - height) / 2,
    width,
    height,
  };
}
