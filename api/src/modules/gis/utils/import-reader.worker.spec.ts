import { describe, expect, it } from 'vitest';
import { cleanProperties, exitProblem } from './import-reader.worker.js';

describe('exitProblem', () => {
  it('is nothing when the converter finished', () => {
    expect(exitProblem(0, null, 'Warning 1: skipped')).toBeNull();
  });

  it('says what GDAL refused in the file when it stops at a feature it cannot read', () => {
    expect(
      exitProblem(1, null, 'Warning 1: x\nERROR 1: Invalid ring in feature 7'),
    ).toBe(
      'File problem: A feature could not be read: Invalid ring in feature 7',
    );
  });

  it('fails an import cut off by the timeout, a crash or a kill', () => {
    expect(exitProblem(124, null, '')).toMatch(/took too long/);
    expect(exitProblem(1, null, 'no error line')).toMatch(
      /exited with 1: no error line/,
    );
    expect(exitProblem(null, 'SIGKILL', '')).toMatch(/stopped by SIGKILL/);
  });
});

describe('cleanProperties', () => {
  it("keeps every attribute as it is: names as written, empty values, long texts, the file's own fields", () => {
    const long = 'x'.repeat(10_000);
    expect(
      cleanProperties({
        ' Plot No ': '45',
        empty: null,
        missing: undefined,
        note: long,
        tessellate: 1,
        ok: true,
      }),
    ).toEqual({
      ' Plot No ': '45',
      empty: null,
      missing: null,
      note: long,
      tessellate: 1,
      ok: true,
    });
  });

  it('keeps what the database cannot hold as near as it can: a number that is not finite as its text, no NUL in a text', () => {
    expect(
      cleanProperties({ a: Number.NaN, b: 'x\u0000y', c: { d: 1 } }),
    ).toEqual({ a: 'NaN', b: 'xy', c: '{"d":1}' });
  });

  it('refuses a file with a blank or over-long attribute name', () => {
    expect(() => cleanProperties({ '  ': 1 })).toThrow(
      /^File problem: .*blank or longer than 255/,
    );
    expect(() => cleanProperties({ ['n'.repeat(256)]: 1 })).toThrow(
      /blank or longer than 255/,
    );
  });
});
