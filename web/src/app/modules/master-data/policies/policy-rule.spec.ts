import { type Rule, attributeName, columnType, toCondition, toRule } from './policy-rule';

const condition = (values: Partial<Rule['conditions'][number]>): Rule['conditions'][number] => ({
  attr: 'env.hour_of_day',
  op: 'lt',
  kind: 'value',
  value: '6',
  ref: '',
  ...values,
});
const typeOf = (attr: string) =>
  attr === 'env.hour_of_day' || attr === 'subject.user_id'
    ? 'number'
    : attr === 'env.trusted_network'
      ? 'boolean'
      : attr.startsWith('resource.')
        ? 'any'
        : 'text';

describe('policy rule', () => {
  it('names the known attributes and the columns of the record', () => {
    expect(attributeName('env.trusted_network')).toBe('Request: from the office network');
    expect(attributeName('resource.created_by')).toBe('Record: created_by');
    expect(attributeName('other.thing')).toBe('other.thing');
  });

  it('writes typed values: a number, yes or no, text', () => {
    const rule: Rule = {
      mode: 'any',
      conditions: [
        condition({}),
        condition({ attr: 'env.trusted_network', op: 'eq', value: 'false' }),
        condition({ attr: 'node.status', op: 'eq', value: ' OPEN ' }),
      ],
    };
    expect(toCondition(rule, typeOf)).toEqual({
      condition: {
        any: [
          { attr: 'env.hour_of_day', op: 'lt', value: 6 },
          { attr: 'env.trusted_network', op: 'eq', value: false },
          { attr: 'node.status', op: 'eq', value: 'OPEN' },
        ],
      },
    });
  });

  it('writes one condition without a group, a list for "is one of", and a comparison of two attributes', () => {
    expect(
      toCondition({ mode: 'all', conditions: [condition({ op: 'in', value: '1, 2,3' })] }, typeOf),
    ).toEqual({ condition: { attr: 'env.hour_of_day', op: 'in', value: [1, 2, 3] } });
    expect(
      toCondition(
        {
          mode: 'all',
          conditions: [
            condition({
              attr: 'resource.created_by',
              op: 'eq',
              kind: 'ref',
              ref: 'subject.user_id',
            }),
          ],
        },
        typeOf,
      ),
    ).toEqual({ condition: { attr: 'resource.created_by', op: 'eq', ref: 'subject.user_id' } });
  });

  it('writes digits for a text column of the record as text, and only known number columns as numbers', () => {
    expect([columnType('created_by'), columnType('status'), columnType('plot_no')]).toEqual([
      'number',
      'text',
      'text',
    ]);
    const one = (attr: string, value: string) =>
      toCondition({ mode: 'all', conditions: [condition({ attr, op: 'eq', value })] }, (key) =>
        columnType(key.slice(9)),
      );
    expect(one('resource.plot_no', '12')).toEqual({
      condition: { attr: 'resource.plot_no', op: 'eq', value: '12' },
    });
    expect(one('resource.created_by', '12')).toEqual({
      condition: { attr: 'resource.created_by', op: 'eq', value: 12 },
    });
  });

  it('guesses the type of an attribute of unknown type from what was typed', () => {
    const one = (value: string) =>
      toCondition(
        { mode: 'all', conditions: [condition({ attr: 'resource.x', op: 'eq', value })] },
        typeOf,
      );
    expect(one('RESTRICTED')).toEqual({
      condition: { attr: 'resource.x', op: 'eq', value: 'RESTRICTED' },
    });
    expect(one('12')).toEqual({ condition: { attr: 'resource.x', op: 'eq', value: 12 } });
    expect(one('true')).toEqual({ condition: { attr: 'resource.x', op: 'eq', value: true } });
  });

  it('says what is wrong instead of writing a rule that can never match', () => {
    expect(toCondition({ mode: 'all', conditions: [] }, typeOf)).toEqual({
      error: 'Add at least one condition.',
    });
    expect(toCondition({ mode: 'all', conditions: [condition({ value: 'six' })] }, typeOf)).toEqual(
      {
        error: '{0} needs a number.',
        attr: 'env.hour_of_day',
      },
    );
    expect(toCondition({ mode: 'all', conditions: [condition({ value: ' ' })] }, typeOf)).toEqual({
      error: 'Every condition needs a value.',
    });
    expect(
      toCondition({ mode: 'all', conditions: [condition({ kind: 'ref', ref: '' })] }, typeOf),
    ).toEqual({ error: 'Choose the other attribute.' });
  });

  it('reads stored rules back, and gives up on deeper nesting', () => {
    expect(toRule({ attr: 'env.trusted_network', op: 'eq', value: false })).toEqual({
      mode: 'all',
      conditions: [condition({ attr: 'env.trusted_network', op: 'eq', value: 'false' })],
    });
    expect(
      toRule({
        any: [
          { attr: 'env.hour_of_day', op: 'in', value: [1, 2] },
          { attr: 'resource.created_by', op: 'eq', ref: 'subject.user_id' },
        ],
      }),
    ).toEqual({
      mode: 'any',
      conditions: [
        condition({ op: 'in', value: '1, 2' }),
        condition({
          attr: 'resource.created_by',
          op: 'eq',
          kind: 'ref',
          value: '',
          ref: 'subject.user_id',
        }),
      ],
    });
    expect(toRule({ all: [{ not: { attr: 'node.status', op: 'eq', value: 'OPEN' } }] })).toBeNull();
    expect(toRule({ not: { attr: 'node.status', op: 'eq', value: 'OPEN' } })).toBeNull();
  });
});
