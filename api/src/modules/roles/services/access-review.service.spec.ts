import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AccessReviewService } from './access-review.service.js';

const actor = { userId: 36, sessionId: 's' };
const client = { requestId: 'r' } as never;

describe('AccessReviewService.effective', () => {
  it('refuses a user outside the area before looking the user up, so ids cannot be probed', async () => {
    const execute = vi.fn(async () => ({ rows: [] }));
    const admin = {
      run: (
        _a: unknown,
        _c: unknown,
        _p: unknown,
        work: (tx: unknown) => unknown,
      ) => work({ execute }),
      assertCoversUser: vi.fn(async () => {
        throw new ForbiddenException('This user works outside your area');
      }),
    };
    await expect(
      new AccessReviewService(admin as never).effective(actor, client, 9),
    ).rejects.toThrow('outside your area');
    expect(execute).not.toHaveBeenCalled();
  });

  it('says a user in the area who does not exist is not found', async () => {
    const execute = vi.fn(async () => ({ rows: [] }));
    const admin = {
      run: (
        _a: unknown,
        _c: unknown,
        _p: unknown,
        work: (tx: unknown) => unknown,
      ) => work({ execute }),
      assertCoversUser: vi.fn(async () => undefined),
    };
    await expect(
      new AccessReviewService(admin as never).effective(actor, client, 9),
    ).rejects.toThrow('User not found');
  });
});

describe('AccessReviewService.list', () => {
  it('reads one page of the holders in the area, searching names and roles', async () => {
    const answers = [[{ userId: 9 }], [{ n: 1 }]];
    const execute = vi.fn(async (_query: unknown) => ({
      rows: answers.shift() ?? [],
    }));
    const admin = {
      run: (
        _a: unknown,
        _c: unknown,
        _p: unknown,
        work: (tx: unknown) => unknown,
      ) => work({ execute }),
    };
    await expect(
      new AccessReviewService(admin as never).list(actor, client, {
        q: 'clerk',
        limit: 10,
        offset: 0,
        unused: false,
      }),
    ).resolves.toEqual({
      rows: [{ userId: 9 }],
      total: 1,
    });
    const page = JSON.stringify(
      (execute.mock.calls[0]![0] as { queryChunks: unknown[] }).queryChunks,
    );
    expect(page).toMatch(
      /master\.admin_covers_user\([\s\S]{0,200}?u\.user_id\b/,
    );
    expect(page).toContain('(SELECT master.admin_is_global())');
    expect(page).toContain('string_agg(r.role_name');
    expect(page).toContain('clerk');
    expect(page).not.toContain('last_login_at >=');
  });

  it('keeps the users not signed in for 90 days, or never, when asked', async () => {
    const execute = vi.fn(async (_query: unknown) => ({ rows: [{ n: 0 }] }));
    const admin = {
      run: (
        _a: unknown,
        _c: unknown,
        _p: unknown,
        work: (tx: unknown) => unknown,
      ) => work({ execute }),
    };
    await new AccessReviewService(admin as never).list(actor, client, {
      q: '',
      limit: 10,
      offset: 0,
      unused: true,
    });
    const page = JSON.stringify(
      (execute.mock.calls[0]![0] as { queryChunks: unknown[] }).queryChunks,
    );
    expect(page).toContain('NOT EXISTS (SELECT 1 FROM auth.credentials c');
    expect(page).toContain('90');
  });
});
