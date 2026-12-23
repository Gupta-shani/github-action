import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { DataAssignmentsService } from './data-assignments.service.js';

const text = (query: unknown): string =>
  JSON.stringify((query as { queryChunks: unknown[] }).queryChunks);

/** A scheme (code 3, level 3) under a zone (2) under the authority (1). */
const SCHEME = {
  level: 3,
  path: [
    { cd: 1, name: 'PDA' },
    { cd: 2, name: 'Zone' },
    { cd: 3, name: 'Scheme' },
  ],
};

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
      _a: unknown,
      _c: unknown,
      _p: unknown,
      work: (tx: unknown) => unknown,
    ) => work({ execute }),
    assertCoversNode: check('node area'),
    assertCoversUser: check('user area'),
    assertUserWithin: check('ceiling'),
    assertNotLastAdministrator: check('last'),
    record: vi.fn(async () => undefined),
  };
  const hierarchy = {
    find: vi.fn(async (_tx: unknown, cd: number): Promise<unknown> =>
      cd === 3 ? SCHEME : undefined,
    ),
    nodes: vi.fn(async () => []),
    inArea: vi.fn(async (_tx: unknown, nodes: unknown[]) => nodes),
  };
  return {
    service: new DataAssignmentsService(admin as never, hierarchy as never),
    admin,
    hierarchy,
    execute,
    steps,
  };
}
const actor = { userId: 36, sessionId: 's' };
const client = { requestId: 'r' } as never;
const page = { q: '', limit: 10, offset: 0 };

