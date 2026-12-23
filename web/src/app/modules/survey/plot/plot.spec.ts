import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { SurveyPlot } from './plot';
import { mount } from '../testing';

const made = {
  submissionId: 7,
  by: 'Talib',
  at: '2026-11-20T10:00:00Z',
  approvedBy: 'Shani',
  approvedAt: '2026-11-20T10:05:00Z',
};

describe('Plot page', () => {
  const open = () =>
    mount(SurveyPlot, [
      {
        provide: ActivatedRoute,
        useValue: { paramMap: of(convertToParamMap({ layerId: '2', featureId: '5' })) },
      },
    ]);

  it('shows the plot values, where it came from, its history and its photos', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:photo');
    const { http, el, settle } = open();
    http.expectOne('/api/v1/survey/reports/plots/2/5').flush({
      layerId: 2,
      featureId: 5,
      plotNo: '45.1',
      fileName: 'Sector A',
      zoneName: 'Pda Zone 1',
      schemeName: 'Yojana 2',
      values: { Plot_No: '45.1', use: 'res', Owner: 'R. Verma' },
      fields: [
        { property: 'Owner', label: 'Owner name', labelHi: null, options: null },
        {
          property: 'use',
          label: 'Land use',
          labelHi: null,
          options: [{ value: 'res', label: 'Residential' }],
        },
      ],
      version: 2,
      status: 'APPROVED',
      areaSqM: 120.25,
      center: null,
      lineage: {
        subPlotOf: { featureId: 4, plotNo: '45', ...made },
        dividedInto: [],
        joinedFrom: null,
        joinedInto: null,
      },
      photos: [
        {
          id: 11,
          fieldKey: 'front',
          takenAt: '2026-11-20T10:00:00Z',
          submissionId: 9,
          status: 'APPROVED',
        },
      ],
      history: [
        {
          at: '2026-11-20T10:05:00Z',
          event: 'REVIEW_APPROVED',
          submissionId: 9,
          who: 'Shani',
          channel: 'WEB',
          reason: null,
          detail: {},
        },
      ],
    });
    await settle();
    http.expectOne('/api/v1/survey/photos/11').flush(new Blob(['x']));
    http.expectOne('/api/v1/survey/submissions/9').flush({
      id: 9,
      surveyor: 'Talib',
      flags: [],
      channel: 'WEB',
      mapLocation: { lat: 1, lon: 2 },
      location: null,
    });
    await settle();
    const text = el.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('Plot 45.1');
    expect(text).toContain('120.3 m²');
    expect(
      [...el.querySelectorAll('app-plot-details dl dt')].map((cell) => cell.textContent!.trim()),
    ).toEqual(expect.arrayContaining(['Owner name', 'Land use', 'Plot_No']));
    expect(text).toContain('Residential');
    expect(text).toContain('Sub-plot of plot 45');
    expect(el.querySelector('img')?.getAttribute('src')).toBe('blob:photo');
    expect(
      [...el.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Show on map'),
    ).toBe(true);
  });

  it('says when the plot cannot be opened', async () => {
    const { http, el, settle } = open();
    http
      .expectOne('/api/v1/survey/reports/plots/2/5')
      .flush({ message: 'Plot not found' }, { status: 404, statusText: 'Not Found' });
    await settle();
    expect(el.querySelector('[role=alert]')?.textContent).toContain('Plot not found');
  });
});
