import { describe, expect, it } from 'vitest';
import { idParam } from './id';

describe('idParam', () => {
  it('reads whole positive numbers of up to nine digits', () => {
    expect(idParam('1')).toBe(1);
    expect(idParam('42')).toBe(42);
    expect(idParam('999999999')).toBe(999999999);
  });

  it('turns everything else away', () => {
    for (const v of [
      undefined,
      null,
      '',
      '0',
      '000',
      '-1',
      '1.5',
      '1e3',
      ' 2',
      '2 ',
      'abc',
      '1234567890',
    ]) {
      expect(idParam(v)).toBeNull();
    }
  });
});
