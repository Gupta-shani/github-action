import { describe, expect, it } from 'vitest';
import { takeWritten, writeEvent } from './audit-event.js';

const db = { execute: async () => ({ rows: [] }) } as never;
const write = (requestId: string, outcome: 'SUCCESS' | 'DENIED' = 'SUCCESS') =>
  writeEvent(db, { requestId } as never, 'AUTH', 'TEST', outcome, {}, {});

describe('writeEvent / takeWritten', () => {
  it('hands the outcomes of a request over once', async () => {
    await write('r1');
    await write('r1', 'DENIED');
    expect(takeWritten('r1')).toEqual(['SUCCESS', 'DENIED']);
    expect(takeWritten('r1')).toEqual([]);
  });

  it('forgets the oldest entries that are never taken, so late events cannot pile up', async () => {
    await write('late');
    for (let i = 0; i < 10_000; i++) await write(`r${i}`);
    expect(takeWritten('late')).toEqual([]);
    expect(takeWritten('r9999')).toEqual(['SUCCESS']);
    for (let i = 0; i < 10_000; i++) takeWritten(`r${i}`);
  });
});
