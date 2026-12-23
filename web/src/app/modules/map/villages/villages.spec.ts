import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../../core/services/auth.service';
import { fakeMapEngine, supportDialogs, testLayer, testVillage } from '../../../shared/map/testing';
import { GIS_API, type Village } from '../../../core/services/gis.service';
import { Villages } from './villages';

const ALL = ['gis_village.VIEW', 'gis_village.CREATE', 'gis_village.UPDATE', 'gis_village.DELETE'];
const RAMPUR = testVillage();
const SOHAWAL = testVillage({
  id: 9,
  name: 'Sohawal',
  tehsilCode: 'LucknowSadar',
  tehsilName: 'Lucknow Sadar',
  fileCount: 2,
  description: 'Near the canal',
});
const TEHSILS = [
  { code: 'LucknowSadar', name: 'Lucknow Sadar' },
  { code: 'Malihabad', name: 'Malihabad' },
];

/** A page of villages as the API answers it. */
const page = (rows: Village[]) => ({ rows, total: rows.length });

describe('Villages page', () => {
  async function setup(rows: Village[] = [RAMPUR, SOHAWAL], permissions = ALL) {
    supportDialogs();
    const map = fakeMapEngine();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        map.provider,
        { provide: AuthService, useValue: { can: (p: string) => permissions.includes(p) } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Villages);
    fixture.detectChanges();
    http.expectOne((r) => r.method === 'GET' && r.url === `${GIS_API}/villages`).flush(page(rows));
    const settle = async () => {
      // The map of the form asks for the basemaps first, then shows the file: a few turns for that chain.
      for (let turn = 0; turn < 3; turn++) {
        http.match(`${GIS_API}/basemaps`).forEach((r) => r.flush([]));
        await new Promise((resolve) => setTimeout(resolve));
        await fixture.whenStable();
        fixture.detectChanges();
      }
    };
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    const row = (name: string) =>
      [...el.querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes(name))!;
    const labels = (scope: Element) =>
      [...scope.querySelectorAll('button')].map((button) => button.textContent?.trim());
    const press = (scope: Element, text: string) => {
      [...scope.querySelectorAll<HTMLButtonElement>('button')]
        .find((button) => button.textContent?.trim() === text)!
        .click();
      fixture.detectChanges();
    };
    const dialog = () => el.querySelector('dialog[open]')!;
    const type = (selector: string, value: string) => {
      const input = dialog().querySelector(selector) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    const submit = () => {
      dialog().querySelector('form')!.dispatchEvent(new Event('submit'));
      fixture.detectChanges();
    };
    return { http, fixture, el, map, row, labels, press, dialog, type, submit, settle };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('lists every village with its own number, tehsil, area, file and how many GIS files lie in it', async () => {
    const { el, row } = await setup();
    const headings = [...el.querySelectorAll('thead th')].map((th) => th.textContent?.trim());
    expect(headings.slice(0, 5)).toEqual(['Village ID', 'Name', 'Tehsil', 'Village file', 'GIS files']);
    const text = row('Sohawal').textContent!;
    expect(text).toContain('#9');
    expect(text).toContain('Near the canal');
    expect(text).toContain('Lucknow Sadar');
    expect(text).toContain('No file: upload it with Edit');
    expect(text).toContain('rampur.kml');
    expect(text).toContain('2 KB');
  });

  it('finds villages by number, name or tehsil on the server, once typing pauses', async () => {
    const { http, el, settle } = await setup();
    const search = el.querySelector('#village-search') as HTMLInputElement;
    const find = async (words: string, answer: Village[]) => {
      search.value = words;
      search.dispatchEvent(new Event('input'));
      await new Promise((resolve) => setTimeout(resolve, 300));
      const read = http.expectOne((r) => r.method === 'GET' && r.url === `${GIS_API}/villages`);
      expect([read.request.params.get('q'), read.request.params.get('offset')]).toEqual([words, '0']);
      read.flush(page(answer));
      await settle();
    };
    await find('#9', [SOHAWAL]);
    expect(el.querySelectorAll('tbody tr').length).toBe(1);
    expect(el.querySelector('tbody')!.textContent).toContain('Sohawal');
    await find('malihabad', [RAMPUR]);
    expect(el.querySelectorAll('tbody tr').length).toBe(1);
    expect(el.querySelector('tbody')!.textContent).toContain('Rampur');
    await find('nowhere', []);
    expect(el.querySelector('tbody')!.textContent).toContain('No village matches the search.');
  });

  it('offers adding, editing and deleting only with those permissions', async () => {
    const { el, row, labels } = await setup([RAMPUR], ['gis_village.VIEW']);
    expect(labels(el)).not.toContain('Add a village');
    expect(labels(row('Rampur'))).toEqual(['Show']);
  });

  it('shows a village read only; without its file nothing is drawn (no outline is worked out)', async () => {
    const { http, map, row, press, dialog, settle } = await setup();
    press(row('Rampur'), 'Show');
    await settle();
    http.expectNone((r) => r.url.includes('/boundary'));
    http.expectNone(`${GIS_API}/layers`);
    expect((dialog().querySelector('#village-name') as HTMLInputElement).readOnly).toBe(true);
    expect(dialog().textContent).toContain('Village ID #7');
    expect((dialog().querySelector('#village-tehsil') as HTMLInputElement).value).toBe('Malihabad');
    http.expectNone(`${GIS_API}/villages/tehsils`);
    expect(map.calls).not.toContain('setVillages');
    expect(dialog().querySelector('button[type=submit]')).toBeNull();
  });

  it('needs a tehsil from the master data, a name and a file before a new village is sent', async () => {
    const { http, fixture, el, press, dialog, type, submit } = await setup();
    press(el, 'Add a village');
    http.expectOne(`${GIS_API}/villages/tehsils`).flush(TEHSILS);
    await fixture.whenStable();
    fixture.detectChanges();
    const tehsil = dialog().querySelector('#village-tehsil') as HTMLSelectElement;
    expect([...tehsil.options].map((o) => o.textContent?.trim())).toEqual([
      'Choose…',
      'Lucknow Sadar',
      'Malihabad',
    ]);
    submit();
    expect(dialog().textContent).toContain('Choose the tehsil of the village');
    tehsil.value = 'Malihabad';
    tehsil.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    submit();
    expect(dialog().textContent).toContain('Enter the name of the village');
    type('#village-name', 'Kotwa');
    submit();
    expect(dialog().textContent).toContain('Choose the file of the village');
    http.expectNone({ method: 'POST', url: `${GIS_API}/villages` });
  });

  it('changes the name and the tehsil without a new file, then reloads the list', async () => {
    const { http, fixture, row, press, dialog, type, submit, settle } = await setup();
    press(row('Rampur'), 'Edit');
    http.expectOne(`${GIS_API}/villages/tehsils`).flush(TEHSILS);
    await settle();
    const tehsil = dialog().querySelector('#village-tehsil') as HTMLSelectElement;
    expect(tehsil.value).toBe('Malihabad');
    tehsil.value = 'LucknowSadar';
    tehsil.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    type('#village-name', 'Rampur Kalan');
    submit();
    const request = http.expectOne({ method: 'PUT', url: `${GIS_API}/villages/7` });
    const form = request.request.body as FormData;
    expect(form.get('name')).toBe('Rampur Kalan');
    expect(form.get('tehsilCode')).toBe('LucknowSadar');
    expect(form.has('file')).toBe(false);
    request.flush(null);
    await settle();
    http.expectOne((r) => r.method === 'GET' && r.url === `${GIS_API}/villages`).flush(page([testVillage({ name: 'Rampur Kalan' })]));
  });

  it('deletes a village only after the question, and not while GIS files lie in it', async () => {
    const { http, el, row, press, dialog, settle } = await setup();
    press(row('Sohawal'), 'Delete');
    expect(dialog().textContent).toContain('2 GIS files lie in this village');
    expect(
      [...dialog().querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Delete')!
        .disabled,
    ).toBe(true);
    press(dialog(), 'Keep it');

    press(row('Rampur'), 'Delete');
    http.expectNone({ method: 'DELETE', url: `${GIS_API}/villages/7` });
    press(el.querySelector('dialog[open]')!, 'Delete');
    http.expectOne({ method: 'DELETE', url: `${GIS_API}/villages/7` }).flush(null);
    await settle();
    http.expectOne((r) => r.method === 'GET' && r.url === `${GIS_API}/villages`).flush(page([SOHAWAL]));
  });

  it('shows a village with its file as uploaded: every layer of its own file, nothing else', async () => {
    const whole = testVillage({ ownFileId: 50, ownFileStatus: 'READY', ownFeatureCount: 407, fileCount: 2 });
    const { http, map, row, press, settle } = await setup([whole]);
    expect(row('Rampur').textContent).toContain('Whole file · 407 features');
    press(row('Rampur'), 'Show');
    await settle();
    http
      .expectOne(`${GIS_API}/layers`)
      .flush([testLayer({ id: 90, datasetId: 50 }), testLayer({ id: 91, datasetId: 2 })]);
    await settle();
    expect(map.calls).toContain('setLayers');
    expect(map.calls).not.toContain('setVillages');
    expect(map.calls).toContain('fit');
  });

  it('offers a village made before files were kept its whole file back from the GIS file with the same bytes', async () => {
    const old = testVillage({ restoreFrom: { id: 67, name: 'Ambedkar layout' } });
    const { http, row, press, settle } = await setup([old, SOHAWAL]);
    expect(row('Rampur').textContent).toContain('No file: upload it with Edit');
    expect(row('Sohawal').textContent).not.toContain('Restore whole file');
    press(row('Rampur'), 'Restore whole file');
    http.expectOne({ method: 'POST', url: `${GIS_API}/villages/7/restore-file` }).flush({ fileId: 80 });
    await settle();
    http.expectOne((r) => r.method === 'GET' && r.url === `${GIS_API}/villages`).flush(page([testVillage({ ownFileId: 80, ownFileStatus: 'PROCESSING' })]));
    await settle();
    expect(row('Rampur').textContent).toContain('Reading the whole file');
  });

  it('counts only the other GIS files when deleting: the village file goes with the village', async () => {
    const own = testVillage({ ownFileId: 50, ownFileStatus: 'READY', fileCount: 1 });
    const { dialog, row, press } = await setup([own]);
    press(row('Rampur'), 'Delete');
    expect(dialog().textContent).toContain('The village and its file are removed');
    expect(
      [...dialog().querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Delete')!
        .disabled,
    ).toBe(false);
  });
});
