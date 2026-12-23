import { t } from '../../../core/i18n';

/** Where the trial map of the basemap form opens: Lucknow. */
export const SAMPLE_PLACE: [number, number] = [80.9462, 26.8467];
const TIMEOUT_MS = 10_000;
/** The deepest zoom a basemap is drawn from; deeper, the map enlarges the last real pictures. */
export const DEEPEST_ZOOM = 22;
/** Deeper than any imagery: what a service sends here is its "no data" picture (Esri's "Map data not yet available"). */
const BEYOND_ZOOM = DEEPEST_ZOOM + 1;

/** What trying an address found: what is wrong ('' when nothing), its deepest real zoom and its tile size. */
export interface TileCheck {
  problem: string;
  maxZoom?: number;
  tileSize?: 256 | 512;
}

type Answer =
  | { kind: 'image'; bytes: Uint8Array; width: number }
  | { kind: 'refused'; detail: string }
  | { kind: 'failed'; timedOut: boolean };

/** The address of the tile at `center` and zoom `z`: {z}/{x}/{y} filled in, the way the map fills them in. */
export function sampleTile(url: string, center: [number, number], z: number): string {
  const n = 2 ** z;
  const [lon, lat] = center;
  const rad = (lat * Math.PI) / 180;
  const x = Math.floor(((lon + 180) / 360) * n);
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return url.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
}

/** One tile, asked for exactly as the map asks (from this page, so the service must allow it). */
async function fetchTile(url: string, center: [number, number], z: number): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch(sampleTile(url, center, z), { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    // A service that refuses a tile without letting this site read the refusal looks the same: nothing came back.
    return { kind: 'failed', timedOut: (error as Error).name === 'TimeoutError' };
  }
  if (!response.ok) return { kind: 'refused', detail: t('error {0}', response.status) };
  const bytes = new Uint8Array(await response.arrayBuffer());
  try {
    const image = await createImageBitmap(new Blob([bytes]));
    const width = image.width;
    image.close();
    return { kind: 'image', bytes, width };
  } catch {
    return { kind: 'refused', detail: response.headers.get('content-type') || t('something else') };
  }
}

const same = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((byte, at) => byte === b[at]);

/**
 * Finds how deep a service really has pictures at `center`: every zoom is asked for at once, and the deepest one that
 * sends a real picture (not the picture it sends where it has none) is its deepest zoom, so the map is sharp down to
 * there and never shows "no data" tiles. That picture also tells the tile size. Problems are in the user's words,
 * naming `what`.
 */
export async function tryTile(
  url: string,
  center: [number, number],
  what: string,
): Promise<TileCheck> {
  const answers = await Promise.all(
    Array.from({ length: BEYOND_ZOOM + 1 }, (_, z) => fetchTile(url, center, z)),
  );
  const beyond = answers[BEYOND_ZOOM]!;
  const noData = beyond.kind === 'image' ? beyond.bytes : null;
  for (let z = DEEPEST_ZOOM; z >= 0; z--) {
    const answer = answers[z]!;
    if (answer.kind === 'image' && !(noData && same(answer.bytes, noData))) {
      return { problem: '', maxZoom: z, tileSize: answer.width >= 512 ? 512 : 256 };
    }
  }
  const refused = answers.find((answer) => answer.kind === 'refused');
  if (refused || noData) {
    return {
      problem: t(
        '{0} sent no map picture for the middle of the trial map at any zoom (it answered {1}). Check the address and any key in it, or move the trial map to where this basemap has pictures and save again.',
        t.any(what),
        refused?.kind === 'refused' ? refused.detail : t('only its "no data" picture'),
      ),
    };
  }
  if (answers.every((answer) => answer.kind === 'failed' && answer.timedOut)) {
    return {
      problem: t(
        '{0} did not answer within 10 seconds. Check the address, or try again later.',
        t.any(what),
      ),
    };
  }
  return {
    problem: t(
      '{0} could not be reached from this page: the address is wrong, the service is down, or it does not let other websites load its tiles. Such a service cannot be shown on the map.',
      t.any(what),
    ),
  };
}
