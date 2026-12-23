import type { LayerAttribute } from './style.js';

export type Scalar = string | number | boolean;

const MAX_ATTRIBUTES = 200;
const TOP_VALUES = 12;
/** Distinct values of one attribute that are counted exactly; beyond this the number of distinct values is an estimate. */
const DISTINCT_CAP = 20_000;
/** An attribute with at most this many different values has all of them stored with their counts. */
const CATEGORY_VALUES = 250;

interface Entry {
  count: number;
  numbers: boolean;
  booleans: boolean;
  min: number;
  max: number;
  values: Map<string, { value: Scalar; count: number }>;
  uncounted: number;
}

/** What one reader gathered, in a form that can cross from a worker thread to the main thread. */
export type CollectedAttributes = [
  string,
  Omit<Entry, 'values'> & { values: [string, Scalar, number][] },
][];

/**
 * What the styling screen needs to know about each attribute of a layer (type, range, number of distinct values, most
 * common values), gathered while the features stream past, so the database never has to read them again for it.
 */
export class AttributeCollector {
  private readonly keys = new Map<string, Entry>();

  add(properties: Record<string, Scalar>): void {
    for (const key in properties) {
      const value = properties[key]!;
      let entry = this.keys.get(key);
      if (!entry) {
        entry = {
          count: 0,
          numbers: true,
          booleans: true,
          min: Infinity,
          max: -Infinity,
          values: new Map(),
          uncounted: 0,
        };
        this.keys.set(key, entry);
      }
      entry.count += 1;
      if (typeof value === 'number') {
        entry.booleans = false;
        if (value < entry.min) entry.min = value;
        if (value > entry.max) entry.max = value;
      } else {
        entry.numbers = false;
        if (typeof value !== 'boolean') entry.booleans = false;
      }
      this.count(entry, `${typeof value}:${String(value)}`, value, 1);
    }
  }

  export(): CollectedAttributes {
    return [...this.keys].map(([key, { values, ...rest }]) => [
      key,
      {
        ...rest,
        values: [...values].map(([id, { value, count }]) => [id, value, count]),
      },
    ]);
  }

  /** Adds what another reader of the same layer gathered. */
  absorb(collected: CollectedAttributes): void {
    for (const [key, other] of collected) {
      let entry = this.keys.get(key);
      if (!entry) {
        entry = {
          count: 0,
          numbers: true,
          booleans: true,
          min: Infinity,
          max: -Infinity,
          values: new Map(),
          uncounted: 0,
        };
        this.keys.set(key, entry);
      }
      entry.count += other.count;
      entry.numbers &&= other.numbers;
      entry.booleans &&= other.booleans;
      entry.min = Math.min(entry.min, other.min);
      entry.max = Math.max(entry.max, other.max);
      entry.uncounted += other.uncounted;
      for (const [id, value, count] of other.values)
        this.count(entry, id, value, count);
    }
  }

  result(order: string[], warnings: string[]): LayerAttribute[] {
    const position = new Map(order.map((name, index) => [name, index]));
    const names = [...this.keys.keys()].sort(
      (a, b) =>
        (position.get(a) ?? order.length) - (position.get(b) ?? order.length) ||
        a.localeCompare(b),
    );
    if (names.length > MAX_ATTRIBUTES) {
      warnings.push(
        `The layer has ${names.length} attributes. The first ${MAX_ATTRIBUTES} can be used for styling and filtering`,
      );
    }
    return names.slice(0, MAX_ATTRIBUTES).map((name) => {
      const entry = this.keys.get(name)!;
      const top = [...entry.values.values()]
        .sort((a, b) => b.count - a.count)
        .slice(0, TOP_VALUES);
      return {
        name,
        type: entry.numbers ? 'number' : entry.booleans ? 'boolean' : 'string',
        count: entry.count,
        // Past the cap, every value that was not counted is taken as a new one: exact for identifiers, an upper bound otherwise.
        distinct: entry.values.size + entry.uncounted,
        ...(entry.numbers && entry.min <= entry.max
          ? { min: entry.min, max: entry.max }
          : {}),
        top,
      };
    });
  }

  /** Every value with its count, for the attributes that have few enough different values to make categories from. */
  values(): Record<string, { value: Scalar; count: number }[]> {
    const out: Record<string, { value: Scalar; count: number }[]> = {};
    for (const [name, entry] of this.keys) {
      if (entry.uncounted === 0 && entry.values.size <= CATEGORY_VALUES) {
        out[name] = [...entry.values.values()].sort(
          (a, b) => b.count - a.count,
        );
      }
    }
    return out;
  }

  private count(entry: Entry, id: string, value: Scalar, times: number): void {
    const seen = entry.values.get(id);
    if (seen) {
      seen.count += times;
    } else if (entry.values.size < DISTINCT_CAP) {
      entry.values.set(id, { value, count: times });
    } else {
      entry.uncounted += times;
    }
  }
}
