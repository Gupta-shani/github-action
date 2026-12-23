import { NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { lang, setLang, t } from '../../../core/i18n';
import { BrandingService } from '../../../core/services/branding.service';
import { setTheme, theme } from '../../../core/theme';
import { RiverPainter, waterScale } from './river-painter';

/** The design is drawn on a fixed 1672 x 941 stage (the canvas boards Main, Main-dark and Forgot-Password). */
const STAGE_W = 1672;
const STAGE_H = 941;
/** Below this width the whole stage would be too small to read: only the card column (x 1100-1652) is shown. */
const COMPACT_BELOW = 1000;
const CARD_X = 1100;
const CARD_W = 552;
/** Below this many frames a second the animation is cut down (see AuthStage.lite). */
const LITE_BELOW_FPS = 24;

/** The light pulses on the map's plots (photo layer), in stage pixels: where, how wide, which colour. */
const PINGS = [
  { x: 730, y: 650, s: 70, c: 'rgba(120,255,235,.95)' },
  { x: 795, y: 740, s: 70, c: 'rgba(120,255,235,.95)' },
  { x: 975, y: 684, s: 64, c: 'rgba(120,255,235,.95)' },
  { x: 1043, y: 596, s: 60, c: 'rgba(120,255,235,.95)' },
];
/** The pulses under the portal's logo and the card's map pin (design layer). */
const MARK_PINGS = [
  { x: 116, y: 128, s: 96, c: 'rgba(255,255,255,.9)' },
  { x: 1377, y: 206, s: 89, c: 'rgba(10,135,148,.9)' },
];
const FEATURES = [
  { left: 26, icon: 106, title: 'Explore GIS maps', sub: 'Zones, plots and layers' },
  { left: 203.5, icon: 284, title: 'Manage field surveys', sub: 'Assign, review, approve' },
  { left: 375.5, icon: 458, title: 'Track progress', sub: 'Live counts and reports' },
] as const;
/** The water line drawn over the map's canal (light theme only). */
const MINI_RIVER =
  'M1 368 C2.7 339.2 2.5 308.5 9 280 C21 226.9 42.2 174.8 59 123 C67.4 97.3 76.8 41.8 98.8 23 C125.9 -0.3 158.7 -1 192 4 C230.5 9.8 280.8 18.7 301 58 C308.9 73.4 313.9 91.8 325 106 C336.8 121.2 352.3 131.7 356 153 C361.7 186.3 361.6 239.1 360 274.5 C358.7 304.4 333.2 320.4 318 343 C315.6 346.5 315.8 352.2 313 355 C306.9 361.1 297.4 362.5 290 367 C236.9 399.8 210.8 398.3 154 407 C141.8 408.9 130.3 414.1 118 415 C105 416 92 414.1 79 415 C45 417.4 13.1 429.3 4 390';

/**
 * The animated picture behind the sign-in and password pages: the map photo with drifting clouds, flowing river,
 * pulses and halos, the portal's name, the three features and the theme and language buttons. The page puts its card
 * on top.
 */
@Component({
  selector: 'app-auth-stage',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet],
  templateUrl: './auth-stage.html',
  styleUrl: './auth-stage.css',
  host: { '(window:resize)': 'measure()' },
})
export class AuthStage {
  /** login: inputs over the drawn card. forgot: an own card covers the drawn one. */
  readonly variant = input<'login' | 'forgot'>('login');

  protected readonly t = t;
  protected readonly lang = lang;
  protected readonly branding = inject(BrandingService);
  protected readonly dark = computed(() => theme() === 'dark');
  protected readonly pings = PINGS;
  protected readonly markPings = MARK_PINGS;
  protected readonly features = FEATURES;
  protected readonly miniRiver = MINI_RIVER;

  private readonly size = signal({
    w: window.innerWidth,
    h: window.innerHeight,
    dpr: window.devicePixelRatio || 1,
  });
  /**
   * Fit (the canvas's "Fit" view): the whole stage is shown, scaled to the window and centred, never cropped and
   * never scrolling. A narrow window shows the card column only, so the form stays readable.
   */
  protected readonly fit = computed(() => {
    const { w, h } = this.size();
    const compact = w < COMPACT_BELOW;
    const s = compact ? Math.min(w / CARD_W, h / STAGE_H) : Math.min(w / STAGE_W, h / STAGE_H);
    const shown = compact ? CARD_W : STAGE_W;
    return {
      s,
      left: Math.round((w - shown * s) / 2 - (compact ? CARD_X * s : 0)),
      top: Math.max(0, Math.round((h - STAGE_H * s) / 2)),
    };
  });

