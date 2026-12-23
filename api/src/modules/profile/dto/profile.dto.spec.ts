import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  ChangeMobileDto,
  MobileOtpRequestDto,
  ProfileFieldsDto,
} from './profile.dto.js';

/** The same pipe settings as main.ts. */
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
const read = (metatype: new () => object, body: object) =>
  pipe.transform(body, { type: 'body', metatype });
const refusal = (metatype: new () => object, body: object) =>
  read(metatype, body).then(
    () => null,
    (error: { getResponse(): { message: string[] } }) =>
      error.getResponse().message,
  );

describe('ProfileFieldsDto', () => {
  it('trims the boxes and takes an empty email as no email', async () => {
    expect(
      await read(ProfileFieldsDto, {
        fullName: '  Shani Gupta ',
        email: '  ',
        designation: ' Engineer ',
      }),
    ).toEqual({
      fullName: 'Shani Gupta',
      email: undefined,
      designation: 'Engineer',
    });
  });

  it('says in plain words what is wrong', async () => {
    expect(
      await refusal(ProfileFieldsDto, {
        fullName: '   ',
        email: 'not-an-email',
        designation: '',
      }),
    ).toEqual(
      expect.arrayContaining([
        'Enter your full name',
        'Enter a valid email address, like name@example.com',
        'Enter your designation',
      ]),
    );
  });

  it('refuses what only an administrator may change', async () => {
    expect(
      await refusal(ProfileFieldsDto, {
        fullName: 'A',
        designation: 'B',
        username: 'x',
        mobile: '9876543210',
      }),
    ).toEqual([
      'property username should not exist',
      'property mobile should not exist',
    ]);
  });
});

describe('MobileOtpRequestDto and ChangeMobileDto', () => {
  it('keeps the 10 digits of a number typed with +91 and spaces', async () => {
    expect(
      await read(MobileOtpRequestDto, {
        mobile: '+91 98765 43210',
        currentPassword: 'p',
      }),
    ).toEqual({
      mobile: '9876543210',
      currentPassword: 'p',
    });
  });

  it('refuses a number an OTP cannot reach, and a missing password', async () => {
    expect(
      await refusal(MobileOtpRequestDto, {
        mobile: '12345',
        currentPassword: '',
      }),
    ).toEqual([
      'Enter a valid 10-digit mobile number',
      'Enter your current password',
    ]);
  });

  it('takes a 6-digit OTP only', async () => {
    expect(
      await refusal(ChangeMobileDto, {
        otpToken: 't'.repeat(43),
        otp: '12a456',
      }),
    ).toEqual(['The OTP is 6 digits']);
  });
});
