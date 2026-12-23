import { setLang } from '../../core/i18n';
import { AuthService } from '../../core/services/auth.service';
import type { Profile } from '../../core/services/profile.service';
import { mount } from '../survey/testing';
import { ProfilePage, detailProblems, mobileDigits } from './profile';

const PROFILE: Profile = {
  username: 'shani',
  employeeCode: 'PDA-7',
  fullName: 'Shani Gupta',
  email: 'shani@example.com',
  mobile: '9000000004',
  designation: 'Engineer',
  photo: null,
  roles: [{ roleName: 'Super administrator', nodeName: null }],
};

const refresh = vi.fn(async () => true);
const open = () => {
  const view = mount(ProfilePage, [{ provide: AuthService, useValue: { refresh } }]);
  view.http.expectOne('/api/v1/profile').flush(PROFILE);
  return view;
};

describe('My profile', () => {
  beforeEach(() => {
    refresh.mockClear();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:photo-1');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  });

  it('shows the details, the roles, and what only an administrator changes', async () => {
    const { el, settle } = open();
    await settle();
    expect(el.querySelector('h1')!.textContent).toContain('My profile');
    expect(el.querySelector<HTMLInputElement>('#profile-name')!.value).toBe('Shani Gupta');
    expect(el.querySelector<HTMLInputElement>('#profile-email')!.value).toBe('shani@example.com');
    expect(el.textContent).toContain('PDA-7');
    expect(el.textContent).toContain('Super administrator · All places');
    expect(el.textContent).not.toContain('Last sign-in');
    expect(el.textContent).toContain('9000000004');
    // No photo yet: the initials stand in, and only Upload is offered.
    expect(el.querySelector('[role=img]')!.textContent).toBe('SG');
    expect(el.textContent).toContain('Upload photo');
    expect(el.textContent).not.toContain('Remove photo');
  });

  it('keeps Save off until something changed, shows problems under the boxes on Save, and sends nothing then', async () => {
    const { el, settle, button, type, http } = open();
    await settle();
    expect(button('Save details').disabled).toBe(true);
    type('#profile-name', '  ');
    type('#profile-email', 'not-an-email');
    await settle();
    button('Save details').click();
    await settle();
    expect(el.querySelector('#profile-name-problem')!.textContent).toContain('Enter your full name');
    expect(el.querySelector('#profile-email-problem')!.textContent).toContain('Enter a valid email address');
    expect(el.querySelector('[role=alert]')!.textContent).toContain('Fix 2 things before saving');
    http.expectNone('/api/v1/profile');
  });

  it('saves the details trimmed, without an emptied email, and updates the top bar', async () => {
    const { el, settle, button, type, http } = open();
    await settle();
    type('#profile-name', ' Shani K Gupta ');
    type('#profile-email', '');
    await settle();
    button('Save details').click();
    const save = http.expectOne('/api/v1/profile');
    expect(save.request.method).toBe('PUT');
    expect(save.request.body).toEqual({ fullName: 'Shani K Gupta', designation: 'Engineer' });
    save.flush({ ...PROFILE, fullName: 'Shani K Gupta', email: null });
    await settle();
    expect(el.textContent).toContain('Your details are saved.');
    // A clear success notice, not a line of small text.
    expect(el.querySelector('.notice.notice-ok[role=status]')!.textContent).toContain('Your details are saved.');
    // The message follows a language switch made after it appeared.
    setLang('hi');
    await settle();
    expect(el.textContent).toContain('आपका विवरण सहेज लिया गया।');
    setLang('en');
    await settle();
    expect(refresh).toHaveBeenCalled();
    expect(button('Save details').disabled).toBe(true);
  });

  it('clears a success notice after a few seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const { el, button, type, http, fixture } = open();
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();
      type('#profile-designation', 'Lead');
      fixture.detectChanges();
      button('Save details').click();
      http.expectOne('/api/v1/profile').flush({ ...PROFILE, designation: 'Lead' });
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();
      expect(el.querySelector('.notice-ok')!.textContent).toContain('Your details are saved.');
      await vi.advanceTimersByTimeAsync(6000);
      fixture.detectChanges();
      expect(el.querySelector('.notice-ok')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows what the API refused (an email another user has)', async () => {
    const { el, settle, button, type, http } = open();
    await settle();
    type('#profile-email', 'taken@example.com');
    await settle();
    button('Save details').click();
    http.expectOne('/api/v1/profile').flush({ message: 'That email is already in use' }, { status: 409, statusText: 'Conflict' });
    await settle();
    expect(el.textContent).toContain('That email is already in use');
  });

  it('changes the mobile number in two steps: current password, then the OTP sent to the new number', async () => {
    const { el, settle, button, type, http } = open();
    await settle();
    button('Change mobile number').click();
    await settle();
    button('Send OTP').click();
    await settle();
    expect(el.querySelector('#profile-new-mobile-problem')!.textContent).toContain('Enter the new mobile number');
    expect(el.querySelector('#profile-password-problem')!.textContent).toContain('Enter your current password');
    type('#profile-new-mobile', '9000000004');
    type('#profile-password', 'secret');
    await settle();
    expect(el.querySelector('#profile-new-mobile-problem')!.textContent).toContain('This is already your mobile number');
    type('#profile-new-mobile', '+91 98765 43210');
    await settle();
    button('Send OTP').click();
    const ask = http.expectOne('/api/v1/profile/mobile/otp');
    expect(ask.request.body).toEqual({ mobile: '9876543210', currentPassword: 'secret' });
    ask.flush({ otpToken: 't'.repeat(43), mobileHint: '******3210', expiresInSeconds: 300 });
    await settle();
    expect(el.textContent).toContain('An OTP was sent to ******3210');
    type('#profile-otp', '12345');
    await settle();
    button('Confirm').click();
    await settle();
    expect(el.querySelector('#profile-otp-problem')!.textContent).toContain('The OTP is 6 digits');
    http.expectNone('/api/v1/profile/mobile');
    type('#profile-otp', '123456');
    await settle();
    button('Confirm').click();
    const confirm = http.expectOne('/api/v1/profile/mobile');
    expect(confirm.request.body).toEqual({ otpToken: 't'.repeat(43), otp: '123456' });
    confirm.flush({ mobile: '9876543210' });
    await settle();
    expect(el.textContent).toContain('9876543210');
    expect(el.textContent).toContain('Your mobile number is changed');
    expect(el.querySelector('.notice.notice-ok[role=status]')!.textContent).toContain('Your mobile number is changed');
    expect(el.querySelector('#profile-otp')).toBeNull();
  });

  it('says why the OTP was not sent (a wrong current password)', async () => {
    const { el, settle, button, type, http } = open();
    await settle();
    button('Change mobile number').click();
    await settle();
    type('#profile-new-mobile', '9876543210');
    type('#profile-password', 'wrong');
    await settle();
    button('Send OTP').click();
    http.expectOne('/api/v1/profile/mobile/otp').flush(
      { message: 'The current password is not correct. After 5 wrong tries the account is locked for 15 minutes.' },
      { status: 400, statusText: 'Bad Request' },
    );
    await settle();
    expect(el.textContent).toContain('The current password is not correct');
    expect(el.querySelector('#profile-otp')).toBeNull();
  });

  it('checks a picked photo before sending it, uploads a good one and can remove it', async () => {
    const { el, settle, button, http } = open();
    await settle();
    const picker = el.querySelector<HTMLInputElement>('#profile-photo-file')!;
    const pick = (file: File) => {
      Object.defineProperty(picker, 'files', { value: [file], configurable: true });
      picker.dispatchEvent(new Event('change'));
    };
    pick(new File(['x'], 'scan.pdf', { type: 'application/pdf' }));
    await settle();
    expect(el.textContent).toContain('Choose a JPEG, PNG or WebP picture.');
    pick(new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'big.jpg', { type: 'image/jpeg' }));
    await settle();
    expect(el.textContent).toContain('larger than 2 MB');
    http.expectNone('/api/v1/profile/photo');

    pick(new File(['x'], 'me.jpg', { type: 'image/jpeg' }));
    http.expectOne('/api/v1/profile/photo').flush({ photo: '1764480000000' });
    await settle();
    // Fetched through the API client (it names this tab's session), then shown from memory.
    const image = http.expectOne('/api/v1/profile/photo?v=1764480000000');
    expect(image.request.responseType).toBe('blob');
    image.flush(new Blob(['png']));
    await settle();
    expect(el.querySelector('img')!.getAttribute('src')).toBe('blob:photo-1');
    expect(el.textContent).toContain('Your photo is saved.');
    expect(el.querySelector('.notice.notice-ok[role=status]')!.textContent).toContain('Your photo is saved.');
    expect(refresh).toHaveBeenCalled();

    button('Remove photo').click();
    const remove = http.expectOne('/api/v1/profile/photo');
    expect(remove.request.method).toBe('DELETE');
    remove.flush(null);
    await settle();
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toContain('Your photo is removed.');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo-1');
  });
});

describe('profile rules', () => {
  it('keeps the 10 digits of a typed mobile number', () => {
    expect(mobileDigits('+91 98765 43210')).toBe('9876543210');
    expect(mobileDigits('098765-43210')).toBe('9876543210');
    expect(mobileDigits('9876543210')).toBe('9876543210');
  });

  it('finds the same problems the API refuses', () => {
    expect(detailProblems({ fullName: 'A', email: '', designation: 'B' })).toEqual([]);
    expect(detailProblems({ fullName: 'x'.repeat(101), email: 'a@b', designation: '' }).map((p) => p.message)).toEqual([
      'The full name can be at most 100 characters',
      'Enter a valid email address, like name@example.com',
      'Enter your designation',
    ]);
  });
});
