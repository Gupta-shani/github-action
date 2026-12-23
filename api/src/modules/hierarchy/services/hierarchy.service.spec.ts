import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { HierarchyService } from './hierarchy.service.js';

const text = (query: unknown): string =>
  JSON.stringify((query as { queryChunks: unknown[] }).queryChunks);

/** A proj_hier row with levels 1..`levels` filled (codes 1, 2, ...) and the given leaf. */
function row(levels: number, leaf: number) {
  const r: Record<string, unknown> = {
    leaf_cd: leaf,
    leaf_value: `N${leaf}`,
    leaf_node_type: null,
    leaf_user_cd: `N${leaf}`,
    module_cd: 'ADMIN',
  };
  for (let n = 1; n <= 7; n++) {
    const on = n <= levels;
    Object.assign(r, {
      [`lvl${n}_cd`]: on ? n : null,
      [`lvl${n}_value`]: on ? `N${n}` : null,
      [`lvl${n}_node_type`]: null,
      [`lvl${n}_user_cd`]: on ? `N${n}` : null,
    });
  }
  return r;
}

function scripted(...answers: object[][]) {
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
    record: vi.fn(async () => undefined),
  };
  const config = { get: () => 1 };
  return {
    service: new HierarchyService(admin as never, config as never),
    admin,
    execute,
  };
}
const actor = { userId: 36, sessionId: 's' };
const client = { requestId: 'r' } as never;

describe('HierarchyService.deactivate', () => {
  it('refuses a node with live GIS files or surveys waiting below it', async () => {
    // lock, locate, subtree, access, data
    const { service, execute, admin } = scripted(
      [],
      [row(3, 3)],
      [{ cd: 3 }],
      [],
      [{ '?column?': 1 }],
    );
    await expect(service.deactivate(actor, client, 3)).rejects.toThrow(
      'GIS files or surveys waiting for review',
    );
    const data = text(execute.mock.calls[4]![0]);
    expect(data).toContain('gis.datasets');
    expect(data).toContain('survey.submissions');
    expect(admin.record).not.toHaveBeenCalled();
  });

  it('looks for access only in the placings (roles have no place)', async () => {
    const { service, execute } = scripted(
      [],
      [row(3, 3)],
      [{ cd: 3 }],
      [{ '?column?': 1 }],
    );
    await expect(service.deactivate(actor, client, 3)).rejects.toThrow(
      'Access is still granted',
    );
    const access = text(execute.mock.calls[3]![0]);
    expect(access).toContain('master.data_assignment');
    expect(access).not.toContain('role_assignments');
  });

  it('deactivates an older leaf below level 7 through the leaf columns (there is no lvl8_cd)', async () => {
    // lock, locate, subtree, access, data, update, parent is a leaf again
    const { service, execute } = scripted(
      [],
      [row(7, 8)],
      [{ cd: 8 }],
      [],
      [],
      [{ id: 1 }],
      [],
    );
    await service.deactivate(actor, client, 8);
    for (const call of execute.mock.calls)
      expect(text(call[0])).not.toContain('lvl8');
    expect(text(execute.mock.calls[5]![0])).toContain('leaf_cd');
  });
});

describe('HierarchyService.top', () => {
  it('lists the authority and the zones the person may see, reading levels 1 and 2 only', async () => {
    const { service, execute } = scripted([row(2, 2)], [{ cd: 1 }, { cd: 2 }]);
    const nodes = await service.top(actor, client);
    expect(nodes.map((node) => [node.cd, node.level])).toEqual([
      [1, 1],
      [2, 2],
    ]);
    expect(text(execute.mock.calls[0]![0])).not.toContain('lvl3_cd');
    // the area and the way down to it: the nodes above a place of the person are shown too
    const area = text(execute.mock.calls[1]![0]);
    expect(area).toContain('master.admin_is_global()');
    expect(area).toContain('master.admin_covers_node');
    expect(area).toContain('master.session_places()');
  });
});

