import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Req, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { homeworkCreateSchema, startMeetSchema, teacherLessonUpdateSchema, vocabularyCreateSchema, type ApiError, type LessonDetailResponse, type StartMeetResponse, type StudentLearningResponse } from '@yassmine/shared';
import { AuthService } from '../auth/auth.service';
import { LessonService } from './lesson.service';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Controller('lessons')
@SkipThrottle()
export class LessonController {
  constructor(@Inject(AuthService) private readonly auth: AuthService, @Inject(LessonService) private readonly lessons: LessonService) {}
  private async account(request: Request) { const account = this.auth.accountFromRequest(request); if (!account) throw new UnauthorizedException({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'Sign in to access lessons.' } } satisfies ApiError); return account; }
  private id(value: string) { if (!uuid.test(value)) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Invalid lesson identifier.' } } satisfies ApiError); return value; }

  @Get('learning') @SkipThrottle()
  async learning(@Req() request: Request): Promise<StudentLearningResponse> { return this.lessons.learning(await this.account(request)); }
  @Get(':id') @SkipThrottle()
  async detail(@Param('id') id: string, @Req() request: Request): Promise<LessonDetailResponse> { return this.lessons.detail(this.id(id), await this.account(request)); }
  @Put(':id')
  async update(@Param('id') id: string, @Req() request: Request, @Body() body: unknown): Promise<LessonDetailResponse> { const parsed = teacherLessonUpdateSchema.safeParse(body); if (!parsed.success) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Check the lesson details and try again.', fields: parsed.error.flatten().fieldErrors } } satisfies ApiError); return this.lessons.updateByTeacher(this.id(id), await this.account(request), parsed.data); }
  @Post(':id/start-meet')
  @HttpCode(200)
  async startMeet(@Param('id') id: string, @Req() request: Request): Promise<StartMeetResponse> {
    return this.lessons.startMeet(this.id(id), await this.account(request));
  }
  @Post(':id/resend-notification')
  @HttpCode(200)
  async resendNotification(@Param('id') id: string, @Req() request: Request): Promise<StartMeetResponse> {
    return this.lessons.resendMeetNotification(this.id(id), await this.account(request));
  }

  @Post(':id/cancel') @HttpCode(200)
  async cancel(@Param('id') id: string, @Req() request: Request) { return this.lessons.cancel(this.id(id), await this.account(request)); }
  @Post(':id/homework')
  async homework(@Param('id') id: string, @Req() request: Request, @Body() body: unknown): Promise<LessonDetailResponse> { const parsed = homeworkCreateSchema.safeParse(body); if (!parsed.success) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Check the homework and try again.', fields: parsed.error.flatten().fieldErrors } } satisfies ApiError); return this.lessons.addHomework(this.id(id), await this.account(request), parsed.data); }
  @Post(':id/vocabulary')
  async vocabulary(@Param('id') id: string, @Req() request: Request, @Body() body: unknown): Promise<LessonDetailResponse> { const parsed = vocabularyCreateSchema.safeParse(body); if (!parsed.success) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Check the vocabulary item and try again.', fields: parsed.error.flatten().fieldErrors } } satisfies ApiError); return this.lessons.addVocabulary(this.id(id), await this.account(request), parsed.data); }
  @Post('homework/:id/complete') @HttpCode(200)
  async completeHomework(@Param('id') id: string, @Req() request: Request): Promise<StudentLearningResponse> { return this.lessons.completeHomework(this.id(id), await this.account(request)); }
  @Post('vocabulary/:id/review') @HttpCode(200)
  async reviewVocabulary(@Param('id') id: string, @Req() request: Request): Promise<StudentLearningResponse> { return this.lessons.reviewVocabulary(this.id(id), await this.account(request)); }
}
