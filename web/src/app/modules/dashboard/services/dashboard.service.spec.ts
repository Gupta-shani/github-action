import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { DASHBOARD_API, DashboardService } from './dashboard.service';

describe('DashboardService', () => {
  it('reads the zones, projects, surveys and surveyors of the places of the session', async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpTestingController);
    const loaded = TestBed.inject(DashboardService).load();
    const body = {
      zones: [{ id: '2', name: 'Pda Zone 1' }],
      projects: [],
      surveys: [
        {
          id: '5',
          project: '4',
          user: '38',
          feature: '68:1',
          layer: 'schools',
          plotId: 1,
          t: 1,
          status: 'returned',
          lat: 27,
          lon: 80.9,
        },
      ],
      surveyors: [{ id: '38', name: 'Talib' }],
    };
    http.expectOne({ method: 'GET', url: DASHBOARD_API }).flush(body);
    expect(await loaded).toEqual(body);
    http.verify();
  });

  it('names the villages group in the page language', async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpTestingController);
    const loaded = TestBed.inject(DashboardService).load();
    http.expectOne(DASHBOARD_API).flush({
      zones: [
        { id: '2', name: 'Pda Zone 1' },
        { id: 'villages', name: 'Villages' },
      ],
      projects: [],
      surveys: [],
      surveyors: [],
      registered: [],
      truncated: false,
    });
    expect((await loaded).zones.map((zone) => zone.name)).toEqual(['Pda Zone 1', 'Villages']);
  });
});
