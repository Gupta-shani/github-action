import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { fakeMapEngine, supportDialogs, testDataset } from '../../../shared/map/testing';
import { type Dataset, GIS_API } from '../../../core/services/gis.service';
import { Files } from './files';

const zone = (cd: number, name: string) => ({ cd, name });
const NODES = [
  { cd: 8, level: 2, name: 'Agra', path: 'UP › Agra', parent: zone(1, 'UP') },
  { cd: 2, level: 2, name: 'Prayagraj', path: 'UP › Prayagraj', parent: zone(1, 'UP') },
  {
    cd: 3,
    level: 3,
    name: 'Ganga canal',
    path: 'UP › Prayagraj › Ganga canal',
    parent: zone(2, 'Prayagraj'),
  },
  {
    cd: 4,
    level: 3,
    name: 'Yamuna canal',
    path: 'UP › Prayagraj › Yamuna canal',
    parent: zone(2, 'Prayagraj'),
  },
  {
    cd: 5,
    level: 3,
    name: 'Sharda canal',
    path: 'UP › Lucknow › Sharda canal',
    parent: zone(6, 'Lucknow'),
  },
];
const VILLAGES = [
  { id: 7, name: 'Rampur', tehsilName: 'Malihabad' },
  { id: 9, name: 'Sohawal' },
];

