import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { SurveyReportsService } from './survey-reports.service.js';

// Layer 12 hides its plot numbers from the caller; no file is hidden.
vi.mock('../visible-layers.js', async (original) => ({
  ...(await original<typeof import('../visible-layers.js')>()),
  surveyMasks: vi.fn(async () => ({
    denied: [],
    masked: [12],
    noNumber: [12],
    hidden: new Map([[12, ['Plot_No']]]),
  })),
}));

const text = (query: unknown): string =>
  JSON.stringify((query as { queryChunks: unknown[] }).queryChunks);

/** The service over a transaction whose queries answer `answers` in turn. */
function scripted(...answers: object[][]) {
  const execute = vi.fn(async (_query: unknown) => ({
    rows: answers.shift() ?? [],
  }));
  const run = (_a: unknown, _c: unknown, ...rest: unknown[]) =>
    (rest.at(-1) as (tx: unknown) => unknown)({ execute });
  const access = { tx: run, forAdmin: run, env: () => '{}' };
  return { service: new SurveyReportsService(access as never), execute };
}
const actor = { userId: 36, sessionId: 's' } as never;
const client = { requestId: 'r' } as never;
const list = { page: 2, pageSize: 25 };

describe('SurveyReportsService: the words of the search box', () => {
  it('finds plot changes that few surveys hold by survey number, plot number, file or surveyor, each through its index', async () => {
    // the surveys that hold the words (fewer than 50,000: all of them), the page, the count
    const { service, execute } = scripted(
      [{ id: 7 }, { id: 9 }, { id: 7 }],
      [{ submissionId: 1 }],
      [{ n: 31 }],
    );
    const page = await service.plotChanges(actor, client, {
      ...list,
      q: '455',
    } as never);
    expect(page).toEqual({
      rows: [{ submissionId: 1 }],
      total: 31,
      page: 2,
      pageSize: 25,
    });
    const found = text(execute.mock.calls[0]![0]);
    expect(found).toMatch(/s\.plot_no[\s\S]{0,120}? ILIKE /);
    for (const part of [
      'UNION ALL',
      's.submission_id = ',
      'fd.name ILIKE',
      'su.full_name ILIKE',
      '%455%',
    ]) {
      expect(found).toContain(part);
    }
    expect(found).not.toContain('OR d.name ILIKE');
    // the page and the count take the surveys found, each once
    const rows = text(execute.mock.calls[1]![0]);
    expect(rows).toMatch(/s\.submission_id[\s\S]{0,120}? = ANY\(/);
    expect(rows).toContain('{7,9}');
    expect(rows).toContain(' OFFSET ');
    expect(text(execute.mock.calls[2]![0])).toContain('{7,9}');
  });

  it('matches short words exactly: a plot or survey number, or a name, not inside the changes', async () => {
    const { service, execute } = scripted([{ id: 3 }], [], [{ n: 1 }]);
    await service.changes(actor, client, { ...list, q: '45' } as never);
    const found = text(execute.mock.calls[0]![0]);
    expect(found).toContain('lower(');
    expect(found).not.toMatch(/s\.plot_no[\s\S]{0,120}? ILIKE /);
    expect(found).not.toContain('s.changed_labels ILIKE');
    expect(found).toContain('su.full_name ILIKE');
  });

  it('checks words that many surveys hold on the way down the surveys', async () => {
    const many = Array.from({ length: 50_000 }, (_, i) => ({ id: i + 1 }));
    const { service, execute } = scripted(many, [], [{ n: 10001 }]);
    await service.plotChanges(actor, client, { ...list, q: 'talib' } as never);
    const rows = text(execute.mock.calls[1]![0]);
    expect(rows).not.toContain(' = ANY(');
    expect(rows).toContain('s.user_id IN (SELECT su.user_id');
  });

  it('never finds a plot by a number hidden from the caller', async () => {
    const { service, execute } = scripted([], [], [{ n: 0 }]);
    await service.plotChanges(actor, client, { ...list, q: '45' } as never);
    const found = text(execute.mock.calls[0]![0]);
    expect(found).toContain('s.layer_id <> ALL(');
    // nothing found: nothing shown
    expect(text(execute.mock.calls[1]![0])).toContain('FALSE');
    const rows = found;
    expect(rows).toContain('{12}');
  });

  it('takes the wildcards of the words literally', async () => {
    const { service, execute } = scripted([], [], [{ n: 0 }]);
    await service.plotChanges(actor, client, { ...list, q: '5%_' } as never);
    expect(text(execute.mock.calls[0]![0])).toContain('%5\\\\%\\\\_%');
  });

  it('finds the Shape row of a survey with a new shape, whether few or many surveys have one', async () => {
    // few: found with the other parts
    const few = scripted([{ id: 35 }], [], [{ n: 1 }]);
    await few.service.changes(actor, client, { ...list, q: 'shap' } as never);
    expect(text(few.execute.mock.calls[0]![0])).toContain(
      's.new_geometry IS NOT NULL',
    );
    // many: checked on each survey
    const many = scripted(
      Array.from({ length: 50_000 }, (_, i) => ({ id: i + 1 })),
      [],
      [{ n: 0 }],
    );
    await many.service.changes(actor, client, { ...list, q: 'shap' } as never);
    expect(text(many.execute.mock.calls[1]![0])).toContain(
      's.new_geometry IS NOT NULL',
    );
  });

  it('finds changes by the field label too, and asks for nothing extra without words', async () => {
    const searched = scripted([{ id: 4 }], [], [{ n: 0 }]);
    await searched.service.changes(actor, client, {
      ...list,
      q: 'owner',
    } as never);
    expect(text(searched.execute.mock.calls[0]![0])).toContain(
      's.changed_labels ILIKE',
    );
    // the label of each change is still checked
    expect(text(searched.execute.mock.calls[1]![0])).toContain(
      "c.value ->> 'label'",
    );
    const plain = scripted([], [{ n: 0 }]);
    await plain.service.changes(actor, client, { ...list } as never);
    expect(plain.execute).toHaveBeenCalledTimes(2);
    expect(text(plain.execute.mock.calls[0]![0])).not.toContain('ILIKE');
  });

  it('finds the log rows that few hold through their indexes first, by event, reason, person or survey number', async () => {
    // the rows found (fewer than 2,000: all of them), then the page and the count
    const { service, execute } = scripted(
      [{ id: 5 }, { id: 8 }],
      [],
      [{ n: 2 }],
    );
    await service.log(actor, client, { ...list, q: 'sign' } as never);
    const found = text(execute.mock.calls[0]![0]);
    for (const part of [
      'UNION ALL',
      'l.event ILIKE',
      'l.reason ILIKE',
      'JOIN auth.users lu ON lu.user_id = l.user_id',
      '%sign%',
    ]) {
      expect(found).toContain(part);
    }
    // no survey number in the words: not looked for
    expect(found).not.toContain('l.submission_id = ');
    expect(text(execute.mock.calls[1]![0])).toMatch(
      /l\.log_id[\s\S]{0,120}? = ANY\(/,
    );
    expect(text(execute.mock.calls[2]![0])).toContain('{5,8}');
    const numbered = scripted([], [], [{ n: 0 }]);
    await numbered.service.log(actor, client, { ...list, q: '#42' } as never);
    expect(text(numbered.execute.mock.calls[0]![0])).toContain(
      'l.submission_id = ',
    );
  });

  it('checks words that many log rows hold on the way down the log, without collecting them first', async () => {
    const { service, execute } = scripted(
      Array.from({ length: 2000 }, (_, i) => ({ id: i + 1 })),
      [],
      [{ n: 10001 }],
    );
    await service.log(actor, client, { ...list, q: 'talib' } as never);
    const page = text(execute.mock.calls[1]![0]);
    expect(page).not.toContain(' = ANY(');
    expect(page).toContain('lu.full_name ILIKE');
    expect(page).toContain('%talib%');
  });
});

describe('SurveyReportsService.activity', () => {
  const day = { userId: 38, surveyor: 'Talib', day: '2026-11-19', sent: 4 };

  it('pages the surveyor-days, takes the count from the rows and keeps it out of them', async () => {
    const { service, execute } = scripted([{ ...day, total: 60 }]);
    const page = await service.activity(
      actor,
      client,
      '2026-11-01T00:00:00Z',
      '2026-11-08T00:00:00Z',
      { q: 'tal', ...list },
    );
    expect(page).toEqual({ rows: [day], total: 60, page: 2, pageSize: 25 });
    const query = text(execute.mock.calls[0]![0]);
    expect(query).toContain('u.full_name ILIKE');
    expect(query).toContain('%tal%');
    expect(query).toContain('count(*) OVER ()');
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('counts on its own for a page asked past the end, and answers none for an empty first page', async () => {
    const past = scripted([], [{ n: 3 }]);
    expect(
      (
        await past.service.activity(actor, client, 'a', 'b', {
          ...list,
          page: 9,
        })
      ).total,
    ).toBe(3);
    expect(text(past.execute.mock.calls[1]![0])).toContain('count(DISTINCT');
    const empty = scripted([]);
    expect(
      (
        await empty.service.activity(actor, client, 'a', 'b', {
          page: 1,
          pageSize: 25,
        })
      ).total,
    ).toBe(0);
    expect(empty.execute).toHaveBeenCalledTimes(1);
  });
});
