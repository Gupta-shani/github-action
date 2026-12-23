import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashPassword } from '../../auth/utils/password.js';
import { UsersService } from './users.service.js';

vi.mock('../../auth/utils/password.js', () => ({
  hashPassword: vi.fn(async () => 'hash'),
}));

/** A drizzle transaction whose every query (select/update/insert ... then await) answers with the next rows given. */
function fakeTx(...answers: object[][]) {
  const chain: Record<string, unknown> = {};
  for (const step of [
    'select',
    'from',
    'where',
    'update',
    'set',
    'insert',
    'values',
    'returning',
  ]) {
    chain[step] = () => chain;
  }
  chain['then'] = (resolve: (rows: object[]) => unknown) =>
    resolve(answers.shift() ?? []);
  return chain;
}

function service(tx: unknown, allowed = true) {
  const steps: string[] = [];
  const check = (name: string) =>
    vi.fn(async (..._args: unknown[]) => void steps.push(name));
  const admin = {
    run: async (
      _a: unknown,
      _c: unknown,
      _p: unknown,
      work: (tx: unknown) => unknown,
    ) => {
      if (!allowed)
        throw new ForbiddenException('You do not have permission to do this');
      return work(tx);
    },
    assertCoversUser: check('area'),
    assertUserWithin: check('ceiling'),
    assertNotLastAdministrator: check('last'),
    record: vi.fn(async () => undefined),
  };
  const sessions = { forgetUser: vi.fn(async () => undefined) };
  return {
    users: new UsersService(admin as never, sessions as never),
    admin,
    steps,
  };
}
const actor = { userId: 36, sessionId: 's' };
const client = { requestId: 'r' } as never;

beforeEach(() => vi.mocked(hashPassword).mockClear());

describe('UsersService: nothing before the permission check', () => {
  it('resetPassword neither looks the user up nor hashes for someone without the permission', async () => {
    const { users } = service(fakeTx(), false);
    await expect(
      users.resetPassword(actor, client, 9, 'Str0ng!Passw0rd'),
    ).rejects.toThrow('You do not have permission');
    expect(hashPassword).not.toHaveBeenCalled();
  });

  it('create checks the password rules only after the permission check', async () => {
    const { users } = service(fakeTx(), false);
    const dto = {
      username: 'ravi',
      password: 'ravi',
      fullName: 'Ravi',
      mobile: '9999999999',
    } as never;
    await expect(users.create(actor, client, dto)).rejects.toThrow(
      'You do not have permission',
    );
    expect(hashPassword).not.toHaveBeenCalled();
  });
});

describe('UsersService: no takeover of a stronger account', () => {
  it('resetPassword checks the area and the ceiling before saying whether the user exists', async () => {
    const { users, steps } = service(fakeTx([]));
    await expect(
      users.resetPassword(actor, client, 9, 'Str0ng!Passw0rd'),
    ).rejects.toThrow('User not found');
    expect(steps).toEqual(['area', 'ceiling']);
    expect(hashPassword).not.toHaveBeenCalled();
  });

  it('resetPassword is refused for a user with more access', async () => {
    const { users, admin } = service(fakeTx([{ username: 'boss' }]));
    admin.assertUserWithin.mockRejectedValueOnce(
      new ForbiddenException('This user has more access than you'),
    );
    await expect(
      users.resetPassword(actor, client, 9, 'Str0ng!Passw0rd'),
    ).rejects.toThrow('more access than you');
    expect(hashPassword).not.toHaveBeenCalled();
  });

  it('update (a new mobile) is refused for a user with more access', async () => {
    const { users, admin } = service(fakeTx([{ id: 9 }]));
    admin.assertUserWithin.mockRejectedValueOnce(
      new ForbiddenException('This user has more access than you'),
    );
    await expect(
      users.update(actor, client, 9, {
        fullName: 'Boss',
        mobile: '9999999999',
      } as never),
    ).rejects.toThrow('more access');
    expect(admin.record).not.toHaveBeenCalled();
  });

  it('setActive checks the area, the ceiling and the last administrator before deactivating', async () => {
    const { users, admin, steps } = service(fakeTx([{ id: 9 }]));
    await users.setActive(actor, client, 9, false);
    expect(steps).toEqual(['area', 'ceiling', 'last']);
    expect(admin.assertNotLastAdministrator).toHaveBeenCalledWith(
      expect.anything(),
      { userId: 9 },
    );
  });
});

describe('UsersService.list', () => {
  it('reads one page of the users in the area, and how many there are', async () => {
    const answers = [[{ id: 9 }], [{ n: 40 }]];
    const execute = vi.fn(async (_query: unknown) => ({
      rows: answers.shift() ?? [],
    }));
    const { users } = service({ execute });
    await expect(
      users.list(actor, client, { q: 'ravi', limit: 10, offset: 10 }),
    ).resolves.toEqual({ rows: [{ id: 9 }], total: 40 });
    const page = JSON.stringify(
      (execute.mock.calls[0]![0] as { queryChunks: unknown[] }).queryChunks,
    );
    expect(page).toMatch(
      /master\.admin_covers_user\([\s\S]{0,200}?u\.user_id\b/,
    );
    expect(page).toContain('(SELECT master.admin_is_global())');
    expect(page).toContain('ravi');
    expect(page).toContain('OFFSET');
  });
});
