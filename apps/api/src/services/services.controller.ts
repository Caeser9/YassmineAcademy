import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Req, UnauthorizedException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import type { ZodTypeAny } from 'zod';
import { serviceSchema, supportPricesSchema, type ApiError, type ServiceCatalogueResponse } from '@yassmine/shared';
import { AuthService } from '../auth/auth.service';
import { ServicesService } from './services.service';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
export class TeacherServicesController {
  constructor(@Inject(AuthService) private readonly auth: AuthService, @Inject(ServicesService) private readonly services: ServicesService) {}

  private requireTeacher(request: Request) {
    const account = this.auth.accountFromRequest(request);
    if (!account || account.role !== 'teacher') throw new UnauthorizedException({ error: { code: 'TEACHER_ACCESS_REQUIRED', message: 'Teacher access is required.' } } satisfies ApiError);
  }

  @Get('services')
  async list(@Req() request: Request): Promise<ServiceCatalogueResponse> {
    this.requireTeacher(request);
    return this.services.catalogue();
  }

  @Post('services')
  async create(@Req() request: Request, @Body() body: unknown): Promise<ServiceCatalogueResponse> {
    this.requireTeacher(request);
    return this.services.create(parse(serviceSchema, body, 'Check the service name and prices.'));
  }

  @Put('services/:serviceId')
  async update(@Req() request: Request, @Param('serviceId') serviceId: string, @Body() body: unknown): Promise<ServiceCatalogueResponse> {
    this.requireTeacher(request);
    return this.services.update(id(serviceId), parse(serviceSchema, body, 'Check the service name and prices.'));
  }

  @Post('services/:serviceId/archive')
  @HttpCode(200)
  async archive(@Req() request: Request, @Param('serviceId') serviceId: string): Promise<ServiceCatalogueResponse> {
    this.requireTeacher(request);
    return this.services.setArchived(id(serviceId), true);
  }

  @Post('services/:serviceId/restore')
  @HttpCode(200)
  async restore(@Req() request: Request, @Param('serviceId') serviceId: string): Promise<ServiceCatalogueResponse> {
    this.requireTeacher(request);
    return this.services.setArchived(id(serviceId), false);
  }

  @Put('support-prices')
  async supportPrices(@Req() request: Request, @Body() body: unknown): Promise<ServiceCatalogueResponse> {
    this.requireTeacher(request);
    return this.services.updateSupportPrices(parse(supportPricesSchema, body, 'Enter a price for each school level.'));
  }
}
