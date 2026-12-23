import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  NonNullableFormBuilder,
  ReactiveFormsModule,
  type ValidatorFn,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { errorMessage } from '../../../core/api-error';
import { AuthService, type PasswordOtp, type ResetOtp } from '../../../core/services/auth.service';
import { AuthStage } from '../components/auth-stage';
import { type Key, t } from '../../../core/i18n';

// The API enforces the same limits and the character-class rules; these only save the user a round trip.
const USERNAME_MAX_LENGTH = 20;
const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 64;
const OTP_LENGTH = 6;
const RESEND_SECONDS = 60; // the API refuses a new OTP sooner than this

type Step = 'verify' | 'reset';
type FieldName = 'username' | 'currentPassword' | 'otp' | 'newPassword' | 'confirm';

const REQUIRED: Record<FieldName, string> = {
  username: 'Enter your username.',
  currentPassword: 'Enter your current password.',
  otp: 'Enter the OTP.',
  newPassword: 'Enter a new password.',
  confirm: 'Repeat the new password.',
};

const PASSWORD_FIELDS = [
  {
    name: 'currentPassword',
    step: 'verify',
    label: 'Current password',
    autocomplete: 'current-password',
  },
  {
    name: 'newPassword',
    step: 'reset',
    label: 'New password',
    autocomplete: 'new-password',
  },
  {
    name: 'confirm',
    step: 'reset',
    label: 'Confirm new password',
    autocomplete: 'new-password',
  },
] as const;

/** Words and runs that the first guesses of any attacker contain. The API (password-policy.ts) has the same list. */
const WEAK_PARTS = [
  'password',
  'passw0rd',
  'admin',
  'welcome',
  'qwerty',
  'asdf',
  'abcdef',
  '123456',
  '654321',
];

/** What a strong password needs, shown as a checklist that ticks while the person types. The API checks the same rules. */
const PASSWORD_RULES: { label: Key; met: (password: string, username: string) => boolean }[] = [
  { label: 'At least {0} characters', met: (p) => p.length >= PASSWORD_MIN_LENGTH },
  { label: 'An uppercase letter (A-Z)', met: (p) => /[A-Z]/.test(p) },
  { label: 'A lowercase letter (a-z)', met: (p) => /[a-z]/.test(p) },
  { label: 'A digit (0-9)', met: (p) => /\d/.test(p) },
  { label: 'A special character (! @ # - _)', met: (p) => /[^A-Za-z0-9]/.test(p) },
  {
    label: 'Does not contain your username',
    met: (p, u) => !u.trim() || !p.toLowerCase().includes(u.trim().toLowerCase()),
  },
  {
    label: 'No common words (password, admin, 123456)',
    met: (p) => !WEAK_PARTS.some((part) => p.toLowerCase().includes(part)),
  },
];

const passwordsMatch: ValidatorFn = (form) =>
  form.get('newPassword')?.value === form.get('confirm')?.value ? null : { mismatch: true };

const strongPassword: ValidatorFn = (form) => {
  const password = String(form.get('newPassword')?.value ?? '');
  const username = String(form.get('username')?.value ?? '');
  return PASSWORD_RULES.every((rule) => rule.met(password, username)) ? null : { weak: true };
};

