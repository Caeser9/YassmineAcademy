import { BadRequestException, Body, Controller, Get, Inject, Put, Req, UnauthorizedException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { learningChoiceSchema, type ApiError, type LearningChoiceResponse, type LearningOptionsResponse } from '@yassmine/shared';
import { AuthService } from '../auth/auth.service';
import { LearningService } from './learning.service';

export function parseLearningChoice(body: unknown) {
  const parsed = learningChoiceSchema.safeParse(body);
  if (!parsed.success) {
    throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Complete your choice and try again.', fields: parsed.error.flatten().fieldErrors } } satisfies ApiError);
  }
  return parsed.data;
}

@Controller('learning')
@SkipThrottle()
export class LearningController {
  constructor(@Inject(AuthService) private readonly auth: AuthService, @Inject(LearningService) private readonly learning: LearningService) {}

  private account(request: Request, roles: string[]) {
    const account = this.auth.accountFromRequest(request);
    if (!account || !roles.includes(account.role)) throw new UnauthorizedException({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'Sign in to continue.' } } satisfies ApiError);
    return account.id;
  }

  @Get('options')
  async options(@Req() request: Request): Promise<LearningOptionsResponse> {
    this.account(request, ['student', 'guardian']);
    return this.learning.options();
  }

  @Get('choice')
  async choice(@Req() request: Request): Promise<LearningChoiceResponse> {
    return this.learning.choice(this.account(request, ['student']));
  }

  @Put('choice')
  async update(@Req() request: Request, @Body() body: unknown): Promise<LearningChoiceResponse> {
    return this.learning.update(this.account(request, ['student']), parseLearningChoice(body));
  }
}
