import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { deviceInfo } from '../device-info';
import { tab } from '../tab-session';

export interface Assignment {
  assignmentId: number;
  roleName: string;
  nodeName: string | null;
}

export interface Session {
  /** Sent back in the X-CSRF-Token header on every request that changes something. */
  csrfToken: string;
  /** photo: when the profile photo last changed (fetched again after a change); null = no photo. */
  user: { fullName: string; photo: string | null };
  assignment: Assignment;
  /** The one place the session is limited to; null = every place of the user. */
  placeId: number | null;
  permissions: string[];
}

/** What a signed-in user can switch to: their roles, and their places (Access management). */
export interface SessionChoices {
  assignments: Assignment[];
  places: { id: number; name: string }[];
}

export interface Selection {
  status: 'SELECT';
  selectionToken: string;
  assignments: Assignment[];
}

export interface PasswordOtp {
  otpToken: string;
  mobileHint: string;
  expiresInSeconds: number;
}

/** A forgotten-password OTP. No mobile hint: the API does not reveal whether the username exists. */
export type ResetOtp = Omit<PasswordOtp, 'mobileHint'>;

export interface ResetRequired {
  status: 'RESET_REQUIRED';
}

/** Sign-in, step two: an OTP was sent to the registered mobile (every sign-in). */
export interface LoginOtp extends PasswordOtp {
  status: 'OTP';
  /** Seconds before another OTP may be asked for: less than 60 when signing in again goes on to an OTP already sent. */
  resendInSeconds?: number;
}

export type LoginResponse = ({ status: 'OK' } & Session) | Selection | ResetRequired | LoginOtp;

