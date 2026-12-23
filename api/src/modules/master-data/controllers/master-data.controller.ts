import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  type PipeTransform,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import {
  CodeValueDto,
  CodeValueListQuery,
  CreateCodeValueDto,
  CreateFieldDto,
  FIELD_CODE,
  FieldDto,
} from '../dto/master-data.dto.js';
import { MasterDataService } from '../services/master-data.service.js';
import { ListQuery } from '../../users/list-page.js';

const FieldCodePipe: PipeTransform<unknown, string> = {
  transform(value) {
    if (typeof value !== 'string' || !FIELD_CODE.test(value)) {
      throw new BadRequestException('Invalid field code');
    }
    return value;
  },
};

/** Access is decided per request by the database (see AdminTransaction), on top of the global login guard. */
@Controller('master-data')
export class MasterDataController {
  constructor(private readonly masterData: MasterDataService) {}

  @Get('fields')
  fields(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: ListQuery,
  ) {
    return this.masterData.fields(user, client, query);
  }

  /** Every field, for the code values screen's field picker. */
  @Get('fields/choices')
  fieldChoices(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
  ) {
    return this.masterData.fieldChoices(user, client);
  }

  @Post('fields')
  @HttpCode(HttpStatus.NO_CONTENT)
  createField(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: CreateFieldDto,
  ) {
    return this.masterData.createField(user, client, dto);
  }

  @Patch('fields/:code')
  @HttpCode(HttpStatus.NO_CONTENT)
  updateField(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('code', FieldCodePipe) code: string,
    @Body() dto: FieldDto,
  ) {
    return this.masterData.updateField(user, client, code, dto);
  }

  @Delete('fields/:code')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeField(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('code', FieldCodePipe) code: string,
  ) {
    return this.masterData.removeField(user, client, code);
  }

  @Get('code-values')
  codeValues(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query('field', FieldCodePipe) field: string,
    @Query() query: CodeValueListQuery,
  ) {
    return this.masterData.codeValues(user, client, field, query);
  }

  @Post('code-values')
  createCodeValue(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: CreateCodeValueDto,
  ) {
    return this.masterData.createCodeValue(user, client, dto);
  }

  @Patch('code-values/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  updateCodeValue(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CodeValueDto,
  ) {
    return this.masterData.updateCodeValue(user, client, id, dto);
  }

  @Delete('code-values/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeCodeValue(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.masterData.removeCodeValue(user, client, id);
  }
}
