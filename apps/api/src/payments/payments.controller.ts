import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query, Req, Res, UnauthorizedException, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { ZodType, ZodTypeDef } from 'zod';
import {
  PAYMENT_PROOF_MAX_BYTES, paymentConfirmSchema, paymentDeclareSchema, paymentListQuerySchema, paymentMethodsSchema, paymentReasonSchema, paymentRecordSchema,
  type ApiError, type PaymentDeclareResponse, type PaymentListResponse, type PaymentMethodsResponse, type TeacherPaymentListResponse,
} from '@yassmine/shared';
import { AuthService } from '../auth/auth.service';
import { parseListQuery } from '../common/list-query';
import { PaymentsService } from './payments.service';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const done = { success: true };

function id(value: string) {
  if (!uuid.test(value)) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Invalid identifier.' } } satisfies ApiError);
  return value;
}

function parse<T>(schema: ZodType<T, ZodTypeDef, unknown>, body: unknown, message: string) {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message, fields: parsed.error.flatten().fieldErrors as Record<string, string[]> } } satisfies ApiError);
  return parsed.data;
}

@Controller()
@SkipThrottle()
export class PaymentsController {
  constructor(@Inject(AuthService) private readonly auth: AuthService, @Inject(PaymentsService) private readonly payments: PaymentsService) {}

  private account(request: Request, role: 'student' | 'teacher') {
    const account = this.auth.accountFromRequest(request);
    if (!account || account.role !== role) throw new UnauthorizedException({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'Sign in to continue.' } } satisfies ApiError);
    return account.id;
  }

  private send(response: Response, file: { name: string; content: Buffer; type?: string }) {
    response.setHeader('Content-Type', file.type ?? 'application/pdf');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Disposition', `attachment; filename="${file.name}"`);
    response.setHeader('Cache-Control', 'private, no-store');
    response.send(file.content);
  }

  // ---------- student ----------

  /** Only the methods the teacher turned on. */
  @Get('learning/payment-methods')
  async methods(@Req() request: Request): Promise<PaymentMethodsResponse> {
    this.account(request, 'student');
    return { methods: (await this.payments.methods()).filter((method) => method.enabled) };
  }

  @Get('learning/payments')
  async mine(@Req() request: Request, @Query() query: Record<string, unknown>): Promise<PaymentListResponse> {
    return this.payments.list(parseListQuery(paymentListQuerySchema, query), this.account(request, 'student'));
  }

  @Post('learning/payments')
  async declare(@Req() request: Request, @Body() body: unknown): Promise<PaymentDeclareResponse> {
    return { id: await this.payments.declare(this.account(request, 'student'), parse(paymentDeclareSchema, body, 'Check the payment and try again.')) };
  }

  @Post('learning/payments/:paymentId/proof')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: PAYMENT_PROOF_MAX_BYTES, files: 1, fields: 0, parts: 1 } }))
  async addProof(@Req() request: Request, @Param('paymentId') paymentId: string, @UploadedFile() file: { buffer: Buffer } | undefined) {
    await this.payments.addProof(this.account(request, 'student'), id(paymentId), file);
    return done;
  }

  @Get('learning/payments/:paymentId/proof')
  async myProof(@Req() request: Request, @Res() response: Response, @Param('paymentId') paymentId: string) {
    const studentId = this.account(request, 'student');
    this.send(response, await this.payments.proof(id(paymentId), studentId));
  }

  @Delete('learning/payments/:paymentId')
  async withdraw(@Req() request: Request, @Param('paymentId') paymentId: string) {
    await this.payments.withdraw(this.account(request, 'student'), id(paymentId));
    return done;
  }

  @Get('learning/payments/:paymentId/receipt')
  async myReceipt(@Req() request: Request, @Res() response: Response, @Param('paymentId') paymentId: string) {
    this.send(response, await this.payments.receipt(id(paymentId), this.account(request, 'student')));
  }

  // ---------- teacher ----------

  @Get('teacher/payment-methods')
  async allMethods(@Req() request: Request): Promise<PaymentMethodsResponse> {
    this.account(request, 'teacher');
    return { methods: await this.payments.methods() };
  }

  @Put('teacher/payment-methods')
  async updateMethods(@Req() request: Request, @Body() body: unknown): Promise<PaymentMethodsResponse> {
    this.account(request, 'teacher');
    return { methods: await this.payments.updateMethods(parse(paymentMethodsSchema, body, 'Write the details of each method you turn on.')) };
  }

  @Get('teacher/payments')
  async list(@Req() request: Request, @Query() query: Record<string, unknown>): Promise<TeacherPaymentListResponse> {
    this.account(request, 'teacher');
    return this.payments.teacherList(parseListQuery(paymentListQuerySchema, query));
  }

  @Post('teacher/students/:studentId/payments')
  async record(@Req() request: Request, @Param('studentId') studentId: string, @Body() body: unknown) {
    await this.payments.record(this.account(request, 'teacher'), id(studentId), parse(paymentRecordSchema, body, 'Check the payment and try again.'));
    return done;
  }

  @Delete('teacher/payments/:paymentId')
  async archive(@Req() request: Request, @Param('paymentId') paymentId: string) {
    this.account(request, 'teacher');
    await this.payments.archive(id(paymentId));
    return done;
  }

  @Post('teacher/payments/:paymentId/confirm')
  @HttpCode(200)
  async confirm(@Req() request: Request, @Param('paymentId') paymentId: string, @Body() body: unknown) {
    this.account(request, 'teacher');
    await this.payments.confirm(id(paymentId), parse(paymentConfirmSchema, body, 'Check the sessions and the amount.'));
    return done;
  }

  @Post('teacher/payments/:paymentId/decline')
  @HttpCode(200)
  async decline(@Req() request: Request, @Param('paymentId') paymentId: string, @Body() body: unknown) {
    this.account(request, 'teacher');
    await this.payments.decline(id(paymentId), parse(paymentReasonSchema, body, 'Write a short reason for the family.').reason);
    return done;
  }

  @Post('teacher/payments/:paymentId/cancel')
  @HttpCode(200)
  async cancel(@Req() request: Request, @Param('paymentId') paymentId: string, @Body() body: unknown) {
    this.account(request, 'teacher');
    await this.payments.cancel(id(paymentId), parse(paymentReasonSchema, body, 'Write a short reason for the family.').reason);
    return done;
  }

  @Get('teacher/payments/:paymentId/proof')
  async proof(@Req() request: Request, @Res() response: Response, @Param('paymentId') paymentId: string) {
    this.account(request, 'teacher');
    this.send(response, await this.payments.proof(id(paymentId)));
  }

  @Get('teacher/payments/:paymentId/receipt')
  async receipt(@Req() request: Request, @Res() response: Response, @Param('paymentId') paymentId: string) {
    this.account(request, 'teacher');
    this.send(response, await this.payments.receipt(id(paymentId)));
  }
}
