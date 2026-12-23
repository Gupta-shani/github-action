import 'reflect-metadata';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  AdminTransaction,
  uniqueMessage,
} from './admin-transaction.service.js';

/** The SQL text of a drizzle statement, with its parameters left out. */
const text = (query: unknown): string =>
  JSON.stringify((query as { queryChunks: unknown[] }).queryChunks);

/** An AdminTransaction over a database that answers each statement in turn with the rows given. */
function scripted(allowed: boolean, ...answers: object[][]) {
  const execute = vi.fn(async (_query: unknown) => ({
    rows: answers.shift() ?? [],
  }));
  const record = vi.fn(async () => undefined);
  const audit = {
    transaction: (
      _client: unknown,
      _user: unknown,
      work: (tx: unknown) => unknown,
    ) => work({ execute }),
    record,
  };
  const access = {
    decide: vi.fn(async () => ({
      allowed,
      reason: allowed ? 'OK' : 'RBAC',
      policyCode: null,
      obligations: {},
    })),
  };
  const config = { get: () => '' };
  return {
    admin: new AdminTransaction(
      access as never,
      audit as never,
      config as never,
    ),
    execute,
    record,
  };
}
const actor = { userId: 36, sessionId: '00000000-0000-0000-0000-000000000001' };
const client = { requestId: 'r' } as never;

describe('AdminTransaction.run: refusals', () => {
  it('audits a refusal of the area (ADMIN_DENIED, reason AREA) like a refused permission', async () => {
    // begin_request, then admin_covers_user says no
    const { admin, record } = scripted(true, [], [{ ok: false }]);
    await expect(
      admin.run(actor, client, 'user_admin.UPDATE', (tx) =>
        admin.assertCoversUser(tx, 9),
      ),
    ).rejects.toThrow('This user works outside your area');
    expect(record).toHaveBeenCalledWith(
      client,
      'ADMIN_DENIED',
      'DENIED',
      expect.objectContaining({
        detail: {
          permission: 'user_admin.UPDATE',
          reason: 'AREA',
          policy: null,
        },
      }),
    );
  });

  it('audits the "global only" refusal (reason GLOBAL)', async () => {
    const { admin, record } = scripted(true, [], [{ ok: false }]);
    await expect(
      admin.run(actor, client, 'role_admin.UPDATE', async () => 'done'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(record).toHaveBeenCalledWith(
      client,
      'ADMIN_DENIED',
      'DENIED',
      expect.objectContaining({
        detail: expect.objectContaining({ reason: 'GLOBAL' }),
      }),
    );
  });

  it('audits a refused permission with the reason of the database', async () => {
    const { admin, record } = scripted(false, []);
    await expect(
      admin.run(actor, client, 'user_admin.VIEW', async () => 'done'),
    ).rejects.toThrow('You do not have permission');
    expect(record).toHaveBeenCalledWith(
      client,
      'ADMIN_DENIED',
      'DENIED',
      expect.objectContaining({
        detail: { permission: 'user_admin.VIEW', reason: 'RBAC', policy: null },
      }),
    );
  });

  it('does not audit other errors as refusals', async () => {
    const { admin, record } = scripted(true, []);
    await expect(
      admin.run(actor, client, 'user_admin.VIEW', async () => {
        throw new ConflictException('x');
      }),
    ).rejects.toThrow('x');
    expect(record).not.toHaveBeenCalled();
  });

  it('answers an exclusion rule (23P01) as a conflict, like a unique one', async () => {
    const { admin } = scripted(true, []);
    const broken = Object.assign(new Error('query failed'), {
      cause: { code: '23P01' },
    });
    await expect(
      admin.run(actor, client, 'user_admin.VIEW', async () => {
        throw broken;
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('AdminTransaction: the role ceiling', () => {
  it("refuses a role beyond the person's own, audited as CEILING", async () => {
    const { admin, record } = scripted(true, [], [{ ok: false }]);
    await expect(
      admin.run(actor, client, 'role_assignment.CREATE', (tx) =>
        admin.assertRoleWithin(tx, actor, 1),
      ),
    ).rejects.toThrow('This role allows more than your own role does');
    expect(record).toHaveBeenCalledWith(
      client,
      'ADMIN_DENIED',
      'DENIED',
      expect.objectContaining({
        detail: expect.objectContaining({ reason: 'CEILING' }),
      }),
    );
  });

  it('compares with the role of the session, and a role with every action needs every action and the top', async () => {
    const { admin, execute } = scripted(true, [], [{ ok: true }]);
    await admin.run(actor, client, 'role_assignment.CREATE', (tx) =>
      admin.assertRoleWithin(tx, actor, 1),
    );
    const query = text(execute.mock.calls[1]![0]);
    expect(query).toContain('auth.sessions se');
    expect(query).toContain(
      'g.all_actions AND NOT (EXISTS (SELECT 1 FROM mine WHERE mine.all_actions) AND master.admin_is_global())',
    );
  });

  it('refuses a user who holds a stronger role, or an administrator placed nowhere unless the person works at the top', async () => {
    const { admin, execute } = scripted(true, [], [{ ok: false }]);
    await expect(
      admin.run(actor, client, 'user_admin.UPDATE', (tx) =>
        admin.assertUserWithin(tx, actor, 9),
      ),
    ).rejects.toThrow('This user has more access than you');
    const query = text(execute.mock.calls[1]![0]);
    expect(query).toContain('master.places_in_force(');
    expect(query).toContain("right(re.resource_code, 6) = '_admin'");
  });
});

describe('AdminTransaction.assertNotLastAdministrator', () => {
  it('takes the one lock before counting, so two removals cannot both pass', async () => {
    const { admin, execute } = scripted(true, [], [], [{ last: false }]);
    await admin.run(actor, client, 'user_admin.UPDATE', (tx) =>
      admin.assertNotLastAdministrator(tx, { userId: 9 }),
    );
    expect(text(execute.mock.calls[1]![0])).toContain(
      "pg_advisory_xact_lock(hashtext('admin-set'))",
    );
    expect(text(execute.mock.calls[2]![0])).toContain(
      'r.all_actions AND r.is_active',
    );
  });

  it('keeps the last administrator', async () => {
    const { admin } = scripted(true, [], [], [{ last: true }]);
    await expect(
      admin.run(actor, client, 'role_assignment.UPDATE', (tx) =>
        admin.assertNotLastAdministrator(tx, { assignmentId: 4 }),
      ),
    ).rejects.toThrow('This is the last administrator');
  });
});

describe('uniqueMessage', () => {
  it('names the field a user rule guards, wrapped by the driver or not', () => {
    expect(
      uniqueMessage({ code: '23505', constraint: 'users_username_key' }),
    ).toBe('That username is already in use');
    expect(
      uniqueMessage({
        cause: { code: '23505', constraint: 'uq_users_active_mobile' },
      }),
    ).toBe('That mobile number is already used by another active user');
  });

  it('keeps the general message for any other rule', () => {
    expect(
      uniqueMessage({ code: '23505', constraint: 'roles_role_code_key' }),
    ).toBe('That value is already in use');
    expect(uniqueMessage({ code: '23P01' })).toBe(
      'That value is already in use',
    );
  });
});
