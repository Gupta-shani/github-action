import { describe, expect, it } from 'vitest';
import { formFields } from '../utils/receive-upload.js';
import { DatasetDto } from './dataset.dto.js';

const base = { name: 'Roads', nodeCd: '10' };
const errors = (raw: Record<string, string>) =>
  formFields(DatasetDto, raw).then(
    () => [],
    (error: { getResponse(): { message: string[] } }) =>
      error.getResponse().message,
  );

describe('DatasetDto villageIds', () => {
  it('reads "1,2,3" from an upload form into numbers', async () => {
    const dto = await formFields(DatasetDto, { ...base, villageIds: '7, 9' });
    expect(dto.villageIds).toEqual([7, 9]);
    expect(dto.nodeCd).toBe(10);
  });

  it('needs at least one village, and says only that when there is none', async () => {
    expect(await errors(base)).toEqual(['Choose at least one village']);
    expect(await errors({ ...base, villageIds: '' })).toEqual([
      'Choose at least one village',
    ]);
  });

  it('refuses anything but distinct positive whole numbers', async () => {
    expect(
      (await errors({ ...base, villageIds: '7,x' })).length,
    ).toBeGreaterThan(0);
    expect(
      (await errors({ ...base, villageIds: '7,7' })).length,
    ).toBeGreaterThan(0);
    expect((await errors({ ...base, villageIds: '0' })).length).toBeGreaterThan(
      0,
    );
  });
});
