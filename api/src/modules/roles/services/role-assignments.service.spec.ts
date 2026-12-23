import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { RoleAssignmentsService } from './role-assignments.service.js';

const text = (query: unknown): string =>
  JSON.stringify((query as { queryChunks: unknown[] }).queryChunks);

/** The service over an AdminTransaction whose checks pass unless told otherwise; `steps` is the order things happened in. */
function scripted(...answers: object[][]) {
  const steps: string[] = [];
  const execute = vi.fn(async (_query: unknown) => {
    steps.push('sql');
    return { rows: answers.shift() ?? [] };
  });
  const check = (name: string) =>
    vi.fn(async (..._args: unknown[]) => void steps.push(name));
  const admin = {
    run: (
      _actor: unknown,
      _client: unknown,
      _permission: unknown,
      work: (tx: unknown) => unknown,
    ) => work({ execute }),
    assertCoversUser: check('area'),
    assertRoleWithin: check('ceiling'),
    assertNotLastAdministrator: check('last'),
    record: vi.fn(async () => undefined),
  };
  return {
    service: new RoleAssignmentsService(admin as never),
    admin,
    execute,
    steps,
  };
}
const actor = { userId: 36, sessionId: 's' };
const client = { requestId: 'r' } as never;
const dto = { userId: 9, roleId: 2, reason: 'new job' } as never;

describe('RoleAssignmentsService.assign', () => {
  it('checks the area before saying whether the user exists', async () => {
    const { service, steps } = scripted([{ userOk: false, roleOk: true }]);
    await expect(service.assign(actor, client, dto)).rejects.toThrow(
      'User not found',
    );
    expect(steps).toEqual(['area', 'sql']);
  });

  it("refuses a role beyond the person's own and gives nothing", async () => {
    const { service, admin, execute } = scripted([
      { userOk: true, roleOk: true },
    ]);
    admin.assertRoleWithin.mockRejectedValueOnce(
      new ForbiddenException('This role allows more than your own role does'),
    );
    await expect(service.assign(actor, client, dto)).rejects.toThrow(
      'allows more than your own role',
    );
    expect(admin.assertRoleWithin).toHaveBeenCalledWith(
      expect.anything(),
      actor,
      2,
    );
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("gives a role within the person's own", async () => {
    const { service, steps } = scripted(
      [{ userOk: true, roleOk: true }],
      [],
      [{ id: 5 }],
    );
    await expect(service.assign(actor, client, dto)).resolves.toEqual({
      id: 5,
    });
    expect(steps).toEqual(['area', 'sql', 'ceiling', 'sql', 'sql']);
  });
});

describe('RoleAssignmentsService.revoke', () => {
  it('checks the area, the ceiling and the last administrator (by the assignment) before ending it', async () => {
    const { service, admin, steps } = scripted([{ userId: 9, roleId: 2 }], []);
    await service.revoke(actor, client, 4, 'left');
    expect(steps).toEqual(['sql', 'area', 'ceiling', 'last', 'sql']);
    expect(admin.assertNotLastAdministrator).toHaveBeenCalledWith(
      expect.anything(),
      { assignmentId: 4 },
    );
  });

  it('says so when the assignment is not in force', async () => {
    const { service } = scripted([]);
    await expect(service.revoke(actor, client, 4, 'left')).rejects.toThrow(
      'Assignment not found',
    );
  });
});

describe('RoleAssignmentsService.list', () => {
  const query = { q: '', limit: 10, offset: 20, status: 'ACTIVE' as const };

  it('pages users (each with all their assignments of the status), by name then newest, and counts users', async () => {
    const { service, execute } = scripted(
      [
        { id: 1, userId: 9 },
        { id: 2, userId: 9 },
      ],
      [{ n: 12 }],
    );
    await expect(service.list(actor, client, query)).resolves.toEqual({
      rows: [
        { id: 1, userId: 9 },
        { id: 2, userId: 9 },
      ],
      total: 12,
    });
    const rows = text(execute.mock.calls[0]![0]);
    expect(rows).toContain('ORDER BY u.full_name, u.user_id LIMIT');
    expect(rows).toContain(
      'ORDER BY p.full_name, p.user_id, lower(ra.valid_during) DESC, ra.assignment_id DESC',
    );
    expect(rows).toMatch(
      /master\.admin_covers_user\([\s\S]{0,200}?ra\.user_id\b/,
    );
    expect(rows).toContain('(SELECT master.admin_is_global())');
    expect(text(execute.mock.calls[1]![0])).toContain(
      'SELECT DISTINCT ra.user_id',
    );
  });

  it('keeps one user when asked (the revoke popup), and searches names and roles', async () => {
    const { service, execute } = scripted([], [{ n: 0 }]);
    await service.list(actor, client, { ...query, q: 'clerk', userId: 9 });
    const rows = text(execute.mock.calls[0]![0]);
    expect(rows).toContain('AND ra.user_id = ');
    expect(rows).toContain('r.role_name');
    expect(rows).toContain('clerk');
  });
});
