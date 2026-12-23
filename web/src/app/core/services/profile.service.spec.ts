import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ProfileService, profilePhotoUrl } from './profile.service';

describe('ProfileService', () => {
  it('calls the profile API for details, the mobile number and the photo', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const api = TestBed.inject(ProfileService);
    const http = TestBed.inject(HttpTestingController);

    void api.get();
    expect(http.expectOne('/api/v1/profile').request.method).toBe('GET');
    void api.update({ fullName: 'A', designation: 'B' });
    const update = http.expectOne('/api/v1/profile');
    expect(update.request.method).toBe('PUT');
    expect(update.request.body).toEqual({ fullName: 'A', designation: 'B' });
    void api.requestMobileOtp('9876543210', 'pw');
    expect(http.expectOne('/api/v1/profile/mobile/otp').request.body).toEqual({
      mobile: '9876543210',
      currentPassword: 'pw',
    });
    void api.changeMobile('tok', '123456');
    expect(http.expectOne('/api/v1/profile/mobile').request.body).toEqual({
      otpToken: 'tok',
      otp: '123456',
    });
    void api.setPhoto(new File(['x'], 'me.jpg', { type: 'image/jpeg' }));
    const photo = http.expectOne('/api/v1/profile/photo');
    expect(photo.request.method).toBe('PUT');
    expect((photo.request.body as FormData).get('file')).toBeInstanceOf(File);
    void api.removePhoto();
    expect(http.expectOne('/api/v1/profile/photo').request.method).toBe('DELETE');
    http.verify();
  });

  it('gives the photo a new address after each change', () => {
    expect(profilePhotoUrl('1764480000000')).toBe('/api/v1/profile/photo?v=1764480000000');
  });

  it('loads the photo once per version through the API client and releases the copy before', async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const api = TestBed.inject(ProfileService);
    const http = TestBed.inject(HttpTestingController);
    const create = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:a')
      .mockReturnValueOnce('blob:b');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    const first = api.showPhoto('1');
    http.expectOne('/api/v1/profile/photo?v=1').flush(new Blob(['a']));
    await first;
    expect(api.photoUrl()).toBe('blob:a');
    await api.showPhoto('1'); // the same version: no second fetch
    http.expectNone('/api/v1/profile/photo?v=1');
    const second = api.showPhoto('2');
    http.expectOne('/api/v1/profile/photo?v=2').flush(new Blob(['b']));
    await second;
    expect(api.photoUrl()).toBe('blob:b');
    expect(revoke).toHaveBeenCalledWith('blob:a');
    await api.showPhoto(null);
    expect(api.photoUrl()).toBeNull();
    expect(revoke).toHaveBeenCalledWith('blob:b');
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('falls back to the initials when the photo cannot be loaded', async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const api = TestBed.inject(ProfileService);
    const http = TestBed.inject(HttpTestingController);
    const loading = api.showPhoto('3');
    http
      .expectOne('/api/v1/profile/photo?v=3')
      .flush(null, { status: 404, statusText: 'Not Found' });
    await loading;
    expect(api.photoUrl()).toBeNull();
  });
});
