import { TestBed } from '@angular/core/testing';
import { COOKIE, clearCookie } from '../../../core/cookie';
import { MapState } from './map-state';

describe('MapState', () => {
  let state: MapState;

  beforeEach(() => {
    clearCookie(COOKIE.mapState);
    state = TestBed.inject(MapState);
  });

  afterEach(() => clearCookie(COOKIE.mapState));

  it('starts empty in a browser that has not used the map', () => {
    expect(state.read()).toEqual({});
  });

  it('remembers what is changed and keeps the rest', () => {
    state.patch({ basemap: 'osm_streets' });
    state.patch({ panel: false });
    expect(state.read()).toEqual({ basemap: 'osm_streets', panel: false });
  });

  it('starts fresh when what was stored cannot be read', () => {
    document.cookie = `${COOKIE.mapState}=e2Jyb2tlbg; Path=/`;
    expect(state.read()).toEqual({});
  });
});
