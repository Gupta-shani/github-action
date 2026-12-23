import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { ChangePassword } from './change-password';

const CHALLENGE = {
  otpToken: 'token-43-characters-long-0123456789abcdefgh',
  mobileHint: 'XXXXXX0002',
  expiresInSeconds: 300,
};

describe('ChangePassword', () => {
  function setup() {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(ChangePassword);
    const page: HTMLElement = fixture.nativeElement;
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    const fill = (values: Record<string, string>) => {
      for (const [id, value] of Object.entries(values)) {
        const input = page.querySelector<HTMLInputElement>(`#${id}`)!;
        input.value = value;
        input.dispatchEvent(new Event('input'));
      }
    };
    const submit = () => {
      page.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
      fixture.detectChanges();
    };
    const text = () => page.textContent ?? '';
    const settle = (check: () => void) =>
      vi.waitFor(() => {
        fixture.detectChanges();
        check();
      });
    /** Step one done: the API has sent the OTP and the page asks for it. */
    const reachStepTwo = async () => {
      fill({ username: 'ravi.kumar', currentPassword: 'Old-Password#12' });
      submit();
      http.expectOne('/api/v1/auth/change-password/otp').flush(CHALLENGE);
      await settle(() => expect(page.querySelector('#otp')).not.toBeNull());
    };
    return { fixture, page, fill, submit, text, settle, reachStepTwo, http };
  }

  const reset = { otp: '123456', newPassword: 'Correct-Horse12', confirm: 'Correct-Horse12' };

  it('offers "Back to sign in" in step one and "Start again" in step two, which returns to step one', async () => {
    const { page, fixture, reachStepTwo } = setup();
    const back = page.querySelector<HTMLAnchorElement>('a[href="/login"]');
    expect(back?.textContent?.trim()).toBe('Back to sign in');
    await reachStepTwo();
    const again = [...page.querySelectorAll<HTMLButtonElement>('button.fp-link')].find((b) =>
      b.textContent!.includes('Start again'),
    )!;
    again.click();
    fixture.detectChanges();
    expect(page.querySelector('#otp')).toBeNull();
    expect(page.querySelector('#currentPassword')).not.toBeNull();
  });

  it('shows the three steps and where the person is', async () => {
    const { page, reachStepTwo } = setup();
    const states = () => [...page.querySelectorAll('.fp-dot')].map((dot) => dot.className.trim());
    expect(states()).toEqual(['fp-dot on', 'fp-dot', 'fp-dot']);
    await reachStepTwo();
    expect(states()).toEqual(['fp-dot done', 'fp-dot on', 'fp-dot']);
  });

  it('limits the username to 20 and the current password to 64 characters', () => {
    const { page } = setup();
    expect(page.querySelector('#username')?.getAttribute('maxlength')).toBe('20');
    expect(page.querySelector('#currentPassword')?.getAttribute('maxlength')).toBe('64');
  });

  it('names what is missing in step one and sends nothing', () => {
    const { page, submit, http } = setup();
    submit();
    expect(page.querySelectorAll('.fp-err').length).toBe(2);
    expect(page.querySelectorAll('.fp-sum li').length).toBe(2);
    http.expectNone('/api/v1/auth/change-password/otp');
  });

  it('asks for the OTP with the username and current password, then shows where it was sent', async () => {
    const { page, fill, submit, text, settle, http } = setup();
    fill({ username: ' ravi.kumar ', currentPassword: 'Old-Password#12' });
    submit();
    const request = http.expectOne('/api/v1/auth/change-password/otp');
    expect(request.request.body).toEqual({
      username: 'ravi.kumar',
      currentPassword: 'Old-Password#12',
    });
    request.flush(CHALLENGE);
    await settle(() => expect(text()).toContain('XXXXXX0002'));
    expect(page.querySelector('#otp')).not.toBeNull();
    expect(page.querySelector('#currentPassword')).toBeNull();
    expect(text()).toContain('It works for 5 minutes');
  });

  it('cannot ask for a new OTP until the wait is over', async () => {
    const { reachStepTwo, text } = setup();
    await reachStepTwo();
    expect(text()).toContain('You can ask for a new code in 60 s');
  });

  it('checks the OTP, the new password and the repeat before calling the API', async () => {
    const { page, fill, submit, text, reachStepTwo, http, fixture } = setup();
    await reachStepTwo();
    expect(page.querySelector('#otp')?.getAttribute('maxlength')).toBe('6');
    expect(page.querySelector('#newPassword')?.getAttribute('maxlength')).toBe('64');
    submit();
    expect(page.querySelectorAll('.fp-err').length).toBe(3);
    fill({ ...reset, otp: '12' });
    submit();
    expect(text()).toContain('The OTP has 6 digits.');
    fill({ ...reset, newPassword: 'Aa1!aaaa', confirm: 'Aa1!aaaa' });
    submit();
    expect(text()).toContain('The password does not meet every rule below.');
    fill({ ...reset, newPassword: 'My-Password#2026', confirm: 'My-Password#2026' });
    submit();
    expect(text()).toContain('The password does not meet every rule below.');
    fill({ ...reset, confirm: 'Something-Else1!' });
    submit();
    fixture.detectChanges();
    expect(text()).toContain('The two new passwords are different.');
    http.expectNone('/api/v1/auth/change-password');
  });

  it('sends the username, both passwords, the OTP and its token, then offers the way to sign in', async () => {
    const { fixture, fill, submit, text, settle, reachStepTwo, http } = setup();
    const navigateByUrl = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    await reachStepTwo();
    fill(reset);
    submit();
    const request = http.expectOne('/api/v1/auth/change-password');
    expect(request.request.body).toEqual({
      username: 'ravi.kumar',
      currentPassword: 'Old-Password#12',
      newPassword: 'Correct-Horse12',
      otpToken: CHALLENGE.otpToken,
      otp: '123456',
    });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await settle(() => expect(text()).toContain('Password changed'));
    expect(navigateByUrl).not.toHaveBeenCalled();
    expect(text()).toContain('You were signed out of every device for your safety.');
    fixture.nativeElement.querySelector('button.fp-btn').click();
    expect(navigateByUrl).toHaveBeenCalledWith('/login');
  });

  it('ticks each strong-password rule while the new password is typed, and shows an example', async () => {
    const { page, fill, fixture, reachStepTwo } = setup();
    await reachStepTwo();
    const met = () =>
      [...page.querySelectorAll('#password-rules li')].map((li) => li.classList.contains('ok'));
    expect(page.querySelectorAll('#password-rules li').length).toBe(7);
    expect(page.querySelector('.fp-eg')?.textContent).toContain('Neem#Tree-2026');
    expect(page.querySelector('#newPassword')?.getAttribute('aria-describedby')).toContain(
      'password-rules',
    );
    // length, upper, lower, digit, special, not the username, no common words
    expect(met()).toEqual([false, false, false, false, false, false, false]);
    fill({ newPassword: 'abc' });
    fixture.detectChanges();
    expect(met()).toEqual([false, false, true, false, false, true, true]);
    fill({ newPassword: 'Ravi.Kumar-2026x' });
    fixture.detectChanges();
    expect(met()).toEqual([true, true, true, true, true, false, true]);
    fill({ newPassword: 'Qwerty#Lucknow9' });
    fixture.detectChanges();
    expect(met()).toEqual([true, true, true, true, true, true, false]);
    fill({ newPassword: 'Neem#Tree-2026' });
    fixture.detectChanges();
    expect(met().every(Boolean)).toBe(true);
  });

  it('hides the example while the list of problems shows, so the card still fits', async () => {
    const { page, submit, reachStepTwo } = setup();
    await reachStepTwo();
    const example = () => page.querySelector<HTMLElement>('.fp-eg')!;
    expect(example().hidden).toBe(false);
    submit();
    expect(page.querySelector('.fp-sum')?.textContent).toContain('Before saving:');
    expect(example().hidden).toBe(true);
    expect(page.querySelectorAll('#password-rules li').length).toBe(7);
  });

  it("shows the server's reason, such as a wrong OTP, and stays on step two", async () => {
    const { page, fill, submit, settle, reachStepTwo, http } = setup();
    await reachStepTwo();
    fill(reset);
    submit();
    http
      .expectOne('/api/v1/auth/change-password')
      .flush(
        { message: 'Incorrect OTP. 2 tries left.' },
        { status: 400, statusText: 'Bad Request' },
      );
    await settle(() =>
      expect(page.querySelector('[role=alert]')?.textContent).toContain('2 tries left'),
    );
    expect(page.querySelector('#otp')).not.toBeNull();
  });

  it('shows the API wording when no OTP can be sent', async () => {
    const { page, fill, submit, settle, http } = setup();
    fill({ username: 'ravi.kumar', currentPassword: 'Old-Password#12' });
    submit();
    http.expectOne('/api/v1/auth/change-password/otp').flush(
      {
        message:
          'No valid mobile number is registered for this account. Contact the administrator.',
      },
      { status: 403, statusText: 'Forbidden' },
    );
    await settle(() =>
      expect(page.querySelector('[role=alert]')?.textContent).toContain(
        'Contact the administrator',
      ),
    );
    expect(page.querySelector('#otp')).toBeNull();
  });

  describe('in forgot-password mode', () => {
    function forgotSetup() {
      TestBed.configureTestingModule({
        providers: [
          provideRouter([]),
          provideHttpClient(),
          provideHttpClientTesting(),
          { provide: ActivatedRoute, useValue: { snapshot: { data: { forgot: true } } } },
        ],
      });
      const fixture = TestBed.createComponent(ChangePassword);
      const page: HTMLElement = fixture.nativeElement;
      fixture.detectChanges();
      const fill = (values: Record<string, string>) => {
        for (const [id, value] of Object.entries(values)) {
          const input = page.querySelector<HTMLInputElement>(`#${id}`)!;
          input.value = value;
          input.dispatchEvent(new Event('input'));
        }
      };
      const submit = () => {
        page.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
        fixture.detectChanges();
      };
      const settle = (check: () => void) =>
        vi.waitFor(() => {
          fixture.detectChanges();
          check();
        });
      return { fixture, page, fill, submit, settle, http: TestBed.inject(HttpTestingController) };
    }

    it('asks only for the username, then sends it for an OTP', async () => {
      const { page, fill, submit, settle, http } = forgotSetup();
      expect(page.querySelector('h2.fp-h')?.textContent).toContain('Forgot your password?');
      expect(page.querySelector('#currentPassword')).toBeNull();
      submit();
      expect(page.querySelectorAll('.fp-err').length).toBe(1);
      http.expectNone('/api/v1/auth/forgot-password/otp');
      fill({ username: ' ravi.kumar ' });
      submit();
      const request = http.expectOne('/api/v1/auth/forgot-password/otp');
      expect(request.request.body).toEqual({ username: 'ravi.kumar' });
      request.flush({ otpToken: CHALLENGE.otpToken, expiresInSeconds: 300 });
      await settle(() => expect(page.querySelector('#otp')).not.toBeNull());
      expect(page.textContent).toContain('If the username is registered');
      expect(page.textContent).toContain('It works for 5 minutes');
    });

    it('resets with the OTP and the new password only, then offers the way to sign in', async () => {
      const { page, fill, submit, settle, http } = forgotSetup();
      fill({ username: 'ravi.kumar' });
      submit();
      http
        .expectOne('/api/v1/auth/forgot-password/otp')
        .flush({ otpToken: CHALLENGE.otpToken, expiresInSeconds: 300 });
      await settle(() => expect(page.querySelector('#otp')).not.toBeNull());
      expect(page.querySelector('button[type=submit]')?.textContent).toContain('Save new password');
      fill(reset);
      submit();
      const request = http.expectOne('/api/v1/auth/forgot-password');
      expect(request.request.body).toEqual({
        username: 'ravi.kumar',
        newPassword: 'Correct-Horse12',
        otpToken: CHALLENGE.otpToken,
        otp: '123456',
      });
      request.flush(null, { status: 204, statusText: 'No Content' });
      await settle(() =>
        expect(page.querySelector('h2.fp-h')?.textContent).toContain('Password changed'),
      );
    });
  });

  const FIELD = 'currentPassword';
  const create = () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(ChangePassword);
    fixture.detectChanges();
    return fixture;
  };

  describe('the Caps Lock warning', () => {
    function typeInto(fixture: ComponentFixture<unknown>, fieldId: string, event: Event) {
      fixture.nativeElement.querySelector(`#${fieldId}`).dispatchEvent(event);
    }

    it('ignores the plain keydown and keyup events that browser autofill sends', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const fixture = create();
      typeInto(fixture, FIELD, new Event('keydown'));
      typeInto(fixture, FIELD, new Event('keyup'));
      await fixture.whenStable();
      expect(errors).not.toHaveBeenCalled();
      errors.mockRestore();
    });

    it('still warns when Caps Lock is really on', async () => {
      const fixture = create();
      typeInto(fixture, FIELD, new KeyboardEvent('keydown', { modifierCapsLock: true }));
      await fixture.whenStable();
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Caps Lock is on.');
    });
  });
});
