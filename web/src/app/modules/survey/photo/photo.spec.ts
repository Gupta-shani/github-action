import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { SurveyPhoto } from './photo';
import { mount } from '../testing';

describe('Photo page', () => {
  const open = () =>
    mount(SurveyPhoto, [
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: '12' })) } },
    ]);

  it('shows the photo through the signed-in API', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:photo');
    const { http, el, settle } = open();
    http.expectOne('/api/v1/survey/photos/12').flush(new Blob(['x']));
    await settle();
    expect(el.querySelector('h1')?.textContent).toContain('Photo #12');
    expect(el.querySelector('img')?.getAttribute('src')).toBe('blob:photo');
  });

  it('says when the photo cannot be shown', async () => {
    const { http, el, settle } = open();
    http
      .expectOne('/api/v1/survey/photos/12')
      .flush(new Blob(['{"message":"Photo not found"}'], { type: 'application/json' }), {
        status: 404,
        statusText: 'Not Found',
      });
    await settle();
    expect(el.querySelector('[role=alert]')).not.toBeNull();
    expect(el.querySelector('img')).toBeNull();
  });
});
