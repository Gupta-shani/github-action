import { describe, expect, it } from 'vitest';
import { parseUserAgent, sessionClient } from './session-client.js';

const CHROME_LINUX =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const CHROME_WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const client = (userAgent: string | undefined, extra = {}) => ({
  requestId: 'r',
  ip: '10.0.0.7',
  userAgent,
  forwardedFor: '10.0.0.7',
  via: undefined,
  screen: undefined,
  ...extra,
});

describe('parseUserAgent', () => {
  it.each([
    [
      'GISPortal/1.2.0 (Linux; Android 14; SM-A546E) Mobile',
      'GIS Portal app',
      '1.2.0',
      'Android',
      '14',
      'mobile',
      'SM-A546E',
    ],
    [
      'GISPortal/1.2.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Mobile',
      'GIS Portal app',
      '1.2.0',
      'iOS',
      '17.4',
      'mobile',
      'iPhone',
    ],
    [CHROME_LINUX, 'Chrome', '141.0.0.0', 'Linux', null, 'desktop', null],
    [
      CHROME_WINDOWS.replace('Safari/537.36', 'Safari/537.36 Edg/141.0.0.0'),
      'Edge',
      '141.0.0.0',
      'Windows',
      '10',
      'desktop',
      null,
    ],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0',
      'Firefox',
      '132.0',
      'Windows',
      '10',
      'desktop',
      null,
    ],
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
      'Safari',
      '17.5',
      'macOS',
      '10.15.7',
      'desktop',
      'Mac',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      'Safari',
      '17.5',
      'iOS',
      '17.5',
      'mobile',
      'iPhone',
    ],
    [
      'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/141.0.0.0 Mobile/15E148 Safari/604.1',
      'Chrome',
      '141.0.0.0',
      'iOS',
      '17.5',
      'tablet',
      'iPad',
    ],
    [
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36',
      'Chrome',
      '141.0.0.0',
      'Android',
      '10',
      'mobile',
      null,
    ],
    [
      'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Safari/537.36',
      'Samsung Internet',
      '25.0',
      'Android',
      '14',
      'tablet',
      'SM-X710',
    ],
    ['curl/8.5.0', null, null, null, null, null, null],
    ['', null, null, null, null, null, null],
  ])(
    '%s',
    (
      userAgent,
      browserName,
      browserVersion,
      osName,
      osVersion,
      deviceType,
      deviceModel,
    ) => {
      expect(parseUserAgent(userAgent)).toEqual({
        browserName,
        browserVersion,
        osName,
        osVersion,
        deviceType,
        deviceModel,
      });
    },
  );
});

describe('sessionClient', () => {
  it('keeps what the server saw even when the browser reports nothing', () => {
    expect(sessionClient(client(undefined))).toMatchObject({
      ipAddress: '10.0.0.7',
      browserName: null,
      deviceVendor: null,
      proxySuspected: false,
    });
  });

  it('tells Windows 11 from Windows 10 by the client hint', () => {
    expect(
      sessionClient(client(CHROME_WINDOWS), { platformVersion: '15.0.0' })
        .osVersion,
    ).toBe('11');
    expect(
      sessionClient(client(CHROME_WINDOWS), { platformVersion: '10.0.0' })
        .osVersion,
    ).toBe('10');
    expect(
      sessionClient(client(CHROME_LINUX), { platformVersion: '6.8.0' })
        .osVersion,
    ).toBe('6.8.0');
  });

  it('takes the model from the client hint and names its maker', () => {
    const android =
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36';
    expect(
      sessionClient(client(android), { model: 'SM-S918B', screenWidth: 412 }),
    ).toMatchObject({
      deviceModel: 'SM-S918B',
      deviceVendor: 'Samsung',
      screenWidth: 412,
    });
    expect(
      sessionClient(client(android), { model: 'Unknown Phone' }).deviceVendor,
    ).toBeNull();
  });

  it('never stores the client hints themselves as columns', () => {
    const row = sessionClient(client(CHROME_LINUX), {
      platformVersion: '6.8.0',
      model: '',
    });
    expect(row).not.toHaveProperty('platformVersion');
    expect(row).not.toHaveProperty('model');
  });

  it('flags a proxy that announces itself', () => {
    expect(
      sessionClient(client(CHROME_LINUX, { via: '1.1 squid' })).proxySuspected,
    ).toBe(true);
    expect(
      sessionClient(
        client(CHROME_LINUX, { forwardedFor: '203.0.113.9, 10.0.0.7' }),
      ).proxySuspected,
    ).toBe(true);
  });
});
