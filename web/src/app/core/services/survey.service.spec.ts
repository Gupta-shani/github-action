import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { SurveyService } from './survey.service';

describe('SurveyService', () => {
  function setup() {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    return { api: TestBed.inject(SurveyService), http: TestBed.inject(HttpTestingController) };
  }

  it('lists submissions with only the filters that are set', async () => {
    const { api, http } = setup();
    const answer = api.submissions({
      toReview: true,
      mine: false,
      status: '',
      q: 'ram',
      page: 2,
      pageSize: 50,
    });
    const req = http.expectOne((r) => r.url === '/api/v1/survey/submissions');
    expect(req.request.params.keys().sort()).toEqual(['page', 'pageSize', 'q', 'toReview']);
    expect(req.request.params.get('toReview')).toBe('true');
    req.flush({ rows: [], total: 0, page: 2, pageSize: 50 });
    expect((await answer).page).toBe(2);
    http.verify();
  });

  it('sends a review with its reason, and an approval without one', async () => {
    const { api, http } = setup();
    void api.review(7, 'RETURN', 'Side photo missing');
    const back = http.expectOne('/api/v1/survey/submissions/7/review');
    expect(back.request.body).toEqual({ decision: 'RETURN', note: 'Side photo missing' });
    back.flush({ id: 7, status: 'RETURNED' });
    void api.review(8, 'APPROVE', '');
    expect(http.expectOne('/api/v1/survey/submissions/8/review').request.body).toEqual({
      decision: 'APPROVE',
    });
  });

  it('fetches a photo and the change report as files', () => {
    const { api, http } = setup();
    void api.photo(3);
    expect(http.expectOne('/api/v1/survey/photos/3').request.responseType).toBe('blob');
    void api.changesCsv({ status: 'APPROVED' });
    const csv = http.expectOne((r) => r.url === '/api/v1/survey/reports/changes.csv');
    expect(csv.request.responseType).toBe('blob');
    expect(csv.request.params.get('status')).toBe('APPROVED');
  });

  it('switches reviewer mode with its reason and edits the form draft', () => {
    const { api, http } = setup();
    void api.setReviewMode(4, false, 'Pilot');
    const mode = http.expectOne('/api/v1/survey/review-modes/4');
    expect(mode.request.method).toBe('PUT');
    expect(mode.request.body).toEqual({ on: false, reason: 'Pilot' });
    void api.reviewerSchemes({
      page: 2,
      pageSize: 25,
      q: 'amb',
      zoneCd: 14,
      attention: 'modeOnNoReviewer',
    });
    const table = http.expectOne((r) => r.url === '/api/v1/survey/reviewers/schemes');
    expect(table.request.params.get('zoneCd')).toBe('14');
    expect(table.request.params.get('attention')).toBe('modeOnNoReviewer');
    void api.addReviewer(4, 40, 'first');
    expect(http.expectOne('/api/v1/survey/reviewers/schemes/4').request.body).toEqual({
      userId: 40,
      reason: 'first',
    });
    void api.removeReviewer(4, 40, 'left');
    const removal = http.expectOne((r) => r.url === '/api/v1/survey/reviewers/schemes/4/40');
    expect(removal.request.method).toBe('DELETE');
    expect(removal.request.params.get('reason')).toBe('left');
    void api.assignReviewers(40, 'zone 14', { schemeCds: [1, 2] });
    expect(http.expectOne('/api/v1/survey/reviewers/bulk').request.body).toEqual({
      userId: 40,
      reason: 'zone 14',
      schemeCds: [1, 2],
    });
    // Each form call names which of the two forms it is about.
    void api.formOverview('VILLAGE');
    expect(http.expectOne('/api/v1/survey/form?type=VILLAGE').request.method).toBe('GET');
    void api.saveDraft('VILLAGE', { name: 'F', fields: [], maxDistanceM: 100, maxAccuracyM: 30 });
    expect(http.expectOne('/api/v1/survey/form/draft?type=VILLAGE').request.method).toBe('PUT');
    void api.publishDraft('SCHEME');
    expect(http.expectOne('/api/v1/survey/form/draft/publish?type=SCHEME').request.method).toBe(
      'POST',
    );
    void api.discardDraft('VILLAGE');
    expect(http.expectOne('/api/v1/survey/form/draft?type=VILLAGE').request.method).toBe('DELETE');
  });
});
