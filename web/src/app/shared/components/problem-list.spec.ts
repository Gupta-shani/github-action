import { TestBed } from '@angular/core/testing';
import { FormProblems } from '../form-problems';
import { ProblemList } from './problem-list';

describe('ProblemList', () => {
  it('lists each problem with its box, and a click goes to the box', () => {
    const box = document.body.appendChild(document.createElement('input'));
    box.id = 'some-box';
    const fixture = TestBed.createComponent(ProblemList);
    fixture.componentRef.setInput('problems', [
      { id: 'some-box', box: 'Name', message: 'Enter a name.' },
    ]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Fix 1 thing before saving:');
    expect(el.textContent).toContain('Name: Enter a name.');
    el.querySelector('button')!.click();
    expect(document.activeElement).toBe(box);
    box.remove();
  });

  it('shows nothing without problems', () => {
    const fixture = TestBed.createComponent(ProblemList);
    fixture.componentRef.setInput('problems', []);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent?.trim()).toBe('');
  });
});

describe('FormProblems', () => {
  it('shows nothing until checked, then all or only the boxes asked for', () => {
    const problems = new FormProblems(() => [
      { id: 'a', box: 'Name', message: 'Enter a name.' },
      { id: 'b', box: 'Address', message: 'Enter an address.' },
    ]);
    expect(problems.at('a')).toBe('');
    expect(problems.check(['b'])).toBe(false);
    expect(problems.at('a')).toBe('');
    expect(problems.at('b')).toBe('Enter an address.');
    problems.check();
    expect(problems.shown().length).toBe(2);
    problems.reset();
    expect(problems.shown()).toEqual([]);
  });
});
