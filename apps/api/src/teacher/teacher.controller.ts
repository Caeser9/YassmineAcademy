import { BadRequestException, Body, Controller, Delete, Get, Inject, NotFoundException, Put, Post, Query, Req, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { teacherAvailabilitySchema, teacherUnavailabilitySchema, lessonListQuerySchema, teacherStudentListQuerySchema, type TeacherUpcomingLessonsResponse, type TeacherStudentListResponse, type ApiError, type TeacherAvailabilityResponse, type TeacherDashboardResponse, type TeacherLessonsResponse, type TeacherStudentDetailResponse, type TeacherStudentsResponse } from '@yassmine/shared';
import { AuthService } from '../auth/auth.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { TeacherScheduleService } from './teacher-schedule.service';
import { parseListQuery } from '../common/list-query';

@Controller('teacher')
@SkipThrottle()
export class TeacherController {
  constructor(@Inject(AuthService) private readonly auth: AuthService, @Inject(DashboardService) private readonly dashboard: DashboardService, @Inject(TeacherScheduleService) private readonly schedule: TeacherScheduleService) {}

  private async teacher(request: Request) {
    const account = this.auth.accountFromRequest(request);
    if (!account || account.role !== 'teacher') {
      throw new UnauthorizedException({ error: { code: 'TEACHER_ACCESS_REQUIRED', message: 'Teacher access is required.' } } satisfies ApiError);
    }
    return account;
  }

  @Get('dashboard')
  @SkipThrottle()
  async dashboardSummary(@Req() request: Request): Promise<TeacherDashboardResponse> {
    const dashboard = await this.dashboard.teacherDashboard((await this.teacher(request)).id);
    if (!dashboard) throw new NotFoundException({ error: { code: 'TEACHER_PROFILE_MISSING', message: 'The teacher profile has not been activated.' } } satisfies ApiError);
    return dashboard;
  }

  @Get('students')
  @SkipThrottle()
  async students(@Req() request: Request): Promise<TeacherStudentsResponse> {
    return { students: await this.dashboard.teacherStudents((await this.teacher(request)).id) };
  }

  @Get('lessons')
  @SkipThrottle()
  async lessons(@Req() request: Request): Promise<TeacherLessonsResponse> {
    const lessons = await this.dashboard.teacherAllLessons((await this.teacher(request)).id);
    if (!lessons) throw new NotFoundException({ error: { code: 'TEACHER_PROFILE_MISSING', message: 'The teacher profile has not been activated.' } } satisfies ApiError);
    return lessons;
  }

  /** Sessions with search, filters and pagination (overview, lessons page, a student's page). */
  @Get('lessons/upcoming')
  @SkipThrottle()
  async upcomingLessons(@Req() request: Request, @Query() query: Record<string, unknown>): Promise<TeacherUpcomingLessonsResponse> {
    return this.lessonPage(request, { ...query, relation: 'upcoming' });
  }

  @Get('lessons/search')
  @SkipThrottle()
  async searchLessons(@Req() request: Request, @Query() query: Record<string, unknown>): Promise<TeacherUpcomingLessonsResponse> {
    return this.lessonPage(request, query);
  }

  @Get('students/search')
  @SkipThrottle()
  async searchStudents(@Req() request: Request, @Query() query: Record<string, unknown>): Promise<TeacherStudentListResponse> {
    return this.dashboard.teacherStudentPage((await this.teacher(request)).id, parseListQuery(teacherStudentListQuerySchema, query));
  }

  private async lessonPage(request: Request, query: Record<string, unknown>) {
    const parsed = parseListQuery(lessonListQuerySchema, query);
    const page = await this.dashboard.teacherLessonPage((await this.teacher(request)).id, parsed);
    if (!page) throw new NotFoundException({ error: { code: 'TEACHER_PROFILE_MISSING', message: 'The teacher profile has not been activated.' } } satisfies ApiError);
    return page;
  }

  @Get('students/:studentId')
  @SkipThrottle()
  async student(@Req() request: Request): Promise<TeacherStudentDetailResponse> {
    const studentId = request.params.studentId;
    if (typeof studentId !== 'string') {
      throw new NotFoundException({ error: { code: 'STUDENT_NOT_FOUND', message: 'Student not found.' } } satisfies ApiError);
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(studentId)) {
      throw new NotFoundException({ error: { code: 'STUDENT_NOT_FOUND', message: 'Student not found.' } } satisfies ApiError);
    }
    const detail = await this.dashboard.teacherStudentDetail((await this.teacher(request)).id, studentId);
    if (!detail) throw new NotFoundException({ error: { code: 'STUDENT_NOT_FOUND', message: 'Student not found.' } } satisfies ApiError);
    return detail;
  }

  @Get('availability')
  @SkipThrottle()
  async availability(@Req() request: Request): Promise<TeacherAvailabilityResponse> {
    return this.schedule.get((await this.teacher(request)).id);
  }

  @Put('availability')
  async updateAvailability(@Req() request: Request, @Body() body: unknown): Promise<TeacherAvailabilityResponse> {
    const parsed = teacherAvailabilitySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Check the availability details and try again.', fields: parsed.error.flatten().fieldErrors } } satisfies ApiError);
    return this.schedule.replace((await this.teacher(request)).id, parsed.data);
  }

  @Post('availability/unavailable')
  async addUnavailability(@Req() request: Request, @Body() body: unknown): Promise<TeacherAvailabilityResponse> {
    const parsed = teacherUnavailabilitySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Check the unavailable period and try again.', fields: parsed.error.flatten().fieldErrors } } satisfies ApiError);
    return this.schedule.addUnavailability((await this.teacher(request)).id, parsed.data);
  }

  @Delete('availability/unavailable/:id')
  async removeUnavailability(@Req() request: Request): Promise<TeacherAvailabilityResponse> {
    const id = request.params.id;
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException({ error: { code: 'UNAVAILABILITY_NOT_FOUND', message: 'Unavailable period not found.' } } satisfies ApiError);
    return this.schedule.removeUnavailability((await this.teacher(request)).id, id);
  }
}
