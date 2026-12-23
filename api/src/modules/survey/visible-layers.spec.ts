import { NotFoundException } from '@nestjs/common';
import { checkValues, type FormField } from './form-rules.js';
import {
  answersFor,
  fileView,
  hidesPlotNo,
  maxRowsOf,
  schemePlotsMasks,
  surveyFields,
  withoutPlotNumbers,
} from './visible-layers.js';

const decision = (
  allowed: boolean,
  obligations: Record<string, unknown> = {},
) => ({ allowed, obligations }) as never;

describe('visible layers', () => {
  it('knows when the plot number column is hidden, in any case', () => {
    expect(hidesPlotNo(['Owner', 'PLOT_NO'])).toBe(true);
    expect(hidesPlotNo(['Owner'])).toBe(false);
  });

  it('reads a policy row cap only when it is a positive whole number', () => {
    expect(maxRowsOf(decision(true, { max_rows: 500 }))).toBe(500);
    expect(maxRowsOf(decision(true, { max_rows: 0 }))).toBeNull();
    expect(maxRowsOf(decision(true))).toBeNull();
  });

  it('takes the plot numbers out of survey log entries, keeping the rest', () => {
    const history = [
      {
        event: 'SUBMITTED',
        detail: {
          kind: 'SPLIT',
          plotNo: '45',
          parts: ['45.1'],
          joined: ['46'],
          changed: 2,
        },
      },
      { event: 'APPROVED', detail: null },
    ];
    expect(withoutPlotNumbers(history)).toEqual([
      { event: 'SUBMITTED', detail: { kind: 'SPLIT', changed: 2 } },
      { event: 'APPROVED', detail: null },
    ]);
  });

  it('answers "not found" for a file the caller may not see on the map, else its hidden columns', async () => {
    const row = {
      layerId: 3,
      id: 1,
      name: 'A',
      nodeCd: 5,
      status: 'READY',
      sourceFormat: 'SHP',
      createdBy: 1,
    };
    const tx = { execute: async () => ({ rows: [row] }) } as never;
    const access = (allowed: boolean) =>
      ({
        decideEach: async (
          _tx: unknown,
          _client: unknown,
          _permission: unknown,
          files: { key: number }[],
        ) =>
          new Map(
            files.map((file) => [
              file.key,
              decision(allowed, { mask_columns: ['Owner', 7] }),
            ]),
          ),
      }) as never;
    await expect(fileView(tx, access(false), {} as never, 3)).rejects.toThrow(
      NotFoundException,
    );
    expect(await fileView(tx, access(true), {} as never, 3)).toEqual(['Owner']);
    const none = { execute: async () => ({ rows: [] }) } as never;
    await expect(fileView(none, access(true), {} as never, 3)).rejects.toThrow(
      NotFoundException,
    );
  });

  it("decides a scheme's Surveyor-added plots file as it is, or as the first new plot outside every file will make it", async () => {
    const file = {
      id: 9,
      name: 'Surveyor-added plots',
      nodeCd: 5,
      status: 'READY',
      sourceFormat: 'SURVEY',
      createdBy: 36,
    };
    const tx = { execute: async () => ({ rows: [file] }) } as never;
    let asked: unknown[] = [];
    const access = {
      decideEach: async (
        _tx: unknown,
        _client: unknown,
        _permission: unknown,
        files: { key: number }[],
      ) => {
        asked = files;
        return new Map(
          files.map((one) => [
            one.key,
            decision(one.key === 5, { mask_columns: ['plot_no'] }),
          ]),
        );
      },
    } as never;
    const masks = await schemePlotsMasks(tx, access, {} as never, [5, 8], 37);
    expect(asked).toEqual([
      { ...file, key: 5 },
      {
        nodeCd: 8,
        status: 'READY',
        sourceFormat: 'SURVEY',
        createdBy: 37,
        key: 8,
      },
    ]);
    expect(masks).toEqual(
      new Map([
        [5, ['plot_no']],
        [8, null],
      ]),
    );
  });

  it('never changes a column hidden from the surveyor: an empty or any answer to it is dropped, read-only or not', () => {
    const field = (
      key: string,
      attribute: string,
      access: FormField['access'],
    ): FormField => ({
      key,
      label: key,
      source: 'FILE',
      attribute,
      type: 'TEXT',
      access,
      required: false,
    });
    const form = [
      field('owner', 'Owner', 'EDITABLE'),
      field('khasra', 'Khasra', 'READ_ONLY'),
      field('area', 'Area', 'EDITABLE'),
    ];
    const fields = surveyFields(
      form,
      ['Owner', 'Khasra', 'Area'],
      ['Owner', 'Khasra'],
    );
    const current = { Owner: 'Ravi', Khasra: '12/3', Area: '40' };
    const changes = checkValues(
      fields,
      current,
      answersFor(form, fields, { owner: '', khasra: '', area: '41' }),
      {},
    );
    expect(Object.keys(changes)).toEqual(['area']);
    expect(changes['area']).toMatchObject({
      property: 'Area',
      old: '40',
      new: '41',
    });
  });

  it('still refuses an answer to no question of the form', () => {
    const form = [
      {
        key: 'area',
        label: 'Area',
        source: 'FILE',
        attribute: 'Area',
        type: 'TEXT',
        access: 'EDITABLE',
        required: false,
      } as FormField,
    ];
    expect(answersFor(form, [], { nope: 1 })).toEqual({ nope: 1 });
  });
});
