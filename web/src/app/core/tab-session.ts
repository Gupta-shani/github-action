/**
 * Each browser tab signs in on its own. The tab has a random id that goes in the X-Tab-Id header of every API request,
 * and the API keeps the tab's session in an httpOnly cookie named after that id: a tab with another id is not signed in.
 *
 * The id outlives a reload of the tab, but not the tab. It sits in sessionStorage only while the page is unloaded or
 * frozen, and the page takes it out again as soon as it runs, so a duplicated tab copies nothing and starts signed out.
 */
export const TAB_HEADER = 'X-Tab-Id';

const KEY = 'p_t5';
const VALID = /^[A-Za-z0-9_-]{22}$/;

/** 16 random bytes in base64url: 22 characters. */
function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** The id a signed-in tab left before a reload, removed at once. Null when there is none or storage is blocked. */
function take(): string | null {
  try {
    const saved = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return saved !== null && VALID.test(saved) ? saved : null;
  } catch {
    return null;
  }
}

const saved = take();
let id = saved ?? newId();
let signedIn = saved !== null;

function keep(): void {
  if (!signedIn) return;
  try {
    sessionStorage.setItem(KEY, id);
  } catch {
    // Storage blocked: a reload asks the user to sign in again.
  }
}

// pagehide covers a reload or navigation, freeze a background tab the browser may discard and later reload.
addEventListener('pagehide', keep);
document.addEventListener('freeze', keep);
// The page came back without reloading (back/forward cache, or a frozen tab resumed): take the id out again.
addEventListener('pageshow', (event) => event.persisted && take());
document.addEventListener('resume', take);

export const tab = {
  id: (): string => id,
  /** Whether this tab signed in, so its session cookie may exist. */
  signedIn: (): boolean => signedIn,
  signIn(): void {
    signedIn = true;
  },
  /** A new id after sign-out: a later sign-in in this tab never meets the old cookie. */
  signOut(): void {
    signedIn = false;
    id = newId();
  },
};
