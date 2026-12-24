import { TestBed } from '@angular/core/testing';
import type { FeatureDetail } from '../../../../core/services/gis.service';
import { setLang } from '../../../../core/i18n';
import { FeaturePanel } from './feature-panel';

const FEATURE: FeatureDetail = {
  id: 9,
  properties: { name: 'Bithoor', population: 11300, link: 'https://example.gov.in/bithoor' },
  bbox: [80.2, 26.6, 80.3, 26.7],
  geometryType: 'MULTIPOLYGON',
  vertices: 42,
  areaSqM: 1_250_000,
  lengthM: 5200,
  center: [80.25, 26.65],
  geometry: null,
  layerId: 3,
  layerName: 'Villages',
  datasetName: 'Kanpur villages',
};

describe('FeaturePanel', () => {
  function render(inputs: Record<string, unknown>) {
    const fixture = TestBed.createComponent(FeaturePanel);
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('names the feature by its name attribute and lists every attribute', () => {
    const { el } = render({ detail: FEATURE });
    expect(el.querySelector('h2')!.textContent).toContain('Bithoor');
    expect(el.textContent).toContain('Villages');
    expect(el.textContent).toContain('population');
    expect(el.querySelector('a')!.getAttribute('href')).toBe('https://example.gov.in/bithoor');
  });

  it("names a survey answer kept under a generated key by the form's label, in the chosen language", () => {
    const detail: FeatureDetail = {
      ...FEATURE,
      properties: { Plot_No: '12', field_7: 'Okay' },
      labels: { field_7: { label: 'Remark', labelHi: 'टिप्पणी' } },
    };
    const names = (el: HTMLElement) => [...el.querySelectorAll('dt, th')].map((n) => n.textContent?.trim());
    expect(names(render({ detail }).el)).toEqual(expect.arrayContaining(['Plot_No', 'Remark']));
    setLang('hi');
    try {
      expect(names(render({ detail }).el)).toContain('टिप्पणी');
    } finally {
      setLang('en');
    }
  });

  it('falls back to the feature number when nothing names it', () => {
    const { el } = render({ detail: { ...FEATURE, properties: { population: 5 } } });
    expect(el.querySelector('h2')!.textContent).toContain('Feature 9');
  });

  it('describes the geometry: kind, vertices, area and perimeter', () => {
    const text = render({ detail: FEATURE }).el.textContent!;
    expect(text).toContain('Polygon, 42 vertices');
    expect(text).toContain('Area');
    expect(text).toContain('Perimeter');
    expect(text).toContain('26.650000, 80.250000');
  });

  it('says a sub-plot was cut from its plot, by whom and when', () => {
    const made = {
      submissionId: 7,
      by: 'Talib Salmani',
      at: '2026-11-20T05:30:00Z',
      approvedBy: 'Shani Gupta',
      approvedAt: null,
    };
    const text = render({
      detail: {
        ...FEATURE,
        lineage: {
          subPlotOf: { featureId: 20000020, plotNo: '46', ...made },
          dividedInto: [],
          joinedFrom: null,
          joinedInto: null,
        },
      },
    }).el.textContent!;
    expect(text).toContain('Sub-plot of plot 46');
    expect(text).toContain('Cut by Talib Salmani on 20/11/2026');
    expect(text).toContain('approved by Shani Gupta');
  });

  it('says a plot was divided into sub-plots, and a joined plot what it was joined from', () => {
    const made = {
      submissionId: 7,
      by: 'Talib Salmani',
      at: '2026-11-20T05:30:00Z',
      approvedBy: null,
      approvedAt: null,
    };
    const text = render({
      detail: {
        ...FEATURE,
        lineage: {
          subPlotOf: null,
          dividedInto: [
            {
              ...made,
              parts: [
                { featureId: 1, plotNo: '46.1' },
                { featureId: 2, plotNo: null },
              ],
            },
          ],
          joinedFrom: {
            ...made,
            plots: [
              { featureId: 3, plotNo: '48' },
              { featureId: 4, plotNo: '49' },
            ],
          },
          joinedInto: null,
        },
      },
    }).el.textContent!;
    expect(text).toContain('This plot is split into sub-plots: 46.1, 2');
    expect(text).toContain('Merged from plots 48, 49');
  });

  it('adds nothing for a plot that was never divided or joined', () => {
    const { el } = render({
      detail: {
        ...FEATURE,
        lineage: { subPlotOf: null, dividedInto: [], joinedFrom: null, joinedInto: null },
      },
    });
    expect(el.querySelector('[role=note]')).toBeNull();
  });

  it('shows the loading state and an error instead of the attributes', () => {
    expect(render({ loading: true }).el.querySelector('[role=status]')).not.toBeNull();
    const { el } = render({ error: 'Feature not found' });
    expect(el.querySelector('[role=alert]')!.textContent).toContain('Feature not found');
  });

  it('steps through the features at one place, and reports zoom, table and close', () => {
    const { fixture, el } = render({ detail: FEATURE, index: 0, count: 3 });
    const events: unknown[] = [];
    const panel = fixture.componentInstance;
    panel.step.subscribe((value) => events.push(value));
    panel.zoom.subscribe(() => events.push('zoom'));
    panel.table.subscribe(() => events.push('table'));
    panel.closed.subscribe(() => events.push('closed'));
    expect(el.textContent).toContain('1 of 3');
    const press = (label: string) =>
      el.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
    press('Next feature at this place');
    press('Previous feature at this place');
    const [zoom, table] = [
      ...el.querySelectorAll<HTMLButtonElement>('button.btn-primary, button.btn-sm'),
    ];
    zoom!.click();
    table!.click();
    press('Close feature information');
    expect(events).toEqual([1, -1, 'zoom', 'table', 'closed']);
  });

  it('offers divide and join (no boundary change) only to someone who may change the plot', () => {
    expect(render({ detail: FEATURE }).el.textContent).not.toContain('Change plot');
    const { fixture, el } = render({ detail: FEATURE, canChange: true });
    const asked: string[] = [];
    fixture.componentInstance.plotChange.subscribe((kind) => asked.push(kind));
    const buttons = [...el.querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent!.trim())).not.toContain('Boundary');
    for (const text of ['Split', 'Merge']) {
      buttons.find((b) => b.textContent!.trim() === text)!.click();
    }
    expect(asked).toEqual(['SPLIT', 'MERGE']);
  });

  it('offers no plot change when the plot number may not be typed', () => {
    const { el } = render({ detail: FEATURE, canChange: true, numbers: false });
    expect(el.textContent).not.toContain('Change plot');
    expect(el.querySelectorAll('[role=group] button').length).toBe(0);
  });
});
