import {
  ChangeDetectionStrategy,
  Component,
  type WritableSignal,
  computed,
  inject,
  signal,
} from '@angular/core';
import { errorMessage } from '../../core/api-error';
import { t } from '../../core/i18n';
import { AuthService } from '../../core/services/auth.service';
import { type Profile, ProfileService } from '../../core/services/profile.service';
import { ProblemList } from '../../shared/components/problem-list';
import { FormProblems, type Problem } from '../../shared/form-problems';
import { initials } from '../../shared/initials';

/** The photo the API takes: JPEG, PNG or WebP, at most 2 MB (checked here first so a wrong file is not sent at all). */
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SESSION_ENDED = 'Your session has ended. Sign in again.';

/** "+91 98765 43210" and "098765 43210" become the 10 digits the API keeps; anything else is left for the check to refuse. */
export function mobileDigits(typed: string): string {
  const digits = typed.replace(/[\s-]/g, '').replace(/^(\+91|0091|91(?=\d{10}$)|0(?=\d{10}$))/, '');
  return digits;
}

/** The problems of the details form, as the API checks them. */
export function detailProblems(form: {
  fullName: string;
  email: string;
  designation: string;
}): Problem[] {
  const problems: Problem[] = [];
  if (!form.fullName.trim())
    problems.push({ id: 'profile-name', box: 'Full name', message: 'Enter your full name' });
  else if (form.fullName.trim().length > 100)
    problems.push({
      id: 'profile-name',
      box: 'Full name',
      message: 'The full name can be at most 100 characters',
    });
  if (form.email.trim() && !EMAIL.test(form.email.trim()))
    problems.push({
      id: 'profile-email',
      box: 'Email',
      message: 'Enter a valid email address, like name@example.com',
    });
  if (!form.designation.trim())
    problems.push({
      id: 'profile-designation',
      box: 'Designation',
      message: 'Enter your designation',
    });
  else if (form.designation.trim().length > 100)
    problems.push({
      id: 'profile-designation',
      box: 'Designation',
      message: 'The designation can be at most 100 characters',
    });
  return problems;
}

/**
 * My profile: the signed-in user's photo and details. Name, email and designation are saved at once; a new mobile number
 * needs the current password and an OTP sent to the new number (it is where password OTPs go). Username, employee code and
 * roles are shown only: administrators set them.
 */
import { PageHead } from '../../shared/components/page-head';

@Component({
  selector: 'app-profile',
  imports: [PageHead, ProblemList],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './profile.html',
})
export class ProfilePage {
  protected readonly t = t;
  private readonly api = inject(ProfileService);
  private readonly auth = inject(AuthService);

  protected readonly profile = signal<Profile | null>(null);
  protected readonly loadError = signal('');
  protected readonly initials = computed(() => initials(this.profile()?.fullName ?? ''));
  /** Shared with the top bar: fetched through the API client (an <img src> cannot name this tab's session). */
  protected readonly photoUrl = this.api.photoUrl;

  // Messages are kept in English and shown with t.any, so they follow a language switch.

  // Details
  protected readonly fullName = signal('');
  protected readonly email = signal('');
  protected readonly designation = signal('');
  protected readonly detailsSaved = signal('');
  protected readonly detailsError = signal('');
  protected readonly savingDetails = signal(false);
  protected readonly details = new FormProblems(() =>
    detailProblems({
      fullName: this.fullName(),
      email: this.email(),
      designation: this.designation(),
    }),
  );
  protected readonly detailsChanged = computed(() => {
    const p = this.profile();
    return (
      !!p &&
      (this.fullName().trim() !== p.fullName ||
        this.email().trim() !== (p.email ?? '') ||
        this.designation().trim() !== (p.designation ?? ''))
    );
  });

  // Photo
  protected readonly photoBusy = signal(false);
  protected readonly photoMessage = signal('');
  protected readonly photoError = signal('');

