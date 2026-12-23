import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { PageHead } from './page-head';

@Component({ template: '' })
class Blank {}

@Component({
  imports: [PageHead],
  template: `<app-page-head title="Users" sub="Everyone who signs in" [detail]="detail">
    <button type="button">Create user</button>
  </app-page-head>`,
})
class Host {
  detail = false;
}

async function setup(url: string, detail = false) {
  TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', component: Blank }])] });
  await TestBed.inject(Router).navigateByUrl(url);
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.detail = detail;
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const crumbs = [...host.querySelectorAll('nav li:not([aria-hidden])')].map((li) => li.textContent?.trim());
  return { host, crumbs };
}

describe('PageHead', () => {
  it('shows the title, the line under it and the actions on the banner', async () => {
    const { host } = await setup('/users/list');
    expect(host.querySelector('app-page-head')?.classList).toContain('page-hero');
    expect(host.querySelector('h1')?.textContent?.trim()).toBe('Users');
    expect(host.querySelector('.page-sub')?.textContent?.trim()).toBe('Everyone who signs in');
    expect(host.querySelector('button')?.textContent?.trim()).toBe('Create user');
  });

  it('shows where the screen sits in the menu, the current page last and not a link', async () => {
    const { host, crumbs } = await setup('/users/list');
    expect(crumbs).toEqual(['Dashboard', 'Users Management', 'Users']);
    expect(host.querySelector('[aria-current=page]')?.tagName).toBe('SPAN');
  });

  it('on a detail page links back to its menu entry and ends with its own title', async () => {
    const { host, crumbs } = await setup('/users/list/7', true);
    expect(crumbs).toEqual(['Dashboard', 'Users Management', 'Users', 'Users']);
    expect(host.querySelector('nav a[href="/users/list"]')).not.toBeNull();
  });

  it('shows no trail on the dashboard', async () => {
    const { host } = await setup('/');
    expect(host.querySelector('nav')).toBeNull();
  });
});
