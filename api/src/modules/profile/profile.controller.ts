import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { Client, type ClientInfo } from '../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../auth/guards/session-auth.guard.js';
import { RateLimitGuard } from '../auth/guards/rate-limit.guard.js';
import { AuthService } from '../auth/services/auth.service.js';
import { readUpload } from '../gis/utils/receive-upload.js';
import {
  ChangeMobileDto,
  MobileOtpRequestDto,
  ProfileFieldsDto,
} from './dto/profile.dto.js';
import { ProfileService } from './profile.service.js';

/** My profile: the signed-in user's own details and photo. No permission is needed: everyone may see and change their own. */
@Controller('profile')
export class ProfileController {
  constructor(
    private readonly profile: ProfileService,
    private readonly auth: AuthService,
  ) {}

  @Get()
  get(@Req() { user }: AuthenticatedRequest) {
    return this.profile.get(user);
  }

  @Put()
  update(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: ProfileFieldsDto,
  ) {
    return this.profile.update(user, client, dto);
  }

  /** A new mobile number, step one: the current password, then an OTP to the new number. Limited like sign-in. */
  @Post('mobile/otp')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RateLimitGuard)
  mobileOtp(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: MobileOtpRequestDto,
  ) {
    return this.auth.requestMobileOtp(user.userId, dto, client);
  }

  /** Step two: the OTP; the new number is saved. */
  @Post('mobile')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RateLimitGuard)
  changeMobile(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: ChangeMobileDto,
  ) {
    return this.auth.changeMobile(user, dto, client);
  }

  /** multipart/form-data with one file: the new photo. */
  @Put('photo')
  async setPhoto(
    @Req() request: AuthenticatedRequest,
    @Client() client: ClientInfo,
  ) {
    const { file } = await readUpload(
      request,
      async () => undefined,
      (stream, name) => this.profile.receive(stream, name),
      true,
    );
    return this.profile.setPhoto(request.user, client, file!);
  }

  @Delete('photo')
  @HttpCode(HttpStatus.NO_CONTENT)
  removePhoto(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
  ) {
    return this.profile.removePhoto(user, client);
  }

  @Get('photo')
  async photo(
    @Req() { user }: AuthenticatedRequest,
    @Res() reply: FastifyReply,
  ) {
    const photo = await this.profile.photo(user);
    // The page asks with ?v=<when it changed>, so a stored answer is never stale; it is the user's own, so private.
    return reply
      .header('Content-Type', photo.mime)
      .header('Content-Length', String(photo.size))
      .header('Cache-Control', 'private, max-age=604800, immutable')
      .header('X-Content-Type-Options', 'nosniff')
      .send(photo.stream);
  }
}
