import { FormControl } from '@angular/forms';
import { columnList, columns } from './column-list';

describe('column list', () => {
  it('splits what was typed at commas and spaces', () => {
    expect(columns(' status, created_by  sensitivity ,')).toEqual([
      'status',
      'created_by',
      'sensitivity',
    ]);
    expect(columns('')).toEqual([]);
  });

  it('accepts column names and an empty field, and refuses anything else', () => {
    const check = (text: string) => columnList(new FormControl(text, { nonNullable: true }));
    expect(check('status, created_by')).toBeNull();
    expect(check('')).toBeNull();
    expect(check('Status')).toEqual({ columns: true });
    expect(check('a; drop')).toEqual({ columns: true });
  });
});
