import { BadRequestException, Body, Controller, Get, Inject, Post, Req, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { levelAssessmentSchema, onboardingProfileSchema, type ApiError, type LevelAssessmentResponse, type LevelTestResponse, type OnboardingStatusResponse } from '@yassmine/shared';
import { AuthService } from '../auth/auth.service';
import { OnboardingService } from './onboarding.service';

@Controller('onboarding')
export class OnboardingController {
  constructor(@Inject(AuthService) private readonly auth: AuthService, @Inject(OnboardingService) private readonly onboarding: OnboardingService) {}

  private async student(request: Request) {
    const account = this.auth.accountFromRequest(request);
    if (!account || account.role !== 'student') throw new UnauthorizedException({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'Sign in as a student to continue.' } } satisfies ApiError);
    return account;
  }

  @Get('status')
  @SkipThrottle()
  async status(@Req() request: Request): Promise<OnboardingStatusResponse> { return this.onboarding.status(await this.student(request)); }

  @Get('level-test')
  @SkipThrottle()
  async levelTest(@Req() request: Request): Promise<LevelTestResponse> { await this.student(request); return this.onboarding.levelTest(); }

  @Post('profile')
  async profile(@Req() request: Request, @Body() body: unknown): Promise<OnboardingStatusResponse> {
    const parsed = onboardingProfileSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Check your profile details and try again.', fields: parsed.error.flatten().fieldErrors } } satisfies ApiError);
    return this.onboarding.saveProfile(await this.student(request), parsed.data);
  }

  @Post('level-test')
  async assessment(@Req() request: Request, @Body() body: unknown): Promise<LevelAssessmentResponse> {
    const parsed = levelAssessmentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Answer all questions and choose at least one learning focus.', fields: parsed.error.flatten().fieldErrors } } satisfies ApiError);
    return this.onboarding.submitAssessment(await this.student(request), parsed.data);
  }
}
