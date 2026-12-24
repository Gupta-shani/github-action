import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { tab } from '../../../core/tab-session';
import { Login } from './login';

describe('Login', () => {
  // The spec files of one worker share a window: a tab left signed in still answers its pagehide in the next file.
  afterEach(() => tab.signOut());

  async function submitCredentials(next?: string) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...(next === undefined
          ? []
          : [
              {
                provide: ActivatedRoute,
                useValue: { snapshot: { queryParamMap: convertToParamMap({ next }) } },
              },
            ]),
      ],
    });
    const fixture = TestBed.createComponent(Login);
    const page: HTMLElement = fixture.nativeElement;
    fixture.detectChanges();
    for (const [name, value] of [
      ['username', 'ravi.kumar'],
      ['password', 'secret'],
    ]) {
      const input = page.querySelector<HTMLInputElement>(`input[formControlName=${name}]`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();
    page.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    return { fixture, page, http: TestBed.inject(HttpTestingController) };
  }

  const settle = async (fixture: { whenStable(): Promise<unknown>; detectChanges(): void }) => {
    await fixture.whenStable();
    fixture.detectChanges();
  };

  it('offers the assignments when the account has several', async () => {
    const { fixture, page, http } = await submitCredentials();
    http.expectOne('/api/v1/auth/login').flush({
      status: 'SELECT',
      selectionToken: 't',
      assignments: [
        {
          assignmentId: 6,
          roleName: 'District Magistrate',
          nodeName: 'Lucknow',
        },
        { assignmentId: 8, roleName: 'Exporter', nodeName: 'Kanpur Nagar' },
      ],
    });
    await settle(fixture);
    expect(page.querySelector('select#assignment')).not.toBeNull();
    expect(page.querySelector('input[formControlName=username]')).toBeNull();
  });

  it('sends the user to change-password, with the username, when a reset is required', async () => {
    const { fixture, http } = await submitCredentials();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    http.expectOne('/api/v1/auth/login').flush({ status: 'RESET_REQUIRED' });
    await settle(fixture);
    expect(navigate).toHaveBeenCalledWith(['/change-password'], {
      state: { username: 'ravi.kumar', forced: true },
    });
  });

  it('opens the survey photo a link asked for after sign-in, and only such a page', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      for (const [next, expected] of [
        ['/survey/photos/5', '/survey/photos/5'],
        ['//evil.example/x', '/'],
      ] as const) {
        TestBed.resetTestingModule();
        const { fixture, http } = await submitCredentials(next);
        const go = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
        http
          .expectOne('/api/v1/auth/login')
          .flush({ status: 'OK', permissions: [], user: { fullName: 'R' }, csrfToken: 'c' });
        await fixture.whenStable();
        await vi.runAllTimersAsync();
        expect(go).toHaveBeenCalledWith(expected);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  describe('sign-in OTP (every sign-in)', () => {
    const OTP_STEP = {
      status: 'OTP',
      otpToken: 't'.repeat(43),
      mobileHint: 'XXXXXX0004',
      expiresInSeconds: 300,
    };
    const typeCode = (fixture: ComponentFixture<Login>, value: string) => {
      const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('#otp')!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    const submit = (page: HTMLElement) =>
      page.querySelector<HTMLButtonElement>('button[type=submit]')!.click();

    it('asks for the OTP sent to the masked mobile after a right password, and opens the portal after it', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
      try {
        const { fixture, page, http } = await submitCredentials();
        const go = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
        http.expectOne('/api/v1/auth/login').flush(OTP_STEP);
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(page.querySelector('h2.title')!.textContent).toContain('Enter the OTP');
        expect(page.textContent).toContain('XXXXXX0004');
        expect(page.querySelector('input[formControlName=password]')).toBeNull();
        // Nothing is sent until the code is six digits.
        typeCode(fixture, '12a');
        submit(page);
        fixture.detectChanges();
        expect(page.querySelector('[role=alert]')!.textContent).toContain('Enter the 6-digit OTP.');
        http.expectNone('/api/v1/auth/login/otp');
        typeCode(fixture, '123456');
        submit(page);
        const second = http.expectOne('/api/v1/auth/login/otp');
        expect(second.request.body).toMatchObject({ otpToken: 't'.repeat(43), otp: '123456' });
        second.flush({
          status: 'OK',
          permissions: [],
          user: { fullName: 'R', photo: null },
          csrfToken: 'c',
        });
        await vi.advanceTimersByTimeAsync(1000);
        expect(go).toHaveBeenCalledWith('/');
      } finally {
        vi.useRealTimers();
      }
    });

    it('waits only the seconds the API gives when signing in again goes on to an OTP already sent', async () => {
      const { fixture, page, http } = await submitCredentials();
      http
        .expectOne('/api/v1/auth/login')
        .flush({ ...OTP_STEP, expiresInSeconds: 260, resendInSeconds: 20 });
      await settle(fixture);
      expect(page.querySelector('#otp')).not.toBeNull();
      expect(page.textContent).toContain('Send again in 20 s');
    });

    it('says what is wrong with the OTP and stays on the OTP step', async () => {
      const { fixture, page, http } = await submitCredentials();
      http.expectOne('/api/v1/auth/login').flush(OTP_STEP);
      await settle(fixture);
      typeCode(fixture, '000000');
      submit(page);
      http
        .expectOne('/api/v1/auth/login/otp')
        .flush(
          { message: 'Incorrect OTP. 2 tries left.' },
          { status: 400, statusText: 'Bad Request' },
        );
      await settle(fixture);
      expect(page.querySelector('[role=alert]')!.textContent).toContain(
        'Incorrect OTP. 2 tries left.',
      );
      expect(page.querySelector('#otp')).not.toBeNull();
    });

    it('offers a new OTP only after a minute, by sending the username and password again', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
      try {
        const { fixture, page, http } = await submitCredentials();
        http.expectOne('/api/v1/auth/login').flush(OTP_STEP);
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        const again = () =>
          [...page.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
            b.textContent!.includes('Send again'),
          )!;
        expect(again().disabled).toBe(true);
        expect(again().textContent).toContain('Send again in 60 s');
        await vi.advanceTimersByTimeAsync(60_000);
        fixture.detectChanges();
        expect(again().disabled).toBe(false);
        again().click();
        expect(http.expectOne('/api/v1/auth/login').request.body).toMatchObject({
          username: 'ravi.kumar',
          password: 'secret',
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it('goes back to the username and password', async () => {
      const { fixture, page, http } = await submitCredentials();
      http.expectOne('/api/v1/auth/login').flush(OTP_STEP);
      await settle(fixture);
      [...page.querySelectorAll<HTMLButtonElement>('button')]
        .find((b) => b.textContent!.includes('Back to sign in'))!
        .click();
      fixture.detectChanges();
      expect(page.querySelector('#otp')).toBeNull();
      expect(page.querySelector('input[formControlName=password]')).not.toBeNull();
    });
  });

  it("shows the portal's name over the picture and the line under the title", () => {
    const page: HTMLElement = create().nativeElement;
    expect(page.querySelector('app-auth-stage .brand')!.textContent).toContain('GIS Portal');
    expect(page.querySelector('.lead')!.textContent).toContain(
      'Sign in to access maps and spatial data',
    );
  });

  it('links to forgot-password, not change-password, from the sign-in form', () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(Login);
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    expect(page.querySelector('a[href="/forgot-password"]')?.textContent).toContain(
      'Forgot password?',
    );
    expect(page.querySelector('a[href="/change-password"]')).toBeNull();
  });

  it('shows one message for a wrong username or password', async () => {
    const { fixture, page, http } = await submitCredentials();
    http
      .expectOne('/api/v1/auth/login')
      .flush({ message: 'Invalid credentials' }, { status: 401, statusText: 'Unauthorized' });
    await settle(fixture);
    expect(page.querySelector('[role=alert]')?.textContent).toContain(
      'Incorrect username or password',
    );
  });

  const FIELD = 'password';
  const create = () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(Login);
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
