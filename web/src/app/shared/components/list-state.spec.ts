import { TestBed } from '@angular/core/testing';
import { ListState } from './list-state';

describe('ListState', () => {
  function show(loading: boolean, text: string): HTMLElement {
    const fixture = TestBed.createComponent(ListState);
    fixture.componentRef.setInput('loading', loading);
    fixture.componentRef.setInput('text', text);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('says it is loading, as a status, without the empty message', () => {
    const host = show(true, 'No role matches the search.');
    expect(host.querySelector('[role=status]')?.textContent?.trim()).toBe('Loading…');
    expect(host.textContent).not.toContain('No role matches');
  });

  it('shows why the list is empty once loaded', () => {
    const host = show(false, 'No role matches the search.');
    expect(host.querySelector('[role=status]')).toBeNull();
    expect(host.textContent?.trim()).toBe('No role matches the search.');
  });
});
