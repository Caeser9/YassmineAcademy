import { BadRequestException, Body, Controller, Delete, Get, Inject, Param, Post, Put, Req, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { guardianStudentCreateSchema, guardianTrialBookingSchema, levelAssessmentSchema, studentProfileSchema, type ApiError, type GuardianDashboardResponse, type GuardianStudent, type GuardianStudentLessonsResponse, type LevelAssessmentResponse, type NotificationsResponse, type StudentDashboardProfile, type TrialBookingResponse } from '@yassmine/shared';
import { AuthService } from '../auth/auth.service';
import { GuardianService } from './guardian.service';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Controller('guardian')
@SkipThrottle()
export class GuardianController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(GuardianService) private readonly guardians: GuardianService,
  ) {}

  private async guardian(request: Request) {
    const account = this.auth.accountFromRequest(request);
    if (!account || account.role !== 'guardian') {
      throw new UnauthorizedException({ error: { code: 'GUARDIAN_ACCESS_REQUIRED', message: 'Guardian access is required.' } } satisfies ApiError);
    }
    return account;
  }

  private studentId(value: string) {
    if (!uuid.test(value)) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Invalid student identifier.' } } satisfies ApiError);
    return value;
  }

  @Get()
  async dashboard(@Req() request: Request): Promise<GuardianDashboardResponse> {
    return this.guardians.overview((await this.guardian(request)).id);
  }

  @Get('students')
  async students(@Req() request: Request): Promise<{ students: GuardianStudent[] }> {
    return { students: await this.guardians.students((await this.guardian(request)).id) };
  }

  @Post('students')
  async addStudent(@Req() request: Request, @Body() body: unknown): Promise<{ student: GuardianStudent }> {
    const parsed = guardianStudentCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Check the student details and try again.', fields: parsed.error.flatten().fieldErrors } } satisfies ApiError);
    }
    return { student: await this.guardians.addStudent(await this.guardian(request), parsed.data) };
  }

  @Delete('students/:studentId')
  async removeStudent(@Req() request: Request, @Param('studentId') studentId: string) {
    return this.guardians.removeStudent((await this.guardian(request)).id, this.studentId(studentId));
  }

  @Get('students/:studentId/lessons')
  async lessons(@Req() request: Request, @Param('studentId') studentId: string): Promise<GuardianStudentLessonsResponse> {
    return this.guardians.studentLessons((await this.guardian(request)).id, this.studentId(studentId));
  }

  @Get('students/:studentId/notifications')
  async notifications(@Req() request: Request, @Param('studentId') studentId: string): Promise<NotificationsResponse> {
    return this.guardians.studentNotifications((await this.guardian(request)).id, this.studentId(studentId));
  }

  @Get('students/:studentId/profile')
  async profile(@Req() request: Request, @Param('studentId') studentId: string): Promise<{ profile: StudentDashboardProfile }> {
    return { profile: await this.guardians.studentProfile((await this.guardian(request)).id, this.studentId(studentId)) };
  }

  @Put('students/:studentId/profile')
  async updateProfile(@Req() request: Request, @Param('studentId') studentId: string, @Body() body: unknown): Promise<{ profile: StudentDashboardProfile }> {
    const parsed = studentProfileSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Check the profile details and try again.', fields: parsed.error.flatten().fieldErrors } } satisfies ApiError);
    }
    return { profile: await this.guardians.updateStudentProfile((await this.guardian(request)).id, this.studentId(studentId), parsed.data) };
  }

  @Post('students/:studentId/assessment')
  async assessment(@Req() request: Request, @Param('studentId') studentId: string, @Body() body: unknown): Promise<LevelAssessmentResponse> {
    const parsed = levelAssessmentSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Answer all questions and choose at least one learning focus.', fields: parsed.error.flatten().fieldErrors } } satisfies ApiError);
    }
    return this.guardians.submitAssessment((await this.guardian(request)).id, this.studentId(studentId), parsed.data);
  }

  @Post('students/:studentId/bookings')
  async bookTrial(@Req() request: Request, @Param('studentId') studentId: string, @Body() body: unknown): Promise<TrialBookingResponse> {
    const parsed = guardianTrialBookingSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Check the booking details and try again.', fields: parsed.error.flatten().fieldErrors } } satisfies ApiError);
    }
    return this.guardians.bookTrial(await this.guardian(request), this.studentId(studentId), parsed.data);
  }
}
