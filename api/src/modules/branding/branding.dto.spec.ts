import 'reflect-metadata';
import { ParseEnumPipe, ValidationPipe } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { BrandingNamesDto } from './branding.dto.js';

/** The same pipe settings as main.ts. */
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
const read = (body: object) =>
  pipe.transform(body, { type: 'body', metatype: BrandingNamesDto });
const refusal = (body: object) =>
  read(body).then(
    () => null,
    (error: { getResponse(): { message: string[] } }) =>
      error.getResponse().message,
  );

describe('BrandingNamesDto', () => {
  it('trims the names and takes an empty box as "use the default" (null)', async () => {
    expect(
      await read({
        portalName: '  PDA GIS Portal ',
        portalNameHi: '',
        authorityName: 'Prayagraj Development Authority',
        authorityNameHi: '   ',
      }),
    ).toEqual({
      portalName: 'PDA GIS Portal',
      portalNameHi: null,
      authorityName: 'Prayagraj Development Authority',
      authorityNameHi: null,
    });
  });

  it('says in plain words when a name is too long', async () => {
    expect(
      await refusal({
        portalName: 'x'.repeat(61),
        authorityName: 'y'.repeat(151),
      }),
    ).toEqual([
      'The portal name can be at most 60 characters',
      'The authority name can be at most 150 characters',
    ]);
  });

  it('refuses anything that is not one of the four names', async () => {
    expect(await refusal({ logoKey: 'branding/x.png' })).toEqual([
      'property logoKey should not exist',
    ]);
  });
});

describe('picture names', () => {
  // The controller's pipe: only these two reach the service, where the word names the columns.
  const PICTURE = new ParseEnumPipe({
    logo: 'logo',
    background: 'background',
  } as const);

  it('takes logo and background, and nothing else', async () => {
    expect(await PICTURE.transform('logo', { type: 'param' })).toBe('logo');
    expect(await PICTURE.transform('background', { type: 'param' })).toBe(
      'background',
    );
    await expect(
      PICTURE.transform('logo_key; drop', { type: 'param' }),
    ).rejects.toThrow();
  });
});
