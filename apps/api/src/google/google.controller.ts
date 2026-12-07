import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, Put, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { googleMeetCreationModeSchema, type ApiError, type GoogleConnectionStatus } from '@yassmine/shared';
import { AuthService } from '../auth/auth.service';
import { GoogleMeetService } from './google-meet.service';

const webUrl = () => (process.env.WEB_PUBLIC_URL?.trim() || 'http://localhost:3000').replace(/\/$/, '');

@Controller('teacher/google')
@SkipThrottle()
export class GoogleController {
  constructor(@Inject(AuthService) private readonly auth: AuthService, @Inject(GoogleMeetService) private readonly google: GoogleMeetService) {}

  private teacher(request: Request) {
    const account = this.auth.accountFromRequest(request);
    if (!account || account.role !== 'teacher') throw new UnauthorizedException({ error: { code: 'TEACHER_ACCESS_REQUIRED', message: 'Teacher access is required.' } } satisfies ApiError);
    return account.id;
  }

  @Get()
  async status(@Req() request: Request): Promise<GoogleConnectionStatus> {
    return this.google.status(this.teacher(request));
  }

  /** Browser navigation: sends the teacher to Google's consent screen. */
  @Get('connect')
  connect(@Req() request: Request, @Res() response: Response) {
    response.redirect(302, this.google.connectUrl(this.teacher(request)));
  }

  /** Google sends the teacher back here; the result is shown on the classes page. */
  @Get('callback')
  async callback(@Req() request: Request, @Res() response: Response, @Query('code') code?: string, @Query('state') state?: string, @Query('error') error?: string) {
    const target = `${webUrl()}/teacher/dashboard/classes`;
    if (error) { response.redirect(302, `${target}?google=cancelled`); return; }
    try {
      await this.google.completeConnection(this.teacher(request), code, state);
      response.redirect(302, `${target}?google=connected`);
    } catch {
      response.redirect(302, `${target}?google=failed`);
    }
  }

  /** Automatic links (5 minutes before) or only when the teacher starts the lesson. */
  @Put('mode')
  async setMode(@Req() request: Request, @Body() body: unknown): Promise<GoogleConnectionStatus> {
    const teacherId = this.teacher(request);
    const parsed = googleMeetCreationModeSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Choose automatic or manual.' } } satisfies ApiError);
    await this.google.setCreationMode(teacherId, parsed.data.creationMode);
    return this.google.status(teacherId);
  }

  @Delete()
  @HttpCode(200)
  async disconnect(@Req() request: Request): Promise<GoogleConnectionStatus> {
    const teacherId = this.teacher(request);
    await this.google.disconnect(teacherId);
    return this.google.status(teacherId);
  }
}
