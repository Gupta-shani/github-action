import { COOKIE, readCookie, writeCookie } from './cookie';

/** What the browser tells about its device at login. The API keeps it with the session; see DeviceDto there. */
export interface DeviceInfo {
  deviceId?: string;
  timezone?: string;
  language?: string;
  screenWidth?: number;
  screenHeight?: number;
  viewportWidth?: number;
  viewportHeight?: number;
  orientation?: string;
  pixelRatio?: number;
  cpuCores?: number;
  deviceMemory?: number;
  connectionType?: string;
  downlinkMbps?: number;
  rttMs?: number;
  webgl?: boolean;
  platformVersion?: string;
  model?: string;
}

/** Parts of Navigator that only some browsers have, so TypeScript does not know them. */
type ExtendedNavigator = Navigator & {
  deviceMemory?: number;
  connection?: { effectiveType?: string; downlink?: number; rtt?: number };
  userAgentData?: {
    getHighEntropyValues(hints: string[]): Promise<{ platformVersion?: string; model?: string }>;
  };
};

const DEVICE_ID_KEY = COOKIE.deviceId;

/** A random id this browser keeps, so its later logins are known to come from the same browser. Not derived from the device. */
function deviceId(): string | undefined {
  let id = readCookie(DEVICE_ID_KEY);
  if (!id) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    writeCookie(DEVICE_ID_KEY, id);
  }
  return readCookie(DEVICE_ID_KEY) === id ? id : undefined; // cookies blocked: the login is recorded without a device id
}

function hasWebgl(): boolean {
  try {
    return document.createElement('canvas').getContext('webgl') !== null;
  } catch {
    return false;
  }
}

const nav: ExtendedNavigator = navigator;

// The real OS version and device model: Chromium browsers give them on request, the others not at all. Asked for when
// the app starts, so that reading the device at login needs no waiting.
let hints: { platformVersion?: string; model?: string } | undefined;
void nav.userAgentData?.getHighEntropyValues(['platformVersion', 'model']).then(
  (values) => (hints = values),
  () => undefined,
);

/** Only what the browser offers freely: nothing here asks the user for a permission or reads anything they stored. */
export function deviceInfo(): DeviceInfo {
  const info: DeviceInfo = {
    deviceId: deviceId(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    language: nav.language,
    screenWidth: screen.width,
    screenHeight: screen.height,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    orientation: screen.orientation?.type,
    pixelRatio: window.devicePixelRatio,
    cpuCores: nav.hardwareConcurrency,
    deviceMemory: nav.deviceMemory,
    connectionType: nav.connection?.effectiveType,
    downlinkMbps: nav.connection?.downlink,
    rttMs: nav.connection?.rtt,
    webgl: hasWebgl(),
    platformVersion: hints?.platformVersion,
    model: hints?.model,
  };
  // An empty or missing value is left out, so the API never refuses a login over what a browser does not expose.
  return Object.fromEntries(
    Object.entries(info).filter(([, value]) => value !== undefined && value !== ''),
  );
}
