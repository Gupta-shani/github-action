import type { ClientInfo } from '../decorators/client-info.js';
import type { DeviceDto } from '../dto/device.dto.js';

// The first match wins: Edge, Opera and Samsung Internet also say "Chrome", and Chrome also says "Safari".
const BROWSERS: [string, RegExp][] = [
  ['GIS Portal app', /GISPortal\/([\d.]+)/],
  ['Edge', /Edg(?:e|A|iOS)?\/([\d.]+)/],
  ['Opera', /(?:OPR|Opera)\/([\d.]+)/],
  ['Samsung Internet', /SamsungBrowser\/([\d.]+)/],
  ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/],
  ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/],
  ['Safari', /Version\/([\d.]+).*Safari\//],
];
const SYSTEMS: [string, RegExp][] = [
  ['Windows', /Windows NT ([\d.]+)/],
  ['Android', /Android ([\d.]+)/],
  ['iOS', /(?:iPhone|iPad|iPod).*? OS ([\d_]+)/],
  ['macOS', /Mac OS X ([\d_.]+)/],
  ['ChromeOS', /CrOS \S+ ([\d.]+)/],
  ['Linux', /Linux()/],
];
const WINDOWS: Record<string, string> = {
  '10.0': '10',
  '6.3': '8.1',
  '6.2': '8',
  '6.1': '7',
};
const VENDORS: [string, RegExp][] = [
  ['Apple', /^(iPhone|iPad|iPod|Mac)/],
  ['Samsung', /^(SM-|SAMSUNG)/i],
  ['Google', /^Pixel/],
  ['Xiaomi', /^(Redmi|POCO|Mi |M2\d|2\d{3})/],
  ['OnePlus', /^(OnePlus|CPH2[4-6]|NE2|LE2)/],
  ['OPPO', /^(OPPO|CPH)/],
  ['vivo', /^(vivo|V2\d{3})/],
  ['realme', /^RMX/],
  ['Motorola', /^moto/i],
];

const first = (table: [string, RegExp][], text: string) => {
  for (const [name, pattern] of table) {
    const match = pattern.exec(text);
    if (match) {
      return { name, version: match[1]?.replaceAll('_', '.') || null };
    }
  }
  return { name: null, version: null };
};

/** Browser, operating system and kind of device, read from a user agent. Unknown parts are null. */
export function parseUserAgent(userAgent: string) {
  const browser = first(BROWSERS, userAgent);
  const os = first(SYSTEMS, userAgent);
  // Chrome on Android reports the model as "K" since it reduced its user agent; the real one comes from the client hints.
  const android = /Android [\d.]+; ([^;)]+?)(?: Build\/|\))/.exec(
    userAgent,
  )?.[1];
  const model =
    /iPhone|iPad|iPod|Macintosh/
      .exec(userAgent)?.[0]
      .replace('Macintosh', 'Mac') ??
    (android === 'K' ? null : (android ?? null));
  return {
    browserName: browser.name,
    browserVersion: browser.version,
    osName: os.name,
    osVersion:
      os.name === 'Windows' ? (WINDOWS[os.version!] ?? os.version) : os.version,
    deviceType: /iPad|Tablet|Android(?!.*Mobile)/.test(userAgent)
      ? 'tablet'
      : /Mobi|iPhone|iPod|Android/.test(userAgent)
        ? 'mobile'
        : os.name
          ? 'desktop'
          : null,
    deviceModel: model,
  };
}

/**
 * The row of auth.session_clients for a new session: what the server saw of the caller (address, user agent, proxy
 * headers) and what the browser reported about its device.
 */
export function sessionClient(client: ClientInfo, device: DeviceDto = {}) {
  const { osVersion, deviceModel, ...parsed } = parseUserAgent(
    client.userAgent ?? '',
  );
  const { platformVersion, model, ...reported } = device;
  const actualModel = model || deviceModel;
  return {
    ...parsed,
    ...reported,
    // Windows 10 and 11 send the same user agent; only the client hint tells them apart (13 and later is Windows 11).
    osVersion: !platformVersion
      ? osVersion
      : parsed.osName !== 'Windows'
        ? platformVersion
        : parseInt(platformVersion, 10) >= 13
          ? '11'
          : osVersion,
    deviceModel: actualModel,
    deviceVendor: actualModel
      ? (VENDORS.find(([, pattern]) => pattern.test(actualModel))?.[0] ?? null)
      : null,
    userAgent: client.userAgent,
    ipAddress: client.ip,
    forwardedFor: client.forwardedFor,
    via: client.via,
    // A proxy that announces itself: a Via header, or more than the one address the portal's own proxy adds.
    proxySuspected: !!client.via || (client.forwardedFor ?? '').includes(','),
  };
}
