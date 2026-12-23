import { BadRequestException, type PipeTransform } from '@nestjs/common';

const INT_MAX = 2_147_483_647; // node codes are 4-byte integers in the database

/** A node code from the URL: a whole number the database can hold (a larger one would fail there with a server error). */
export class NodeCdPipe implements PipeTransform<
  string | undefined,
  number | undefined
> {
  transform(value: string | undefined): number | undefined {
    if (value === undefined) {
      return undefined;
    }
    const cd = /^-?\d{1,10}$/.test(value) ? Number(value) : NaN;
    if (!(Math.abs(cd) <= INT_MAX)) {
      throw new BadRequestException('Node code must be a whole number');
    }
    return cd;
  }
}