@Component({
  selector: 'app-change-password',
  imports: [ReactiveFormsModule, RouterLink, AuthStage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './change-password.html',
  styleUrl: './change-password.css',
})
export class ChangePassword {
  protected readonly t = t;
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly fb = inject(NonNullableFormBuilder);
  private timer: ReturnType<typeof setInterval> | undefined;

  // The login page sends the username along when the account must reset its password.
  private readonly handover = this.router.currentNavigation()?.extras.state as
    { username?: string; forced?: boolean } | undefined;
  private readonly forced = this.handover?.forced === true;

  protected readonly usernameMaxLength = USERNAME_MAX_LENGTH;
  protected readonly passwordMaxLength = PASSWORD_MAX_LENGTH;
  protected readonly otpLength = OTP_LENGTH;
  /** Forgot password (route data): step one asks only for the username, and the OTP alone proves who the person is. */
  protected readonly forgot = inject(ActivatedRoute).snapshot.data['forgot'] === true;
  protected readonly passwordFields = this.forgot
    ? PASSWORD_FIELDS.filter((field) => field.name !== 'currentPassword')
    : PASSWORD_FIELDS;
  private readonly stepOne: FieldName[] = this.forgot
    ? ['username']
    : ['username', 'currentPassword'];

  protected readonly form = this.fb.group(
    {
      username: [this.handover?.username ?? '', Validators.required],
      currentPassword: ['', Validators.required],
      otp: ['', [Validators.required, Validators.pattern(new RegExp(`^\\d{${OTP_LENGTH}}$`))]],
      newPassword: ['', Validators.required],
      confirm: ['', Validators.required],
    },
    { validators: [passwordsMatch, strongPassword] },
  );
  private readonly values = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });
  protected readonly passwordMinLength = PASSWORD_MIN_LENGTH;
  /** The checklist under the new password: every rule, and whether the typed password meets it. */
  protected readonly rules = computed(() => {
    const { newPassword = '', username = '' } = this.values();
    return PASSWORD_RULES.map((rule) => ({
      label: rule.label,
      // Nothing typed yet: no rule is met, not even "does not contain your username".
      met: newPassword.length > 0 && rule.met(newPassword, username),
    }));
  });
  /** How many rules the new password meets, as the bar under it: red, orange, lime, then green when all are met. */
  protected readonly strength = computed(() => {
    const rules = this.rules();
    const met = rules.filter((rule) => rule.met).length;
    const share = met / rules.length;
    const color =
      share <= 2 / 7 ? '#d92d20' : share <= 4 / 7 ? '#f79009' : share < 1 ? '#84cc16' : '#12b76a';
    return { width: share * 100, color };
  });
  protected readonly step = signal<Step>('verify');
  protected readonly challenge = signal<PasswordOtp | ResetOtp | null>(null);
  protected readonly resendIn = signal(0);
  protected readonly error = signal('');
  protected readonly busy = signal(false);
  protected readonly done = signal(false);
  protected readonly showPasswords = signal(false);
  protected readonly capsLock = signal(false);
  protected readonly shaking = signal(false);

  /** The three steps along the top of the card and where the person is. */
  protected readonly steps = computed(() => {
    const at = this.done() ? 3 : this.step() === 'verify' ? 1 : 2;
    const labels = [this.forgot ? 'Username' : 'Current password', 'Code and password', 'Done'];
    return labels.map((label, i) => ({
      label,
      state: at > i + 1 || (this.done() && i === 2) ? 'done' : at === i + 1 ? 'on' : '',
    }));
  });

  protected readonly subtitle = computed(() => {
    const challenge = this.challenge();
    if (this.step() === 'reset' && challenge) {
      const minutes = Math.round(challenge.expiresInSeconds / 60);
      // The API does not say whether the username exists, so there is no number to show.
      if (!('mobileHint' in challenge)) {
        return t(
          'If the username is registered, a 6-digit code has been sent. It works for {0} minutes.',
          minutes,
        );
      }
      return t(
        'A 6-digit code was sent to {0}. It works for {1} minutes.',
        challenge.mobileHint,
        minutes,
      );
    }
    if (this.forgot) {
      return 'Enter your username. We will send a 6-digit code to the mobile number saved with your account.';
    }
    return this.forced
      ? 'Your password must be changed before you can sign in.'
      : 'Enter your current password. An OTP is then sent to your registered mobile number.';
  });
  protected readonly submitLabel = computed(() => {
    const verifying = this.step() === 'verify';
    if (this.busy()) {
      return verifying ? 'Sending OTP…' : 'Saving…';
    }
    return verifying ? 'Send code' : 'Save new password';
  });
  protected readonly title = computed(() => {
    if (this.done()) return 'Password changed';
    if (this.step() === 'reset') return 'Check your phone';
    return this.forgot ? 'Forgot your password?' : 'Change password';
  });
  /** After a Save that was refused on this page: every field still wrong, as a list above the fields. */
  private readonly tried = signal(false);

  constructor() {
    inject(DestroyRef).onDestroy(() => clearInterval(this.timer));
  }

  protected errorOf(name: FieldName): string | null {
    const control = this.form.controls[name];
    if (!control.touched) {
      return null;
    }
    if (control.hasError('required')) {
      return REQUIRED[name];
    }
    if (name === 'otp' && control.hasError('pattern')) {
      return t('The OTP has {0} digits.', OTP_LENGTH);
    }
    if (name === 'newPassword' && this.form.hasError('weak')) {
      return 'The password does not meet every rule below.';
    }
    if (name === 'confirm' && this.form.hasError('mismatch')) {
      return 'The two new passwords are different.';
    }
    return null;
  }

  /** Browser autofill sends plain keydown/keyup events, which have no Caps Lock state: only real key presses count. */
  protected checkCaps(event: Event): void {
    if (event instanceof KeyboardEvent) {
      this.capsLock.set(event.getModifierState('CapsLock'));
    }
  }

  /** The list above the fields once Save was pressed: the message of each field that is still wrong. */
  protected problems(): string[] {
    if (!this.tried()) return [];
    const names: FieldName[] =
      this.step() === 'verify' ? this.stepOne : ['otp', 'newPassword', 'confirm'];
    return names.map((name) => this.errorOf(name)).filter((message) => message !== null);
  }

  /** Back to step one: a different username (or details), a new code. */
  protected startAgain(): void {
    clearInterval(this.timer);
    this.resendIn.set(0);
    this.challenge.set(null);
    this.error.set('');
    this.tried.set(false);
    for (const name of ['otp', 'newPassword', 'confirm'] as const) this.form.controls[name].reset();
    this.step.set('verify');
  }

  protected goToSignIn(): Promise<boolean> {
    return this.router.navigateByUrl('/login');
  }

  protected onSubmit(): Promise<void> {
    return this.step() === 'verify' ? this.sendOtp() : this.submit();
  }

  /** Asks for an OTP; also used to ask for a new one. The API sends it only after the current password is proven. */
  protected async sendOtp(): Promise<void> {
    if (!this.valid(this.stepOne)) {
      return;
    }
    await this.attempt(async () => {
      const { username, currentPassword } = this.form.getRawValue();
      this.challenge.set(
        this.forgot
          ? await this.auth.requestResetOtp(username.trim())
          : await this.auth.requestPasswordOtp(username.trim(), currentPassword),
      );
      this.form.controls.otp.reset();
      this.step.set('reset');
      this.startCountdown();
    });
  }

  private async submit(): Promise<void> {
    if (!this.valid(['otp', 'newPassword', 'confirm'])) {
      return;
    }
    await this.attempt(async () => {
      const { username, currentPassword, newPassword, otp } = this.form.getRawValue();
      const otpToken = this.challenge()!.otpToken;
      await (this.forgot
        ? this.auth.resetPassword(username.trim(), newPassword, otpToken, otp)
        : this.auth.changePassword(username.trim(), currentPassword, newPassword, otpToken, otp));
      this.done.set(true);
    });
  }

  private async attempt(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      await work();
    } catch (e) {
      this.shaking.set(true);
      setTimeout(() => this.shaking.set(false), 500);
      this.error.set(errorMessage(e, 'Invalid username or current password.'));
    } finally {
      this.busy.set(false);
    }
  }

  private valid(names: FieldName[]): boolean {
    for (const name of names) {
      this.form.controls[name].markAsTouched();
    }
    const ok =
      names.every((name) => this.form.controls[name].valid) &&
      (this.step() === 'verify' ||
        (!this.form.hasError('mismatch') && !this.form.hasError('weak')));
    this.tried.set(!ok);
    return ok;
  }

  private startCountdown(): void {
    clearInterval(this.timer);
    this.resendIn.set(RESEND_SECONDS);
    this.timer = setInterval(() => {
      this.resendIn.update((seconds) => seconds - 1);
      if (this.resendIn() === 0) {
        clearInterval(this.timer);
      }
    }, 1000);
  }
}
