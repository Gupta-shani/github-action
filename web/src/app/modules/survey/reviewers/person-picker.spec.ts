import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { PersonPicker } from './person-picker';

const people = [
  { userId: 10, fullName: 'Meera Joshi', designation: 'Reviewer' },
  { userId: 11, fullName: 'Ravi Kumar', designation: null },
];

@Component({
  imports: [PersonPicker],
  template: `<app-person-picker label="Reviewer" [source]="source" (chosen)="picked = $event" />`,
})
class Host {
  picked: unknown = undefined;
  asked: string[] = [];
  fail = false;
  source = async (q: string) => {
    this.asked.push(q);
    if (this.fail) throw new Error('down');
    return people.filter((one) => one.fullName.toLowerCase().includes(q.toLowerCase()));
  };
}

describe('Person picker', () => {
  const open = () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const settle = async () => {
      await vi.advanceTimersByTimeAsync(300);
      fixture.detectChanges();
    };
    return { fixture, el, settle };
  };
  afterEach(() => vi.useRealTimers());

  it('asks the server once after a pause in typing, and lists who it finds', async () => {
    const { fixture, el, settle } = open();
    const input = el.querySelector('input')!;
    for (const text of ['r', 'ra', 'rav']) {
      input.value = text;
      input.dispatchEvent(new Event('input'));
    }
    await settle();
    expect(fixture.componentInstance.asked.filter((q) => q === 'rav')).toEqual(['rav']);
    expect(fixture.componentInstance.asked).not.toContain('ra');
    expect([...el.querySelectorAll('[role=option]')].map((o) => o.textContent!.trim())).toEqual([
      'Ravi Kumar',
    ]);
  });

  it('shows the pick as a chip and says so to the screen, and a click on Change empties it', async () => {
    const { fixture, el, settle } = open();
    el.querySelector('input')!.dispatchEvent(new Event('focus'));
    await settle();
    el.querySelectorAll<HTMLElement>('[role=option]')[0]!.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.picked).toMatchObject({ userId: 10 });
    expect(el.textContent).toContain('Meera Joshi');
    expect(el.querySelector('input')).toBeNull();
    [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Change')!.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.picked).toBeNull();
    expect(el.querySelector('input')).not.toBeNull();
  });

  it('says when nobody is found', async () => {
    const { el, settle } = open();
    const input = el.querySelector('input')!;
    input.value = 'zzz';
    input.dispatchEvent(new Event('input'));
    await settle();
    expect(el.textContent).toContain('No one found who can review here.');
  });

  it('moves through the list with the arrow keys, picks with Enter and closes on Escape', async () => {
    const { fixture, el, settle } = open();
    const input = el.querySelector('input')!;
    const press = (key: string) => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
      fixture.detectChanges();
    };
    input.dispatchEvent(new Event('focus'));
    await settle();
    press('ArrowDown');
    press('ArrowDown');
    const options = el.querySelectorAll('[role=option]');
    expect(options[1]!.getAttribute('aria-selected')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBe(options[1]!.id);
    press('Escape');
    expect(el.querySelector('[role=listbox]')).toBeNull();
    press('ArrowDown');
    await settle();
    press('ArrowUp');
    press('Enter');
    expect(fixture.componentInstance.picked).toMatchObject({ userId: 11 });
  });

  it('closes when the box loses the focus', async () => {
    const { fixture, el, settle } = open();
    const input = el.querySelector('input')!;
    input.dispatchEvent(new Event('focus'));
    await settle();
    input.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(el.querySelector('[role=listbox]')).toBeNull();
  });

  it('says when the people cannot be looked up, not that nobody was found', async () => {
    const { fixture, el, settle } = open();
    fixture.componentInstance.fail = true;
    el.querySelector('input')!.dispatchEvent(new Event('focus'));
    await settle();
    expect(el.querySelector('[role=alert]')).not.toBeNull();
    expect(el.textContent).not.toContain('No one found');
  });
});
