import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { setLang } from '../i18n';
import { BrandingService, DEFAULT_LOGO, pictureUrl } from './branding.service';

const SET = {
  portalName: 'PDA GIS Portal',
  portalNameHi: 'पीडीए जीआईएस पोर्टल',
  authorityName: 'Prayagraj Development Authority',
  authorityNameHi: null,
  logo: '1764480000000',
  background: null,
};

describe('BrandingService', () => {
  const start = () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    return { api: TestBed.inject(BrandingService), http: TestBed.inject(HttpTestingController) };
  };
  afterEach(() => setLang('en'));

  it('shows the built-in logo and name until the branding is read, and keeps them when it cannot be', async () => {
    const { api, http } = start();
    expect(api.logoUrl()).toBe(DEFAULT_LOGO);
    expect(api.portalName()).toBe('GIS Portal');
    expect(api.authorityName()).toBeNull();
    http.expectOne('/api/v1/branding').flush(null, { status: 500, statusText: 'Server Error' });
    await new Promise((resolve) => setTimeout(resolve));
    expect(api.portalName()).toBe('GIS Portal');
  });

  it('uses the names and pictures set, in Hindi when there is a Hindi name, and names the browser tab', async () => {
    const { api, http } = start();
    http.expectOne('/api/v1/branding').flush(SET);
    await new Promise((resolve) => setTimeout(resolve));
    TestBed.tick();
    expect(api.portalName()).toBe('PDA GIS Portal');
    expect(api.logoUrl()).toBe('/api/v1/branding/logo?v=1764480000000');
    expect(api.backgroundUrl()).toBeNull();
    expect(document.title).toBe('PDA GIS Portal');
    setLang('hi');
    expect(api.portalName()).toBe('पीडीए जीआईएस पोर्टल');
    // No Hindi authority name: the English one.
    expect(api.authorityName()).toBe('Prayagraj Development Authority');
  });

  it('saves names and pictures and shows the answer at once', async () => {
    const { api, http } = start();
    http.expectOne('/api/v1/branding').flush(SET);
    const save = api.saveNames({
      portalName: 'X',
      portalNameHi: '',
      authorityName: 'Y',
      authorityNameHi: '',
    });
    const put = http.expectOne({ method: 'PUT', url: '/api/v1/branding' });
    expect(put.request.body).toEqual({
      portalName: 'X',
      portalNameHi: '',
      authorityName: 'Y',
      authorityNameHi: '',
    });
    put.flush({ ...SET, portalName: 'X' });
    await save;
    expect(api.portalName()).toBe('X');
    const upload = api.setPicture('background', new File(['x'], 'bg.jpg', { type: 'image/jpeg' }));
    const picture = http.expectOne({ method: 'PUT', url: '/api/v1/branding/background' });
    expect((picture.request.body as FormData).get('file')).toBeInstanceOf(File);
    picture.flush({ ...SET, background: '2' });
    await upload;
    expect(api.backgroundUrl()).toBe(pictureUrl('background', '2'));
    const remove = api.removePicture('logo');
    http
      .expectOne({ method: 'DELETE', url: '/api/v1/branding/logo' })
      .flush({ ...SET, logo: null });
    await remove;
    expect(api.logoUrl()).toBe(DEFAULT_LOGO);
  });
});
