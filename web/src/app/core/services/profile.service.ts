import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { PasswordOtp } from './auth.service';

const API = '/api/v1/profile';

/** The signed-in user's own details, as My profile shows them. */
export interface Profile {
  username: string;
  employeeCode: string | null;
  fullName: string;
  email: string | null;
  mobile: string | null;
  designation: string | null;
  /** When the photo last changed; null = no photo. */
  photo: string | null;
  roles: { roleName: string; nodeName: string | null }[];
}

/** What the person changes in one Save (the mobile number has its own two steps). */
export interface ProfileFields {
  fullName: string;
  email?: string;
  designation: string;
}

/** The photo's address: a new one after each change, so the browser never shows an old copy. */
export const profilePhotoUrl = (version: string): string =>
  `${API}/photo?v=${encodeURIComponent(version)}`;

/** My profile: details, a new mobile number (current password, then an OTP to the new number) and the photo. */
@Injectable({ providedIn: 'root' })
export class ProfileService {
  private readonly http = inject(HttpClient);
  /** The photo as the page shows it (top bar and My profile share it); null = none, or not loaded. */
  private readonly shown = signal<{ version: string; url: string } | null>(null);
  readonly photoUrl = () => this.shown()?.url ?? null;
  private wanted: string | null = null;

  /**
   * Shows the photo of this version. It is fetched through the API client, like survey photos: a plain <img src> cannot
   * send the tab header that picks this tab's session, so the API would not know who asks. One fetch per change; the
   * copy before is released.
   */
  async showPhoto(version: string | null): Promise<void> {
    this.wanted = version;
    if (version === (this.shown()?.version ?? null)) return;
    if (!version) return this.release(null);
    try {
      const blob = await firstValueFrom(
        this.http.get(profilePhotoUrl(version), { responseType: 'blob' }),
      );
      if (this.wanted === version) this.release({ version, url: URL.createObjectURL(blob) });
    } catch {
      if (this.wanted === version) this.release(null); // the initials stand in
    }
  }

  private release(next: { version: string; url: string } | null): void {
    const old = this.shown();
    this.shown.set(next);
    if (old) URL.revokeObjectURL(old.url);
  }

  get(): Promise<Profile> {
    return firstValueFrom(this.http.get<Profile>(API));
  }

  update(fields: ProfileFields): Promise<Profile> {
    return firstValueFrom(this.http.put<Profile>(API, fields));
  }

  requestMobileOtp(mobile: string, currentPassword: string): Promise<PasswordOtp> {
    return firstValueFrom(
      this.http.post<PasswordOtp>(`${API}/mobile/otp`, { mobile, currentPassword }),
    );
  }

  changeMobile(otpToken: string, otp: string): Promise<{ mobile: string }> {
    return firstValueFrom(this.http.post<{ mobile: string }>(`${API}/mobile`, { otpToken, otp }));
  }

  setPhoto(file: File): Promise<{ photo: string }> {
    const form = new FormData();
    form.append('file', file, file.name);
    return firstValueFrom(this.http.put<{ photo: string }>(`${API}/photo`, form));
  }

  removePhoto(): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/photo`));
  }
}
