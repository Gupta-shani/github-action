import { Component } from '@angular/core';
import { By } from '@angular/platform-browser';
import { vi } from 'vitest';
import { fakeMapEngine } from '../../../shared/map/testing';
import { mount } from '../testing';
import type { PlotView } from '../../../core/services/survey.service';
import { PlotDetails } from './plot-details';

const row = (at: string, event: string, over: object = {}) => ({
  at,
  event,
  submissionId: null,
  who: 'Talib',
  channel: 'MOBILE',
  reason: null,
  detail: {},
  ...over,
});

const plot = {
  layerId: 2,
  featureId: 5,
  plotNo: '45.1',
  status: 'APPROVED',
  photos: [
    {
      id: 11,
      fieldKey: 'front',
      takenAt: '2026-11-23T10:57:00Z',
      submissionId: 9,
      status: 'APPROVED',
    },
    {
      id: 12,
      fieldKey: 'front',
      takenAt: '2026-11-23T10:29:00Z',
      submissionId: 8,
      status: 'RETURNED',
    },
    {
      id: 13,
      fieldKey: 'front',
      takenAt: '2026-11-23T10:30:00Z',
      submissionId: 8,
      status: 'RETURNED',
    },
  ],
  // Newest first, as the API sends it: two surveys (8 returned, then 9 approved), their photos, a web map edit and a lone photo.
  history: [
    row('2026-11-23T11:01:00Z', 'AUTO_APPROVED', {
      submissionId: 9,
      who: 'Shani',
      channel: 'SYSTEM',
      reason: 'no need',
    }),
    row('2026-11-23T10:58:00Z', 'RESUBMITTED', {
      submissionId: 9,
      detail: { photos: 1, changed: 2, shape: true, flags: ['POOR_ACCURACY'] },
    }),
    row('2026-11-23T10:57:00Z', 'PHOTO_UPLOADED', { detail: { photoId: 11, size: 2048 } }),
    row('2026-11-23T10:50:00Z', 'SUBMITTED', {
      submissionId: 30,
      who: 'Shani',
      channel: 'WEB',
      detail: { kind: 'SPLIT' },
    }),
    row('2026-11-23T10:40:00Z', 'REVIEW_RETURNED', {
      submissionId: 8,
      who: 'Shani',
      channel: 'WEB',
      reason: 'redo',
    }),
    row('2026-11-23T10:30:00Z', 'SUBMITTED', {
      submissionId: 8,
      detail: { photos: 2, changed: 0, shape: false, flags: [] },
    }),
    row('2026-11-23T10:29:00Z', 'PHOTO_UPLOADED', { detail: { photoId: 12, size: 10 } }),
    row('2026-11-23T10:28:00Z', 'PHOTO_UPLOADED', { detail: { photoId: 13, size: 10 } }),
    row('2026-11-23T10:10:00Z', 'PHOTO_UPLOADED', { detail: { photoId: 99, size: 10 } }),
  ],
} as unknown as PlotView;

const survey = {
  id: 9,
  surveyor: 'Talib Salmani',
  roleName: 'Surveyor',
  channel: 'MOBILE',
  deviceTime: '2026-11-23T10:58:55Z',
  receivedAt: '2026-11-23T10:58:56Z',
  clockSkewS: 1,
  signedInAt: '2026-11-23T10:21:00Z',
  ip: '10.42.0.235',
  appVersion: '1.0.0',
  networkType: 'wifi',
  device: 'android · Android 36',
  flags: ['FAR_FROM_FEATURE'],
  mapLocation: { lat: 25.44327, lon: 81.799139 },
  location: { lat: 26.852303, lon: 80.955692 },
  accuracyM: 100,
  mock: false,
  distanceM: 177421,
  inside: false,
  maxDistanceM: 189335,
  newGeometry: null,
  plotGeometry: null,
};

@Component({
  imports: [PlotDetails],
  template: `<app-plot-details
    [plot]="plot"
    [values]="values"
    [photoUrls]="{}"
    (needPhoto)="asked.push($event)"
  />`,
})
class Host {
  asked: number[] = [];
  plot = plot;
  values = [{ name: 'BLD_TYPE', label: 'BLD_TYPE', value: 'B' }];
}