describe('HierarchyService.projects', () => {
  /** Schemes 3, 4 and 5 under zone 2, scheme 9 under zone 8; 4 is outside the person's area. */
  function schemes() {
    const scheme = (zone: number, cd: number, name: string) => ({
      ...row(3, cd),
      lvl2_cd: zone,
      lvl2_value: `Zone ${zone}`,
      lvl3_cd: cd,
      lvl3_value: name,
      lvl3_user_cd: `U${cd}`,
    });
    return scripted(
      [
        scheme(2, 3, 'Ambedkar'),
        scheme(2, 4, 'Nehru'),
        scheme(2, 5, 'Ambika'),
        scheme(8, 9, 'Ambala'),
      ],
      [{ cd: 3 }, { cd: 5 }, { cd: 9 }],
    );
  }

  it('pages the schemes of the area newest first, and counts them all', async () => {
    const { service } = schemes();
    const page = await service.projects(actor, client, {
      q: '',
      limit: 2,
      offset: 0,
    });
    expect([page.rows.map((node) => node.cd), page.total]).toEqual([[9, 5], 3]);
    const next = await schemes().service.projects(actor, client, {
      q: '',
      limit: 2,
      offset: 2,
    });
    expect(next.rows.map((node) => node.cd)).toEqual([3]);
  });

  it('keeps the schemes of one zone whose names or user code hold the words, in any case', async () => {
    const { service, execute } = schemes();
    const page = await service.projects(actor, client, {
      q: 'AMB',
      limit: 25,
      offset: 0,
      zoneCd: 2,
    });
    expect([page.rows.map((node) => node.cd), page.total]).toEqual([[5, 3], 2]);
    // only the wanted schemes are checked against the area
    expect(text(execute.mock.calls[1]![0])).toContain('3,5');
    const byCode = await schemes().service.projects(actor, client, {
      q: 'u9',
      limit: 25,
      offset: 0,
    });
    expect(byCode.rows.map((node) => node.cd)).toEqual([9]);
  });
});

describe('HierarchyService.nodes', () => {
  it('reads only the columns of the levels asked for, each path once', async () => {
    const { service, execute } = scripted([row(2, 2), row(3, 3)]);
    const nodes = await service.nodes({ execute } as never, 3);
    expect(nodes.map((node) => [node.cd, node.level, node.parentCd])).toEqual([
      [1, 1, null],
      [2, 2, 1],
      [3, 3, 2],
    ]);
    const query = text(execute.mock.calls[0]![0]);
    expect(query).toContain('SELECT DISTINCT');
    expect(query).toContain('lvl3_cd');
    expect(query).not.toContain('lvl4_cd');
    expect(query).not.toContain('SELECT *');
  });

  it('places an older leaf that is not on the path at the level below it', async () => {
    const leaf = { ...row(2, 9) };
    const { service } = scripted([leaf]);
    const nodes = await service.nodes(
      { execute: async () => ({ rows: [leaf] }) } as never,
      3,
    );
    expect(nodes.find((node) => node.cd === 9)).toMatchObject({
      level: 3,
      parentCd: 2,
    });
    void service;
  });
});

describe('HierarchyService.inArea', () => {
  it('keeps the nodes the database says are in the area, without the nodes above it', async () => {
    const { service, execute } = scripted([{ cd: 2 }]);
    const nodes = [1, 2].map((cd) => ({
      cd,
      level: cd,
      name: `N${cd}`,
      nodeType: null,
      userCd: null,
      parentCd: null,
      path: [],
    }));
    expect(await service.inArea({ execute } as never, nodes)).toEqual([
      nodes[1],
    ]);
    expect(text(execute.mock.calls[0]![0])).not.toContain('session_places');
  });
});

describe('HierarchyService.list', () => {
  it('says a parent outside the area is not found', async () => {
    // locate, visible
    const { service } = scripted([row(2, 2)], [{ ok: false }]);
    await expect(service.list(actor, client, 2)).rejects.toThrow(
      'Node not found',
    );
  });

  it('lists only the children the person may see', async () => {
    // locate, visible, children
    const { service, execute } = scripted(
      [row(2, 2)],
      [{ ok: true }],
      [{ cd: 3, name: 'N3' }],
    );
    await expect(service.list(actor, client, 2)).resolves.toMatchObject({
      nodes: [{ cd: 3 }],
      level: 2,
    });
    expect(text(execute.mock.calls[2]![0])).toContain(
      'master.admin_covers_node',
    );
  });
});
