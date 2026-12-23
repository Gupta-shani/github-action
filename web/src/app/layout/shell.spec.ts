import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { AuthService, type Session } from '../core/services/auth.service';
import { ProfileService } from '../core/services/profile.service';
import { BrandingService } from '../core/services/branding.service';
import { Shell } from './shell';
import { SwitchAccess } from './switch-access';

let built = 0;
@Component({ template: 'page' })
class Blank {
  constructor() {
    built++;
  }
}

const SESSION: Session = {
  csrfToken: 'csrf',
  user: { fullName: 'Ravi Kumar', photo: null },
  assignment: {
    assignmentId: 6,
    roleName: 'District Magistrate',
    nodeName: 'Lucknow',
  },
  placeId: null,
  permissions: [],
};

describe('Shell', () => {
  const logout = vi.fn().mockResolvedValue(undefined);

  const session = signal<Session | null>(SESSION);
  const photo = signal<string | null>(null);
  const authority = signal<string | null>(null);
  const portalName = signal('GIS Portal');
  const logoUrl = signal('logo.png');
  const showPhoto = vi.fn(async () => undefined);

  function setup() {
    session.set(SESSION);
    photo.set(null);
    authority.set(null);
    portalName.set('GIS Portal');
    logoUrl.set('logo.png');
    TestBed.configureTestingModule({
      providers: [
        { provide: ProfileService, useValue: { photoUrl: photo.asReadonly(), showPhoto } },
        { provide: BrandingService, useValue: { authorityName: authority.asReadonly(), portalName: portalName.asReadonly(), logoUrl: logoUrl.asReadonly() } },
        provideRouter([{ path: '**', component: Blank }]),
        {
          provide: AuthService,
          useValue: {
            session: session.asReadonly(),
            expired: () => false,
            can: () => true,
            logout,
            choices: () =>
              Promise.resolve({
                assignments: [SESSION.assignment],
                places: [
                  { id: 2, name: 'Lucknow' },
                  { id: 3, name: 'Kanpur' },
                ],
              }),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(Shell);
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    const click = (selector: string) => {
      page.querySelector<HTMLElement>(selector)!.click();
      fixture.detectChanges();
    };
    return { fixture, page, click, router: TestBed.inject(Router) };
  }

  beforeEach(() => logout.mockClear());

  it('shows the brand in the side menu, and the signed-in user and their role and place to switch in the top bar', async () => {
    const { fixture, page } = setup();
    await fixture.whenStable();
    fixture.detectChanges();
    const aside = page.querySelector('aside')!;
    expect(aside.textContent).toContain('GIS Portal');
    const header = page.querySelector('header')!;
    expect(header.textContent).toContain('Ravi Kumar');
    expect(header.textContent).toContain('District Magistrate');
    expect(header.querySelector('button[aria-label="Account menu"]')!.textContent).toContain('RK');
    // One role: no role select. Two places: the place select.
    expect(header.querySelector('select[aria-label=Role]')).toBeNull();
    const place = header.querySelector<HTMLSelectElement>('select[aria-label=Place]')!;
    expect([...place.options].map((o) => o.text.trim())).toEqual([
      'All my places',
      'Lucknow',
      'Kanpur',
    ]);
    const logo = aside.querySelector('img')!;
    expect(logo.getAttribute('alt')).toBe('Logo of GIS Portal');
    expect(logo.getAttribute('src')).toContain('logo.png');
  });

  it('lists Dashboard and Map open, and the rest in closed dropdowns', () => {
    const { page } = setup();
    const nav = page.querySelector('nav[aria-label=Main]')!;
    expect(nav.textContent).not.toContain('Monitor');
    expect(nav.textContent).not.toMatch(/\bManage\b/);
    const links = [...nav.querySelectorAll(':scope > a')].map((a) => a.getAttribute('aria-label'));
    expect(links).toEqual(['Dashboard', 'Map']);
    const groups = [...nav.querySelectorAll(':scope > button')];
    expect(groups.map((b) => b.getAttribute('aria-label'))).toEqual([
      'GIS data',
      'Surveys',
      'Master data',
      'Users Management',
      'Security',
    ]);
    expect(groups.map((b) => b.getAttribute('aria-expanded'))).toEqual(Array(5).fill('false'));
    const pages = (group: Element) =>
      [...group.nextElementSibling!.querySelectorAll('a')].map((a) => a.textContent!.trim());
    expect(groups.map(pages)).toEqual([
      ['GIS files', 'Villages', 'Layer styles', 'Basemaps'],
      ['Surveyed Data', 'Data To review', 'Survey form', 'Configuration'],
      ['Schemes and zones', 'Fields', 'Code values', 'Portal branding'],
      ['Users', 'Role assignment', 'Access management', 'Access review'],
      ['Roles', 'Resources', 'Actions', 'Policies'],
    ]);
  });

  it('opens and closes a group of pages', () => {
    const { page, click } = setup();
    click('button[aria-label="Master data"]');
    const button = page.querySelector('button[aria-label="Master data"]')!;
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.nextElementSibling!.hasAttribute('inert')).toBe(false);
    expect(button.nextElementSibling!.textContent).toContain('Code values');
    click('button[aria-label="Master data"]');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.nextElementSibling!.hasAttribute('inert')).toBe(true);
  });

  it('closes the open group when another group is opened', () => {
    const { page, click } = setup();
    const expanded = (label: string) =>
      page.querySelector(`button[aria-label="${label}"]`)!.getAttribute('aria-expanded');
    click('button[aria-label="Master data"]');
    click('button[aria-label="Surveys"]');
    expect(expanded('Surveys')).toBe('true');
    expect(expanded('Master data')).toBe('false');
  });

  it('closes the group of the page being shown when another group is opened', async () => {
    const { fixture, page, router, click } = setup();
    await router.navigateByUrl('/master-data/fields');
    fixture.detectChanges();
    click('button[aria-label="Surveys"]');
    const expanded = (label: string) =>
      page.querySelector(`button[aria-label="${label}"]`)!.getAttribute('aria-expanded');
    expect(expanded('Master data')).toBe('false');
    expect(expanded('Surveys')).toBe('true');
  });

  it('opens the group of the page being shown and marks that page as current', async () => {
    const { fixture, page, router } = setup();
    await router.navigateByUrl('/master-data/fields');
    fixture.detectChanges();
    expect(
      page.querySelector('button[aria-label="Master data"]')!.getAttribute('aria-expanded'),
    ).toBe('true');
    const current = page.querySelector('nav a[aria-current=page]')!;
    expect(current.textContent?.trim()).toBe('Fields');
  });

  it('keeps Security setup open and Resources current on its Permissions tab', async () => {
    const { fixture, page, router } = setup();
    await router.navigateByUrl('/users/resource-action-mapping');
    fixture.detectChanges();
    expect(
      page.querySelector('button[aria-label="Security"]')!.getAttribute('aria-expanded'),
    ).toBe('true');
    expect(page.querySelector('nav a[aria-current=page]')!.textContent!.trim()).toBe('Resources');
  });

  it('collapses the menu to icons and brings it back', () => {
    const { page, click } = setup();
    const nav = () => page.querySelector('nav[aria-label=Main]')!;
    click('button[aria-controls=main-nav]');
    const toggle = page.querySelector('button[aria-controls=main-nav]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-label')).toBe('Expand the menu');
    expect(nav().textContent).not.toContain('Map');
    expect(nav().querySelector('a[aria-label="Map"]')).not.toBeNull();
    click('button[aria-controls=main-nav]');
    expect(nav().textContent).toContain('Map');
  });

  it('shows the branding: the logo and portal name set on Portal branding, and the authority name in the top bar', () => {
    const { fixture, page } = setup();
    expect(page.querySelector('header')!.textContent).not.toContain('Development Authority');
    authority.set('Prayagraj Development Authority');
    portalName.set('PDA GIS Portal');
    logoUrl.set('/api/v1/branding/logo?v=1');
    fixture.detectChanges();
    expect(page.querySelector('header')!.textContent).toContain('Prayagraj Development Authority');
    const aside = page.querySelector('aside')!;
    expect(aside.textContent).toContain('PDA GIS Portal');
    expect(aside.querySelector('img')!.getAttribute('src')).toBe('/api/v1/branding/logo?v=1');
    expect(aside.querySelector('img')!.getAttribute('alt')).toBe('Logo of PDA GIS Portal');
  });

  it('opens a group from the collapsed menu: its icon brings the menu back with that group open', () => {
    const { page, click } = setup();
    click('button[aria-controls=main-nav]');
    const basemapsHidden = () => !!page.querySelector('nav[aria-label=Main] a[href="/basemaps"]')!.closest('[hidden]');
    expect(basemapsHidden()).toBe(true);
    click('button[aria-label="GIS data"]');
    const toggle = page.querySelector('button[aria-controls=main-nav]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(page.querySelector('button[aria-label="GIS data"]')!.getAttribute('aria-expanded')).toBe('true');
    expect(basemapsHidden()).toBe(false);
  });

  it('opens the account menu, closes it with Escape, and returns focus to its button', () => {
    const { fixture, page, click } = setup();
    click('button[aria-label="Account menu"]');
    expect(page.querySelector('[aria-label=Account]')!.textContent).toContain('Change password');
    const button = page.querySelector<HTMLButtonElement>('button[aria-label="Account menu"]')!;
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(page.querySelector('[aria-label=Account]')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('opens My profile from the account menu', () => {
    const { page, click, router } = setup();
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    click('button[aria-label="Account menu"]');
    [...page.querySelectorAll<HTMLButtonElement>('[aria-label=Account] button')]
      .find((b) => b.textContent?.includes('My profile'))!
      .click();
    expect(navigate).toHaveBeenCalledWith(['/profile']);
    navigate.mockRestore();
  });

  it('loads the photo of the session, and shows it in the top bar instead of the initials', () => {
    const { fixture, page } = setup();
    session.set({ ...SESSION, user: { fullName: 'Ravi Kumar', photo: '1764480000000' } });
    fixture.detectChanges();
    expect(showPhoto).toHaveBeenLastCalledWith('1764480000000');
    photo.set('blob:me');
    fixture.detectChanges();
    const account = page.querySelector('button[aria-label="Account menu"]')!;
    expect(account.querySelector('img')!.getAttribute('src')).toBe('blob:me');
    expect(account.textContent).not.toContain('RK');
  });

  it('opens the change-password page from the account menu', () => {
    const { page, click, router } = setup();
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    click('button[aria-label="Account menu"]');
    [...page.querySelectorAll<HTMLButtonElement>('[aria-label=Account] button')]
      .find((b) => b.textContent?.includes('Change password'))!
      .click();
    expect(navigate).toHaveBeenCalledWith(['/change-password']);
  });

  it('signs out and goes to the login page', async () => {
    const { fixture, page, click, router } = setup();
    const navigateByUrl = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    click('button[aria-label="Account menu"]');
    [...page.querySelectorAll<HTMLButtonElement>('[aria-label=Account] button')]
      .find((b) => b.textContent?.includes('Sign out'))!
      .click();
    await fixture.whenStable();
    expect(logout).toHaveBeenCalled();
    expect(navigateByUrl).toHaveBeenCalledWith('/login');
  });

  it('does not build the page again just because the session changed', async () => {
    const { fixture, router } = setup();
    await router.navigateByUrl('/files');
    fixture.detectChanges();
    const before = built;
    session.set({ ...SESSION, csrfToken: 'next' });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(built).toBe(before);
  });

  for (const from of ['/files', '/']) {
    it(`opens / after a switch made on ${from}, and builds the page once for the new access`, async () => {
      const { fixture, router } = setup();
      await router.navigateByUrl(from);
      fixture.detectChanges();
      const before = built;
      session.set({ ...SESSION, csrfToken: 'next' });
      fixture.debugElement.query(By.directive(SwitchAccess)).componentInstance.switched.emit();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(router.url).toBe('/');
      expect(built).toBe(before + 1);
    });
  }
});