describe('Plot details', () => {
  const open = async () => {
    const screen = mount(Host, [fakeMapEngine().provider]);
    screen.http.expectOne('/api/v1/survey/submissions/9').flush(survey);
    await screen.settle();
    return screen;
  };
  const text = (el: HTMLElement) => el.textContent!.replace(/\s+/g, ' ');

  it('opens on the latest details: values and the survey flags', async () => {
    const { el } = await open();
    expect(text(el)).toContain('Latest details of this plot');
    expect(text(el)).not.toContain('This action');
    // Reviewer mode was off for this survey: no review result.
    expect(text(el)).not.toContain('Review result');
    expect(text(el)).toContain('BLD_TYPEB');
    expect(text(el)).toContain('Far from the plot');
    expect(text(el)).not.toContain('from the plot (limit');
    expect(el.querySelector('[role=progressbar]')).toBeNull();
  });

  it('lists one row per survey the surveyor sent, with its photos folded in, and no admin or web rows', async () => {
    const { el } = await open();
    const rows = [...el.querySelectorAll<HTMLButtonElement>('ol button')].map((b) =>
      b.textContent!.replace(/\s+/g, ' '),
    );
    // survey 9, survey 8, and the one photo that was never sent: not the 3 photos, the web split or the admin's decisions.
    expect(rows.length).toBe(3);
    expect(rows[0]).toContain('Sent again after return');
    expect(rows[0]).toContain('1 photo');
    expect(rows[0]).toContain('Fields changed: 2');
    expect(rows[0]).toContain('Shape changed');
    expect(rows[0]).toContain('Poor GPS accuracy');
    expect(rows[0]).toContain('Approved · Shani');
    expect(rows[1]).toContain('Submitted');
    expect(rows[1]).toContain('2 photos');
    expect(rows[1]).toContain('Returned · Shani');
    expect(rows[1]).toContain('redo');
    expect(rows[2]).toContain('Photo uploaded');
    expect(rows.join(' ')).not.toContain('Web');
  });

  it('shows the plot as it was at a clicked history row, and goes back to the latest', async () => {
    const { http, el, button, settle } = await open();
    const rows = el.querySelectorAll<HTMLButtonElement>('ol button');
    expect(rows[0].getAttribute('aria-pressed')).toBe('true');
    rows[1].click();
    await settle();
    http.expectOne('/api/v1/survey/submissions/8').flush({ ...survey, id: 8 });
    await settle();
    expect(rows[1].getAttribute('aria-pressed')).toBe('true');
    expect(text(el)).toContain('Plot as it was on 23/11/2026');
    expect(text(el)).toContain('Review result');
    expect(text(el)).toContain('DecisionReturned');
    expect(text(el)).toContain('Reasonredo');
    expect(text(el)).toContain('Plot values shown are the current ones.');
    // Only the photos of the surveys sent by then: survey 8's two, not survey 9's.
    expect(el.querySelectorAll('section ul li').length).toBe(2);
    button('Back to latest').click();
    await settle();
    expect(text(el)).toContain('Latest details of this plot');
    expect(el.querySelectorAll('section ul li').length).toBe(3);
  });

  it('asks for a photo only when its thumbnail comes into view or it is opened', async () => {
    let report: (ids: number[]) => void = () => undefined;
    const observed: Element[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: (entries: { isIntersecting: boolean; target: Element }[]) => void) {
          report = (ids) =>
            callback(
              observed.map((target) => ({
                target,
                isIntersecting: ids.includes(Number((target as HTMLElement).dataset['photo'])),
              })),
            );
        }
        observe(target: Element) {
          observed.push(target);
        }
        disconnect() {
          observed.length = 0;
        }
      },
    );
    try {
      const { fixture, el, settle } = await open();
      const host = fixture.componentInstance as Host;
      expect(host.asked).toEqual([]);
      report([12]);
      expect(host.asked).toEqual([12]);
      el.querySelector<HTMLButtonElement>('button[aria-label^="Photo:"]')!.click();
      await settle();
      expect(host.asked).toEqual([12, 11]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows photos in a carousel with a download link, and no photo page link', async () => {
    const { el, settle } = await open();
    el.querySelector<HTMLButtonElement>('button[aria-label^="Photo:"]')!.click();
    await settle();
    const dialog = el.querySelector('dialog[aria-labelledby="plot-photo-title"]')!;
    expect(dialog.textContent).toContain('1 / 3');
    expect(dialog.textContent).not.toContain('Open photo page');
    dialog.querySelector<HTMLButtonElement>('button[aria-label="Next"]')!.click();
    await settle();
    expect(dialog.textContent).toContain('2 / 3');
    dialog.querySelector<HTMLButtonElement>('button[aria-label="Previous"]')!.click();
    dialog.querySelector<HTMLButtonElement>('button[aria-label="Previous"]')!.click();
    await settle();
    expect(dialog.textContent).toContain('3 / 3');
  });

  it('opens the plot on a map in a dialog (the plot page Show on map button calls openMap)', async () => {
    const { fixture, http, el, settle } = await open();
    fixture.debugElement.query(By.directive(PlotDetails)).componentInstance.openMap();
    await settle();
    http.expectOne((request) => request.url.endsWith('/basemaps')).flush([]);
    await settle();
    expect(el.querySelector('dialog')?.hasAttribute('open')).toBe(true);
    expect(el.querySelector('app-plot-map [role=application]')).not.toBeNull();
    expect(el.querySelector('dialog a[href^="/map"]')?.textContent).toContain('Open full map');
  });
});
