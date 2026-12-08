import { BadRequestException, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { notificationListQuerySchema, type ApiError, type NotificationsResponse } from '@yassmine/shared';
import { parseListQuery } from '../common/list-query';
import { AuthService } from '../auth/auth.service';
import { NotificationsService } from './notifications.service';

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Controller('notifications')
@SkipThrottle()
export class NotificationsController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  private async account(request: Request) {
    const account = this.auth.accountFromRequest(request);
    if (!account) {
      throw new UnauthorizedException({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'Sign in to access notifications.' } } satisfies ApiError);
    }
    return account;
  }

  /** Without parameters: the latest 50. With search, filters or a page: a paged list. */
  @Get()
  async list(@Req() request: Request, @Query() query: Record<string, unknown>): Promise<NotificationsResponse> {
    const user = await this.account(request);
    return this.notifications.list(user.id, Object.keys(query).length ? parseListQuery(notificationListQuerySchema, query) : undefined);
  }

  @Post(':id/read')
  @HttpCode(200)
  async markAsRead(@Param('id') id: string, @Req() request: Request) {
    if (!uuidRegex.test(id)) {
      throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Invalid notification identifier.' } } satisfies ApiError);
    }
    const user = await this.account(request);
    const updated = await this.notifications.markAsRead(user.id, id);
    return { success: updated };
  }

  @Post('mark-all-read')
  @HttpCode(200)
  async markAllAsRead(@Req() request: Request) {
    const user = await this.account(request);
    const count = await this.notifications.markAllAsRead(user.id);
    return { success: true, count };
  }
}
