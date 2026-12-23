import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { BrandingService } from '../core/services/branding.service';
import { AuthService } from '../core/services/auth.service';
import { DisplayOptions } from '../shared/components/display-options';
import { SessionEnded } from '../shared/components/session-ended';
import { SwitchAccess } from './switch-access';
import { type NavItem, type NavLeaf, visibleNav } from '../core/nav';
import { t } from '../core/i18n';
import { initials } from '../shared/initials';
import { ProfileService } from '../core/services/profile.service';

/** The frame around every signed-in page: header, collapsible side menu, and the page itself. */
@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, DisplayOptions, SessionEnded, SwitchAccess],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './shell.html',
})
export class Shell {
  protected readonly t = t;
  private readonly auth = inject(AuthService);
  /** The portal's logo, name and authority (Master data -> Portal branding). */
  protected readonly branding = inject(BrandingService);
  private readonly router = inject(Router);
  /** One menu group is open at a time: opening another closes it. */
  private readonly openGroup = signal<string | null>(null);
  protected readonly url = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => this.router.url),
    ),
    { initialValue: this.router.url },
  );

  protected readonly session = this.auth.session;
  protected readonly nav = computed(() => visibleNav(this.auth.can));
  /** From 1024px up the menu sits beside the page and can shrink to icons; below that it is a drawer over the page. */
  private readonly wide =
    typeof matchMedia === 'function' ? matchMedia('(min-width: 1024px)') : null;
  protected readonly desktop = signal(this.wide?.matches ?? true);
  protected readonly collapsed = signal(false);
  protected readonly menuToggled = signal(false);
  protected readonly compact = computed(() => this.desktop() && this.collapsed());
  protected readonly drawerOpen = computed(() => !this.desktop() && this.menuToggled());
  protected readonly menuShown = computed(() =>
    this.desktop() ? !this.collapsed() : this.menuToggled(),
  );
  /** The map screens fill the whole area beside the menu: no page padding, and the page does not scroll. */
  protected readonly fullBleed = computed(() => /^\/(map|styles)(\?|\/|$)/.test(this.url()));
  protected readonly menuOpen = signal(false);
  /** Up to two initials of the signed-in person, for the round badge in the top bar. */
  protected readonly initials = computed(() => initials(this.session()?.user.fullName ?? ''));
  private readonly profile = inject(ProfileService);
  /** The profile photo for the round badge, when the person has one. */
  protected readonly photoUrl = this.profile.photoUrl;
  /** Bumped to build the page below again. */
  protected readonly pageKey = signal(0);
  /** Pages the router has built: tells whether the navigation after a switch built a new one. */
  private pagesBuilt = 0;

  constructor() {
    // The photo follows the session: loaded once per change (a new version), gone when removed.
    effect(() => void this.profile.showPhoto(this.session()?.user.photo ?? null));
    const onChange = (event: MediaQueryListEvent) => this.desktop.set(event.matches);
    this.wide?.addEventListener('change', onChange);
    inject(DestroyRef).onDestroy(() => this.wide?.removeEventListener('change', onChange));
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => {
        this.menuToggled.set(false);
        this.openGroup.set(this.currentGroup());
      });
    this.openGroup.set(this.currentGroup());
  }

  /** The group holding the page being shown, if any. */
  private currentGroup(): string | null {
    for (const item of this.nav()) if (this.isInside(item)) return item.path;
    return null;
  }

  protected toggleMenu(): void {
    if (this.desktop()) this.collapsed.update((value) => !value);
    else this.menuToggled.update((value) => !value);
  }

  /** Open when the user opened it last, or it holds the page being shown (until another group is opened). */
  protected isOpen(item: NavItem): boolean {
    return this.openGroup() === item.path;
  }

  protected isInside(item: NavItem): boolean {
    return (item.children ?? []).some((child) => this.isActive(child));
  }

  /** The page being shown is the entry's own page or one of its tabs. */
  protected isActive(leaf: NavLeaf): boolean {
    return [leaf.path, ...(leaf.tabs ?? [])].some((path) => this.isCurrent(path));
  }

  private isCurrent(path: string): boolean {
    const page = this.url().split(/[?#]/)[0];
    return page === `/${path}` || page.startsWith(`/${path}/`);
  }

  /** In the menu collapsed to icons a group's pages cannot show: its icon opens the menu with that group open. */
  protected toggleGroup(item: NavItem): void {
    if (this.compact()) {
      this.collapsed.set(false);
      this.openGroup.set(item.path);
      return;
    }
    this.openGroup.update((open) => (open === item.path ? null : item.path));
  }

  protected go(path: string): void {
    this.menuOpen.set(false);
    void this.router.navigate([path]);
  }

  protected pageBuilt(): void {
    this.pagesBuilt++;
  }

  /**
   * After a switch of role or place the router opens '/' for the new session, with its guards. Already on '/', the
   * router keeps the page: it is built again, so it loads data for the new access (once).
   */
  protected async switched(): Promise<void> {
    const built = this.pagesBuilt;
    await this.router.navigateByUrl('/');
    if (this.pagesBuilt === built) this.pageKey.update((key) => key + 1);
  }

  protected async signOut(): Promise<void> {
    this.menuOpen.set(false);
    await this.auth.logout();
    await this.router.navigateByUrl('/login');
  }
}