describe('GIS files page', () => {
  async function setup(datasets: Dataset[], permissions = ['gis_file.VIEW', 'gis_file.CREATE']) {
    supportDialogs();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        fakeMapEngine().provider,
        {
          provide: AuthService,
          useValue: { can: (p: string) => permissions.includes(p) },
        },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Files);
    /**
     * Answers the list reads the way the API does: a page of the files of schemes and zones (a village's own file is on the
     * Villages screen) of the zone asked for, holding the words; and the zones of those files.
     */
    const serve = async (from = datasets) => {
      const listed = from.filter((file) => file.ownerVillageId === null);
      for (const read of http.match((r) => r.url === `${GIS_API}/datasets/search`)) {
        const zone = read.request.params.get('zoneCd');
        const words = (read.request.params.get('q') ?? '').toLowerCase();
        const found = listed.filter(
          (file) =>
            (!zone || file.zoneCd === +zone) &&
            `${file.name} ${file.zoneName ?? ''} ${file.nodeName ?? ''} ${file.description ?? ''} ${file.createdBy}`
              .toLowerCase()
              .includes(words),
        );
        read.flush({ rows: found, total: found.length });
      }
      const zones = new Map(
        listed.filter((f) => f.zoneCd !== null).map((f) => [f.zoneCd!, f.zoneName ?? '']),
      );
      http
        .match(`${GIS_API}/datasets/zones`)
        .forEach((read) =>
          read.flush(
            [...zones]
              .map(([cd, name]) => ({ cd, name }))
              .sort((a, b) => a.name.localeCompare(b.name)),
          ),
        );
      // The page and the zones arrive together: a turn of the event loop lets both land before the page is checked.
      await new Promise((resolve) => setTimeout(resolve));
      await fixture.whenStable();
      fixture.detectChanges();
    };
    fixture.detectChanges();
    await serve();
    http.match((r) => r.url === `${GIS_API}/datasets/nodes`).forEach((r) => r.flush(NODES));
    http.match(`${GIS_API}/villages/choices`).forEach((r) => r.flush(VILLAGES));
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const row = (name: string) =>
      [...el.querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes(name))!;
    const buttons = (scope: Element) =>
      [...scope.querySelectorAll('button')].map((button) => button.textContent?.trim());
    const press = (text: string) => {
      [...el.querySelectorAll('button')]
        .find((button) => button.textContent?.trim() === text)!
        .click();
      fixture.detectChanges();
      http.match(`${GIS_API}/basemaps`).forEach((r) => r.flush([]));
    };
    return { http, fixture, el, row, buttons, press, serve };
  }

  afterEach(() => TestBed.resetTestingModule());

  it("does not list a village's own file (it is managed on the Villages screen)", async () => {
    const { el } = await setup([
      testDataset({ id: 1, name: 'Kanpur villages' }),
      testDataset({ id: 2, name: 'Village V1', nodeCd: -7, ownerVillageId: 7 }),
    ]);
    expect(el.textContent).toContain('Kanpur villages');
    expect(el.textContent).not.toContain('Village V1');
  });

  it('lists the saved files with file name, zone, project, villages, description, time and uploader', async () => {
    const { el, row } = await setup([testDataset({ description: 'Village boundaries' })]);
    const headings = [...el.querySelectorAll('thead th')].map((th) => th.textContent?.trim());
    expect(headings.slice(0, 6)).toEqual([
      'File name',
      'Zone',
      'Scheme',
      'Villages',
      'Description',
      'Uploaded',
    ]);
    expect(headings).not.toContain('Type');
    expect(headings).not.toContain('Features');
    expect(headings).not.toContain('Status');
    const text = row('Kanpur villages').textContent!;
    expect(text).toContain('Prayagraj');
    expect(text).toContain('Uttar Pradesh');
    expect(text).toContain('Rampur');
    expect(text).toContain('Village boundaries');
    expect(text).toContain('14/11/2026');
    expect(text).toContain('GIS Administrator');
  });

  it('shows the first three villages as chips and the rest behind "+N more"', async () => {
    const villages = ['Va', 'Vb', 'Vc', 'Vd', 'Ve'].map((name, id) => ({ id: id + 1, name }));
    const { el, row, fixture } = await setup([testDataset({ name: 'Many', villages })]);
    expect(row('Many').textContent).toContain('+2 more');
    expect(row('Many').textContent).not.toContain('Vd');
    (row('Many').querySelector('button.underline') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(el.textContent).toContain('Show less');
    expect(row('Many').textContent).toContain('Ve');
  });

  it('searches the files on the server once typing pauses, from the first page', async () => {
    const { http, el, serve } = await setup([
      testDataset(),
      testDataset({ id: 2, name: 'Lucknow roads', zoneCd: 6, zoneName: 'Lucknow' }),
    ]);
    const box = el.querySelector('#file-search') as HTMLInputElement;
    box.value = 'luck';
    box.dispatchEvent(new Event('input'));
    http.expectNone((r) => r.url === `${GIS_API}/datasets/search`);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const asked = http.match((r) => r.url === `${GIS_API}/datasets/search`);
    expect(asked.map((r) => r.request.params.get('q'))).toEqual(['luck']);
    asked[0]!.flush({
      rows: [testDataset({ id: 2, name: 'Lucknow roads', zoneCd: 6, zoneName: 'Lucknow' })],
      total: 1,
    });
    await serve();
    expect(el.textContent).toContain('Lucknow roads');
    expect(el.textContent).not.toContain('Kanpur villages');
    expect(el.textContent).toContain('1–1 of 1');
  });

  it('shows only the files of the zone chosen in the zone filter', async () => {
    const { http, el, row, serve } = await setup([
      testDataset(),
      testDataset({ id: 2, name: 'Lucknow roads', zoneCd: 6, zoneName: 'Lucknow' }),
    ]);
    const filter = el.querySelector('#file-zone') as HTMLSelectElement;
    expect([...filter.options].map((o) => o.textContent?.trim())).toEqual([
      'All Zones',
      'Lucknow',
      'Prayagraj',
    ]);
    filter.value = '6';
    filter.dispatchEvent(new Event('change'));
    const asked = http.expectOne(
      (r) => r.url === `${GIS_API}/datasets/search`,
      'the zone is asked for',
    );
    expect([asked.request.params.get('zoneCd'), asked.request.params.get('offset')]).toEqual([
      '6',
      '0',
    ]);
    asked.flush({
      rows: [testDataset({ id: 2, name: 'Lucknow roads', zoneCd: 6, zoneName: 'Lucknow' })],
      total: 1,
    });
    await serve();
    expect(el.textContent).toContain('Lucknow roads');
    expect(el.textContent).not.toContain('Kanpur villages');
    expect(row('Lucknow roads')).toBeTruthy();
  });

  it('offers each action only where the person may do it', async () => {
    const { row, buttons } = await setup([
      testDataset(),
      testDataset({
        id: 2,
        name: 'Read only',
        canUpdate: false,
        canDelete: false,
        canExport: false,
      }),
    ]);
    expect(buttons(row('Kanpur villages'))).toContain('Delete');
    expect(buttons(row('Kanpur villages'))).not.toContain('Replace');
    expect(buttons(row('Kanpur villages'))).not.toContain('History');
    expect(buttons(row('Read only'))).not.toContain('Delete');
    expect(buttons(row('Kanpur villages'))).toContain('Download original');
    expect(buttons(row('Read only'))).not.toContain('Download original');
    expect(buttons(row('Kanpur villages'))).toContain('Download latest');
    expect(buttons(row('Read only'))).not.toContain('Download latest');
  });

  it('offers the latest data only of a file that is ready on the map', async () => {
    const { row, buttons } = await setup([testDataset({ status: 'PROCESSING' })]);
    expect(buttons(row('Kanpur villages'))).not.toContain('Download latest');
  });

  it("offers only View on map for a scheme's Surveyor-added plots (made by surveys, no original)", async () => {
    const { row, buttons } = await setup([
      testDataset({ id: 3, name: 'Surveyor-added plots', sourceFormat: 'SURVEY' }),
    ]);
    expect(buttons(row('Surveyor-added plots'))).toContain('View on map');
    expect(buttons(row('Surveyor-added plots'))).not.toContain('Edit');
    expect(buttons(row('Surveyor-added plots'))).not.toContain('Download original');
    expect(buttons(row('Surveyor-added plots'))).not.toContain('Download latest');
    expect(buttons(row('Surveyor-added plots'))).not.toContain('Delete');
  });

  it('shows the upload button only to someone who may upload', async () => {
    expect((await setup([testDataset()])).el.textContent).toContain('Upload GIS files');
    TestBed.resetTestingModule();
    const viewer = await setup([testDataset()], ['gis_file.VIEW']);
    expect(viewer.el.textContent).not.toContain('Upload GIS files');
  });

  it('shows only the list at first, and the upload page after its button is pressed', async () => {
    const { el, press } = await setup([testDataset()]);
    const list = () => el.querySelector('section[aria-label="Saved GIS files"]');
    expect(list()).not.toBeNull();
    expect(el.textContent).not.toContain('Drop files here, or click to choose');
    press('Upload GIS files');
    expect(el.textContent).toContain('Drop files here, or click to choose');
    expect(list()).toBeNull();
    press('Back to list');
    expect(list()).not.toBeNull();
    expect(el.textContent).not.toContain('Drop files here, or click to choose');
  });

  it('says so when nothing has been uploaded yet', async () => {
    const { el } = await setup([]);
    expect(el.textContent).toContain('No GIS files have been uploaded yet.');
  });

  it('asks before deleting a file, naming it', async () => {
    const { http, fixture, el, row } = await setup([testDataset()]);
    [...row('Kanpur villages').querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Delete')!
      .click();
    fixture.detectChanges();
    http.expectNone({ method: 'DELETE', url: `${GIS_API}/datasets/1` });
    expect(el.querySelector('dialog[open]')!.textContent).toContain('Delete Kanpur villages?');
  });

  it('offers the zones, and only the projects of the chosen zone', async () => {
    const { fixture } = await setup([testDataset()]);
    const page = fixture.componentInstance as unknown as {
      zones(): { name: string }[];
      projects(zoneCd: number | null): { name: string }[];
    };
    expect(page.zones().map((z) => z.name)).toEqual(['Agra', 'Lucknow', 'Prayagraj']);
    expect(page.projects(8)).toEqual([]);
    expect(page.projects(2).map((p) => p.name)).toEqual(['Ganga canal', 'Yamuna canal']);
    expect(page.projects(6).map((p) => p.name)).toEqual(['Sharda canal']);
    expect(page.projects(null)).toEqual([]);
  });

  it('opens the map of a file over the whole screen, and closes it again', async () => {
    const { http, fixture, el, row } = await setup([testDataset()]);
    expect(el.textContent).not.toContain('Open the map');
    expect(el.querySelector('app-dataset-map')).toBeNull();
    [...row('Kanpur villages').querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'View on map')!
      .click();
    fixture.detectChanges();
    http.match(`${GIS_API}/basemaps`).forEach((r) => r.flush([]));
    http.match(`${GIS_API}/layers`).forEach((r) => r.flush([]));
    const overlay = el.querySelector('div[role="dialog"].fixed')!;
    expect(overlay.querySelector('app-dataset-map')).not.toBeNull();
    expect(overlay.textContent).toContain('Kanpur villages');
    expect(overlay.querySelector('section[aria-label="Download latest"]')).toBeNull();
    [...overlay.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Close')!.click();
    fixture.detectChanges();
    expect(el.querySelector('app-dataset-map')).toBeNull();
  });

  it('shows the latest data of a file on the map before it is downloaded', async () => {
    const { http, fixture, el, row } = await setup([testDataset()]);
    [...row('Kanpur villages').querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Download latest')!
      .click();
    fixture.detectChanges();
    http.match(`${GIS_API}/basemaps`).forEach((r) => r.flush([]));
    http.match(`${GIS_API}/layers`).forEach((r) => r.flush([]));
    const overlay = el.querySelector('div[role="dialog"].fixed')!;
    expect(overlay.querySelector('h2')!.textContent).toContain('Latest data of Kanpur villages');
    expect(overlay.querySelector('section[aria-label="Download latest"]')).not.toBeNull();
    [...overlay.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Close')!.click();
    fixture.detectChanges();
    expect(el.querySelector('app-dataset-map')).toBeNull();
  });

  it('lets a file move to another zone and project from the edit dialog', async () => {
    const { http, fixture, el, row } = await setup([testDataset()]);
    [...row('Kanpur villages').querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Edit')!
      .click();
    fixture.detectChanges();
    http.match((r) => r.url === `${GIS_API}/datasets/nodes`).forEach((r) => r.flush(NODES));
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
    const zone = el.querySelector('#edit-zone') as HTMLSelectElement;
    const project = el.querySelector('#edit-node') as HTMLSelectElement;
    expect([...zone.options].map((o) => o.textContent?.trim())).toEqual([
      'Choose…',
      'Agra',
      'Lucknow',
      'Prayagraj',
    ]);
    zone.value = '6';
    zone.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect([...project.options].map((o) => o.textContent?.trim())).toEqual([
      'Choose…',
      'Sharda canal',
    ]);
    expect(project.disabled).toBe(false);
  });

  it('saves a file only with at least one village', async () => {
    const { fixture } = await setup([testDataset()]);
    const page = fixture.componentInstance as unknown as {
      canSave(item: object): boolean;
      villages(): { name: string }[];
    };
    expect(page.villages().map((village) => village.name)).toEqual(['Rampur', 'Sohawal']);
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('app-check-list')?.textContent,
    ).toContain('Rampur (Malihabad)');
    const item = {
      state: 'ready',
      name: 'Roads',
      zoneCd: 2,
      nodeCd: 3,
      villageIds: [] as number[],
    };
    expect(page.canSave(item)).toBe(false);
    expect(page.canSave({ ...item, villageIds: [7, 9] })).toBe(true);
  });

  it('changes the villages of a file in the edit dialog, and refuses to leave none', async () => {
    const { http, fixture, el, row } = await setup([testDataset()]);
    [...row('Kanpur villages').querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Edit')!
      .click();
    fixture.detectChanges();
    http.match((r) => r.url === `${GIS_API}/datasets/nodes`).forEach((r) => r.flush(NODES));
    http.match(`${GIS_API}/villages/choices`).forEach((r) => r.flush(VILLAGES));
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
    const dialog = el.querySelector('dialog[open]')!;
    const box = (name: string) =>
      [...dialog.querySelectorAll('app-check-list label')]
        .find((label) => label.textContent?.includes(name))!
        .querySelector('input') as HTMLInputElement;
    expect(box('Rampur').checked).toBe(true);
    expect(box('Sohawal').checked).toBe(false);
    const submit = () => {
      dialog.querySelector('form')!.dispatchEvent(new Event('submit'));
      fixture.detectChanges();
    };

    box('Rampur').click();
    fixture.detectChanges();
    submit();
    http.expectNone({ method: 'PATCH', url: `${GIS_API}/datasets/1` });
    expect(dialog.textContent).toContain('Choose at least one village');

    box('Sohawal').click();
    fixture.detectChanges();
    submit();
    const patch = http.expectOne({ method: 'PATCH', url: `${GIS_API}/datasets/1` });
    expect(patch.request.body).toEqual({ name: 'Kanpur villages', nodeCd: 10, villageIds: [9] });
    patch.flush(null);
  });

  it('drops a ticked village that was deleted meanwhile, when a refused upload reloads the list', async () => {
    const { http, fixture } = await setup([testDataset()]);
    const page = fixture.componentInstance as unknown as {
      items: { set(items: object[]): void; (): { villageIds: number[] }[] };
      save(item: object): Promise<void>;
    };
    const item = {
      key: 1,
      group: { title: 'Roads', files: [new File(['x'], 'roads.geojson')], size: 1 },
      state: 'ready',
      preview: null,
      message: '',
      percent: 0,
      name: 'Roads',
      zoneCd: 2,
      nodeCd: 3,
      villageIds: [7, 12],
      description: '',
    };
    page.items.set([item]);
    void page.save(item);
    // Village 12 was deleted by someone else after the page loaded: the API refuses the upload.
    http
      .expectOne({ method: 'POST', url: `${GIS_API}/datasets` })
      .flush(
        { message: 'Choose the villages from the list' },
        { status: 400, statusText: 'Bad Request' },
      );
    http.expectOne(`${GIS_API}/villages/choices`).flush(VILLAGES);
    await new Promise((done) => setTimeout(done));
    expect(page.items()[0]!.villageIds).toEqual([7]);
  });
});
