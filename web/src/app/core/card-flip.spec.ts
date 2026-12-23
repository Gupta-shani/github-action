import type { ActivatedRouteSnapshot, ViewTransitionInfo } from '@angular/router';
import { flipCards } from './card-flip';

const route = (path: string) =>
  ({ firstChild: null, routeConfig: { path } }) as unknown as ActivatedRouteSnapshot;

describe('flipCards', () => {
  const realMatchMedia = window.matchMedia;

  function navigate(from: string, to: string, lessMotion = false) {
    window.matchMedia = ((query: string) => ({
      matches: lessMotion,
      media: query,
    })) as typeof window.matchMedia;
    flipCards({ from: route(from), to: route(to) } as unknown as ViewTransitionInfo);
    return document.documentElement.classList.contains('card-turned');
  }

  afterEach(() => {
    document.documentElement.classList.remove('card-turned');
    // Spec files share one window: a fake left behind breaks the files that run after this one.
    window.matchMedia = realMatchMedia;
  });

  it('turns the card between sign-in and change-password, in both directions', () => {
    expect(navigate('login', 'change-password')).toBe(true);
    expect(navigate('change-password', 'login')).toBe(true);
  });

  it('does not turn on any other navigation, and takes the turn off again', () => {
    navigate('login', 'change-password');
    expect(navigate('login', 'map')).toBe(false);
    expect(navigate('map', 'files')).toBe(false);
  });

  it('does not turn for a person who asked for less motion', () => {
    expect(navigate('login', 'change-password', true)).toBe(false);
  });
});
