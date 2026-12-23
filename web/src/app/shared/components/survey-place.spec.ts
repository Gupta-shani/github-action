import { TestBed } from '@angular/core/testing';
import type { SurveyPlace as Place } from '../../core/services/survey.service';
import { SurveyPlace } from './survey-place';

function shown(place: Place): string {
  const fixture = TestBed.createComponent(SurveyPlace);
  fixture.componentRef.setInput('place', place);
  fixture.detectChanges();
  return (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ').trim();
}

describe('SurveyPlace', () => {
  it('shows a scheme survey as its scheme and zone, with no village', () => {
    expect(
      shown({
        surveyType: 'SCHEME',
        zoneName: 'Zone 1',
        schemeName: 'AMBEDKAR',
        villageName: null,
      }),
    ).toBe('Scheme AMBEDKAR Zone 1');
  });

  it('shows a village survey as its village, then the scheme and zone the surveyor had open', () => {
    expect(
      shown({
        surveyType: 'VILLAGE',
        zoneName: 'Zone 17',
        schemeName: 'Vetican',
        villageName: 'vetican v1',
      }),
    ).toBe('Village vetican v1 Vetican (Zone 17)');
  });

  it('says so when a village survey has no known scheme', () => {
    expect(
      shown({ surveyType: 'VILLAGE', zoneName: null, schemeName: null, villageName: 'NAINI' }),
    ).toBe('Village NAINI Scheme not known');
  });
});
