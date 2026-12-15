import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Req, UnauthorizedException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import type { ZodType, ZodTypeDef } from 'zod';
import { availabilitySchema, classRequestSchema, type ApiError, type ClassRequestsResponse, type OpenGroupsResponse, type WaitingStudentsResponse } from '@yassmine/shared';
import { AuthService } from '../auth/auth.service';
import { GuardianService } from '../guardian/guardian.service';
import { GroupsService } from './groups.service';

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

/** The same routes for a student (`/learning/…`) and for a guardian's child (`/guardian/students/:studentId/…`). */
@Controller()
@SkipThrottle()
export class GroupsController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(GuardianService) private readonly guardians: GuardianService,
    @Inject(GroupsService) private readonly service: GroupsService,
  ) {}

  private account(request: Request, role: 'student' | 'guardian' | 'teacher') {
    const account = this.auth.accountFromRequest(request);
    if (!account || account.role !== role) throw new UnauthorizedException({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'Sign in to continue.' } } satisfies ApiError);
    return account.id;
  }

  /** The guardian and the child, once checked that this guardian manages the child's account. */
  private async managed(request: Request, studentId: string) {
    const guardianId = this.account(request, 'guardian');
    await this.guardians.assertManage(guardianId, id(studentId));
    return guardianId;
  }

  @Get('learning/groups')
  async groups(@Req() request: Request): Promise<OpenGroupsResponse> {
    return this.service.openGroups(this.account(request, 'student'));
  }

  @Post('learning/groups/:classId/request')
  async ask(@Req() request: Request, @Param('classId') classId: string, @Body() body: unknown): Promise<OpenGroupsResponse> {
    const studentId = this.account(request, 'student');
    return this.service.request(studentId, studentId, id(classId), parse(classRequestSchema, body, 'Your message is too long.').message);
  }

  @Delete('learning/groups/:classId/request')
  async withdraw(@Req() request: Request, @Param('classId') classId: string): Promise<OpenGroupsResponse> {
    return this.service.withdraw(this.account(request, 'student'), id(classId));
  }

  @Put('learning/availability')
  async availability(@Req() request: Request, @Body() body: unknown): Promise<OpenGroupsResponse> {
    return this.service.setAvailability(this.account(request, 'student'), parse(availabilitySchema, body, 'Check your times.').slots);
  }

  @Get('guardian/students/:studentId/groups')
  async childGroups(@Req() request: Request, @Param('studentId') studentId: string): Promise<OpenGroupsResponse> {
    await this.guardians.assertView(this.account(request, 'guardian'), id(studentId));
    return this.service.openGroups(studentId);
  }

  @Post('guardian/students/:studentId/groups/:classId/request')
  async childAsk(@Req() request: Request, @Param('studentId') studentId: string, @Param('classId') classId: string, @Body() body: unknown): Promise<OpenGroupsResponse> {
    const guardianId = await this.managed(request, studentId);
    return this.service.request(studentId, guardianId, id(classId), parse(classRequestSchema, body, 'Your message is too long.').message);
  }

  @Delete('guardian/students/:studentId/groups/:classId/request')
  async childWithdraw(@Req() request: Request, @Param('studentId') studentId: string, @Param('classId') classId: string): Promise<OpenGroupsResponse> {
    await this.managed(request, studentId);
    return this.service.withdraw(studentId, id(classId));
  }

  @Put('guardian/students/:studentId/availability')
  async childAvailability(@Req() request: Request, @Param('studentId') studentId: string, @Body() body: unknown): Promise<OpenGroupsResponse> {
    await this.managed(request, studentId);
    return this.service.setAvailability(studentId, parse(availabilitySchema, body, 'Check the times.').slots);
  }

  @Get('teacher/class-requests')
  async pending(@Req() request: Request): Promise<ClassRequestsResponse> {
    return { requests: await this.service.pending(this.account(request, 'teacher')) };
  }

  @Get('teacher/waiting-students')
  async waiting(@Req() request: Request): Promise<WaitingStudentsResponse> {
    this.account(request, 'teacher');
    return { students: await this.service.waiting() };
  }

  @Post('teacher/class-requests/:requestId/accept')
  @HttpCode(200)
  async accept(@Req() request: Request, @Param('requestId') requestId: string): Promise<ClassRequestsResponse> {
    return { requests: await this.service.accept(this.account(request, 'teacher'), id(requestId)) };
  }

  @Post('teacher/class-requests/:requestId/decline')
  @HttpCode(200)
  async decline(@Req() request: Request, @Param('requestId') requestId: string): Promise<ClassRequestsResponse> {
    return { requests: await this.service.decline(this.account(request, 'teacher'), id(requestId)) };
  }
}
