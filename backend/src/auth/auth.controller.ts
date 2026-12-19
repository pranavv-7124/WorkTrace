import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthService, type Session } from './auth.service.js';
import { ChangePasswordDto, ForgotPasswordDto, LoginDto, RegisterDto, ResetPasswordDto } from './dto/auth.dto.js';
import { ActivateInvitationDto } from '../organizations/dto/organization.dto.js';
import { Param } from '@nestjs/common';
import { CurrentUser, Public, type AuthUser } from '../common/security/decorators.js';
import { env } from '../config/env.js';

export const REFRESH_COOKIE = 'wt_refresh';
const cookiePath = '/api/v1/auth';

const ctxOf = (req: Request) => ({ ip: req.ip, userAgent: req.headers['user-agent'] });

/** Access token goes in the body (kept in memory by the web app); refresh token only in an HttpOnly cookie. */
function respond(res: Response, s: Session) {
  res.cookie(REFRESH_COOKIE, s.refreshToken, {
    httpOnly: true, sameSite: 'strict', secure: env.NODE_ENV === 'production', path: cookiePath, expires: s.refreshExpiresAt,
  });
  return { data: { accessToken: s.accessToken, expiresIn: s.expiresIn, ...(s.organizationId !== undefined ? { organizationId: s.organizationId } : {}) } };
}

@Controller('auth')
@Throttle({ default: { limit: 10, ttl: 60_000 } })
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public() @Post('register')
  async register(@Body() dto: RegisterDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return respond(res, await this.auth.register(dto, ctxOf(req)));
  }

  @Public() @Post('login') @HttpCode(200)
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return respond(res, await this.auth.login(dto.email, dto.password, ctxOf(req), dto.portal));
  }

  /** Accept an invitation as a new user: set a password and sign in. */
  @Public() @Post('activate/:token') @HttpCode(201)
  async activate(@Param('token') token: string, @Body() dto: ActivateInvitationDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return respond(res, await this.auth.activate(token, dto.password, dto.displayName, ctxOf(req)));
  }

  @Post('change-password') @HttpCode(204)
  async changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto, @Req() req: Request) {
    await this.auth.changePassword(user.id, dto.currentPassword, dto.newPassword, req.cookies?.[REFRESH_COOKIE], ctxOf(req));
  }

  @Public() @Post('refresh') @HttpCode(200) @Throttle({ default: { limit: 120, ttl: 60_000 } })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      return respond(res, await this.auth.refresh(req.cookies?.[REFRESH_COOKIE], ctxOf(req)));
    } catch (e) {
      res.clearCookie(REFRESH_COOKIE, { path: cookiePath });
      throw e;
    }
  }

  @Public() @Post('logout') @HttpCode(204) @SkipThrottle()
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, { path: cookiePath });
  }

  // Called on every page load; protected by the access token, so the login limit doesn't apply.
  @Get('me') @SkipThrottle()
  async me(@CurrentUser() user: AuthUser) {
    return { data: await this.auth.me(user.id) };
  }

  @Public() @Post('forgot-password') @HttpCode(202) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async forgot(@Body() dto: ForgotPasswordDto) {
    const r = await this.auth.forgotPassword(dto.email);
    return { data: { message: 'If an account exists for that email, a reset link has been created.', ...r } };
  }

  @Public() @Post('reset-password') @HttpCode(204)
  async reset(@Body() dto: ResetPasswordDto, @Req() req: Request) {
    await this.auth.resetPassword(dto.token, dto.password, ctxOf(req));
  }
}
