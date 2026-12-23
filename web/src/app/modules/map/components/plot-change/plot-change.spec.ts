import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type * as GeoJSON from 'geojson';
import { fakeMapEngine } from '../../../../shared/map/testing';
import { type ChangeStart, type FileChoice, PlotChange } from './plot-change';

const API = '/api/v1/survey/map-changes';
const square = (x: number, size = 0.001): GeoJSON.Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [x, 26.85],
      [x + size, 26.85],
      [x + size, 26.85 + size],
      [x, 26.85 + size],
      [x, 26.85],
    ],
  ],
});
const plot = (no: string, x = 80.9) => ({
  geometry: square(x),
  version: 2,
  plotNo: no,
  areaSqM: 12_000,
  fields: [
    {
      key: 'khasra_no',
      label: 'Khasra number',
      type: 'TEXT',
      access: 'READ_ONLY',
      source: 'FILE',
      attribute: 'Khasra_No',
      required: false,
    },
    {
      key: 'village_na',
      label: 'Village Name',
      type: 'TEXT',
      access: 'EDITABLE',
      source: 'FILE',
      attribute: 'Village_Na',
      required: true,
    },
  ],
  values: { khasra_no: '23', village_na: 'Chak' },
});
/** Types into an input and lets the component see it. */
const type = (input: Element, value: string) => {
  (input as HTMLInputElement).value = value;
  input.dispatchEvent(new Event('input'));
};
const line: GeoJSON.LineString = {
  type: 'LineString',
  coordinates: [
    [80.9005, 26.849],
    [80.9005, 26.852],
  ],
};

