import { HttpClient } from '@angular/common/http';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { lang, t } from '../i18n';

const API = '/api/v1/branding';

/** The portal's branding as GET /branding answers it: names (null = default) and a version per picture (null = default). */
export interface Branding {
  portalName: string | null;
  portalNameHi: string | null;
  authorityName: string | null;
  authorityNameHi: string | null;
  logo: string | null;
  background: string | null;
}

export type BrandingNames = Pick<
  Branding,
  'portalName' | 'portalNameHi' | 'authorityName' | 'authorityNameHi'
>;
export type Picture = 'logo' | 'background';

/** The built-in logo, shown until one is uploaded (and when the branding cannot be read). */
export const DEFAULT_LOGO = 'logo.png';
const EMPTY: Branding = {
  portalName: null,
  portalNameHi: null,
  authorityName: null,
  authorityNameHi: null,
  logo: null,
  background: null,
};

/** A picture's address: a new one after each change, so a browser never shows an old copy. Public: no session needed. */
export const pictureUrl = (picture: Picture, version: string): string =>
  `${API}/${picture}?v=${encodeURIComponent(version)}`;

/**
 * Master data -> Portal branding, as every page shows it (the sign-in page too): the logo, the portal's name, the
 * authority's full name and the sign-in background. Read once when the app starts; the tab title follows the name.
 */
@Injectable({ providedIn: 'root' })
export class BrandingService {
  private readonly http = inject(HttpClient);
  private readonly state = signal<Branding>(EMPTY);
  readonly branding = this.state.asReadonly();

  /** In the chosen language: the Hindi name when there is one, else the English one, else the default. */
  readonly portalName = computed(() => {
    const b = this.state();
    return (lang() === 'hi' ? b.portalNameHi : null) ?? b.portalName ?? t('GIS Portal');
  });
  /** Null: no authority name is set, so the top bar shows none. */
  readonly authorityName = computed(() => {
    const b = this.state();
    return (lang() === 'hi' ? b.authorityNameHi : null) ?? b.authorityName;
  });
  readonly logoUrl = computed(() => {
    const version = this.state().logo;
    return version ? pictureUrl('logo', version) : DEFAULT_LOGO;
  });
  readonly backgroundUrl = computed(() => {
    const version = this.state().background;
    return version ? pictureUrl('background', version) : null;
  });

  constructor() {
    void this.load();
    // The browser tab shows the portal's name and logo.
    effect(() => {
      document.title = this.portalName();
      const icon = document.querySelector<HTMLLinkElement>('link[rel=icon]');
      if (icon && this.state().logo) {
        icon.type = '';
        icon.href = this.logoUrl();
      }
    });
  }

  /** On any failure the defaults stay: the portal must open even when this cannot be read. */
  async load(): Promise<void> {
    try {
      this.state.set(await firstValueFrom(this.http.get<Branding>(API)));
    } catch {
      // keep what is shown
    }
  }

  async saveNames(names: BrandingNames): Promise<Branding> {
    return this.take(await firstValueFrom(this.http.put<Branding>(API, names)));
  }

  async setPicture(picture: Picture, file: File): Promise<Branding> {
    const form = new FormData();
    form.append('file', file, file.name);
    return this.take(await firstValueFrom(this.http.put<Branding>(`${API}/${picture}`, form)));
  }

  async removePicture(picture: Picture): Promise<Branding> {
    return this.take(await firstValueFrom(this.http.delete<Branding>(`${API}/${picture}`)));
  }

  /** The answer of a change is the branding as it now stands: every page shows it at once. */
  private take(branding: Branding): Branding {
    this.state.set(branding);
    return branding;
  }
}
