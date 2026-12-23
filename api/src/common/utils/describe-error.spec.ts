import { DrizzleQueryError } from 'drizzle-orm/errors';
import { describe, expect, it } from 'vitest';
import { describeError } from './describe-error.js';

describe('describeError', () => {
  it('puts the database reason first and leaves the query values out', () => {
    const pg = Object.assign(new Error('column "place_bk" does not exist'), {
      code: '42703',
      hint: 'Run the migrations',
    });
    const wrapped = new DrizzleQueryError(
      'insert into "auth"."sessions" ("refresh_hash")\n  values ($1)',
      ['secret-hash'],
      pg,
    );

    const text = describeError(wrapped);

    expect(text.split('\n')[0]).toBe(
      'Error: column "place_bk" does not exist (postgres 42703)',
    );
    expect(text).toContain(
      'query: insert into "auth"."sessions" ("refresh_hash") values ($1)',
    );
    expect(text).toContain('hint: Run the migrations');
    expect(text).toMatch(/^\s+at /m);
    expect(text).not.toContain('secret-hash');
  });

  it('names every error of a cause chain', () => {
    const text = describeError(
      new Error('Import 7 failed', { cause: new TypeError('x is undefined') }),
    );

    expect(text.split('\n')[0]).toBe('TypeError: x is undefined');
    expect(text).toContain('via Error: Import 7 failed');
  });

  it('prints a thrown value that is not an Error', () => {
    expect(describeError('boom')).toBe('boom');
  });
});
