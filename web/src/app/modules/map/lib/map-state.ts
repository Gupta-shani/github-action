import { Injectable } from '@angular/core';
import { COOKIE, readCookie, writeCookie } from '../../../core/cookie';

export interface SavedMapState {
  /** The code of the chosen basemap, or 'none'. */
  basemap?: string;
  panel?: boolean;
}

const KEY = COOKIE.mapState;

/** Remembers, in this browser, the basemap and whether the layer panel was open. Where the map looks and the layers start fresh each time the screen opens. */
@Injectable({ providedIn: 'root' })
export class MapState {
  read(): SavedMapState {
    try {
      const parsed: unknown = JSON.parse(readCookie(KEY) ?? '{}');
      return typeof parsed === 'object' && parsed !== null ? (parsed as SavedMapState) : {};
    } catch {
      return {};
    }
  }

  patch(change: SavedMapState): void {
    // Cookies blocked or too large: the map simply starts fresh next time.
    writeCookie(KEY, JSON.stringify({ ...this.read(), ...change }));
  }
}