describe('PlotChange', () => {
  async function setup(start: ChangeStart, files: FileChoice[] = []) {
    const map = fakeMapEngine();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(PlotChange);
    fixture.componentRef.setInput('start', start);
    fixture.componentRef.setInput('engine', map.engine);
    fixture.componentRef.setInput('files', files);
    const saved: string[] = [];
    fixture.componentInstance.saved.subscribe((message) => saved.push(message));
    fixture.detectChanges();
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    };
    const el = fixture.nativeElement as HTMLElement;
    const button = (text: string) =>
      [...el.querySelectorAll('button')].find(
        (b) => b.textContent!.trim() === text,
      ) as HTMLButtonElement;
    return { fixture, http, map, saved, settle, el, button };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('divides a plot: each part gets its number and the form, filled from the plot, then saves them all', async () => {
    const { fixture, http, map, saved, settle, el, button } = await setup({
      kind: 'SPLIT',
      layerId: 3,
      featureId: 9,
    });
    http.expectOne(`${API}/plots/3/9`).flush(plot('45'));
    await settle();
    expect(map.calls).toContain('draw');
    expect(button('Save').disabled).toBe(true);

    fixture.componentInstance.drawn(line);
    const cut = http.expectOne(`${API}/cut`);
    expect(cut.request.body).toEqual({ layerId: 3, featureId: 9, lines: [{ geometry: line }] });
    cut.flush({
      parts: [
        { geometry: square(80.9005, 0.0005), areaSqM: 6000 },
        { geometry: square(80.9, 0.0005), areaSqM: 5900 },
      ],
    });
    await settle();
    const parts = [...el.querySelectorAll('fieldset')];
    expect(parts.length).toBe(2);
    const inputs = (at: number) => [
      ...parts[at]!.querySelectorAll<HTMLInputElement>('input.text-input'),
    ];
    // Number first, then the form: read-only Khasra number shown, Village Name editable, both from the plot.
    expect(inputs(0).map((input) => input.value)).toEqual(['45', '23', 'Chak']);
    expect(inputs(1).map((input) => input.value)).toEqual(['45.1', '23', 'Chak']);
    expect(inputs(1)[1]!.disabled).toBe(true);
    expect(parts[1]!.textContent).toContain('Village Name *');

    // The second part stays the plot: the numbers change places.
    (el.querySelectorAll('input[type=radio]')[1] as HTMLInputElement).click();
    await settle();
    expect(inputs(0)[0]!.value).toBe('45.1');
    expect(inputs(1)[0]!.value).toBe('45');

    // The same number twice is refused before anything is sent.
    type(inputs(0)[0]!, '45');
    await settle();
    expect(el.textContent).toContain('Two parts have the same plot number.');
    expect(button('Save').disabled).toBe(true);
    type(inputs(0)[0]!, ' 45A ');
    type(inputs(0)[2]!, 'Alimabad');
    await settle();

    button('Save').click();
    const save = http.expectOne(API);
    expect(save.request.body).toEqual(
      expect.objectContaining({
        kind: 'SPLIT',
        layerId: 3,
        featureId: 9,
        baseVersion: 2,
        keepPart: 1,
        parts: [
          {
            geometry: square(80.9005, 0.0005),
            plotNo: '45A',
            values: { khasra_no: '23', village_na: 'Alimabad' },
          },
          {
            geometry: square(80.9, 0.0005),
            plotNo: '45',
            values: { khasra_no: '23', village_na: 'Chak' },
          },
        ],
      }),
    );
    save.flush({ id: 41, status: 'APPROVED' });
    await settle();
    expect(saved).toEqual(['Saved. The map shows the change (#41).']);
  });

  it('drops a line that does not cut the plot and says why', async () => {
    const { fixture, http, settle, el } = await setup({ kind: 'SPLIT', layerId: 3, featureId: 9 });
    http.expectOne(`${API}/plots/3/9`).flush(plot('45'));
    await settle();
    fixture.componentInstance.drawn(line);
    http
      .expectOne(`${API}/cut`)
      .flush(
        { message: 'The line does not cut the plot. Start and end it on the border of the plot' },
        { status: 400, statusText: 'Bad Request' },
      );
    await settle();
    expect(el.querySelector('[role=alert]')!.textContent).toContain('does not cut the plot');
    expect((el.querySelector('button.btn-sm') as HTMLButtonElement).disabled).toBe(true); // Undo line: no line left
    // Save stays off and says what it waits for.
    expect(el.querySelector('footer [role=status]')!.textContent!.trim()).toBe(
      'Draw a line across the plot.',
    );
  });

  it('joins plots of the same file clicked on the map, with the number typed', async () => {
    const { fixture, http, settle, el, button } = await setup({
      kind: 'MERGE',
      layerId: 3,
      featureId: 9,
    });
    http.expectOne(`${API}/plots/3/9`).flush(plot('45'));
    await settle();
    const change = fixture.componentInstance;
    void change.toggleJoin([{ layerId: 5, featureId: 1 }]); // another file: ignored
    void change.toggleJoin([{ layerId: 3, featureId: 10 }]);
    http.expectOne(`${API}/plots/3/10`).flush(plot('46', 80.901));
    await settle();
    expect(el.textContent).toContain('Plot 46');
    expect(el.textContent).toContain('Area together');
    expect(button('Save').disabled).toBe(true);
    const input = el.querySelector('input:not([type=radio])') as HTMLInputElement;
    input.value = '45+46';
    input.dispatchEvent(new Event('input'));
    await settle();
    button('Save').click();
    expect(http.expectOne(API).request.body).toEqual(
      expect.objectContaining({
        kind: 'MERGE',
        layerId: 3,
        featureId: 9,
        joinWith: [10],
        joinVersions: [2],
        plotNo: '45+46',
        baseVersion: 2,
      }),
    );
  });

  /** What the API says of a drawn new plot that breaks no rule. */
  const passing = {
    areaSqM: 12_000,
    perimeterM: 440,
    valid: true,
    tooSmall: false,
    thin: false,
    overlaps: [],
    outside: null,
    away: false,
    plotNoUsed: false,
    problem: null,
  };
  const field = {
    key: 'owner',
    label: 'Owner',
    type: 'TEXT',
    access: 'EDITABLE',
    source: 'FILE',
    attribute: 'Owner',
    required: true,
  };
  /** Lets the panel's wait before a check run out. */
  const afterCheckDelay = () => new Promise((resolve) => setTimeout(resolve, 350));

  it('adds a new plot outside every file: draws it, answers the form, passes the checks, then saves', async () => {
    const files: FileChoice[] = [
      { layerId: 3, schemeCd: null, name: 'Sector A' },
      { layerId: null, schemeCd: 30, name: '' },
    ];
    const { fixture, http, map, settle, el, button } = await setup(
      { kind: 'NEW_PLOT', layerId: null, featureId: null },
      files,
    );
    expect(map.calls).toContain('draw');
    expect(el.textContent).toContain('Type a corner');
    fixture.componentInstance.drawn(square(80.95));
    http.expectOne(`${API}/new-plot/fields?layerId=3`).flush({ fields: [] });
    await settle();
    const select = [...el.querySelectorAll('select')].find((one) =>
      one.textContent!.includes('Sector A'),
    )!;
    expect([...select.options].map((o) => o.textContent!.trim())).toEqual([
      'Sector A',
      'Outside every file (Surveyor-added plots)',
    ]);
    select.value = 'outside:30';
    select.dispatchEvent(new Event('change'));
    http.expectOne(`${API}/new-plot/fields?schemeCd=30`).flush({ fields: [field] });
    await settle();
    type(el.querySelector('input[maxlength="40"]')!, ' N7 ');
    await afterCheckDelay();
    // Only the newest check is asked (the file change and the typed number came within the wait).
    const check = http.expectOne(`${API}/new-plot/check`);
    expect(check.request.body).toEqual({ schemeCd: 30, geometry: square(80.95), plotNo: 'N7' });
    check.flush(passing);
    await settle();
    expect(el.textContent).toContain('Touches a file of this scheme');
    // The required question is still empty: Save stays off until it is answered.
    expect(button('Save').disabled).toBe(true);
    type(el.querySelector('#new-plot-owner')!, 'Ravi');
    await settle();
    expect(button('Save').disabled).toBe(false);
    button('Save').click();
    const body = http.expectOne(API).request.body;
    expect(body).toEqual(
      expect.objectContaining({
        kind: 'NEW_PLOT',
        schemeCd: 30,
        plotNo: 'N7',
        baseVersion: 0,
        geometry: square(80.95),
        values: { owner: 'Ravi' },
      }),
    );
    expect(body.layerId).toBeUndefined();
  });

  it('keeps Save off and shows in red what a new plot covers, outside its file', async () => {
    const { fixture, http, map, settle, el, button } = await setup(
      { kind: 'NEW_PLOT', layerId: null, featureId: null },
      [{ layerId: 3, schemeCd: null, name: 'Sector A' }],
    );
    fixture.componentInstance.drawn(square(80.95));
    http.expectOne(`${API}/new-plot/fields?layerId=3`).flush({ fields: [] });
    await settle();
    type(el.querySelector('input[maxlength="40"]')!, '46');
    await afterCheckDelay();
    map.calls.length = 0;
    http.expectOne(`${API}/new-plot/check`).flush({
      ...passing,
      overlaps: [{ layerId: 3, featureId: 7, plotNo: '45', areaSqM: 3, geometry: square(80.9) }],
      outside: { areaSqM: 2, geometry: square(80.96) },
      plotNoUsed: true,
      problem: 'The new plot covers part of plot 45. Move its corners off that plot',
    });
    await settle();
    expect(map.calls).toContain('showShapes');
    expect(el.textContent).toContain('Covers Plot 45');
    expect(el.textContent).toContain("Inside its file's area (touching the edge is fine)");
    expect(el.textContent).toContain('This plot number is already used in this file.');
    expect(el.querySelectorAll('li.text-danger').length).toBe(3);
    expect(button('Save').disabled).toBe(true);
  });

  it('checks a new plot again after a corner is moved, and waits for that answer before Save', async () => {
    const { fixture, http, settle, el, button } = await setup(
      { kind: 'NEW_PLOT', layerId: null, featureId: null },
      [{ layerId: 3, schemeCd: null, name: 'Sector A' }],
    );
    fixture.componentInstance.drawn(square(80.95));
    http.expectOne(`${API}/new-plot/fields?layerId=3`).flush({ fields: [] });
    await settle();
    type(el.querySelector('input[maxlength="40"]')!, '46');
    await afterCheckDelay();
    http.expectOne(`${API}/new-plot/check`).flush(passing);
    await settle();
    expect(button('Save').disabled).toBe(false);
    fixture.componentInstance.edited(square(80.951));
    await settle();
    expect(button('Save').disabled).toBe(true);
    await afterCheckDelay();
    const again = http.expectOne(`${API}/new-plot/check`);
    expect(again.request.body.geometry).toEqual(square(80.951));
    again.flush(passing);
    await settle();
    expect(button('Save').disabled).toBe(false);
  });

  it('takes keys while a new plot is drawn: digits and Enter type a side, Ctrl+Z, Enter and Esc', async () => {
    const { fixture, map, settle, el } = await setup({
      kind: 'NEW_PLOT',
      layerId: null,
      featureId: null,
    });
    let closed = false;
    fixture.componentInstance.closed.subscribe(() => (closed = true));
    const press = (key: string, more: KeyboardEventInit = {}) =>
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...more }));
    map.calls.length = 0;
    press('Enter');
    expect(map.calls).toContain('finishDraw');
    press('1');
    press('2');
    press('.');
    press('5');
    await settle();
    expect((el.querySelector('#new-plot-side') as HTMLInputElement).value).toBe('12.5');
    press('Backspace');
    await settle();
    expect((el.querySelector('#new-plot-side') as HTMLInputElement).value).toBe('12.');
    // No corner yet: the typed side cannot be placed, and the panel says why.
    press('Enter');
    await settle();
    expect(el.textContent).toContain('Place the first corner on the map');
    map.calls.length = 0;
    press('z', { ctrlKey: true });
    expect(map.calls).toContain('undoDrawPoint');
    // Keys typed in a box of the panel are its own.
    el.querySelector('#new-plot-corner')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(closed).toBe(false);
    press('Escape');
    expect(closed).toBe(true);
  });

  it('places a typed corner at a latitude, longitude, and refuses one it cannot read', async () => {
    const { map, settle, el, button } = await setup({
      kind: 'NEW_PLOT',
      layerId: null,
      featureId: null,
    });
    type(el.querySelector('#new-plot-corner')!, '26.8467');
    [...el.querySelectorAll('button')].filter((b) => b.textContent!.trim() === 'Add')[1]!.click();
    await settle();
    expect(el.textContent).toContain('Type latitude, longitude, for example 26.8467, 80.9462');
    map.calls.length = 0;
    type(el.querySelector('#new-plot-corner')!, '26.8467, 80.9462');
    [...el.querySelectorAll('button')].filter((b) => b.textContent!.trim() === 'Add')[1]!.click();
    await settle();
    expect(map.calls).toContain('addDrawPoint');
    expect((el.querySelector('#new-plot-corner') as HTMLInputElement).value).toBe('');
    expect(button('Save').disabled).toBe(true);
  });

  it('draws nothing when the plot arrives after the panel closed', async () => {
    const { fixture, http, map, settle } = await setup({ kind: 'SPLIT', layerId: 3, featureId: 9 });
    const pending = http.expectOne(`${API}/plots/3/9`);
    fixture.destroy();
    map.calls.length = 0;
    pending.flush(plot('45'));
    await settle();
    expect(map.calls).toEqual([]);
  });

  it('shows the parts of the newest lines when an older cut answers last', async () => {
    const { fixture, http, settle, el } = await setup({ kind: 'SPLIT', layerId: 3, featureId: 9 });
    http.expectOne(`${API}/plots/3/9`).flush(plot('45'));
    await settle();
    const change = fixture.componentInstance;
    change.drawn(line);
    change.drawn({
      ...line,
      coordinates: [
        [80.9002, 26.849],
        [80.9002, 26.852],
      ],
    });
    const [first, second] = http.match(`${API}/cut`);
    const part = (x: number) => ({ geometry: square(x, 0.0003), areaSqM: 3000 });
    second!.flush({ parts: [part(80.9), part(80.9003), part(80.9006)] });
    first!.flush({ parts: [part(80.9), part(80.9005)] });
    await settle();
    expect(el.querySelectorAll('fieldset').length).toBe(3);
  });

  it('keeps Save off until the newest cut answers, and shows no error of an older one', async () => {
    const { fixture, http, settle, el } = await setup({ kind: 'SPLIT', layerId: 3, featureId: 9 });
    http.expectOne(`${API}/plots/3/9`).flush(plot('45'));
    await settle();
    const change = fixture.componentInstance;
    change.drawn(line);
    change.drawn({
      ...line,
      coordinates: [
        [80.9002, 26.849],
        [80.9002, 26.852],
      ],
    });
    const [first, second] = http.match(`${API}/cut`);
    first!.flush({ message: 'Too many parts' }, { status: 400, statusText: 'Bad Request' });
    await settle();
    const save = [...el.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Save',
    )!;
    expect(save.disabled).toBe(true);
    expect(el.querySelector('[role=alert]')).toBeNull();
    const part = (x: number) => ({ geometry: square(x, 0.0003), areaSqM: 3000 });
    second!.flush({ parts: [part(80.9), part(80.9003)] });
    await settle();
    expect(el.querySelectorAll('fieldset').length).toBe(2);
    expect(save.disabled).toBe(false);
  });

  it('clears what it drew on the map when it closes', async () => {
    const { fixture, map } = await setup({ kind: 'NEW_PLOT', layerId: null, featureId: null });
    map.calls.length = 0;
    fixture.destroy();
    expect(map.calls).toEqual(['setSnap', 'draw', 'edit', 'showShapes']);
  });
});
