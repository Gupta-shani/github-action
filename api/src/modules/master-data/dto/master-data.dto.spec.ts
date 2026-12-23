import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateFieldDto } from './master-data.dto.js';

const codeErrors = async (code: string) =>
  (
    await validate(
      plainToInstance(CreateFieldDto, {
        code,
        businessName: 'Plot type',
        technicalName: 'plot_type',
      }),
    )
  ).filter((error) => error.property === 'code');

describe('CreateFieldDto code', () => {
  it('takes letters, digits, dot, underscore and hyphen with at least one letter or digit', async () => {
    for (const code of ['plot_type', 'a.b-c', '_1', 'X'])
      expect(await codeErrors(code)).toEqual([]);
  });

  it('refuses a code of dots only (a URL dot segment, never editable) or without a letter or digit', async () => {
    for (const code of ['.', '..', '_', '-.-', 'a b', 'a/b'])
      expect((await codeErrors(code)).length).toBe(1);
  });
});
