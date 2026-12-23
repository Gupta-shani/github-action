import { BadRequestException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { CSV_MAX_ROWS, csvCell, exportSize, streamCsv } from './csv.js';

describe('csv', () => {
  it('keeps a formula as text', () => {
    for (const formula of [
      '=HYPERLINK("http://x")',
      '+1',
      '-2+3',
      '@SUM(A1)',
      '\tx',
      '\rx',
    ]) {
      expect(csvCell(formula).replace(/^"/, '').startsWith("'")).toBe(true);
    }
  });

  it('keeps a formula hidden behind spaces, or one started by | as text', () => {
    for (const formula of [' =1+2', '  -2+3', '\n@SUM(A1)', '|cmd', ' +x']) {
      expect(csvCell(formula).replace(/^"/, '').startsWith("'")).toBe(true);
    }
  });

  it('keeps a negative number a number, as a number or as text', () => {
    expect(csvCell(-12.5)).toBe('-12.5');
    expect(csvCell('-12.5')).toBe('-12.5');
    expect(csvCell('-5')).toBe('-5');
    expect(csvCell('-5-1')).toBe("'-5-1");
  });

  it('quotes commas, quotes and line breaks', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('a\nb')).toBe('"a\nb"');
  });

  it('leaves empty values empty', () => {
    expect(csvCell(null)).toBe('');
  });

  it('refuses an export that would be cut short instead of cutting it', () => {
    expect(() => exportSize(CSV_MAX_ROWS)).not.toThrow();
    expect(() => exportSize(CSV_MAX_ROWS + 1)).toThrow(BadRequestException);
  });

  /** A transaction that answers each cursor FETCH with the next batch (then nothing), and records the statements run. */
  const fakeTx = (batches: Record<string, unknown>[][]) => {
    const statements: string[] = [];
    const tx = {
      execute: async (query: { queryChunks?: unknown[] }) => {
        const text = JSON.stringify(query.queryChunks ?? query);
        statements.push(
          /FETCH/.test(text)
            ? 'FETCH'
            : /DECLARE/.test(text)
              ? 'DECLARE'
              : /CLOSE/.test(text)
                ? 'CLOSE'
                : 'OTHER',
        );
        return { rows: /FETCH/.test(text) ? (batches.shift() ?? []) : [] };
      },
    };
    return {
      tx,
      statements,
      run: (work: (tx: never) => Promise<void>) => work(tx as never),
    };
  };
  const read = async (stream: NodeJS.ReadableStream) => {
    let text = '';
    for await (const chunk of stream) text += String(chunk);
    return text;
  };

  it('streams the header, then every batch of rows read from a cursor', async () => {
    const { run, statements } = fakeTx([
      [
        { a: 1, b: 'x,y' },
        { a: 2, b: null },
      ],
      [{ a: 3, b: '=1' }],
    ]);
    const stream = await streamCsv<{ a: number; b: string | null }>(
      run,
      async () => ({
        header: ['A', 'B'],
        queries: [sql`SELECT 1`],
        cells: (row) => [row.a, row.b],
      }),
    );
    expect(await read(stream)).toBe('\uFEFFA,B\r\n1,"x,y"\r\n2,\r\n3,\'=1');
    expect(statements).toEqual(['DECLARE', 'FETCH', 'FETCH', 'FETCH', 'CLOSE']);
  });

  it('reads several queries one after another', async () => {
    const { run } = fakeTx([[{ a: 1 }], [], [{ a: 2 }]]);
    const stream = await streamCsv<{ a: number }>(run, async () => ({
      header: ['A'],
      queries: [sql`SELECT 1`, sql`SELECT 2`],
      cells: (row) => [row.a],
    }));
    expect(await read(stream)).toBe('\uFEFFA\r\n1\r\n2');
  });

  it('answers a refusal of the checks as an error, with nothing sent', async () => {
    const { run, statements } = fakeTx([]);
    await expect(
      streamCsv(run, async () => {
        throw new BadRequestException('too many');
      }),
    ).rejects.toThrow('too many');
    expect(statements).toEqual([]);
  });
});
