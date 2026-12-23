import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CatalogTabs } from './catalog-tabs';

describe('CatalogTabs', () => {
  it('links to the resources and the resource action mapping screens', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(CatalogTabs);
    fixture.detectChanges();
    const links = [...(fixture.nativeElement as HTMLElement).querySelectorAll('a')];
    expect(links.map((a) => [a.textContent?.trim(), a.getAttribute('href')])).toEqual([
      ['Resources', '/users/resources'],
      ['Resource Action Mapping', '/users/resource-action-mapping'],
    ]);
  });
});
