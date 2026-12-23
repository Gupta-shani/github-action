/** How the value of an attribute is written. The database compares typed values: the text "false" is not false. */
export type AttributeType = 'text' | 'number' | 'boolean' | 'any';

/** One line of the rule: an attribute compared with a value, or with another attribute. */
export interface RuleCondition {
  attr: string;
  op: string;
  kind: 'value' | 'ref';
  value: string;
  ref: string;
}

/** The rule as the screen edits it: conditions of which all, or any, must hold. */
export interface Rule {
  mode: 'all' | 'any';
  conditions: RuleCondition[];
}

export const OPERATORS: readonly (readonly [string, string])[] = [
  ['eq', 'is'],
  ['ne', 'is not'],
  ['in', 'is one of'],
  ['nin', 'is none of'],
  ['gt', 'is more than'],
  ['gte', 'is at least'],
  ['lt', 'is less than'],
  ['lte', 'is at most'],
  ['contains', 'contains'],
  ['within_scope', 'is inside the place'],
];

const NAMES: Record<string, string> = {
  'subject.user_id': 'User: id',
  'subject.designation': 'User: designation',
  'subject.status': 'User: status',
  'subject.role_code': 'User: role code',
  'node.module_cd': 'Place: module',
  'node.node_type': 'Place: node type',
  'node.fin_year': 'Place: financial year',
  'node.status': 'Place: status',
  'env.hour_of_day': 'Request: hour of day (0-23)',
  'env.trusted_network': 'Request: from the office network',
};

/** The words for an attribute. The record's own columns have no fixed list, so they are named after the column. */
export const attributeName = (key: string): string =>
  NAMES[key] ?? (key.startsWith('resource.') ? `Record: ${key.slice(9)}` : key);

/** Record columns that hold numbers (a user id). Any other column is compared as text, even when the value is digits. */
const NUMERIC_COLUMNS = new Set(['created_by']);

/** How a value for a column of the record is written. */
export const columnType = (column: string): AttributeType =>
  NUMERIC_COLUMNS.has(column) ? 'number' : 'text';

const isList = (op: string) => op === 'in' || op === 'nin';
const isLeaf = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && 'attr' in value && 'op' in value;

function leaf(condition: Record<string, unknown>): RuleCondition {
  const { attr, op, value, ref } = condition;
  return {
    attr: String(attr),
    op: String(op),
    kind: typeof ref === 'string' ? 'ref' : 'value',
    value: Array.isArray(value) ? value.join(', ') : value === undefined ? '' : String(value),
    ref: typeof ref === 'string' ? ref : '',
  };
}

/** A stored condition as the screen can edit it, or null when it is nested deeper than the screen shows. */
export function toRule(condition: unknown): Rule | null {
  if (isLeaf(condition)) {
    return { mode: 'all', conditions: [leaf(condition)] };
  }
  const group = condition as { all?: unknown; any?: unknown } | null;
  const mode = Array.isArray(group?.all) ? 'all' : Array.isArray(group?.any) ? 'any' : null;
  if (!mode || !group) {
    return null;
  }
  const children = group[mode] as unknown[];
  return children.every(isLeaf) ? { mode, conditions: children.map(leaf) } : null;
}

function typed(text: string, type: AttributeType): unknown {
  const value = text.trim();
  if (type === 'boolean') {
    return value === 'true';
  }
  const numeric = value !== '' && Number.isFinite(Number(value));
  if (type === 'number') {
    return numeric ? Number(value) : undefined;
  }
  if (type === 'any') {
    return numeric ? Number(value) : value === 'true' ? true : value === 'false' ? false : value;
  }
  return value;
}

/** The rule as the database stores it, or what is wrong with it. */
export function toCondition(
  rule: Rule,
  typeOf: (attr: string) => AttributeType,
): { condition: Record<string, unknown> } | { error: string; attr?: string } {
  if (rule.conditions.length === 0) {
    return { error: 'Add at least one condition.' };
  }
  const leaves: Record<string, unknown>[] = [];
  for (const { attr, op, kind, value, ref } of rule.conditions) {
    if (kind === 'ref') {
      if (!ref) {
        return { error: 'Choose the other attribute.' };
      }
      leaves.push({ attr, op, ref });
      continue;
    }
    const type = typeOf(attr);
    if (type !== 'boolean' && !value.trim()) {
      return { error: 'Every condition needs a value.' };
    }
    const values = isList(op) ? value.split(',').filter((item) => item.trim()) : [value];
    const items = values.map((item) => typed(item, type));
    if (items.includes(undefined)) {
      return { error: '{0} needs a number.', attr };
    }
    leaves.push({ attr, op, value: isList(op) ? items : items[0] });
  }
  return { condition: leaves.length === 1 ? leaves[0]! : { [rule.mode]: leaves } };
}
