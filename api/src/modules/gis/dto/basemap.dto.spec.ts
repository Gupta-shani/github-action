import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { BasemapDto } from './basemap.dto.js';

const basemap = {
  code: 'state_imagery',
  name: 'State imagery',
  url: 'https://tiles.example.in/{z}/{x}/{y}.png',
  attribution: '© State GIS',
  category: 'SATELLITE',
  tileSize: 256,
  maxZoom: 20,
  isDefault: false,
  isActive: true,
  sortOrder: 70,
};
const kindErrors = async (kind: string) =>
  (await validate(plainToInstance(BasemapDto, { ...basemap, kind }))).filter(
    (error) => error.property === 'kind',
  );

describe('BasemapDto kind', () => {
  it('takes map tiles and elevation tiles only (WMS is no longer a basemap kind)', async () => {
    expect(await kindErrors('XYZ')).toEqual([]);
    expect(await kindErrors('TERRAIN')).toEqual([]);
    expect((await kindErrors('WMS')).length).toBe(1);
  });
});
