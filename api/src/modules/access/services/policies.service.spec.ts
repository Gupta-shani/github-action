import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { PoliciesService } from './policies.service.js';

const text = (query: unknown): string =>
  JSON.stringify((query as { queryChunks: unknown[] }).queryChunks);

describe('PoliciesService.options', () => {
  it("offers the users and the places of the person's area only", async () => {
    const execute = vi.fn(async (_query: unknown) => ({ rows: [] }));
    const admin = {
      run: (
        _a: unknown,
        _c: unknown,
        _p: unknown,
        work: (tx: unknown) => unknown,
      ) => work({ execute }),
    };
    const all = [{ cd: 1 }, { cd: 2 }];
    const hierarchy = {
      nodes: vi.fn(async () => all),
      inArea: vi.fn(async () => [all[1]]),
    };
    const options = await new PoliciesService(
      admin as never,
      hierarchy as never,
    ).options({ userId: 1, sessionId: 's' }, {} as never);
    expect(options.nodes).toEqual([{ cd: 2 }]);
    expect(hierarchy.inArea).toHaveBeenCalledWith(expect.anything(), all);
    expect(text(execute.mock.calls[2]![0])).toMatch(
      /master\.admin_covers_user\([\s\S]{0,200}?user_id\b/,
    );
    expect(text(execute.mock.calls[2]![0])).toContain(
      '(SELECT master.admin_is_global())',
    );
  });
});
