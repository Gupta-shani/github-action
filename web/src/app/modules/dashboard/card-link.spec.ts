import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { vi } from 'vitest';
import { CardLink } from './card-link';

@Component({
  imports: [CardLink],
  template: `<div class="a" [appCardLink]="['/files']"></div>
    <div class="b" [appCardLink]="null"></div>`,
})
class Host {}

describe('CardLink', () => {
  const create = () => {
    const navigate = vi.fn().mockResolvedValue(true);
    TestBed.configureTestingModule({ providers: [{ provide: Router, useValue: { navigate } }] });
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = (c: string) => (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(c)!;
    return { navigate, a: el('.a'), b: el('.b') };
  };

  it('makes the card a link that opens its list on a click, Enter and Space', () => {
    const { navigate, a } = create();
    expect(a.getAttribute('role')).toBe('link');
    expect(a.tabIndex).toBe(0);
    expect(a.classList).toContain('kc-link');
    a.click();
    a.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    a.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    expect(navigate).toHaveBeenCalledTimes(3);
    expect(navigate).toHaveBeenCalledWith(['/files']);
  });

  it('leaves a card without a link as a plain card', () => {
    const { navigate, b } = create();
    expect(b.getAttribute('role')).toBeNull();
    expect(b.hasAttribute('tabindex')).toBe(false);
    b.click();
    b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(navigate).not.toHaveBeenCalled();
  });
});
