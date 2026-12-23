import { AuthService } from '../../../core/services/auth.service';
import { mount } from '../testing';
import { AdminSettingsPage } from './admin-settings';

const providers = [{ provide: AuthService, useValue: { can: () => true } }];

describe('Configuration page', () => {
  it('opens on the reviewers, and the second tab shows the colour configuration', async () => {
    const { http, el, settle, button } = mount(AdminSettingsPage, providers);
    expect(el.querySelector('h1')!.textContent).toContain('Configuration');
    const tabs = [...el.querySelectorAll('[role=tab]')].map((tab) => tab.textContent!.trim());
    expect(tabs).toEqual(['Reviewers', 'Colour configuration']);
    http
      .expectOne((r) => r.url === '/api/v1/survey/reviewers/schemes')
      .flush({
        rows: [],
        total: 0,
        page: 1,
        pageSize: 25,
        counts: { modeOnNoReviewer: 0, waitingNoReviewer: 0, all: 0 },
      });
    http.expectOne('/api/v1/survey/reviewers/zones').flush([]);
    await settle();
    expect(button('Reviewers').getAttribute('aria-selected')).toBe('true');
    button('Colour configuration').click();
    await settle();
    http.expectOne('/api/v1/survey/form/colours').flush({
      approvedColour: '#16a34a',
      waitingColour: '#f59e0b',
      updatedAt: '2026-11-23T10:00:00Z',
      updatedBy: null,
    });
    await settle();
    expect(button('Colour configuration').getAttribute('aria-selected')).toBe('true');
    expect(el.querySelector('#colour-approved')).not.toBeNull();
  });
});
