import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { SessionEnded } from './session-ended';

describe('SessionEnded', () => {
  function setup(url = '/map') {
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function () {
      if (this.hasAttribute('open')) {
        this.removeAttribute('open');
        this.dispatchEvent(new Event('close'));
      }
    };
    const expired = signal(false);
    const auth = { expired, acknowledgeExpiry: vi.fn(() => expired.set(false)) };
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: AuthService, useValue: auth }] });
    const router = TestBed.inject(Router);
    vi.spyOn(router, 'url', 'get').mockReturnValue(url);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(SessionEnded);
    fixture.detectChanges();
    const dialog = (fixture.nativeElement as HTMLElement).querySelector('dialog')!;
    return { fixture, dialog, expired, auth, navigate };
  }

  it('stays closed while the session lives', () => {
    const { dialog } = setup();
    expect(dialog.open).toBe(false);
  });

  it('says the session ended and takes the person to sign in', () => {
    const { fixture, dialog, expired, auth, navigate } = setup();
    expired.set(true);
    fixture.detectChanges();
    expect(dialog.open).toBe(true);
    expect(dialog.textContent).toContain('Your session has ended. Sign in again.');
    [...dialog.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Sign in again')!.click();
    expect(auth.acknowledgeExpiry).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(['/login'], {});
  });

  it('comes back to the plot page after signing in again', () => {
    const { fixture, dialog, expired, navigate } = setup('/survey/plots/3/9');
    expired.set(true);
    fixture.detectChanges();
    dialog.close();
    expect(navigate).toHaveBeenCalledWith(['/login'], { queryParams: { next: '/survey/plots/3/9' } });
  });
});
