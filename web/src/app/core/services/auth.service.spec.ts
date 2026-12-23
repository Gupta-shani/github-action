import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { authInterceptor } from '../auth.interceptor';
import { tab } from '../tab-session';
import { AuthService } from './auth.service';

const SESSION = {
  csrfToken: 'csrf',
  permissions: ['user_admin.VIEW'],
  user: { fullName: 'Ravi Kumar', photo: null },
  assignment: {
    assignmentId: 6,
    roleName: 'District Magistrate',
    nodeName: 'Lucknow',
  },
  placeId: null,
};

describe('AuthService', () => {
  let auth: AuthService;
  let http: HttpTestingController;

  beforeEach(() => {
    tab.signOut();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => tab.signOut());

  const signIn = async () => {
    const response = auth.login('ravi.kumar', 'Old-Password#12');
    http.expectOne('/api/v1/auth/login').flush({ status: 'OK', ...SESSION });
    await response;
  };

  it('tells the server the person is active, at most once a minute', async () => {
    await signIn();
    document.dispatchEvent(new Event('pointermove'));
    http.expectOne('/api/v1/session').flush(SESSION);
    document.dispatchEvent(new Event('keydown'));
    http.expectNone('/api/v1/session');
  });

  it('sends nothing for activity while signed out', () => {
    document.dispatchEvent(new Event('pointermove'));
    http.expectNone('/api/v1/session');
  });

  it('knows which permissions the signed-in role carries', async () => {
    expect(auth.can('user_admin.VIEW')).toBe(false);
    await signIn();
    expect(auth.can('user_admin.VIEW')).toBe(true);
    expect(auth.can('user_admin.UPDATE')).toBe(false);
  });

  it('forgets the session after a password change, as the server ended every session of the user', async () => {
    await signIn();
    const change = auth.changePassword(
      'ravi.kumar',
      'Old-Password#12',
      'New-Password#34',
      'tok',
      '123456',
    );
    http.expectOne('/api/v1/auth/change-password').flush(null);
    await change;
    expect(auth.session()).toBeNull();
    expect(tab.signedIn()).toBe(false);
    expect(auth.expired()).toBe(false);
  });

  it('keeps the session when the password change is refused', async () => {
    await signIn();
    const change = auth.changePassword('ravi.kumar', 'wrong', 'New-Password#34', 'tok', '000000');
    http
      .expectOne('/api/v1/auth/change-password')
      .flush({ message: 'Wrong OTP' }, { status: 400, statusText: 'Bad Request' });
    await expect(change).rejects.toBeTruthy();
    expect(auth.session()).not.toBeNull();
  });

  it('lists the roles and places the user can switch to', async () => {
    const answer = auth.choices();
    const choices = { assignments: [SESSION.assignment], places: [{ id: 3, name: 'Zone 1' }] };
    http.expectOne('/api/v1/session/choices').flush(choices);
    expect(await answer).toEqual(choices);
  });

  it('switches role and place and takes on the new session the API answers with', async () => {
    await signIn();
    const done = auth.switchTo(7, 3);
    const req = http.expectOne('/api/v1/session/switch');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toMatchObject({ assignmentId: 7, placeId: 3 });
    const next = {
      ...SESSION,
      csrfToken: 'next',
      placeId: 3,
      permissions: [],
      assignment: { assignmentId: 7, roleName: 'Surveyor', nodeName: 'Zone 1' },
    };
    req.flush(next);
    await done;
    expect(auth.session()).toEqual(next);
    expect(auth.csrfToken()).toBe('next');
    expect(auth.can('user_admin.VIEW')).toBe(false);
  });

  it('keeps the switched session when a refresh about the old one answers late', async () => {
    await signIn();
    const late = auth.refresh();
    const asked = http.expectOne('/api/v1/session');
    const done = auth.switchTo(7, 3);
    http.expectOne('/api/v1/session/switch').flush({ ...SESSION, csrfToken: 'next', placeId: 3 });
    await done;
    asked.flush(SESSION);
    expect(await late).toBe(true);
    expect(auth.csrfToken()).toBe('next');
  });

  it('stays signed in when a refresh about the old session is refused after a switch', async () => {
    await signIn();
    const late = auth.refresh();
    const asked = http.expectOne('/api/v1/session');
    const done = auth.switchTo(7, 3);
    http.expectOne('/api/v1/session/switch').flush({ ...SESSION, csrfToken: 'next', placeId: 3 });
    await done;
    asked.flush({}, { status: 401, statusText: 'Unauthorized' });
    await late;
    expect(auth.csrfToken()).toBe('next');
    expect(tab.signedIn()).toBe(true);
  });

  it('does not ask the API to restore a session in a tab that never signed in', async () => {
    expect(await auth.refresh()).toBe(false);
    http.expectNone('/api/v1/session');
  });

  it('restores the session through the session cookie once this tab has signed in', async () => {
    await signIn();
    const restored = auth.refresh();
    const asked = http.expectOne('/api/v1/session');
    expect(asked.request.method).toBe('GET');
    asked.flush({ ...SESSION, csrfToken: 'newer' });
    expect(await restored).toBe(true);
    expect(auth.csrfToken()).toBe('newer');
  });

  it('stops asking after the server refuses the session, because the cookie is gone', async () => {
    await signIn();
    expect(auth.expired()).toBe(false);
    const failed = auth.refresh();
    http.expectOne('/api/v1/session').flush({}, { status: 401, statusText: 'Unauthorized' });
    expect(await failed).toBe(false);
    expect(auth.expired()).toBe(true);
    auth.acknowledgeExpiry();
    expect(auth.expired()).toBe(false);
    expect(await auth.refresh()).toBe(false);
    http.expectNone('/api/v1/session');
  });

  it('stays signed in when the session check fails for another reason than a 401', async () => {
    await signIn();
    const failed = auth.refresh();
    http.expectOne('/api/v1/session').error(new ProgressEvent('error'));
    expect(await failed).toBe(true);
    expect(auth.expired()).toBe(false);
    expect(auth.session()).not.toBeNull();
    const busy = auth.refresh();
    http.expectOne('/api/v1/session').flush({}, { status: 503, statusText: 'Unavailable' });
    expect(await busy).toBe(true);
    expect(auth.expired()).toBe(false);
  });

  it('stops asking after sign-out', async () => {
    await signIn();
    const out = auth.logout();
    http.expectOne('/api/v1/auth/logout').flush(null, { status: 204, statusText: 'No Content' });
    await out;
    expect(await auth.refresh()).toBe(false);
    http.expectNone('/api/v1/session');
    expect(auth.session()).toBeNull();
    expect(auth.expired()).toBe(false);
  });

  it('answers a reload after the session ended, with the interceptor in place (it once waited on itself forever)', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
    await signIn();
    const restored = auth.refresh();
    http.expectOne('/api/v1/session').flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(await restored).toBe(false);
    http.expectNone('/api/v1/session');
  });
});
