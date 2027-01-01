import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query, Req, Res, UnauthorizedException, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { ZodTypeAny } from 'zod';
import {
  classCandidatesQuerySchema, classCreateSchema, classEnrolmentSchema, classServiceSchema, classMeetingSchema, classNameSchema, classMemberAddSchema, classScheduleSchema, courseUnitOrderSchema, courseUnitSchema,
  type ApiError, type ClassCandidatesResponse, type StudentCourseResponse, type TeacherClassDetailResponse, type TeacherClassesResponse,
} from '@yassmine/shared';
import { AuthService } from '../auth/auth.service';
import { ClassesService } from './classes.service';
import { courseFileMaxBytes } from './course-files';
import { courseUnitAvailabilitySchema } from '@yassmine/shared';
import { parseListQuery } from '../common/list-query';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type UploadedCourseFile = { buffer: Buffer; size: number; originalname: string };

function id(value: string) {
  if (!uuid.test(value)) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Invalid identifier.' } } satisfies ApiError);
  return value;
}

function parse<T extends ZodTypeAny>(schema: T, body: unknown, message: string) {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message, fields: parsed.error.flatten().fieldErrors as Record<string, string[]> } } satisfies ApiError);
  }
  return parsed.data as T['_output'];
}

@Controller('teacher')
@SkipThrottle()
export class TeacherClassesController {
  constructor(@Inject(AuthService) private readonly auth: AuthService, @Inject(ClassesService) private readonly classes: ClassesService) {}

  private teacher(request: Request) {
    const account = this.auth.accountFromRequest(request);
    if (!account || account.role !== 'teacher') throw new UnauthorizedException({ error: { code: 'TEACHER_ACCESS_REQUIRED', message: 'Teacher access is required.' } } satisfies ApiError);
    return account.id;
  }

  @Get('classes')
  async list(@Req() request: Request): Promise<TeacherClassesResponse> {
    return { classes: await this.classes.list(this.teacher(request)) };
  }

  @Post('classes')
  async create(@Req() request: Request, @Body() body: unknown): Promise<TeacherClassDetailResponse> {
    return this.classes.create(this.teacher(request), parse(classCreateSchema, body, 'Check the class details and try again.'));
  }

  @Get('classes/:classId')
  async detail(@Req() request: Request, @Param('classId') classId: string): Promise<TeacherClassDetailResponse> {
    return this.classes.detail(this.teacher(request), id(classId));
  }

  @Put('classes/:classId/schedule')
  async schedule(@Req() request: Request, @Param('classId') classId: string, @Body() body: unknown): Promise<TeacherClassDetailResponse> {
    return this.classes.updateSchedule(this.teacher(request), id(classId), parse(classScheduleSchema, body, 'Check the dates and weekly times.'));
  }

  @Put('classes/:classId/name')
  async rename(@Req() request: Request, @Param('classId') classId: string, @Body() body: unknown): Promise<TeacherClassDetailResponse> {
    const { name } = parse(classNameSchema, body, 'Choose a name of 2 to 120 characters.');
    return this.classes.rename(this.teacher(request), id(classId), name);
  }

  @Put('classes/:classId/meeting')
  async meeting(@Req() request: Request, @Param('classId') classId: string, @Body() body: unknown): Promise<TeacherClassDetailResponse> {
    const { meetingUrl } = parse(classMeetingSchema, body, 'Paste an https:// meeting link.');
    return this.classes.updateMeeting(this.teacher(request), id(classId), meetingUrl);
  }

  @Put('classes/:classId/enrolment')
  async enrolment(@Req() request: Request, @Param('classId') classId: string, @Body() body: unknown): Promise<TeacherClassDetailResponse> {
    return this.classes.setEnrolment(this.teacher(request), id(classId), parse(classEnrolmentSchema, body, 'Check the level of the class.'));
  }

  @Put('classes/:classId/service')
  async service(@Req() request: Request, @Param('classId') classId: string, @Body() body: unknown): Promise<TeacherClassDetailResponse> {
    const { serviceId } = parse(classServiceSchema, body, 'Choose a service.');
    return this.classes.setService(this.teacher(request), id(classId), serviceId);
  }

  /** Students waiting for a kind of class, before the class exists. */
  @Get('class-candidates')
  async waiting(@Req() request: Request, @Query() query: Record<string, unknown>): Promise<ClassCandidatesResponse> {
    this.teacher(request);
    return this.classes.waitingStudents(parseListQuery(classCandidatesQuerySchema, query));
  }

