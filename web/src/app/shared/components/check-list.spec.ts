import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CheckList } from './check-list';

@Component({
  imports: [CheckList],
  template: `<span id="label">Villages</span>
    <app-check-list
      labelledBy="label"
      emptyText="Nothing to choose"
      [options]="options()"
      [selected]="selected()"
      (selectedChange)="selected.set($event)"
    />`,
})
class Host {
  readonly options = signal([
    { id: 7, name: 'Rampur' },
    { id: 9, name: 'Sohawal' },
    { id: 12, name: 'Ramgarh' },
  ]);
  readonly selected = signal<number[]>([9]);
}

describe('CheckList', () => {
  function setup() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const names = () =>
      [...el.querySelectorAll('li label')].map((label) =>
        [...label.querySelectorAll('span')].map((span) => span.textContent!.trim()).join(' '),
      );
    const box = (name: string) =>
      [...el.querySelectorAll('li label')]
        .find((label) => label.textContent?.includes(name))!
        .querySelector('input') as HTMLInputElement;
    const search = (text: string) => {
      const input = el.querySelector('input[type=search]') as HTMLInputElement;
      input.value = text;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    return { fixture, el, names, box, search };
  }

  it('lists every option with its number, ticks the selected ones and is named by its label', () => {
    const { el, names, box } = setup();
    expect(names()).toEqual(['Rampur #7', 'Sohawal #9', 'Ramgarh #12']);
    expect(box('Sohawal').checked).toBe(true);
    expect(box('Rampur').checked).toBe(false);
    expect(el.querySelector('[role=group]')!.getAttribute('aria-labelledby')).toBe('label');
    expect(el.textContent).toContain('1 selected');
  });

  it('adds and removes a choice', () => {
    const { fixture, el, box } = setup();
    box('Rampur').click();
    fixture.detectChanges();
    expect(fixture.componentInstance.selected()).toEqual([9, 7]);
    box('Sohawal').click();
    fixture.detectChanges();
    expect(fixture.componentInstance.selected()).toEqual([7]);
    expect(el.textContent).toContain('1 selected');
  });

  it('keeps every tick of quick clicks made before the page has redrawn', () => {
    const { fixture, el, box } = setup();
    box('Rampur').click();
    box('Ramgarh').click();
    fixture.detectChanges();
    expect(fixture.componentInstance.selected()).toEqual([9, 7, 12]);
    expect(el.textContent).toContain('3 selected');
  });

  it('finds options by name or by number, and keeps the choices made', () => {
    const { names, search, box, fixture } = setup();
    search('ram');
    expect(names()).toEqual(['Rampur #7', 'Ramgarh #12']);
    search('#12');
    expect(names()).toEqual(['Ramgarh #12']);
    box('Ramgarh').click();
    fixture.detectChanges();
    expect(fixture.componentInstance.selected()).toEqual([9, 12]);
    search('xyz');
    expect(names()).toEqual([]);
  });

  it('is closed as a dropdown button that names the chosen options, and opens the list as a popover', () => {
    const { fixture, el, box } = setup();
    const trigger = el.querySelector('button.select-trigger') as HTMLButtonElement;
    const panel = el.querySelector('[popover]') as HTMLElement;
    expect(trigger.getAttribute('popovertarget')).toBe(panel.id);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-labelledby')).toBe(`label ${panel.id}-value`);
    expect(trigger.textContent!.trim()).toBe('Sohawal');
    box('Rampur').click();
    box('Ramgarh').click();
    fixture.detectChanges();
    const [names, count] = [...trigger.querySelectorAll('span')].map((span) =>
      span.textContent!.trim(),
    );
    expect([names, count]).toEqual(['Rampur, Sohawal, Ramgarh', '3']);
    box('Rampur').click();
    box('Sohawal').click();
    box('Ramgarh').click();
    fixture.detectChanges();
    expect(trigger.textContent!.trim()).toBe('Choose…');
  });

  it('says why there is nothing to choose', () => {
    const { fixture, el } = setup();
    fixture.componentInstance.options.set([]);
    fixture.detectChanges();
    expect(el.textContent).toContain('Nothing to choose');
  });
});
