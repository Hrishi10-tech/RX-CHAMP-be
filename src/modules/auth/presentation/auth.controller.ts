import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { JwtAuthGuard } from '@shared/rbac/jwt-auth.guard';
import { RATE_LIMITS, RateLimit } from '@shared/security/rate-limits';
import { CurrentUser } from '@shared/rbac/current-user.decorator';
import { AuthenticatedUser } from '@shared/rbac/authenticated-user';
import {
  SOCKET_TICKET_TTL_SEC,
  TOKEN_SERVICE,
  TokenService,
} from '@shared/security/token.service.port';
import {
  ChangePasswordDto,
  EnrollDto,
  ForgotPasswordDto,
  LoginDto,
  ResetPasswordDto,
} from '../application/dto';
import { ChangePasswordUseCase } from '../application/use-cases/change-password.use-case';
import { RequestPasswordResetUseCase } from '../application/use-cases/request-password-reset.use-case';
import { ResetPasswordUseCase } from '../application/use-cases/reset-password.use-case';
import { AuthUserRecord } from '../domain/auth-user-reader.port';
import { RefreshTokenMeta } from '../domain/refresh-token.repository';
import { LoginUserUseCase } from '../application/use-cases/login-user.use-case';
import { EnrollAgentUseCase } from '../application/use-cases/enroll-agent.use-case';
import { RefreshTokenUseCase } from '../application/use-cases/refresh-token.use-case';
import { LogoutUserUseCase } from '../application/use-cases/logout-user.use-case';
import { AuthCookieService, REFRESH_COOKIE } from './auth-cookie.service';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly loginUser: LoginUserUseCase,
    private readonly enrollAgent: EnrollAgentUseCase,
    private readonly refreshToken: RefreshTokenUseCase,
    private readonly logoutUser: LogoutUserUseCase,
    private readonly changePassword: ChangePasswordUseCase,
    private readonly requestReset: RequestPasswordResetUseCase,
    private readonly resetPassword: ResetPasswordUseCase,
    private readonly cookies: AuthCookieService,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenService,
  ) {}

  @Post('login')
  @HttpCode(200)
  // Sized for an office behind one address; wrong passwords lock the account (LoginAttempts).
  @RateLimit(RATE_LIMITS.login)
  @ApiOperation({ summary: 'Sign in; sets httpOnly access + refresh token cookies' })
  async login(
    @Body() body: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { user, accessToken, refreshToken } = await this.loginUser.execute(
      body.email,
      body.password,
      this.meta(req),
    );
    this.cookies.set(res, { accessToken, refreshToken });
    return { user };
  }

  @Post('enroll')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Password-less sign-in for a pre-configured agent (enrollment token)' })
  async enroll(
    @Body() body: EnrollDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { user, accessToken, refreshToken } = await this.enrollAgent.execute(
      body.token,
      this.meta(req),
    );
    this.cookies.set(res, { accessToken, refreshToken });
    return { user };
  }

  @Post('refresh')
  @HttpCode(200)
  @RateLimit(RATE_LIMITS.refresh)
  @ApiOperation({ summary: 'Rotate the refresh token and re-issue the access cookie' })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const tokens = await this.refreshToken.execute(req.cookies?.[REFRESH_COOKIE], this.meta(req));
    this.cookies.set(res, tokens);
    return { refreshed: true };
  }

  @Get('socket-ticket')
  @UseGuards(JwtAuthGuard)
  @RateLimit(RATE_LIMITS.socketTicket)
  @ApiOperation({
    summary:
      'Short-lived ticket for a socket.io handshake. Needed because browsers will ' +
      'not send the auth cookie to a socket on a different site, so a cross-origin ' +
      'dashboard cannot authenticate a handshake with cookies alone. Fetch this over ' +
      'same-origin HTTP and pass it as `auth.token` when connecting. Not usable as an ' +
      'API credential.',
  })
  async socketTicket(@CurrentUser() me: AuthUserRecord) {
    // The epoch the strategy just checked this request against: a ticket is no
    // more durable than the session that asked for it.
    const token = await this.tokens.signSocketTicket({
      sub: me.id,
      email: me.email,
      role: me.role,
      ep: me.authEpoch,
    });
    return { token, expiresIn: SOCKET_TICKET_TTL_SEC };
  }

  @Post('change-password')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Change your own password (needs the current one); this device stays signed in',
  })
  async changeOwnPassword(
    @CurrentUser() me: AuthenticatedUser,
    @Body() body: ChangePasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.changePassword.execute(
      me,
      body.currentPassword,
      body.newPassword,
      body.signOutOtherDevices ?? false,
      this.meta(req),
    );
    this.cookies.set(res, tokens);
    return { changed: true, signedOutOtherDevices: body.signOutOtherDevices ?? false };
  }

  @Post('forgot-password')
  @HttpCode(200)
  // Per address; each account can also get only 3 codes an hour.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Forgot password, step 1: email a 6-digit code (15 minutes, one use). Always answers ' +
      '{ sent: true }, whether or not the email has an account.',
  })
  async forgotPassword(@Body() body: ForgotPasswordDto, @Req() req: Request) {
    await this.requestReset.execute(body.email, req.ip ?? null);
    return { sent: true };
  }

  @Post('reset-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Forgot password, step 2: the emailed code and a new password. Signs the person out ' +
      'everywhere; they then sign in with the new password. 400 RESET_CODE_INVALID, ' +
      'RESET_TOO_MANY_TRIES or WEAK_PASSWORD.',
  })
  async resetWithCode(@Body() body: ResetPasswordDto) {
    await this.resetPassword.execute(body.email, body.code, body.newPassword);
    return { reset: true };
  }

  @Post('logout')
  @HttpCode(200)
  @ApiOperation({ summary: 'Revoke the refresh token and clear auth cookies' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.logoutUser.execute(req.cookies?.[REFRESH_COOKIE]);
    this.cookies.clear(res);
    return { loggedOut: true };
  }

  private meta(req: Request): RefreshTokenMeta {
    return { userAgent: req.headers['user-agent'] ?? null, ip: req.ip ?? null };
  }
}
