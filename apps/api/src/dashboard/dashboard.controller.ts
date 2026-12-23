import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Post, Put, Query, Req, UnauthorizedException, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Request } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { FileInterceptor } from '@nestjs/platform-express';
import { lessonListQuerySchema, studentProfileSchema, type StudentLessonListResponse, type ApiError, type StudentDashboardResponse, type UpdateStudentAvatarResponse, type UpdateStudentProfileResponse } from '@yassmine/shared';
import { AuthService } from '../auth/auth.service';
import { DashboardService } from './dashboard.service';
import { parseListQuery } from '../common/list-query';

const avatarMaxBytes = 2 * 1024 * 1024;
const allowedAvatarMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
type UploadedAvatar = { buffer: Buffer; size: number; mimetype: string };

@Controller('dashboard')
export class DashboardController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(DashboardService) private readonly dashboard: DashboardService,
  ) {}

  private async studentAccount(request: Request) {
    const account = this.auth.accountFromRequest(request);
    if (!account || account.role !== 'student') {
      throw new UnauthorizedException({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'Sign in to view your dashboard.' } } satisfies ApiError);
    }
    return account;
  }

  @Get('student')
  @SkipThrottle()
  async student(@Req() request: Request): Promise<StudentDashboardResponse> {
    return this.dashboard.studentDashboard(await this.studentAccount(request));
  }

  /** The student's sessions with search, filters and pagination. */
  @Get('student/lessons')
  @SkipThrottle()
  async lessons(@Req() request: Request, @Query() query: Record<string, unknown>): Promise<StudentLessonListResponse> {
    return this.dashboard.studentLessonPage((await this.studentAccount(request)).id, parseListQuery(lessonListQuerySchema, query));
  }

  /** The guided tour was finished or skipped. */
  @Post('student/tour')
  @HttpCode(204)
  async tourSeen(@Req() request: Request): Promise<void> {
    await this.dashboard.markTourSeen((await this.studentAccount(request)).id);
  }

  @Put('student/profile')
  async updateProfile(@Req() request: Request, @Body() body: unknown): Promise<UpdateStudentProfileResponse> {
    const parsed = studentProfileSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ error: {
        code: 'VALIDATION_ERROR', message: 'Check your profile details and try again.', fields: parsed.error.flatten().fieldErrors,
      } } satisfies ApiError);
    }
    const profile = await this.dashboard.updateStudentProfile(await this.studentAccount(request), parsed.data);
    return { profile };
  }

  @Post('student/avatar')
  @UseInterceptors(FileInterceptor('avatar', {
    limits: { fileSize: avatarMaxBytes, files: 1, fields: 0, parts: 1 },
    fileFilter: (_request, file, callback) => callback(null, allowedAvatarMimeTypes.has(file.mimetype)),
  }))
  async uploadAvatar(@Req() request: Request, @UploadedFile() file: UploadedAvatar | undefined): Promise<UpdateStudentAvatarResponse> {
    const profile = await this.dashboard.uploadAvatar(await this.studentAccount(request), file);
    return { profile };
  }
}
