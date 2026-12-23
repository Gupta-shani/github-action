import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { RolesService } from './roles.service.js';

const text = (query: unknown): string =>
  JSON.stringify((query as { queryChunks: unknown[] }).queryChunks);

/** The service over an AdminTransaction whose ceiling check passes unless told otherwise. */
function scripted(...answers: object[][]) {
  const execute = vi.fn(async (_query: unknown) => ({
    rows: answers.shift() ?? [],
  }));
  const admin = {
    run: (
      _actor: unknown,
      _client: unknown,
      _permission: unknown,
      work: (tx: unknown) => unknown,
    ) => work({ execute }),
    assertRoleWithin: vi.fn(async (..._args: unknown[]) => undefined),
    record: vi.fn(async () => undefined),
  };
  return { service: new RolesService(admin as never), admin, execute };
}
const actor = { userId: 36, sessionId: 's' };
const client = { requestId: 'r' } as never;
const role = { name: 'Clerk', active: true, permissions: ['user_admin.VIEW'] };

describe('RolesService: nobody makes a role stronger than their own', () => {
  it("checks the new role against the person's own role, after its permissions are set", async () => {
    // insert, known count, delete, insert ticks
    const { service, admin, execute } = scripted(
      [{ id: 7 }],
      [{ n: 1 }],
      [],
      [],
    );
    await expect(
      service.create(actor, client, { ...role, code: 'CLERK' } as never),
    ).resolves.toEqual({ id: 7 });
    expect(admin.assertRoleWithin).toHaveBeenCalledWith(
      expect.anything(),
      actor,
      7,
    );
    expect(execute).toHaveBeenCalledTimes(4);
  });

  it('refuses an edit that gives the role a permission the person does not hold', async () => {
    // the role (not system), not held by the person, update, known count, delete, insert ticks
    const { service, admin } = scripted(
      [{ system: false }],
      [],
      [],
      [{ n: 1 }],
      [],
      [],
    );
    admin.assertRoleWithin.mockRejectedValueOnce(
      new ForbiddenException('This role allows more than your own role does'),
    );
    await expect(
      service.update(actor, client, 7, role as never),
    ).rejects.toThrow('allows more than your own role');
    expect(admin.record).not.toHaveBeenCalled();
  });
});

describe('RolesService: an area-limited person sees their area only', () => {
  it("counts only the holders in the person's area", async () => {
    const { service, execute } = scripted([], [{ n: 0 }]);
    await service.list(actor, client, { q: '', limit: 25, offset: 0 });
    expect(text(execute.mock.calls[0]![0])).toMatch(
      /master\.admin_covers_user\([\s\S]{0,200}?ra\.user_id\b/,
    );
    expect(text(execute.mock.calls[0]![0])).toContain(
      '(SELECT master.admin_is_global())',
    );
  });

  it('lists one page of the roles matching the words, and counts them all', async () => {
    const { service, execute } = scripted([{ id: 4 }], [{ n: 31 }]);
    await expect(
      service.list(actor, client, { q: 'clerk', limit: 25, offset: 25 }),
    ).resolves.toEqual({
      rows: [{ id: 4 }],
      total: 31,
    });
    const page = text(execute.mock.calls[0]![0]);
    expect(page).toContain('clerk');
    expect(page).toContain('r.role_id DESC');
    expect(page).toContain(' LIMIT "]},25');
    expect(text(execute.mock.calls[1]![0])).toContain('count(*)');
  });

  it('lists the holders of a role in the area only, a page at a time', async () => {
    // the role exists, the page, the count
    const { service, execute } = scripted(
      [{ '?column?': 1 }],
      [{ assignmentId: 3 }],
      [{ n: 1 }],
    );
    await expect(
      service.users(actor, client, 7, { q: 'ravi', limit: 10, offset: 0 }),
    ).resolves.toEqual({
      rows: [{ assignmentId: 3 }],
      total: 1,
    });
    const page = text(execute.mock.calls[1]![0]);
    expect(page).toMatch(
      /master\.admin_covers_user\([\s\S]{0,200}?ra\.user_id\b/,
    );
    expect(page).toContain('(SELECT master.admin_is_global())');
    expect(page).toContain('ravi');
    expect(text(execute.mock.calls[2]![0])).toMatch(
      /master\.admin_covers_user\([\s\S]{0,200}?ra\.user_id\b/,
    );
    expect(text(execute.mock.calls[2]![0])).toContain(
      '(SELECT master.admin_is_global())',
    );
  });
});
