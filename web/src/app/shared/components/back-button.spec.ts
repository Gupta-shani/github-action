import { vi } from 'vitest';
import { Location } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { BackButton } from './back-button';

function setup(state: unknown) {
  const location = { getState: () => state, back: vi.fn() };
  const router = { navigateByUrl: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      { provide: Location, useValue: location },
      { provide: Router, useValue: router },
    ],
  });
  const fixture = TestBed.createComponent(BackButton);
  fixture.detectChanges();
  (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
  return { location, router };
}

describe('BackButton', () => {
  it('goes to the previous page when there is one', () => {
    const { location, router } = setup({ navigationId: 3 });
    expect(location.back).toHaveBeenCalled();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('goes home when the screen was opened directly', () => {
    const { location, router } = setup({ navigationId: 1 });
    expect(location.back).not.toHaveBeenCalled();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/');
  });
});
