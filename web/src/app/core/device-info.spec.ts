import { COOKIE, clearCookie, readCookie } from './cookie';
import { deviceInfo } from './device-info';

describe('deviceInfo', () => {
  afterEach(() => clearCookie(COOKIE.deviceId));

  it('describes the browser with what it offers freely', () => {
    const info = deviceInfo();
    expect(info.deviceId).toMatch(/^[0-9a-f]{32}$/);
    expect(info.language).toBe(navigator.language);
    expect(info.timezone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(info.viewportWidth).toBe(window.innerWidth);
    expect(typeof info.webgl).toBe('boolean');
  });

  it('keeps the same device id for the next login from this browser', () => {
    expect(deviceInfo().deviceId).toBe(deviceInfo().deviceId);
    expect(readCookie(COOKIE.deviceId)).toBe(deviceInfo().deviceId);
  });

  it('leaves out what the browser does not expose, so the API never refuses a login over it', () => {
    expect(Object.values(deviceInfo())).not.toContain(undefined);
    expect(Object.values(deviceInfo())).not.toContain('');
  });
});
