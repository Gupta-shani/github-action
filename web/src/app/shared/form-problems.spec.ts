import { signal } from '@angular/core';
import { FormProblems } from './form-problems';

describe('FormProblems', () => {
  it('finds problems as the person types but shows none until Save, then all of them until fixed', () => {
    const name = signal('');
    const problems = new FormProblems(() => (name() ? [] : [{ id: 'name', box: 'Name', message: 'Enter the name' }]));
    expect(problems.all()).toHaveLength(1);
    expect(problems.at('name')).toBe('');
    expect(problems.check()).toBe(false);
    expect(problems.at('name')).toBe('Enter the name');
    name.set('Rampur');
    expect(problems.shown()).toEqual([]);
    name.set('');
    problems.reset();
    expect(problems.at('name')).toBe('');
  });

  it('can check only some boxes (a button that needs part of the form)', () => {
    const problems = new FormProblems(() => [
      { id: 'a', box: 'A', message: 'Fill A' },
      { id: 'b', box: 'B', message: 'Fill B' },
    ]);
    expect(problems.check(['b'])).toBe(false);
    expect(problems.shown().map((p) => p.id)).toEqual(['b']);
  });
});
