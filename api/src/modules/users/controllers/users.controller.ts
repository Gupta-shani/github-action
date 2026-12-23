import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import { CreateUserDto } from '../dto/create-user.dto.js';
import { ResetPasswordDto } from '../dto/reset-password.dto.js';
import { UserFieldsDto } from '../dto/user-fields.dto.js';
import { UsersService } from '../services/users.service.js';
import { ListQuery } from '../list-page.js';

/** Access is decided per request by the database (see UsersService), on top of the global login guard. */
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: ListQuery,
  ) {
    return this.users.list(user, client, query);
  }

  @Post()
  create(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: CreateUserDto,
  ) {
    return this.users.create(user, client, dto);
  }

  @Patch(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  update(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UserFieldsDto,
  ) {
    return this.users.update(user, client, id, dto);
  }

  @Post(':id/deactivate')
  @HttpCode(HttpStatus.NO_CONTENT)
  deactivate(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.users.setActive(user, client, id, false);
  }

  @Post(':id/activate')
  @HttpCode(HttpStatus.NO_CONTENT)
  activate(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.users.setActive(user, client, id, true);
  }

  @Post(':id/reset-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  resetPassword(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ResetPasswordDto,
  ) {
    return this.users.resetPassword(user, client, id, dto.password);
  }
}
