import { mount } from '../../survey/testing';
import { BrandingPage, nameProblems } from './branding';

const SAVED = {
  portalName: 'PDA GIS Portal',
  portalNameHi: null,
  authorityName: 'Prayagraj Development Authority',
  authorityNameHi: null,
  logo: null,
  background: null,
};

const open = async () => {
  const view = mount(BrandingPage);
  // The app reads the branding once; the page reads it again to fill its boxes.
  view.http.match('/api/v1/branding').forEach((r) => r.flush(SAVED));
  await view.settle();
  return view;
};

describe('Portal branding page', () => {
  it('fills the boxes with the names saved and shows the default pictures', async () => {
    const { el } = await open();
    expect(el.querySelector('h1')!.textContent).toContain('Portal branding');
    expect(el.querySelector<HTMLInputElement>('#brand-portal')!.value).toBe('PDA GIS Portal');
    expect(el.querySelector<HTMLInputElement>('#brand-authority')!.value).toBe(
      'Prayagraj Development Authority',
    );
    expect(el.querySelector<HTMLInputElement>('#brand-authority-hi')!.value).toBe('');
    expect(el.textContent).toContain('Drawn scene');
    // Already the default: nothing to put back.
    expect(el.textContent).not.toContain('Use the default');
  });

  it('keeps Save off until a name changes, then saves all four and shows a notice that clears', async () => {
    const { el, http, type, button, settle } = await open();
    expect(button('Save names').disabled).toBe(true);
    type('#brand-authority-hi', ' प्रयागराज विकास प्राधिकरण ');
    await settle();
    button('Save names').click();
    const put = http.expectOne({ method: 'PUT', url: '/api/v1/branding' });
    expect(put.request.body).toEqual({
      portalName: 'PDA GIS Portal',
      portalNameHi: '',
      authorityName: 'Prayagraj Development Authority',
      authorityNameHi: ' प्रयागराज विकास प्राधिकरण ',
    });
    put.flush({ ...SAVED, authorityNameHi: 'प्रयागराज विकास प्राधिकरण' });
    await settle();
    expect(el.querySelector('.notice-ok')!.textContent).toContain('Names saved.');
    expect(button('Save names').disabled).toBe(true);
  });

  it('shows a name that is too long under its box and sends nothing', async () => {
    const { el, http, type, button, settle } = await open();
    type('#brand-portal', 'x'.repeat(61));
    await settle();
    button('Save names').click();
    await settle();
    expect(el.querySelector('#brand-portal-problem')!.textContent).toContain(
      'at most 60 characters',
    );
    http.expectNone({ method: 'PUT', url: '/api/v1/branding' });
  });

  it('checks a picked picture before sending it, uploads a good one and can put the default back', async () => {
    const { el, http, button, settle } = await open();
    const picker = el.querySelector<HTMLInputElement>('#brand-background-file')!;
    const pick = (file: File) => {
      Object.defineProperty(picker, 'files', { value: [file], configurable: true });
      picker.dispatchEvent(new Event('change'));
    };
    pick(new File(['x'], 'bg.png', { type: 'image/png' }));
    await settle();
    expect(el.textContent).toContain('Choose a JPEG or WebP picture for the background.');
    pick(new File([new Uint8Array(3 * 1024 * 1024 + 1)], 'bg.jpg', { type: 'image/jpeg' }));
    await settle();
    expect(el.textContent).toContain('larger than 3 MB');
    http.expectNone({ method: 'PUT', url: '/api/v1/branding/background' });

    pick(new File(['x'], 'bg.jpg', { type: 'image/jpeg' }));
    http
      .expectOne({ method: 'PUT', url: '/api/v1/branding/background' })
      .flush({ ...SAVED, background: '9' });
    await settle();
    expect(el.textContent).toContain('Background saved.');
    expect(el.querySelector('img[alt="Sign-in background"]')!.getAttribute('src')).toBe(
      '/api/v1/branding/background?v=9',
    );
    button('Use the default').click();
    http.expectOne({ method: 'DELETE', url: '/api/v1/branding/background' }).flush(SAVED);
    await settle();
    expect(el.textContent).toContain('The default background is back.');
    expect(el.textContent).toContain('Drawn scene');
  });
});

describe('name limits', () => {
  it('finds the same limits the API refuses', () => {
    expect(
      nameProblems({ portalName: 'a', portalNameHi: '', authorityName: 'b', authorityNameHi: '' }),
    ).toEqual([]);
    expect(
      nameProblems({
        portalName: '',
        portalNameHi: '',
        authorityName: 'z'.repeat(151),
        authorityNameHi: '',
      }).map((p) => p.id),
    ).toEqual(['brand-authority']);
  });
});
