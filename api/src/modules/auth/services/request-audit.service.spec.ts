import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';
import { writeEvent } from '../utils/audit-event.js';
import type { ClientInfo } from '../decorators/client-info.js';
import {
  noteFailure,
  redactPath,
  RequestAudit,
} from './request-audit.service.js';

const dialect = new PgDialect();

/** The events written, read back from the parameters of the audit.log_event call. */
let events: {
  category: string;
  type: string;
  outcome: string;
  detail: Record<string, unknown>;
  userId: unknown;
  screen: unknown;
}[];
const db = {
  execute: async (query: SQL) => {
    const p = dialect.sqlToQuery(query).params;
    events.push({
      category: p[0] as string,
      type: p[1] as string,
      outcome: p[2] as string,
      detail: JSON.parse(p[3] as string),
      userId: p[5],
      screen: p[10],
    });
    return { rows: [] };
  },
};

let next = 0;
const request = (
  method: string,
  url: string,
  extra: object = {},
): FastifyRequest =>
  ({
    id: `req-${++next}`,
    method,
    url,
    ip: '10.0.0.1',
    headers: { 'x-screen': 'Users' },
    params: {},
    query: {},
    routeOptions: { url: url.split('?')[0] },
    ...extra,
  }) as unknown as FastifyRequest;
const clientOf = (r: FastifyRequest) =>
  ({ requestId: r.id, screen: 'Users' }) as ClientInfo;