  // Mobile number
  protected readonly mobileStep = signal<'closed' | 'request' | 'otp'>('closed');
  protected readonly newMobile = signal('');
  protected readonly password = signal('');
  protected readonly otp = signal('');
  protected readonly otpToken = signal('');
  protected readonly mobileHint = signal('');
  protected readonly mobileBusy = signal(false);
  protected readonly mobileError = signal('');
  protected readonly mobileSaved = signal('');
  protected readonly mobile = new FormProblems(() => {
    const problems: Problem[] = [];
    if (this.mobileStep() === 'request') {
      const digits = mobileDigits(this.newMobile());
      if (!digits)
        problems.push({
          id: 'profile-new-mobile',
          box: 'New mobile number',
          message: 'Enter the new mobile number',
        });
      else if (!/^[6-9]\d{9}$/.test(digits))
        problems.push({
          id: 'profile-new-mobile',
          box: 'New mobile number',
          message: 'Enter a valid 10-digit mobile number',
        });
      else if (digits === this.profile()?.mobile)
        problems.push({
          id: 'profile-new-mobile',
          box: 'New mobile number',
          message: 'This is already your mobile number',
        });
      if (!this.password())
        problems.push({
          id: 'profile-password',
          box: 'Current password',
          message: 'Enter your current password',
        });
    } else if (this.mobileStep() === 'otp' && !/^\d{6}$/.test(this.otp().trim())) {
      problems.push({ id: 'profile-otp', box: 'OTP', message: 'The OTP is 6 digits' });
    }
    return problems;
  });

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      this.take(await this.api.get());
    } catch (error) {
      this.loadError.set(errorMessage(error, SESSION_ENDED));
    }
  }

  private take(profile: Profile): void {
    this.profile.set(profile);
    void this.api.showPhoto(profile.photo);
    this.fullName.set(profile.fullName);
    this.email.set(profile.email ?? '');
    this.designation.set(profile.designation ?? '');
  }

  protected async saveDetails(): Promise<void> {
    if (this.savingDetails()) return;
    this.detailsSaved.set('');
    this.detailsError.set('');
    if (!this.details.check()) return;
    this.savingDetails.set(true);
    try {
      this.take(
        await this.api.update({
          fullName: this.fullName().trim(),
          designation: this.designation().trim(),
          ...(this.email().trim() ? { email: this.email().trim() } : {}),
        }),
      );
      this.details.reset();
      this.flash(this.detailsSaved, 'Your details are saved.');
      void this.auth.refresh(); // the name in the top bar
    } catch (error) {
      this.detailsError.set(errorMessage(error, SESSION_ENDED));
    } finally {
      this.savingDetails.set(false);
    }
  }

  protected undoDetails(): void {
    const p = this.profile();
    if (p) this.take(p);
    this.details.reset();
    this.detailsSaved.set('');
    this.detailsError.set('');
  }

  /** A picked file is checked here, then sent at once; the top bar shows the new photo after. */
  protected async pickPhoto(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = ''; // the same file can be picked again after a refusal
    if (!file || this.photoBusy()) return;
    this.photoMessage.set('');
    this.photoError.set('');
    if (!PHOTO_TYPES.includes(file.type)) {
      this.photoError.set('Choose a JPEG, PNG or WebP picture.');
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      this.photoError.set('The picture is larger than 2 MB. Choose a smaller one.');
      return;
    }
    this.photoBusy.set(true);
    try {
      const { photo } = await this.api.setPhoto(file);
      this.profile.update((p) => (p ? { ...p, photo } : p));
      await this.api.showPhoto(photo);
      this.flash(this.photoMessage, 'Your photo is saved.');
      void this.auth.refresh();
    } catch (error) {
      this.photoError.set(errorMessage(error, SESSION_ENDED));
    } finally {
      this.photoBusy.set(false);
    }
  }

  protected async removePhoto(): Promise<void> {
    if (this.photoBusy()) return;
    this.photoMessage.set('');
    this.photoError.set('');
    this.photoBusy.set(true);
    try {
      await this.api.removePhoto();
      this.profile.update((p) => (p ? { ...p, photo: null } : p));
      void this.api.showPhoto(null);
      this.flash(this.photoMessage, 'Your photo is removed.');
      void this.auth.refresh();
    } catch (error) {
      this.photoError.set(errorMessage(error, SESSION_ENDED));
    } finally {
      this.photoBusy.set(false);
    }
  }

  protected startMobile(): void {
    this.newMobile.set('');
    this.password.set('');
    this.otp.set('');
    this.mobileError.set('');
    this.mobileSaved.set('');
    this.mobile.reset();
    this.mobileStep.set('request');
    setTimeout(() => document.getElementById('profile-new-mobile')?.focus());
  }

  protected cancelMobile(): void {
    this.mobileStep.set('closed');
    this.password.set('');
    this.otp.set('');
    this.mobileError.set('');
    this.mobile.reset();
  }

  /** Step one: the current password, and the OTP goes to the new number. "Send again" uses this too. */
  protected async sendOtp(): Promise<void> {
    if (this.mobileBusy()) return;
    this.mobileError.set('');
    if (this.mobileStep() === 'request' && !this.mobile.check()) return;
    this.mobileBusy.set(true);
    try {
      const sent = await this.api.requestMobileOtp(mobileDigits(this.newMobile()), this.password());
      this.otpToken.set(sent.otpToken);
      this.mobileHint.set(sent.mobileHint);
      this.otp.set('');
      this.mobile.reset();
      this.mobileStep.set('otp');
      setTimeout(() => document.getElementById('profile-otp')?.focus());
    } catch (error) {
      this.mobileError.set(errorMessage(error, SESSION_ENDED));
    } finally {
      this.mobileBusy.set(false);
    }
  }

  protected async confirmMobile(): Promise<void> {
    if (this.mobileBusy()) return;
    this.mobileError.set('');
    if (!this.mobile.check()) return;
    this.mobileBusy.set(true);
    try {
      const { mobile } = await this.api.changeMobile(this.otpToken(), this.otp().trim());
      this.profile.update((p) => (p ? { ...p, mobile } : p));
      this.cancelMobile();
      this.flash(this.mobileSaved, 'Your mobile number is changed. Password OTPs now go to it.');
    } catch (error) {
      this.mobileError.set(errorMessage(error, SESSION_ENDED));
    } finally {
      this.mobileBusy.set(false);
    }
  }

  /** A success notice, gone after a few seconds as on the other screens (unless another message replaced it meanwhile). */
  private flash(message: WritableSignal<string>, text: string): void {
    message.set(text);
    setTimeout(() => message() === text && message.set(''), 6000);
  }
}
