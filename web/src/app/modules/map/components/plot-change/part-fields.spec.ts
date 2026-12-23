import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { FormField, Value } from '../../../../core/services/survey.service';
import { PartFields, answerProblem, holds, hasAnswerProblem } from './part-fields';

const field = (extra: Partial<FormField>): FormField => ({
  key: 'f',
  label: 'F',
  type: 'TEXT',
  access: 'EDITABLE',
  source: 'NEW',
  required: false,
  ...extra,
});

@Component({
  imports: [PartFields],
  template: `<app-part-fields [fields]="fields" [(values)]="values" idPrefix="p-" />`,
})
class Host {
  fields: FormField[] = [
    field({
      key: 'use',
      label: 'Use',
      type: 'SELECT',
      options: [
        { value: 'R', label: 'Home' },
        { value: 'C', label: 'Shop' },
      ],
    }),
    field({
      key: 'shop',
      label: 'Shop name',
      showWhen: { field: 'use', op: 'eq', value: 'C' },
      required: true,
    }),
    field({ key: 'paid', label: 'Tax paid', type: 'YES_NO' }),
    field({
      key: 'uses',
      label: 'Uses',
      type: 'MULTI_SELECT',
      options: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ],
    }),
    field({ key: 'area', label: 'Area', type: 'DECIMAL', access: 'READ_ONLY' }),
  ];
  values = signal<Record<string, Value>>({ use: 'R', paid: null, uses: ['a'], area: 12.5 });
}

describe('PartFields', () => {
  it('reads "show when" rules like the API', () => {
    expect(holds(undefined, {})).toBe(true);
    expect(holds({ field: 'a', op: 'eq', value: 1 }, { a: '1' })).toBe(true);
    expect(holds({ field: 'a', op: 'ne', value: 1 }, { a: 1 })).toBe(false);
    expect(holds({ field: 'a', op: 'empty' }, { a: [] })).toBe(true);
    expect(holds({ field: 'a', op: 'not_empty' }, { a: '' })).toBe(false);
  });

  it('shows the answers, follows "show when", and writes each kind of answer back', async () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const host = fixture.componentInstance;
    expect(el.textContent).not.toContain('Shop name');
    expect((el.querySelector('#p-area') as HTMLInputElement).disabled).toBe(true);
    expect((el.querySelector('#p-area') as HTMLInputElement).value).toBe('12.5');

    const use = el.querySelector('#p-use') as HTMLSelectElement;
    use.value = 'C';
    use.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(el.textContent).toContain('Shop name *');
    const shop = el.querySelector('#p-shop') as HTMLInputElement;
    shop.value = 'Ram Stores';
    shop.dispatchEvent(new Event('input'));

    const paid = el.querySelector('#p-paid') as HTMLSelectElement;
    paid.value = 'no';
    paid.dispatchEvent(new Event('change'));
    (el.querySelectorAll('input[type=checkbox]')[1] as HTMLInputElement).click();
    fixture.detectChanges();
    expect(host.values()).toEqual({
      use: 'C',
      shop: 'Ram Stores',
      paid: false,
      uses: ['a', 'b'],
      area: 12.5,
    });

    shop.value = '';
    shop.dispatchEvent(new Event('input'));
    expect(host.values()['shop']).toBeNull();
  });

  it('finds a required answer still empty, skipping hidden and read-only questions', () => {
    const fields = [
      field({ key: 'name', required: true }),
      field({ key: 'shop', requiredWhen: { field: 'use', op: 'eq', value: 'shop' } }),
      field({ key: 'old', required: true, access: 'READ_ONLY' }),
      field({ key: 'why', required: true, showWhen: { field: 'use', op: 'eq', value: 'other' } }),
    ];
    expect(hasAnswerProblem(fields, { name: '' })).toBe(true);
    expect(hasAnswerProblem(fields, { name: 'A' })).toBe(false);
    expect(hasAnswerProblem(fields, { name: 'A', use: 'shop' })).toBe(true);
    expect(hasAnswerProblem(fields, { name: 'A', use: 'shop', shop: 'Tea' })).toBe(false);
    expect(hasAnswerProblem(fields, { name: 'A', use: 'other' })).toBe(true);
  });

  it('checks an answer by the rules the API refuses it for', () => {
    const area = field({ key: 'area', type: 'DECIMAL', min: 1, max: 100 });
    expect(answerProblem(area, { area: 105.7 })).toBe('Must be at most 100.');
    expect(answerProblem(area, { area: '0.5' })).toBe('Must be at least 1.');
    expect(answerProblem(area, { area: 'abc' })).toBe('Enter a number.');
    expect(answerProblem(area, { area: 99.5 })).toBe('');
    expect(answerProblem(field({ key: 'n', type: 'INTEGER' }), { n: '2.5' })).toBe(
      'Enter a whole number.',
    );
    expect(answerProblem(field({ key: 'm', type: 'MOBILE' }), { m: '5123456789' })).toBe(
      'Enter a 10-digit mobile number starting with 6 to 9.',
    );
    expect(answerProblem(field({ key: 't', maxLength: 3 }), { t: 'abcd' })).toBe(
      'At most 3 characters.',
    );
    expect(answerProblem(field({ key: 't', pattern: '^[A-Z]+$' }), { t: 'abc' })).toBe(
      'Not in the expected form.',
    );
    expect(answerProblem(field({ key: 't', required: true }), { t: '' })).toBe(
      'This answer is required.',
    );
    expect(
      answerProblem(field({ key: 'r', type: 'DECIMAL', max: 1, access: 'READ_ONLY' }), { r: 5 }),
    ).toBe('');
  });

  it('shows the problem under its box and marks the box invalid', async () => {
    TestBed.configureTestingModule({});
    const fixture = TestBed.createComponent(LimitHost);
    fixture.detectChanges();
    await fixture.whenStable();
    const box = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('#p-area')!;
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(box.getAttribute('aria-describedby')).toBe('p-area-problem');
    expect(fixture.nativeElement.querySelector('#p-area-problem').textContent.trim()).toBe(
      'Must be at most 100.',
    );
  });
});

@Component({
  imports: [PartFields],
  template: `<app-part-fields [fields]="fields" [(values)]="values" idPrefix="p-" />`,
})
class LimitHost {
  fields = [field({ key: 'area', label: 'AREA', type: 'DECIMAL', max: 100 })];
  values = signal<Record<string, Value>>({ area: 105.7 });
}
