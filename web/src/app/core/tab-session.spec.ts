import { tab } from './tab-session';

const KEY = 'p_t5';
const ID = /^[A-Za-z0-9_-]{22}$/;
const hide = () => dispatchEvent(new Event('pagehide'));
const show = (persisted: boolean) =>
  dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));

describe('tab session', () => {
  beforeEach(() => {
    tab.signOut();
    sessionStorage.clear();
  });

  it('has a random id of its own, and is not signed in until it signs in', () => {
    expect(tab.id()).toMatch(ID);
    expect(tab.signedIn()).toBe(false);
    tab.signIn();
    expect(tab.signedIn()).toBe(true);
  });

  it('keeps nothing in storage while the page runs, so a duplicated tab starts signed out', () => {
    tab.signIn();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('leaves its id for a reload when the page goes, only if it signed in', () => {
    hide();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    tab.signIn();
    hide();
    expect(sessionStorage.getItem(KEY)).toBe(tab.id());
  });

  it('takes the id out again when the page comes back from the back/forward cache', () => {
    tab.signIn();
    hide();
    show(false);
    expect(sessionStorage.getItem(KEY)).toBe(tab.id());
    show(true);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('gets a new id after sign-out, so a later sign-in never meets the old cookie', () => {
    tab.signIn();
    const before = tab.id();
    tab.signOut();
    expect(tab.signedIn()).toBe(false);
    expect(tab.id()).toMatch(ID);
    expect(tab.id()).not.toBe(before);
  });
});
