import { AuthService } from '../../../core/services/auth.service';
import { mount } from '../testing';
import { MapColoursTab } from './map-colours';

const API = '/api/v1/survey/form/colours';
const SAVED = {
  approvedColour: '#16a34a',
  waitingColour: '#f59e0b',
  updatedAt: '2026-11-23T10:00:00Z',
  updatedBy: null,
};
const as = (canEdit: boolean) => [
  { provide: AuthService, useValue: { can: (p: string) => canEdit && p === 'survey_form.UPDATE' } },
];

describe('Colour configuration', () => {
  it('shows the saved colours, saves a change and says who changed them last', async () => {
    const { http, el, settle, button, type } = mount(MapColoursTab, as(true));
    http.expectOne(API).flush(SAVED);
    await settle();
    expect(el.querySelector<HTMLInputElement>('#colour-approved')!.value).toBe('#16a34a');
    expect(el.textContent).toContain('Default colours, never changed');
    expect(button('Save colours').disabled).toBe(true);
    type('#colour-waiting', '#3366ff');
    await settle();
    expect(button('Save colours').disabled).toBe(false);
    button('Save colours').click();
    const req = http.expectOne(API);
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ approvedColour: '#16a34a', waitingColour: '#3366ff' });
    req.flush({ ...SAVED, waitingColour: '#3366ff', updatedBy: 'Shani Gupta' });
    await settle();
    expect(el.querySelector('[role=status]')!.textContent).toContain('Colours saved');
    expect(el.textContent).toContain('Last changed by Shani Gupta on 23/11/2026');
  });

  it('undoes a change that was not saved', async () => {
    const { http, el, settle, button, type } = mount(MapColoursTab, as(true));
    http.expectOne(API).flush(SAVED);
    await settle();
    type('#colour-approved', '#000000');
    await settle();
    button('Undo changes').click();
    await settle();
    expect(el.querySelector<HTMLInputElement>('#colour-approved')!.value).toBe('#16a34a');
    http.expectNone(API);
  });

  it('shows the colours read-only to someone who may not edit the survey form', async () => {
    const { http, el, settle } = mount(MapColoursTab, as(false));
    http.expectOne(API).flush(SAVED);
    await settle();
    expect(el.querySelector<HTMLInputElement>('#colour-approved')!.disabled).toBe(true);
    expect(el.textContent).not.toContain('Save colours');
    expect(el.textContent).toContain('Only someone who may edit the survey form');
  });
});
