import { BadRequestException, Body, Controller, Get, Header, Inject, Put, Req, UnauthorizedException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { classFormats, learningChoiceSchema, type ApiError, type LearningChoiceResponse, type LearningOptionsResponse, type PublicOfferResponse } from '@yassmine/shared';
import { AuthService } from '../auth/auth.service';
import { LearningService } from './learning.service';

function parseLearningChoice(body: unknown) {
  const parsed = learningChoiceSchema.safeParse(body);
  if (!parsed.success) {
    throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Complete your choice and try again.', fields: parsed.error.flatten().fieldErrors } } satisfies ApiError);
  }
  return parsed.data;
}

/** What anyone can see on the home page: the active services. Prices need an account. */
@Controller('public')
@SkipThrottle()
export class PublicOfferController {
  constructor(@Inject(LearningService) private readonly learning: LearningService) {}

  @Get('offer')
  @Header('Cache-Control', 'public, max-age=60')
  async offer(): Promise<PublicOfferResponse> {
    const { services } = await this.learning.options();
    return { services: services.map(({ id, name, description, prices }) => ({ id, name, description, formats: classFormats.filter((format) => prices[format] !== null) })) };
  }
}

@Controller('learning')
@SkipThrottle()
export class LearningController {
  constructor(@Inject(AuthService) private readonly auth: AuthService, @Inject(LearningService) private readonly learning: LearningService) {}

  private account(request: Request) {
    const account = this.auth.accountFromRequest(request);
    if (!account || account.role !== 'student') throw new UnauthorizedException({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'Sign in to continue.' } } satisfies ApiError);
    return account.id;
  }

  @Get('options')
  async options(@Req() request: Request): Promise<LearningOptionsResponse> {
    this.account(request);
    return this.learning.options();
  }

  @Get('choice')
  async choice(@Req() request: Request): Promise<LearningChoiceResponse> {
    return this.learning.choice(this.account(request));
  }

  @Put('choice')
  async update(@Req() request: Request, @Body() body: unknown): Promise<LearningChoiceResponse> {
    return this.learning.update(this.account(request), parseLearningChoice(body));
  }
}
