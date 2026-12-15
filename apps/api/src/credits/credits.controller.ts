import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query, Req, UnauthorizedException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import type { ZodType, ZodTypeDef } from 'zod';
import {
  absenceSchema, attendanceSchema, creditAdjustSchema, creditEntryListQuerySchema,
  type ApiError, type AttendanceResponse, type CreditBalancesResponse, type CreditEntryListResponse, type LessonAbsence, type TeacherCreditsResponse,
} from '@yassmine/shared';
import { AuthService } from '../auth/auth.service';
import { parseListQuery } from '../common/list-query';
import { GuardianService } from '../guardian/guardian.service';
import { CreditsService } from './credits.service';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function id(value: string) {
  if (!uuid.test(value)) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Invalid identifier.' } } satisfies ApiError);
  return value;
}

function parse<T>(schema: ZodType<T, ZodTypeDef, unknown>, body: unknown, message: string) {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message, fields: parsed.error.flatten().fieldErrors as Record<string, string[]> } } satisfies ApiError);
  return parsed.data;
}

const reasonTooLong = 'The reason is too long.';

/** Credits and absences, for a student (`/learning`, `/lessons`), a guardian's child, and the teacher. */
@Controller()
@SkipThrottle()
export class CreditsController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(GuardianService) private readonly guardians: GuardianService,
    @Inject(CreditsService) private readonly credits: CreditsService,
  ) {}

  private account(request: Request, role: 'student' | 'guardian' | 'teacher') {
    const account = this.auth.accountFromRequest(request);
    if (!account || account.role !== role) throw new UnauthorizedException({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'Sign in to continue.' } } satisfies ApiError);
    return account.id;
  }

  // ---------- student ----------

  @Get('learning/credits')
  async mine(@Req() request: Request): Promise<CreditBalancesResponse> {
    return { balances: await this.credits.balances(this.account(request, 'student')) };
  }

  @Get('learning/credits/entries')
  async myEntries(@Req() request: Request, @Query() query: Record<string, unknown>): Promise<CreditEntryListResponse> {
    return this.credits.entries(this.account(request, 'student'), parseListQuery(creditEntryListQuerySchema, query));
  }

  @Post('lessons/:lessonId/absence')
  @HttpCode(200)
  async absent(@Req() request: Request, @Param('lessonId') lessonId: string, @Body() body: unknown): Promise<LessonAbsence> {
    const studentId = this.account(request, 'student');
    return this.credits.setAbsence(id(lessonId), studentId, studentId, true, parse(absenceSchema, body, reasonTooLong).reason);
  }

  @Delete('lessons/:lessonId/absence')
  async present(@Req() request: Request, @Param('lessonId') lessonId: string): Promise<LessonAbsence> {
    const studentId = this.account(request, 'student');
    return this.credits.setAbsence(id(lessonId), studentId, studentId, false, null);
  }

  // ---------- guardian ----------

  @Get('guardian/students/:studentId/credits')
  async child(@Req() request: Request, @Param('studentId') studentId: string): Promise<CreditBalancesResponse> {
    await this.guardians.assertView(this.account(request, 'guardian'), id(studentId));
    return { balances: await this.credits.balances(studentId) };
  }

  @Get('guardian/students/:studentId/credits/entries')
  async childEntries(@Req() request: Request, @Param('studentId') studentId: string, @Query() query: Record<string, unknown>): Promise<CreditEntryListResponse> {
    await this.guardians.assertView(this.account(request, 'guardian'), id(studentId));
    return this.credits.entries(studentId, parseListQuery(creditEntryListQuerySchema, query));
  }

  @Post('guardian/students/:studentId/lessons/:lessonId/absence')
  @HttpCode(200)
  async childAbsent(@Req() request: Request, @Param('studentId') studentId: string, @Param('lessonId') lessonId: string, @Body() body: unknown): Promise<LessonAbsence> {
    const guardianId = this.account(request, 'guardian');
    await this.guardians.assertManage(guardianId, id(studentId));
    return this.credits.setAbsence(id(lessonId), studentId, guardianId, true, parse(absenceSchema, body, reasonTooLong).reason);
  }

  @Delete('guardian/students/:studentId/lessons/:lessonId/absence')
  async childPresent(@Req() request: Request, @Param('studentId') studentId: string, @Param('lessonId') lessonId: string): Promise<LessonAbsence> {
    const guardianId = this.account(request, 'guardian');
    await this.guardians.assertManage(guardianId, id(studentId));
    return this.credits.setAbsence(id(lessonId), studentId, guardianId, false, null);
  }

  // ---------- teacher ----------

  @Get('teacher/credits')
  async overview(@Req() request: Request): Promise<TeacherCreditsResponse> {
    this.account(request, 'teacher');
    return { rows: await this.credits.overview() };
  }

  @Get('teacher/students/:studentId/credits')
  async student(@Req() request: Request, @Param('studentId') studentId: string): Promise<CreditBalancesResponse> {
    this.account(request, 'teacher');
    return { balances: await this.credits.balances(id(studentId)) };
  }

  @Get('teacher/students/:studentId/credits/entries')
  async studentEntries(@Req() request: Request, @Param('studentId') studentId: string, @Query() query: Record<string, unknown>): Promise<CreditEntryListResponse> {
    this.account(request, 'teacher');
    return this.credits.entries(id(studentId), parseListQuery(creditEntryListQuerySchema, query));
  }

  @Post('teacher/students/:studentId/credits')
  async adjust(@Req() request: Request, @Param('studentId') studentId: string, @Body() body: unknown): Promise<CreditBalancesResponse> {
    const teacherId = this.account(request, 'teacher');
    return { balances: await this.credits.adjust(teacherId, id(studentId), parse(creditAdjustSchema, body, 'Check the number of sessions.')) };
  }

  @Get('teacher/lessons/:lessonId/attendance')
  async attendance(@Req() request: Request, @Param('lessonId') lessonId: string): Promise<AttendanceResponse> {
    return this.credits.attendance(this.account(request, 'teacher'), id(lessonId));
  }

  @Put('teacher/lessons/:lessonId/attendance/:studentId')
  async record(@Req() request: Request, @Param('lessonId') lessonId: string, @Param('studentId') studentId: string, @Body() body: unknown): Promise<AttendanceResponse> {
    return this.credits.recordAttendance(this.account(request, 'teacher'), id(lessonId), id(studentId), parse(attendanceSchema, body, 'Check the attendance.'));
  }
}
