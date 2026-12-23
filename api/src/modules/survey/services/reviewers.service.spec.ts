import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import type { ReviewerBulkDto } from '../dto/survey.dto.js';
import { ReviewModeService } from './review-mode.service.js';
import { ReviewersService } from './reviewers.service.js';

/** A database that answers each statement in turn with the rows given; the statements themselves are counted. */
function scripted(...answers: object[][]) {
  const execute = vi.fn(async () => ({ rows: answers.shift() ?? [] }));
  const access = {
    tx: (_actor: unknown, _client: unknown, run: (tx: unknown) => unknown) =>
      run({ execute }),
    decideAt: vi.fn(async () => ({ allowed: true })),
    refusalMessage: vi.fn(async () => 'No'),
    env: () => '{}',
  };
  return { execute, access };
}
const actor = { userId: 36, sessionId: 's' } as never;
const client = { requestId: 'r' } as never;

describe('ReviewersService.remove', () => {
  const run = (...answers: object[][]) => {
    const { execute, access } = scripted(...answers);
    return {
      execute,
      remove: () =>
        new ReviewersService(access as never).remove(
          actor,
          client,
          7,
          40,
          'left the office',
        ),
    };
  };
  const head = [{ schemeName: 'AMBEDKAR' }];

  const last = {
    name: 'Meera',
    reviews: true,
    others: 0,
    on: true,
    waiting: 0,
  };

  it('refuses to remove the last reviewer who can review while surveys wait, and says what to do', async () => {
    const { remove, execute } = run(head, [], [{ ...last, waiting: 3 }]);
    await expect(remove()).rejects.toThrow(
      '3 surveys are pending for review in this scheme. Please review them first, then remove the reviewer.',
    );
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it('says it in the singular for one survey', async () => {
    const { remove } = run(head, [], [{ ...last, waiting: 1 }]);
    await expect(remove()).rejects.toThrow(
      '1 survey is pending for review in this scheme. Please review it first',
    );
  });

  it('refuses to remove the last reviewer who can review while reviewer mode is on, even with nothing waiting', async () => {
    const { remove } = run(head, [], [last]);
    await expect(remove()).rejects.toThrow(
      'only reviewer who can review surveys of this scheme, and reviewer mode is on',
    );
  });

  it('counts only reviewers who can still review: one who cannot is no reason to keep the last one', async () => {
    const { execute, remove } = run(head, [], [last]);
    await expect(remove()).rejects.toThrow();
    expect(JSON.stringify(execute.mock.calls[2])).toContain(
      'survey.can_review_at(x.user_id, x.scheme_cd)',
    );
  });

  it('removes a reviewer while surveys wait when another who can review stays', async () => {
    const { remove, execute } = run(
      head,
      [],
      [{ ...last, others: 1, waiting: 3 }],
    );
    await expect(remove()).resolves.toEqual({ schemeCd: 7, userId: 40 });
    // the scheme, the lock, the counts, the delete and the log row
    expect(execute).toHaveBeenCalledTimes(5);
  });

  it('removes a listed person who can no longer review, whatever the mode', async () => {
    const { remove } = run(head, [], [{ ...last, reviews: false, waiting: 2 }]);
    await expect(remove()).resolves.toEqual({ schemeCd: 7, userId: 40 });
  });

  it('removes the last reviewer when reviewer mode is off and nothing waits', async () => {
    const { remove } = run(head, [], [{ ...last, on: false }]);
    await expect(remove()).resolves.toEqual({ schemeCd: 7, userId: 40 });
  });

  it('says so when the person is not a reviewer of the scheme', async () => {
    const { remove } = run(head, [], []);
    await expect(remove()).rejects.toThrow('not a reviewer of the scheme');
  });
});

describe('ReviewersService.add', () => {
  const add = (...answers: object[][]) => {
    const { access } = scripted(...answers);
    return new ReviewersService(access as never).add(actor, client, 7, {
      userId: 40,
      reason: 'new reviewer',
    });
  };

  it('lists only a person who can review at the scheme', async () => {
    await expect(
      add([{ schemeName: 'S' }], [], [{ name: 'Ravi', ok: false }]),
    ).rejects.toThrow('cannot review at this scheme');
  });

  it('refuses a person who is already listed', async () => {
    await expect(
      add([{ schemeName: 'S' }], [], [{ name: 'Ravi', ok: true }], []),
    ).rejects.toThrow('already a reviewer');
  });

  it('lists the person and writes the log row', async () => {
    await expect(
      add(
        [{ schemeName: 'S' }],
        [],
        [{ name: 'Ravi', ok: true }],
        [{ user_id: 40 }],
      ),
    ).resolves.toEqual({ schemeCd: 7, userId: 40 });
  });
});

describe('ReviewersService.people', () => {
  it("asks the database for people whose places meet the caller's, limited there (survey.reviewer_people)", async () => {
    const { access, execute } = scripted([
      { userId: 40, fullName: 'Ravi', designation: null },
    ]);
    await expect(
      new ReviewersService(access as never).people(actor, client, 'ra'),
    ).resolves.toHaveLength(1);
    const text = JSON.stringify(execute.mock.calls[0]);
    expect(text).toContain('survey.reviewer_people(');
    expect(text).not.toContain('places_in_force');
  });
});

describe('ReviewersService bulk', () => {
  const dto = (extra: Partial<ReviewerBulkDto>) =>
    ({ userId: 40, reason: 'zone 14', ...extra }) as ReviewerBulkDto;

  it('wants the schemes or the filters, not both and not neither', async () => {
    const { access } = scripted();
    const service = new ReviewersService(access as never);
    await expect(service.preview(actor, client, dto({}))).rejects.toThrow(
      'not both',
    );
    await expect(
      service.preview(
        actor,
        client,
        dto({ schemeCds: [1], filter: { page: 1, pageSize: 25 } }),
      ),
    ).rejects.toThrow('not both');
  });

  it('counts what the change would do, saving nothing', async () => {
    const { access, execute } = scripted(
      [{ name: 'Ravi' }],
      [{ total: 10, already: 2, noAccess: 1, add: 7 }],
    );
    const counts = await new ReviewersService(access as never).preview(
      actor,
      client,
      dto({ schemeCds: [1, 2] }),
    );
    expect(counts).toEqual({ total: 10, already: 2, noAccess: 1, add: 7 });
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('asks who can review all the schemes in one set-based call, not one call per scheme', async () => {
    const { access, execute } = scripted(
      [{ name: 'Ravi' }],
      [{ total: 2, already: 0, noAccess: 0, add: 2 }],
    );
    await new ReviewersService(access as never).preview(
      actor,
      client,
      dto({ schemeCds: [1, 2] }),
    );
    const text = JSON.stringify(execute.mock.calls[1]);
    expect(text).toContain('survey.can_review_schemes(');
    expect(text).not.toContain('survey.can_review_at(');
  });

  it('writes ONE log row for the whole change, not one per scheme', async () => {
    const { access, execute } = scripted(
      [{ name: 'Ravi' }],
      [{ total: 800, already: 0, noAccess: 0, add: 800 }],
    );
    await new ReviewersService(access as never).assign(
      actor,
      client,
      dto({ schemeCds: [1] }),
    );
    // the person, the counts, the insert, and a single log row
    expect(execute).toHaveBeenCalledTimes(4);
  });

  it('writes no log row when nothing changed', async () => {
    const { access, execute } = scripted(
      [{ name: 'Ravi' }],
      [{ total: 5, already: 5, noAccess: 0, add: 0 }],
    );
    await new ReviewersService(access as never).assign(
      actor,
      client,
      dto({ schemeCds: [1] }),
    );
    expect(execute).toHaveBeenCalledTimes(2);
  });
});

describe('ReviewModeService.set', () => {
  const set = (on: boolean, ...answers: object[][]) => {
    const { access, execute } = scripted(...answers);
    return {
      execute,
      set: () =>
        new ReviewModeService(access as never).set(actor, client, 7, {
          on,
          reason: 'why',
        }),
    };
  };
  const scheme = [{ name: 'AMBEDKAR' }];

  it('will not turn review on for a scheme with nobody listed', async () => {
    const { set: run } = set(true, scheme, [], [{ on: false }], []);
    await expect(run()).rejects.toThrow(
      'Please assign a reviewer first on this scheme, then turn on reviewer mode.',
    );
  });

  it('turns review on once a reviewer is listed', async () => {
    const { set: run } = set(
      true,
      scheme,
      [],
      [{ on: false }],
      [{ '?column?': 1 }],
    );
    await expect(run()).resolves.toEqual({ schemeCd: 7, on: true });
  });

  it('will not turn review off while surveys wait, and says what to do', async () => {
    const { set: run } = set(false, scheme, [], [{ on: true }], [{ n: 2 }]);
    await expect(run()).rejects.toThrow(
      '2 surveys are pending for review in this scheme. Please review them first, then turn off reviewer mode.',
    );
  });

  it('turns review off when nothing waits', async () => {
    const { set: run } = set(false, scheme, [], [{ on: true }], [{ n: 0 }]);
    await expect(run()).resolves.toEqual({ schemeCd: 7, on: false });
  });

  it('does nothing when the mode is already what was asked', async () => {
    const { set: run, execute } = set(true, scheme, [], [{ on: true }]);
    await expect(run()).resolves.toEqual({ schemeCd: 7, on: true });
    expect(execute).toHaveBeenCalledTimes(3);
  });
});