const API = '/api/v1/auth';
/** The session check. A 401 from it is the answer itself, so the interceptor never refreshes on it. */
export const SESSION_API = '/api/v1/session';
/** What counts as the person using the page. Any of these keeps the session's idle timer from running out. */
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
/** At most one keep-alive call per this long while the person is active (the idle timeout is many times longer). */
const KEEP_ALIVE_MS = 60_000;

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly state = signal<Session | null>(null);
  private readonly ended = signal(false);
  private refreshing: Promise<boolean> | null = null;
  /** Counts switches: an answer about the session a switch replaced is dropped instead of undoing the switch. */
  private generation = 0;
  private lastPing = 0;

  constructor() {
    // The server counts a session idle when no request arrives, so the page reports mouse, keyboard and touch use itself.
    for (const name of ACTIVITY_EVENTS) {
      document.addEventListener(name, () => this.onActivity(), { passive: true, capture: true });
    }
  }

  /** The session itself is an httpOnly cookie the page cannot read; the page keeps only who is signed in and what they may do. */
  readonly session = this.state.asReadonly();
  /** The session ended on the server (timed out or ended elsewhere) while this tab was signed in: the shell says so. */
  readonly expired = this.ended.asReadonly();
  readonly csrfToken = computed(() => this.state()?.csrfToken ?? null);

  /** Hides what the signed-in role may not do. The API decides again on every request. */
  readonly can = (permission: string): boolean =>
    this.state()?.permissions.includes(permission) ?? false;

  login(username: string, password: string): Promise<LoginResponse> {
    return this.signIn('login', { username, password });
  }

  /** Sign-in, step two: the OTP sent to the registered mobile. */
  loginOtp(otpToken: string, otp: string): Promise<LoginResponse> {
    return this.signIn('login/otp', { otpToken, otp });
  }

  select(selectionToken: string, assignmentId: number): Promise<LoginResponse> {
    return this.signIn('select', { selectionToken, assignmentId });
  }

  /** Step one of a password change: proves the current password, then an OTP is sent to the registered mobile number. */
  requestPasswordOtp(username: string, currentPassword: string): Promise<PasswordOtp> {
    return firstValueFrom(
      this.http.post<PasswordOtp>(`${API}/change-password/otp`, { username, currentPassword }),
    );
  }

  /** Step two. Works without a session, so a user who must reset their password can use it. Every session of the user ends. */
  async changePassword(
    username: string,
    currentPassword: string,
    newPassword: string,
    otpToken: string,
    otp: string,
  ): Promise<void> {
    await firstValueFrom(
      this.http.post<void>(`${API}/change-password`, {
        username,
        currentPassword,
        newPassword,
        otpToken,
        otp,
      }),
    );
    this.endAfterPasswordChange();
  }

  /** Forgotten password, step one: an OTP goes to the mobile number registered for the username, if there is one. */
  requestResetOtp(username: string): Promise<ResetOtp> {
    return firstValueFrom(this.http.post<ResetOtp>(`${API}/forgot-password/otp`, { username }));
  }

  /** Forgotten password, step two: the OTP proves who the person is. Every session of the user ends. */
  async resetPassword(
    username: string,
    newPassword: string,
    otpToken: string,
    otp: string,
  ): Promise<void> {
    await firstValueFrom(
      this.http.post<void>(`${API}/forgot-password`, { username, newPassword, otpToken, otp }),
    );
    this.endAfterPasswordChange();
  }

  /** The server ended every session of the user: a signed-in tab forgets its own, so Back cannot return to the portal. */
  private endAfterPasswordChange(): void {
    if (this.state() !== null) this.end();
  }

  /**
   * Asks the server who this tab's session cookie belongs to (after a reload, and now and then to keep the session alive).
   * One at a time. A tab that never signed in has no session, so it asks nothing: each tab signs in on its own.
   */
  refresh(): Promise<boolean> {
    if (!tab.signedIn()) {
      return Promise.resolve(false);
    }
    const generation = this.generation;
    this.refreshing ??= firstValueFrom(this.http.get<Session>(SESSION_API))
      .then((session) => {
        if (generation === this.generation) this.state.set(session);
        return true;
      })
      .catch((error: unknown) => {
        if (generation !== this.generation) return true;
        // Only a 401 means the session is gone. A network blip, a restart or a 5xx keeps the tab signed in.
        if (!(error instanceof HttpErrorResponse && error.status === 401))
          return this.state() !== null;
        if (this.state() !== null) this.ended.set(true);
        this.end();
        return false;
      })
      .finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  private onActivity(): void {
    const now = Date.now();
    if (this.state() === null || now - this.lastPing < KEEP_ALIVE_MS) return;
    this.lastPing = now;
    void this.refresh();
  }

  choices(): Promise<SessionChoices> {
    return firstValueFrom(this.http.get<SessionChoices>(`${SESSION_API}/choices`));
  }

  /** Another role and/or place without signing in again: the API opens a new session for this tab and ends this one. */
  async switchTo(assignmentId: number, placeId: number | null): Promise<void> {
    const session = await firstValueFrom(
      this.http.post<Session>(`${SESSION_API}/switch`, {
        assignmentId,
        placeId,
        device: deviceInfo(),
      }),
    );
    this.generation++;
    this.state.set(session);
  }

  async logout(): Promise<void> {
    await firstValueFrom(this.http.post(`${API}/logout`, null)).catch(() => undefined);
    this.end();
  }

  /** The person read that the session ended and goes to sign in. */
  acknowledgeExpiry(): void {
    this.ended.set(false);
  }

  private end(): void {
    this.state.set(null);
    tab.signOut();
  }

  /** Either step can open the session, so both carry the description of this device for the session record. */
  private async signIn(
    step: 'login' | 'login/otp' | 'select',
    body: object,
  ): Promise<LoginResponse> {
    const response = await firstValueFrom(
      this.http.post<LoginResponse>(`${API}/${step}`, { ...body, device: deviceInfo() }),
    );
    if (response.status === 'OK') {
      this.state.set(response);
      tab.signIn();
    }
    return response;
  }
}
