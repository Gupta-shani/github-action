import { afterEach, vi } from 'vitest';
import { SAMPLE_PLACE, sampleTile, tryTile } from './tile-check';

const URL_ = 'https://t.example/{z}/{x}/{y}.png';

/** What the fake service answers for zoom z: a picture (its bytes as text), an error status, or a failed request. */
type Reply = string | number | 'failed' | 'timeout';
function serve(reply: (z: number) => Reply, width = 256) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      const answer = reply(Number(new URL(url).pathname.split('/')[1]));
      if (answer === 'failed') return Promise.reject(new TypeError('Failed to fetch'));
      if (answer === 'timeout')
        return Promise.reject(Object.assign(new Error('slow'), { name: 'TimeoutError' }));
      if (typeof answer === 'number')
        return Promise.resolve(new Response('no', { status: answer }));
      return Promise.resolve(
        new Response(answer, {
          headers: { 'content-type': answer.startsWith('<') ? 'text/html' : 'image/png' },
        }),
      );
    }),
  );
  // A "picture" is anything that does not look like a web page.
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async (blob: Blob) =>
      (await blob.text()).startsWith('<')
        ? Promise.reject(new Error('not an image'))
        : { width, close: () => undefined },
    ),
  );
}

describe('sampleTile', () => {
  it('fills in the tile under the place at a zoom', () => {
    expect(sampleTile(URL_, SAMPLE_PLACE, 10)).toBe('https://t.example/10/742/432.png');
    expect(sampleTile('https://t.example/{z}/{y}/{x}', SAMPLE_PLACE, 3)).toBe(
      'https://t.example/3/3/5',
    );
  });
});

describe('tryTile', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('stops where the service stops answering (OpenStreetMap: 19, refusals without CORS look like failures)', async () => {
    serve((z) => (z <= 19 ? `picture ${z}` : 'failed'));
    expect(await tryTile(URL_, SAMPLE_PLACE, 'The address')).toEqual({
      problem: '',
      maxZoom: 19,
      tileSize: 256,
    });
    expect(vi.mocked(fetch).mock.calls.length).toBe(24);
  });

  it('does not count the "no data" picture a service sends deeper than it has imagery (Esri)', async () => {
    serve((z) => (z <= 17 ? `picture ${z}` : 'Map data not yet available'));
    expect((await tryTile(URL_, SAMPLE_PLACE, 'The address')).maxZoom).toBe(17);
  });

  it('goes as deep as drone tiles go, and reads a 512 px tile size', async () => {
    serve((z) => (z >= 14 && z <= 22 ? `picture ${z}` : 404), 512);
    expect(await tryTile(URL_, SAMPLE_PLACE, 'The address')).toEqual({
      problem: '',
      maxZoom: 22,
      tileSize: 512,
    });
  });

  it('says what came back when no zoom sends a picture', async () => {
    serve(() => '<html>login</html>');
    expect((await tryTile(URL_, SAMPLE_PLACE, 'The labels address')).problem).toBe(
      'The labels address sent no map picture for the middle of the trial map at any zoom (it answered text/html). Check the address and any key in it, or move the trial map to where this basemap has pictures and save again.',
    );
    serve(() => 403);
    expect((await tryTile(URL_, SAMPLE_PLACE, 'The address')).problem).toContain(
      '(it answered error 403)',
    );
    serve(() => 'Map data not yet available');
    expect((await tryTile(URL_, SAMPLE_PLACE, 'The address')).problem).toContain(
      '(it answered only its "no data" picture)',
    );
  });

  it('tells an unreachable service from a slow one', async () => {
    serve(() => 'failed');
    expect((await tryTile(URL_, SAMPLE_PLACE, 'The address')).problem).toContain(
      'could not be reached from this page',
    );
    serve(() => 'timeout');
    expect((await tryTile(URL_, SAMPLE_PLACE, 'The address')).problem).toContain(
      'did not answer within 10 seconds',
    );
  });
});
