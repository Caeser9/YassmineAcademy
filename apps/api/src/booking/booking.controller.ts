import { BadRequestException, Body, Controller, Get, HttpCode, HttpStatus, Inject, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { ApiError, AvailabilityResponse, cancelTrialBookingSchema, CancelTrialBookingResponse, trialBookingSchema, TrialBookingResponse } from '@yassmine/shared';
import { BookingService } from './booking.service';
import { AuthService } from '../auth/auth.service';


const availabilityQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(21).default(7),
}).strict();

@Controller('booking')
export class BookingController {
  constructor(
    @Inject(BookingService) private readonly booking: BookingService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  @Get('availability')
  async availability(@Query() query: unknown): Promise<AvailabilityResponse> {
    const parsed = availabilityQuerySchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Choose a valid availability period.' } } satisfies ApiError);
    return this.booking.availability(parsed.data.days);
  }

  @Post('trial')
  @HttpCode(HttpStatus.CREATED)
  async createTrial(@Body() body: unknown, @Req() request: Request): Promise<TrialBookingResponse> {
    const parsed = trialBookingSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Check the booking details and try again.', fields: parsed.error.flatten().fieldErrors } } satisfies ApiError);
    }
    const account = this.auth.accountFromRequest(request);
    const input = account?.role === 'student' ? { ...parsed.data, email: account.email } : parsed.data;
    return this.booking.createTrialBooking(input, account?.role === 'student' ? account.id : undefined);
  }

  @Post('cancel-trial')
  @HttpCode(HttpStatus.OK)
  async cancelTrial(@Body() body: unknown): Promise<CancelTrialBookingResponse> {
    const parsed = cancelTrialBookingSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'The cancellation link is invalid.' } } satisfies ApiError);
    return this.booking.cancelTrialBooking(parsed.data.token);
  }
}
