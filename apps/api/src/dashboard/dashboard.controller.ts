import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Req, UnauthorizedException, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Request } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { FileInterceptor } from '@nestjs/platform-express';
import { lessonListQuerySchema, studentProfileSchema, type StudentLessonListResponse, type ApiError, type StudentDashboardResponse, type StudentGuardiansResponse, type UpdateStudentAvatarResponse, type UpdateStudentProfileResponse } from '@yassmine/shared';
import { AuthService } from '../auth/auth.service';
import { DashboardService } from './dashboard.service';
import { GuardianService } from '../guardian/guardian.service';
import { parseListQuery } from '../common/list-query';

const avatarMaxBytes = 2 * 1024 * 1024;
const allowedAvatarMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
type UploadedAvatar = { buffer: Buffer; size: number; mimetype: string };

@Controller('dashboard')
export class DashboardController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(DashboardService) private readonly dashboard: DashboardService,
    @Inject(GuardianService) private readonly guardianService: GuardianService,
  ) {}

  private async studentAccount(request: Request) {
    const account = this.auth.accountFromRequest(request);
    if (!account || account.role !== 'student') {
      throw new UnauthorizedException({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'Sign in to view your dashboard.' } } satisfies ApiError);
    }
    return account;
  }

  private linkId(value: string) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
      throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Invalid guardian request identifier.' } } satisfies ApiError);
    }
    return value;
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

  @Get('student/guardians')
  @SkipThrottle()
  async guardians(@Req() request: Request): Promise<StudentGuardiansResponse> {
    return { guardians: await this.guardianService.studentLinks((await this.studentAccount(request)).id) };
  }

  @Post('student/guardians/:linkId/accept')
  @HttpCode(200)
  async acceptGuardian(@Req() request: Request, @Param('linkId') linkId: string): Promise<StudentGuardiansResponse> {
    return this.guardianService.respondToLink((await this.studentAccount(request)).id, this.linkId(linkId), true);
  }

  @Post('student/guardians/:linkId/decline')
  @HttpCode(200)
  async declineGuardian(@Req() request: Request, @Param('linkId') linkId: string): Promise<StudentGuardiansResponse> {
    return this.guardianService.respondToLink((await this.studentAccount(request)).id, this.linkId(linkId), false);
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
