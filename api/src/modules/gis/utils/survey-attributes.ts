import type { LayerAttribute } from './style.js';

type Value = string | number | boolean;
type Counted = { value: Value; count: number }[];

/** How many plots have `new` as their approved value where the imported file has `old` (null: no value). */
export interface ValueChange {
  key: string;
  new: Value | null;
  old: Value | null;
  n: number;
}

const TOP = 12;
const typeOf = (values: Value[]): LayerAttribute['type'] =>
  values.length > 0 && values.every((v) => typeof v === 'number')
    ? 'number'
    : values.length > 0 && values.every((v) => typeof v === 'boolean')
      ? 'boolean'
      : 'string';

/**
 * An attribute as it is now, worked out from what the import measured and only the plots with approved survey values
 * (never the whole layer): their old values leave the counts and their new values join them. When the import counted every
 * value (`counted`), count, distinct values, range and top are exact; for an attribute with thousands of values the
 * counts follow the most common values and the range only widens.
 */
export function adjustAttribute(
  name: string,
  base: LayerAttribute | undefined,
  counted: Counted | null,
  changes: ValueChange[],
): LayerAttribute {
  const counts = new Map<string, { value: Value; count: number }>();
  for (const { value, count } of counted ?? base?.top ?? [])
    counts.set(JSON.stringify(value), { value, count });
  let count = base?.count ?? 0;
  const added: Value[] = [];
  for (const change of changes) {
    if (change.old !== null) {
      count -= change.n;
      const entry = counts.get(JSON.stringify(change.old));
      if (entry) entry.count -= change.n;
    }
    if (change.new !== null) {
      count += change.n;
      added.push(change.new);
      const entry = counts.get(JSON.stringify(change.new));
      if (entry) entry.count += change.n;
      else
        counts.set(JSON.stringify(change.new), {
          value: change.new,
          count: change.n,
        });
    }
  }
  const values = [...counts.values()].filter((entry) => entry.count > 0);
  const top = values
    .sort(
      (a, b) =>
        b.count - a.count || String(a.value).localeCompare(String(b.value)),
    )
    .slice(0, Math.max(base?.top.length ?? 0, TOP));
  const type = base?.type ?? typeOf(added);
  const attribute: LayerAttribute = {
    name,
    type,
    count,
    distinct: counted ? values.length : (base?.distinct ?? values.length),
    top,
  };
  if (type === 'number') {
    const numbers = (
      counted
        ? values.map((entry) => entry.value)
        : [...added, ...(base?.min !== undefined ? [base.min, base.max!] : [])]
    ).filter((v): v is number => typeof v === 'number');
    if (numbers.length > 0) {
      attribute.min = Math.min(...numbers);
      attribute.max = Math.max(...numbers);
    }
  }
  return attribute;
}
