import { vi } from 'vitest';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RowMenu } from './row-menu';

@Component({
  imports: [RowMenu],
  template: `
    <app-row-menu label="More actions for Naini">
      <button type="button" class="menu-item" role="menuitem" (click)="picked.set('download')">
        Download
      </button>
      <button type="button" class="menu-item" role="menuitem" (click)="picked.set('delete')">
        Delete
      </button>
    </app-row-menu>
  `,
})
class Host {
  readonly picked = signal('');
}

describe('RowMenu', () => {
  function setup() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    // Focus moves only between elements on the page.
    document.body.appendChild(fixture.nativeElement);
    const page = fixture.nativeElement as HTMLElement;
    const trigger = page.querySelector<HTMLButtonElement>('button[aria-haspopup=menu]')!;
    const panel = page.querySelector<HTMLElement>('[role=menu]')!;
    return { fixture, page, trigger, panel };
  }

  it('names its button and points it at the menu', () => {
    const { trigger, panel } = setup();
    expect(trigger.getAttribute('aria-label')).toBe('More actions for Naini');
    expect(trigger.getAttribute('aria-controls')).toBe(panel.id);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(panel.getAttribute('popover')).toBe('auto');
  });

  it('opens on a click, runs the chosen action and closes again', () => {
    const { fixture, trigger, panel } = setup();
    const shown = vi.fn();
    const hidden = vi.fn();
    panel.showPopover = shown;
    panel.hidePopover = hidden;
    trigger.click();
    expect(shown).toHaveBeenCalled();
    panel.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'open' }));
    fixture.detectChanges();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    panel.querySelectorAll<HTMLButtonElement>('.menu-item')[1]!.click();
    expect(fixture.componentInstance.picked()).toBe('delete');
    expect(hidden).toHaveBeenCalled();
  });

  it('moves between the items with the arrow keys, round the ends', () => {
    const { panel } = setup();
    // The test runner cannot open a popover nor focus inside a closed one: show the menu as open.
    panel.removeAttribute('popover');
    const items = [...panel.querySelectorAll<HTMLButtonElement>('.menu-item')];
    items[0]!.focus();
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(document.activeElement).toBe(items[1]);
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(document.activeElement).toBe(items[0]);
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    expect(document.activeElement).toBe(items[1]);
  });
});