describe('DataAssignmentsService.assign', () => {
  it('looks the node up directly, checks area and ceiling, then locks the user before looking for a place that covers it', async () => {
    // the user, the lock, the places held, the insert
    const { service, execute, hierarchy, steps } = scripted(
      [{ '?column?': 1 }],
      [],
      [],
      [{ id: 11 }],
    );
    await expect(
      service.assign(actor, client, { userId: 9, nodeCd: 3 } as never),
    ).resolves.toEqual({ id: 11 });
    expect(hierarchy.find).toHaveBeenCalledWith(expect.anything(), 3);
    expect(hierarchy.nodes).not.toHaveBeenCalled();
    expect(steps.slice(0, 3)).toEqual(['node area', 'user area', 'ceiling']);
    expect(text(execute.mock.calls[1]![0])).toContain(
      "pg_advisory_xact_lock(hashtext('da-user'), ",
    );
    const held = text(execute.mock.calls[2]![0]);
    expect(held).toContain('FROM master.data_assignment');
    for (const cd of [1, 2, 3]) expect(held).toContain(String(cd));
  });

  it('refuses a node that is not there, or below level 3', async () => {
    const { service, hierarchy } = scripted();
    await expect(
      service.assign(actor, client, { userId: 9, nodeCd: 4 } as never),
    ).rejects.toThrow('Choose a node of level 1 to 3');
    hierarchy.find.mockResolvedValueOnce({ ...SCHEME, level: 4 });
    await expect(
      service.assign(actor, client, { userId: 9, nodeCd: 3 } as never),
    ).rejects.toThrow('Choose a node of level 1 to 3');
  });

  it('refuses to place a user with more access than the person', async () => {
    const { service, admin, execute } = scripted();
    admin.assertUserWithin.mockRejectedValueOnce(
      new ForbiddenException('This user has more access than you'),
    );
    await expect(
      service.assign(actor, client, { userId: 9, nodeCd: 3 } as never),
    ).rejects.toThrow('more access than you');
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('DataAssignmentsService.end', () => {
  it('checks the area, the ceiling and the last administrator (by the user) before ending', async () => {
    const { service, admin, steps } = scripted(
      [{ nodeCd: 3, userId: 9 }],
      [{ nodeCd: 3, userId: 9 }],
    );
    await service.end(actor, client, 11);
    expect(steps).toEqual(['sql', 'node area', 'ceiling', 'last', 'sql']);
    expect(admin.assertUserWithin).toHaveBeenCalledWith(
      expect.anything(),
      actor,
      9,
    );
    expect(admin.assertNotLastAdministrator).toHaveBeenCalledWith(
      expect.anything(),
      { userId: 9 },
    );
  });
});

describe('DataAssignmentsService.list', () => {
  it('reads one page of the assignments in the area, with the location from the tree', async () => {
    const { service, execute } = scripted([{ id: 1 }], [{ n: 1 }]);
    await expect(
      service.list(actor, client, { ...page, q: 'zone' }),
    ).resolves.toEqual({ rows: [{ id: 1 }], total: 1 });
    const rows = text(execute.mock.calls[0]![0]);
    expect(rows).toMatch(
      /master\.admin_covers_node\([\s\S]{0,200}?da\.node_cd\b/,
    );
    expect(rows).toContain('(SELECT master.admin_is_global())');
    expect(rows).toContain('master.proj_hier');
    expect(rows).toContain('array_to_string(a.path');
    expect(rows).not.toContain('node_under');
  });

  it('narrows to the users at a node, below it or above it, and to nothing for a node not there', async () => {
    const { service, execute } = scripted([], [{ n: 0 }]);
    await service.list(actor, client, { ...page, node: 3 });
    expect(text(execute.mock.calls[0]![0])).toContain(
      'master.node_under(da.node_cd, ',
    );
    expect(text(execute.mock.calls[0]![0])).toMatch(
      /OR master\.node_under\(\S+, da\.node_cd, da\.node_level\)/,
    );
    await expect(
      service.list(actor, client, { ...page, node: 99 }),
    ).resolves.toEqual({ rows: [], total: 0 });
    expect(execute).toHaveBeenCalledTimes(2);
  });
});

describe('DataAssignmentsService.options', () => {
  it('offers the nodes of levels 1 to 3 in the area only', async () => {
    const { service, hierarchy } = scripted([], []);
    await service.options(actor, client);
    expect(hierarchy.nodes).toHaveBeenCalledWith(expect.anything(), 3);
    expect(hierarchy.inArea).toHaveBeenCalled();
  });
});

describe('DataAssignmentsService.csv', () => {
  const read = async (stream: AsyncIterable<unknown>) => {
    let out = '';
    for await (const chunk of stream) out += String(chunk);
    return out;
  };

  it('counts first, records the download, then streams every row with the same node and search', async () => {
    const row = {
      n: 1,
      userName: 'Test User',
      username: 'test',
      roles: [],
      path: ['Prayagraj', 'Zone 1', 'AMBEDKAR'],
      nodeCd: 3,
    };
    const gone = {
      n: 2,
      userName: 'Asha',
      username: 'asha',
      roles: ['Reviewer', 'Surveyor'],
      path: [],
      nodeCd: 77,
    };
    // count, DECLARE, FETCH, FETCH (empty), CLOSE
    const { service, execute, admin } = scripted(
      [{ n: 2 }],
      [],
      [row, gone],
      [],
      [],
    );
    const out = await read(
      await service.csv(actor, client, { ...page, q: 'zone', node: 3 }),
    );
    expect(out.split('\r\n')).toEqual([
      '﻿S.No.,User,Username,Assigned role,Location',
      '1,Test User,test,No role yet,Prayagraj › Zone 1 › AMBEDKAR',
      '2,Asha,asha,"Reviewer, Surveyor","Node 77, no longer in the hierarchy"',
    ]);
    expect(admin.record).toHaveBeenCalledWith(
      expect.anything(),
      actor,
      client,
      'DATA_ASSIGNMENTS_EXPORTED',
      { rows: 2, filters: { node: 3, q: 'zone' } },
    );
    const rows = text(execute.mock.calls[1]![0]);
    expect(rows).toContain('DECLARE csv_rows');
    expect(rows).toContain('master.node_under');
    expect(rows).toContain('strpos(lower(concat_ws');
  });

  it('refuses more than 200,000 rows before reading any', async () => {
    const { service, execute, admin } = scripted([{ n: 200_001 }]);
    await expect(service.csv(actor, client, page)).rejects.toThrow(
      'More than 2,00,000 rows',
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(admin.record).not.toHaveBeenCalled();
  });

  it('gives the header only for a node not in the hierarchy', async () => {
    const { service, execute } = scripted();
    const out = await read(
      await service.csv(actor, client, { ...page, node: 99 }),
    );
    expect(out).toBe('﻿S.No.,User,Username,Assigned role,Location');
    expect(execute).not.toHaveBeenCalled();
  });
});
