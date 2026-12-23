import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AuthService, type Session } from '../core/services/auth.service';
import { SwitchAccess } from './switch-access';

const SESSION: Session = {
  csrfToken: 'csrf',
  user: { fullName: 'Ravi Kumar', photo: null },
  assignment: { assignmentId: 6, roleName: 'Supervisor', nodeName: 'Zone 1, Zone 2' },
  placeId: null,
  permissions: [],
};

describe('SwitchAccess', () => {
  async function setup() {
    const session = signal<Session>(SESSION);
    const auth = {
      session: session.asReadonly(),
      choices: vi.fn().mockResolvedValue({
        assignments: [
          { assignmentId: 6, roleName: 'Supervisor', nodeName: null },
          { assignmentId: 7, roleName: 'Surveyor', nodeName: null },
        ],
        places: [
          { id: 11, name: 'Zone 1' },
          { id: 12, name: 'Zone 2' },
        ],
      }),
      switchTo: vi.fn(async (assignmentId: number, placeId: number | null) => {
        session.set({
          ...SESSION,
          csrfToken: 'next',
          placeId,
          assignment: { ...SESSION.assignment, assignmentId },
        });
      }),
    };
    TestBed.configureTestingModule({ providers: [{ provide: AuthService, useValue: auth }] });
    const fixture = TestBed.createComponent(SwitchAccess);
    const el = fixture.nativeElement as HTMLElement;
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await settle();
    const role = el.querySelector<HTMLSelectElement>('select[aria-label=Role]')!;
    const place = el.querySelector<HTMLSelectElement>('select[aria-label=Place]')!;
    const pick = async (select: HTMLSelectElement, label: string) => {
      select.selectedIndex = [...select.options].findIndex((o) => o.text.trim() === label);
      select.dispatchEvent(new Event('change'));
      await settle();
    };
    const switched = vi.fn();
    fixture.componentInstance.switched.subscribe(switched);
    return { el, auth, role, place, pick, switched, settle };
  }

  const shown = (select: HTMLSelectElement) => select.selectedOptions[0].text.trim();

  it('shows the roles and places of the user, the current ones picked', async () => {
    const { role, place } = await setup();
    expect([...role.options].map((o) => o.text.trim())).toEqual(['Supervisor', 'Surveyor']);
    expect([...place.options].map((o) => o.text.trim())).toEqual([
      'All my places',
      'Zone 1',
      'Zone 2',
    ]);
    expect(shown(role)).toBe('Supervisor');
    expect(shown(place)).toBe('All my places');
  });

  it('switches as soon as another place or role is picked, and tells the page', async () => {
    const { auth, role, place, pick, switched } = await setup();
    await pick(place, 'Zone 2');
    expect(auth.switchTo).toHaveBeenLastCalledWith(6, 12);
    await pick(role, 'Surveyor');
    expect(auth.switchTo).toHaveBeenLastCalledWith(7, 12);
    expect(switched).toHaveBeenCalledTimes(2);
    expect(shown(role)).toBe('Surveyor');
    expect(shown(place)).toBe('Zone 2');
  });

  it('shows the refusal and goes back to the role and place of the session', async () => {
    const { el, auth, place, pick, switched } = await setup();
    auth.switchTo.mockRejectedValueOnce(
      new HttpErrorResponse({
        status: 403,
        error: { message: 'This role or place is not available' },
      }),
    );
    await pick(place, 'Zone 1');
    expect(el.querySelector('[role=alert]')!.textContent).toContain(
      'This role or place is not available',
    );
    expect(shown(place)).toBe('All my places');
    expect(switched).not.toHaveBeenCalled();
  });

  it('shows a select only when there is more than one role or more than one place', async () => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AuthService,
          useValue: {
            session: signal(SESSION).asReadonly(),
            choices: vi.fn().mockResolvedValue({
              assignments: [{ assignmentId: 6, roleName: 'Supervisor', nodeName: null }],
              places: [{ id: 11, name: 'Zone 1' }],
            }),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(SwitchAccess);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('select').length).toBe(0);
  });
});