  /** The photo layer covers the whole window (cropping a little of the photo's edges, never the design). */
  protected readonly cover = computed(() => {
    const { w, h } = this.size();
    const s = Math.max(w / STAGE_W, h / STAGE_H);
    return { s, left: Math.round((w - STAGE_W * s) / 2), top: Math.round((h - STAGE_H * s) / 2) };
  });

  /** An uploaded sign-in background replaces the photo, filling the window. */
  protected readonly customBackground = computed(() => {
    const url = this.branding.backgroundUrl();
    return url ? `url("${url}")` : null;
  });
  /** An uploaded logo takes the place of the map pin. */
  protected readonly customLogo = computed(() =>
    this.branding.branding().logo ? this.branding.logoUrl() : null,
  );

  /** True once the photo is loaded: until then the moving layers wait, so no river or cloud shows over a bare background. */
  protected readonly ready = signal(false);

  private readonly waterOverlay = viewChild.required<ElementRef<HTMLCanvasElement>>('waterOverlay');
  private readonly waterScreen = viewChild.required<ElementRef<HTMLCanvasElement>>('waterScreen');
  /**
   * The river's water on the two canvases: prepared (pictures loaded, shaders built) while the photo is still loading,
   * so the fade-in never waits on it; it starts moving when the photo shows.
   */
  private readonly river = signal<RiverPainter | null>(null);

  constructor() {
    effect((onCleanup) => {
      const url = this.branding.backgroundUrl() || 'auth-art/bg-clean.webp';
      let current = true;
      onCleanup(() => (current = false));
      this.ready.set(false);
      const photo = new Image();
      // decoded and painted for two frames first, so the fade-in never shows a half-drawn picture
      const show = () =>
        photo
          .decode()
          .catch(() => undefined)
          .then(() =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => current && this.ready.set(true)),
            ),
          );
      photo.onload = show;
      photo.onerror = () => current && this.ready.set(true);
      photo.src = url;
    });
    effect((onCleanup) => {
      if (this.ready() && !this.lite()) onCleanup(this.watchSpeed());
    });
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const painter = new RiverPainter(
        this.waterOverlay().nativeElement,
        this.waterScreen().nativeElement,
      );
      let alive = true;
      destroyRef.onDestroy(() => {
        alive = false;
        painter.stop();
      });
      void painter.load().then((ok) => alive && ok && this.river.set(painter));
    });
    effect(() => this.river()?.resize(waterScale(this.cover().s, this.size().dpr)));
    // a slow computer or a person who asked for less motion keeps the water still (never removed: no jump)
    effect((onCleanup) => {
      const painter = this.river();
      if (!painter || !this.ready()) return;
      if (this.lite() || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        painter.stop();
        return;
      }
      painter.play();
      onCleanup(() => painter.stop());
    });
  }

  /**
   * True when this machine cannot keep the animation smooth (measured once the picture shows): the river stops
   * moving, the orbs and pulses are dropped and the photo and clouds stay, so a busy or slow computer never stutters.
   */
  protected readonly lite = signal(false);

  private watchSpeed(): () => void {
    let stopped = false;
    let frames = 0;
    let windowStart = 0;
    let windows = 0;
    const tick = (now: number) => {
      if (stopped) return;
      if (windowStart === 0) windowStart = now;
      frames++;
      if (now - windowStart >= 2000) {
        const fps = (frames * 1000) / (now - windowStart);
        if (fps < LITE_BELOW_FPS) {
          this.lite.set(true);
          return;
        }
        frames = 0;
        windowStart = now;
        if (++windows >= 5) return;
      }
      requestAnimationFrame(tick);
    };
    // the first second after the fade-in is the page still settling: not counted
    const start = setTimeout(() => requestAnimationFrame(tick), 1000);
    return () => {
      stopped = true;
      clearTimeout(start);
    };
  }

  protected measure(): void {
    this.size.set({
      w: window.innerWidth,
      h: window.innerHeight,
      dpr: window.devicePixelRatio || 1,
    });
  }

  protected toggleTheme(): void {
    setTheme(this.dark() ? 'light' : 'dark');
  }

  protected toggleLang(): void {
    setLang(lang() === 'hi' ? 'en' : 'hi');
  }
}