  @Post('classes/:classId/archive')
  @HttpCode(200)
  async archive(@Req() request: Request, @Param('classId') classId: string): Promise<TeacherClassDetailResponse> {
    return this.classes.archive(this.teacher(request), id(classId));
  }

  @Get('classes/:classId/candidates')
  async candidates(@Req() request: Request, @Param('classId') classId: string): Promise<ClassCandidatesResponse> {
    return this.classes.candidates(this.teacher(request), id(classId));
  }

  @Post('classes/:classId/members')
  async addMember(@Req() request: Request, @Param('classId') classId: string, @Body() body: unknown): Promise<TeacherClassDetailResponse> {
    const { studentId } = parse(classMemberAddSchema, body, 'Choose a student.');
    return this.classes.addMember(this.teacher(request), id(classId), studentId);
  }

  @Delete('classes/:classId/members/:studentId')
  async removeMember(@Req() request: Request, @Param('classId') classId: string, @Param('studentId') studentId: string): Promise<TeacherClassDetailResponse> {
    return this.classes.removeMember(this.teacher(request), id(classId), id(studentId));
  }

  @Post('classes/:classId/units')
  async addUnit(@Req() request: Request, @Param('classId') classId: string, @Body() body: unknown): Promise<TeacherClassDetailResponse> {
    return this.classes.addUnit(this.teacher(request), id(classId), parse(courseUnitSchema, body, 'Give the course a title.'));
  }

  @Put('classes/:classId/units/order')
  async reorder(@Req() request: Request, @Param('classId') classId: string, @Body() body: unknown): Promise<TeacherClassDetailResponse> {
    const { unitIds } = parse(courseUnitOrderSchema, body, 'Send the units in their new order.');
    return this.classes.reorderUnits(this.teacher(request), id(classId), unitIds);
  }

  @Put('units/:unitId/availability')
  async unitAvailability(@Req() request: Request, @Param('unitId') unitId: string, @Body() body: unknown): Promise<TeacherClassDetailResponse> {
    const { availability } = parse(courseUnitAvailabilitySchema, body, 'Choose a course availability.');
    return this.classes.setUnitAvailability(this.teacher(request), id(unitId), availability);
  }

  @Put('units/:unitId')
  async updateUnit(@Req() request: Request, @Param('unitId') unitId: string, @Body() body: unknown): Promise<TeacherClassDetailResponse> {
    return this.classes.updateUnit(this.teacher(request), id(unitId), parse(courseUnitSchema, body, 'Give the course a title.'));
  }

  @Delete('units/:unitId')
  async deleteUnit(@Req() request: Request, @Param('unitId') unitId: string): Promise<TeacherClassDetailResponse> {
    return this.classes.deleteUnit(this.teacher(request), id(unitId));
  }

  @Post('units/:unitId/files')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: courseFileMaxBytes, files: 1, fields: 0, parts: 1 } }))
  async addFile(@Req() request: Request, @Param('unitId') unitId: string, @UploadedFile() file: UploadedCourseFile | undefined): Promise<TeacherClassDetailResponse> {
    return this.classes.addFile(this.teacher(request), id(unitId), file);
  }

  @Delete('course-files/:fileId')
  async deleteFile(@Req() request: Request, @Param('fileId') fileId: string): Promise<TeacherClassDetailResponse> {
    return this.classes.deleteFile(this.teacher(request), id(fileId));
  }
}

@Controller('course')
@SkipThrottle()
export class CourseController {
  constructor(@Inject(AuthService) private readonly auth: AuthService, @Inject(ClassesService) private readonly classes: ClassesService) {}

  private account(request: Request) {
    const account = this.auth.accountFromRequest(request);
    if (!account) throw new UnauthorizedException({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'Sign in to see your course.' } } satisfies ApiError);
    return account;
  }

  @Get()
  async mine(@Req() request: Request, @Query('classId') classId?: string): Promise<StudentCourseResponse> {
    const account = this.account(request);
    if (account.role !== 'student') throw new UnauthorizedException({ error: { code: 'STUDENT_ACCESS_REQUIRED', message: 'Student access is required.' } } satisfies ApiError);
    return this.classes.studentCourse(account.id, classId ? id(classId) : undefined);
  }

  @Get('files/:fileId')
  async download(@Req() request: Request, @Res() response: Response, @Param('fileId') fileId: string) {
    const file = await this.classes.downloadFile(this.account(request), id(fileId));
    response.setHeader('Content-Type', file.mimeType);
    response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);
    response.setHeader('Content-Length', String(file.content.length));
    response.send(file.content);
  }
}