describe('RequestAudit', () => {
  let audit: RequestAudit;

  beforeEach(() => {
    events = [];
    audit = new RequestAudit(db as never);
  });

  it('records a read as VIEWED, with who, the route, the query and the screen', async () => {
    const r = request('GET', '/api/v1/users?search=ram', {
      query: { search: 'ram' },
      user: { userId: 7, sessionId: 's' },
    });
    await audit.record(r, 200, 12);
    expect(events).toEqual([
      {
        category: 'ADMIN',
        type: 'VIEWED',
        outcome: 'SUCCESS',
        userId: 7,
        screen: 'Users',
        detail: {
          method: 'GET',
          route: '/api/v1/users',
          params: {},
          query: { search: 'ram' },
          status: 200,
          ms: 12,
        },
      },
    ]);
  });

  it('adds nothing when the code already wrote its own event', async () => {
    const r = request('POST', '/api/v1/users');
    await writeEvent(
      db as never,
      clientOf(r),
      'ADMIN',
      'USER_CREATED',
      'SUCCESS',
      { userId: 7 },
      {},
    );
    await audit.record(r, 201, 30);
    expect(events.map((e) => e.type)).toEqual(['USER_CREATED']);
  });

  it('records the failure when the event of success was rolled back with the work', async () => {
    const r = request('PATCH', '/api/v1/gis/datasets/4', {
      params: { id: '4' },
    });
    await writeEvent(
      db as never,
      clientOf(r),
      'DATA',
      'GIS_FILE_UPDATED',
      'SUCCESS',
      { userId: 7 },
      {},
    );
    await audit.record(r, 500, 30);
    expect(events.map((e) => [e.category, e.type, e.outcome])).toEqual([
      ['DATA', 'GIS_FILE_UPDATED', 'SUCCESS'],
      ['DATA', 'REQUEST_FAILED', 'FAILURE'],
    ]);
  });

  it('does not repeat a refusal the code already recorded', async () => {
    const r = request('POST', '/api/v1/roles');
    await writeEvent(
      db as never,
      clientOf(r),
      'ADMIN',
      'ADMIN_DENIED',
      'DENIED',
      { userId: 7 },
      {},
    );
    await audit.record(r, 403, 5);
    expect(events.map((e) => e.type)).toEqual(['ADMIN_DENIED']);
  });

  it('records other refusals and rejections with the reason that was answered', async () => {
    const denied = request('POST', '/api/v1/users/9/deactivate');
    noteFailure(denied, 'This user works outside your area');
    await audit.record(denied, 403, 5);
    const rejected = request('POST', '/api/v1/users');
    noteFailure(rejected, [
      'name should not be empty',
      'mobile must be 10 digits',
    ]);
    await audit.record(rejected, 400, 5);
    expect(events.map((e) => [e.type, e.outcome, e.detail['reason']])).toEqual([
      ['REQUEST_DENIED', 'DENIED', 'This user works outside your area'],
      [
        'REQUEST_REJECTED',
        'FAILURE',
        'name should not be empty; mobile must be 10 digits',
      ],
    ]);
  });

  it('records a change that no code described', async () => {
    await audit.record(request('PUT', '/api/v1/gis/layers/order'), 204, 5);
    expect(events.map((e) => [e.category, e.type])).toEqual([
      ['DATA', 'CHANGED'],
    ]);
  });

  it('records a POST that only reads (a divide preview, a new plot check) as VIEWED, and a saved change as CHANGED', async () => {
    await audit.record(
      request('POST', '/api/v1/survey/map-changes/cut'),
      200,
      5,
    );
    await audit.record(
      request('POST', '/api/v1/survey/map-changes/new-plot/check'),
      200,
      5,
    );
    await audit.record(request('POST', '/api/v1/survey/map-changes'), 200, 5);
    expect(events.map((e) => e.type)).toEqual(['VIEWED', 'VIEWED', 'CHANGED']);
  });

  it('skips the plots read for snapping on every move of the map, but not a refused read', async () => {
    await audit.record(
      request('GET', '/api/v1/survey/map-changes/snap?layers=1&bbox=1,2,3,4'),
      200,
      1,
    );
    await audit.record(
      request('GET', '/api/v1/survey/map-changes/snap?layers=1&bbox=1,2,3,4'),
      400,
      1,
    );
    expect(events.map((e) => e.type)).toEqual(['REQUEST_REJECTED']);
  });

  it('skips served tiles and fonts, the session check and the health check, but not a failed tile', async () => {
    await audit.record(
      request('GET', '/api/v1/gis/layers/tiles/1/2/3?layers=1'),
      200,
      1,
    );
    await audit.record(
      request('GET', '/api/v1/gis/layers/fonts/a/0-255'),
      200,
      1,
    );
    await audit.record(request('GET', '/api/v1/session'), 401, 1);
    await audit.record(request('GET', '/api/v1/health'), 200, 1);
    await audit.record(request('OPTIONS', '/api/v1/users'), 204, 1);
    await audit.record(
      request('GET', '/api/v1/gis/layers/tiles/1/2/3'),
      403,
      1,
    );
    expect(events.map((e) => [e.category, e.type])).toEqual([
      ['DATA', 'REQUEST_DENIED'],
    ]);
  });

  it('files the sign-in routes of the web and of the mobile app under AUTH', async () => {
    await audit.record(request('POST', '/api/v1/auth/login'), 401, 5);
    await audit.record(request('POST', '/api/v1/mobile/auth/refresh'), 401, 5);
    await audit.record(request('GET', '/api/v1/mobile/map/style'), 200, 5);
    expect(events.map((e) => e.category)).toEqual(['AUTH', 'AUTH', 'ADMIN']);
  });

  it('never keeps a one-time download ticket', async () => {
    const ticket = 'x'.repeat(43);
    const r = request('GET', `/api/v1/gis/downloads/${ticket}`, {
      params: { ticket },
      routeOptions: { url: '/api/v1/gis/downloads/:ticket' },
    });
    await audit.record(r, 404, 5);
    expect(JSON.stringify(events)).not.toContain(ticket);
    expect(events[0]!.detail['params']).toEqual({ ticket: '[redacted]' });
    expect(redactPath(`/api/v1/gis/downloads/${ticket}`)).toBe(
      '/api/v1/gis/downloads/[redacted]',
    );
    expect(redactPath('/api/v1/gis/datasets/4')).toBe('/api/v1/gis/datasets/4');
  });
});
