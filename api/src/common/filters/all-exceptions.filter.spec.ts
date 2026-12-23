import type { ArgumentsHost } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { AllExceptionsFilter } from './all-exceptions.filter.js';

/** Runs the filter on an error and returns what it answered. */
function answer(error: unknown): { status: number; body: { message: string } } {
  const sent = { status: 0, body: { message: '' } };
  const reply = {
    sent: false,
    status(code: number) {
      sent.status = code;
      return reply;
    },
    send(body: { message: string }) {
      sent.body = body;
      return reply;
    },
  };
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ method: 'PUT', url: '/x', id: 'r1' }),
      getResponse: () => reply,
    }),
  } as unknown as ArgumentsHost;
  new AllExceptionsFilter().catch(error, host);
  return sent;
}

const missing = (relation: string) =>
  Object.assign(new Error('query failed'), {
    cause: Object.assign(new Error(`relation "${relation}" does not exist`), {
      code: '42P01',
    }),
  });

describe('AllExceptionsFilter: a missing table', () => {
  it('is a gone layer (404) when it is the table of a layer', () => {
    const { status, body } = answer(missing('gis.f_80'));
    expect(status).toBe(404);
    expect(body.message).toContain('This layer is no longer available');
  });

  it('is a server fault (500), not a layer message, for any other table (a migration not run)', () => {
    const { status, body } = answer(missing('survey.map_colours'));
    expect(status).toBe(500);
    expect(body.message).toBe('Something went wrong. Try again');
  });
});

describe('AllExceptionsFilter: an exclusion rule', () => {
  it('is a conflict (409), like a unique rule, not a server fault', () => {
    const { status, body } = answer(
      Object.assign(new Error('query failed'), { cause: { code: '23P01' } }),
    );
    expect(status).toBe(409);
    expect(body.message).toBe('That value is already in use');
  });
});
