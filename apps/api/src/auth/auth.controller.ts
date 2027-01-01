import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, HttpStatus, Inject, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { AccountsResponse, passwordResetRequestSchema, passwordResetSchema, signupSchema, verifyEmailSchema, loginSchema, loginMfaSchema, totpCodeSchema, ApiError, LoginResponse, SessionResponse, SignupResponse, TotpEnableResponse, TotpSetupResponse, VerifyEmailResponse } from '@yassmine/shared';
import { AuthService } from './auth.service';
import { AuditService } from './audit.service';
import { ACCESS_COOKIE, clearAuthCookies, clearOtherCookie, MFA_COOKIE, OTHER_COOKIE, readCookie, REFRESH_COOKIE, setAuthCookies, setMfaCookie, setOtherCookie } from './tokens';

const sessionExpired = { error: { code: 'SESSION_EXPIRED', message: 'Your session has expired. Please sign in again.' } } satisfies ApiError;

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** A new sign-in forgets the other account: on a shared computer it may be someone else's. */
  private async forgetOtherAccount(request: Request, response: Response) {
    const other = readCookie(request, OTHER_COOKIE);
    if (!other) return;
    await this.auth.revoke(other);
    clearOtherCookie(response);
  }

  /** The signed-in student on this browser: switching accounts is for students only. */
  private async currentStudent(request: Request) {
    const token = readCookie(request, REFRESH_COOKIE);
    const session = await this.auth.sessionOf(token);
    if (!session) throw new UnauthorizedException(sessionExpired);
    if (session.role !== 'student') throw new ForbiddenException({ error: { code: 'ACCOUNT_NOT_SWITCHABLE', message: 'Only student accounts can be switched.' } } satisfies ApiError);
    return { ...session, token: token! };
  }

  @Get('accounts')
  @SkipThrottle()
  async accounts(@Req() request: Request): Promise<AccountsResponse> {
    await this.currentStudent(request);
    const other = await this.auth.sessionOf(readCookie(request, OTHER_COOKIE));
    return { other: other ? { email: other.email, displayName: other.name } : null };
  }

  // Checks a password: rate limited like the other sign-in routes.
  @Post('accounts')
  @HttpCode(HttpStatus.NO_CONTENT)
  async addAccount(@Body() body: unknown, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const current = await this.currentStudent(request);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Check your email address and password.', fields: parsed.error.flatten().fieldErrors } } satisfies ApiError);
    }
    if (parsed.data.email === current.email.toLowerCase()) {
      throw new ConflictException({ error: { code: 'ACCOUNT_ALREADY_ACTIVE', message: 'You are already signed in with this account.' } } satisfies ApiError);
    }
    const result = await this.auth.login(parsed.data, request);
    if (!result) throw new UnauthorizedException({ error: { code: 'INVALID_CREDENTIALS', message: 'The email address or password is incorrect.' } } satisfies ApiError);
    if (result.kind !== 'signed_in' || result.user.role !== 'student') {
      if (result.kind === 'signed_in') await this.auth.revoke(result.tokens.refresh);
      throw new ForbiddenException({ error: { code: 'ACCOUNT_NOT_SWITCHABLE', message: 'Only student accounts can be switched.' } } satisfies ApiError);
    }
    // Two accounts at most: a third one replaces the one that was waiting.
    await this.auth.revoke(readCookie(request, OTHER_COOKIE));
    setAuthCookies(response, result.tokens);
    setOtherCookie(response, current.token, current.expiresAt);
    await this.audit.record('account_added', { userId: current.userId, request });
  }

  @Post('accounts/switch')
  @HttpCode(HttpStatus.NO_CONTENT)
  @SkipThrottle()
  async switchAccount(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const current = await this.currentStudent(request);
    const tokens = await this.auth.refresh(readCookie(request, OTHER_COOKIE), request);
    if (!tokens) {
      // Not a 401: the account in use is still signed in.
      clearOtherCookie(response);
      throw new ConflictException({ error: { code: 'OTHER_ACCOUNT_EXPIRED', message: 'The session of the other account has expired. Add it again.' } } satisfies ApiError);
    }
    setAuthCookies(response, tokens);
    setOtherCookie(response, current.token, current.expiresAt);
    await this.audit.record('account_switched', { userId: current.userId, request });
  }

  @Delete('accounts')
  @HttpCode(HttpStatus.NO_CONTENT)
  @SkipThrottle()
  async removeAccount(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.currentStudent(request);
    await this.forgetOtherAccount(request, response);
  }

  @Post('signup')
  @HttpCode(HttpStatus.CREATED)
  async signup(@Body() body: unknown) {
    const parsed = signupSchema.safeParse(body);
    if (!parsed.success) {
      const fields = parsed.error.flatten().fieldErrors;
      throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Please check the highlighted fields.', fields } } satisfies ApiError);
    }
    const result = await this.auth.signup(parsed.data);
    if (result === 'email_exists') {
      throw new ConflictException({ error: {
        code: 'EMAIL_ALREADY_REGISTERED',
        message: 'An account already exists for this email address.',
        fields: { email: ['An account already exists for this email address.'] },
      } } satisfies ApiError);
    }
    return { message: 'Check your inbox for a verification link.' } satisfies SignupResponse;
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  async verifyEmail(@Body() body: unknown): Promise<VerifyEmailResponse> {
    const parsed = verifyEmailSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'The verification link is invalid.' } } satisfies ApiError);
    }
    const verified = await this.auth.verifyEmail(parsed.data.token);
    return verified
      ? { verified: true, message: 'Your email address has been verified.' }
      : { verified: false, message: 'This verification link is invalid or has expired.' };
  }

  @Post('password-reset/request')
  @HttpCode(HttpStatus.OK)
  requestPasswordReset(@Body() body: unknown, @Req() request: Request) {
    const parsed = passwordResetRequestSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Enter a valid email address.' } } satisfies ApiError);
    void this.auth.requestPasswordReset(parsed.data.email, request);
    return { message: 'If an account exists for this address, we have just sent a link to it.' };
  }

  @Post('password-reset')
  @HttpCode(HttpStatus.OK)
  async resetPassword(@Body() body: unknown, @Req() request: Request) {
    const parsed = passwordResetSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Check the new password and try again.', fields: parsed.error.flatten().fieldErrors } } satisfies ApiError);
    }
    if (!await this.auth.resetPassword(parsed.data.token, parsed.data.password, request)) {
      throw new BadRequestException({ error: { code: 'RESET_LINK_INVALID', message: 'This link has expired or was already used. Ask for a new one.' } } satisfies ApiError);
    }
    return { message: 'Your password has been changed.' };
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() body: unknown, @Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<LoginResponse> {
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Enter a valid email address and password.' } } satisfies ApiError);
    }
    const result = await this.auth.login(parsed.data, request);
    if (!result) {
      throw new UnauthorizedException({ error: { code: 'INVALID_CREDENTIALS', message: 'The email address or password is incorrect.' } } satisfies ApiError);
    }
    if (result.kind === 'mfa_required') {
      setMfaCookie(response, result.challenge);
      return { mfaRequired: true, message: 'Enter the code from your authenticator app.' };
    }
    await this.forgetOtherAccount(request, response);
    setAuthCookies(response, result.tokens);
    return { message: 'Signed in successfully.', user: result.user, mfaEnrollmentRequired: result.mfaEnrollmentRequired };
  }

  @Post('login/mfa')
  @HttpCode(HttpStatus.OK)
  async loginMfa(@Body() body: unknown, @Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<LoginResponse> {
    const parsed = loginMfaSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Enter the 6-digit code or a recovery code.' } } satisfies ApiError);
    }
    const result = await this.auth.completeMfaLogin(readCookie(request, MFA_COOKIE), parsed.data, request);
    if (!result) {
      throw new UnauthorizedException({ error: { code: 'INVALID_MFA_CODE', message: 'This code is invalid or has already been used. If the problem continues, sign in again.' } } satisfies ApiError);
    }
    await this.forgetOtherAccount(request, response);
    setAuthCookies(response, result.tokens);
    return { message: 'Signed in successfully.', user: result.user, mfaEnrollmentRequired: false };
  }

  @Post('refresh')
  @HttpCode(HttpStatus.NO_CONTENT)
  // Called by every open tab every 15 minutes; guessing a 256-bit token is not feasible,
  // and a shared per-IP budget (all traffic arrives via the web proxy) would sign users out.
  @SkipThrottle()
  async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const tokens = await this.auth.refresh(readCookie(request, REFRESH_COOKIE), request);
    if (!tokens) {
      clearAuthCookies(response);
      throw new UnauthorizedException(sessionExpired);
    }
    setAuthCookies(response, tokens);
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.auth.logout(readCookie(request, REFRESH_COOKIE), request);
    // Signing out leaves no account behind on this browser.
    await this.auth.revoke(readCookie(request, OTHER_COOKIE));
    clearAuthCookies(response);
  }

  @Get('session')
  @SkipThrottle()
  async session(@Req() request: Request): Promise<SessionResponse> {
    const account = this.auth.accountFromRequest(request, { allowMfaPending: true });
    if (account) {
      return {
        authenticated: true,
        user: { email: account.email, role: account.role },
        mfaEnrollmentRequired: (account.role === 'teacher' || account.role === 'admin') && !account.mfa,
      };
    }
    // The access token has expired but the browser still holds a refresh cookie:
    // answer 401 so the client rotates it and asks again.
    if (readCookie(request, REFRESH_COOKIE) || readCookie(request, ACCESS_COOKIE)) {
      throw new UnauthorizedException(sessionExpired);
    }
    return { authenticated: false };
  }

  @Post('totp/setup')
  @HttpCode(HttpStatus.OK)
  async totpSetup(@Req() request: Request): Promise<TotpSetupResponse> {
    const account = this.auth.accountFromRequest(request, { allowMfaPending: true });
    if (!account) throw new UnauthorizedException(sessionExpired);
    if (account.role !== 'teacher' && account.role !== 'admin') {
      throw new BadRequestException({ error: { code: 'MFA_NOT_AVAILABLE', message: 'Two-step verification is not available for this account.' } } satisfies ApiError);
    }
    const result = await this.auth.totpSetup(account);
    if (result === 'already_enabled') {
      throw new ConflictException({ error: { code: 'MFA_ALREADY_ENABLED', message: 'Two-step verification is already enabled.' } } satisfies ApiError);
    }
    return result;
  }

  @Post('totp/enable')
  @HttpCode(HttpStatus.OK)
  async totpEnable(@Body() body: unknown, @Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<TotpEnableResponse> {
    const parsed = totpCodeSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Enter the 6-digit code from your authenticator app.', fields: parsed.error.flatten().fieldErrors } } satisfies ApiError);
    }
    const account = this.auth.accountFromRequest(request, { allowMfaPending: true });
    if (!account) throw new UnauthorizedException(sessionExpired);
    const result = await this.auth.totpEnable(account, parsed.data.code, request);
    if (!result) {
      throw new BadRequestException({ error: { code: 'INVALID_MFA_CODE', message: 'This code is invalid. If your app shows several Yassmine Academy entries, delete them all, then scan the QR code again.' } } satisfies ApiError);
    }
    setAuthCookies(response, result.tokens);
    return { message: 'Two-step verification is now enabled.', recoveryCodes: result.recoveryCodes };
  }
}
