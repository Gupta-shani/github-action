import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { returnPath } from '../../../core/return-path';
import { errorMessage } from '../../../core/api-error';
import {
  AuthService,
  type LoginOtp,
  type LoginResponse,
  type Selection,
} from '../../../core/services/auth.service';
import { AuthStage } from '../components/auth-stage';
import { type Key, t } from '../../../core/i18n';

@Component({
  selector: 'app-login',
  imports: [ReactiveFormsModule, RouterLink, AuthStage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './login.html',
  styleUrl: './login.css',
})
export class Login {
  protected readonly t = t;
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  /** A survey photo or plot page a link asked for before sign-in (see returnPath); else the home page. */
  private readonly next =
    returnPath(inject(ActivatedRoute).snapshot.queryParamMap.get('next')) ?? '/';
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly credentials = this.fb.group({
    username: ['', Validators.required],
    password: ['', Validators.required],
  });
  protected readonly pick = this.fb.group({ assignmentId: 0 });
  /** Step two of every sign-in: the OTP sent to the registered mobile. */
  protected readonly otpStep = signal<LoginOtp | null>(null);
  protected readonly otpForm = this.fb.group({
    code: ['', [Validators.required, Validators.pattern(/^\d{6}$/)]],
  });
  protected readonly code = this.otpForm.controls.code;
  /** A new OTP may be asked for once a minute (the API's limit); the button says how long is left. */
  protected readonly resendIn = signal(0);
  private resendTimer: ReturnType<typeof setInterval> | undefined;
  private readonly stopTimer = inject(DestroyRef).onDestroy(() => clearInterval(this.resendTimer));
  protected readonly selection = signal<Selection | null>(null);
  protected readonly error = signal('');
  protected readonly busy = signal(false);
  protected readonly showPassword = signal(false);
  protected readonly capsLock = signal(false);
  protected readonly leaving = signal(false);

  protected showError(name: 'username' | 'password'): boolean {
    const control = this.credentials.controls[name];
    return control.invalid && control.touched;
  }

  /** The one line under the title: the API's refusal, else what is missing, else the Caps Lock warning. */
  protected message(): { text: string; warn: boolean } | null {
    if (this.error()) return { text: this.error(), warn: false };
    const missing: Key[] = [];
    if (this.otpStep()) {
      if (this.code.invalid && this.code.touched) missing.push('Enter the 6-digit OTP.');
    } else if (!this.selection()) {
      if (this.showError('username')) missing.push('Enter your username.');
      if (this.showError('password')) missing.push('Enter your password.');
    }
    if (missing.length) return { text: missing.map((key) => t(key)).join(' '), warn: false };
    return this.capsLock() && !this.otpStep() && !this.selection()
      ? { text: t('Caps Lock is on.'), warn: true }
      : null;
  }

  /** Browser autofill sends plain keydown/keyup events, which have no Caps Lock state: only real key presses count. */
  protected checkCaps(event: Event): void {
    if (event instanceof KeyboardEvent) {
      this.capsLock.set(event.getModifierState('CapsLock'));
    }
  }

  protected signIn(): Promise<void> {
    if (this.credentials.invalid) {
      this.credentials.markAllAsTouched();
      return Promise.resolve();
    }
    const { username, password } = this.credentials.getRawValue();
    return this.run(() => this.auth.login(username.trim(), password));
  }

  /** Step two: the OTP. Then the role to work under, or the portal. */
  protected verifyOtp(step: LoginOtp): Promise<void> {
    if (this.code.invalid) {
      this.code.markAsTouched();
      return Promise.resolve();
    }
    return this.run(() => this.auth.loginOtp(step.otpToken, this.code.value.trim()));
  }

  /** A new OTP: the username and password typed in step one are sent again (they are kept only on this page). */
  protected resend(): Promise<void> {
    if (this.resendIn() > 0) return Promise.resolve();
    return this.signIn();
  }

  protected choose(choice: Selection): Promise<void> {
    return this.run(() =>
      this.auth.select(choice.selectionToken, this.pick.getRawValue().assignmentId),
    );
  }

  protected back(): void {
    this.selection.set(null);
    this.otpStep.set(null);
    this.code.reset();
    this.error.set('');
    this.credentials.controls.password.reset();
  }

  private startResendWait(seconds: number): void {
    clearInterval(this.resendTimer);
    this.resendIn.set(seconds);
    this.resendTimer = setInterval(() => {
      this.resendIn.update((s) => s - 1);
      if (this.resendIn() <= 0) clearInterval(this.resendTimer);
    }, 1000);
  }

  private async run(call: () => Promise<LoginResponse>): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      const response = await call();
      if (response.status === 'RESET_REQUIRED') {
        await this.router.navigate(['/change-password'], {
          state: { username: this.credentials.getRawValue().username.trim(), forced: true },
        });
      } else if (response.status === 'OTP') {
        this.otpStep.set(response);
        this.code.reset();
        this.startResendWait(response.resendInSeconds ?? 60);
        setTimeout(() => document.getElementById('otp')?.focus());
      } else if (response.status === 'SELECT') {
        this.otpStep.set(null);
        this.selection.set(response);
        this.pick.setValue({ assignmentId: response.assignments[0]!.assignmentId });
      } else {
        this.leaving.set(true);
        await new Promise((resolve) => setTimeout(resolve, 450));
        await this.router.navigateByUrl(this.next);
      }
    } catch (e) {
      if (e instanceof HttpErrorResponse && e.status === 401) {
        this.selection.set(null);
        this.otpStep.set(null);
      }
      this.error.set(
        errorMessage(
          e,
          'Incorrect username or password, or the sign-in expired. Check your details and try again.',
        ),
      );
    } finally {
      this.busy.set(false);
    }
  }
}
