import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Response } from 'express';

const messages: Record<number, { code: string; message: string }> = {
  400: { code: 'BAD_REQUEST', message: 'The request is invalid.' },
  401: { code: 'UNAUTHORIZED', message: 'Authentication is required.' },
  409: { code: 'CONFLICT', message: 'The request conflicts with an existing resource.' },
  413: { code: 'PAYLOAD_TOO_LARGE', message: 'The request exceeds the allowed size.' },
  429: { code: 'RATE_LIMITED', message: 'Too many attempts. Please try again later.' },
};

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const candidate = exception as { code?: unknown; status?: unknown } | null;
    const uploadTooLarge = candidate?.code === 'LIMIT_FILE_SIZE';
    const status = exception instanceof HttpException
      ? exception.getStatus()
      : uploadTooLarge ? HttpStatus.PAYLOAD_TOO_LARGE : Number(candidate?.status) || HttpStatus.INTERNAL_SERVER_ERROR;
    const raw = exception instanceof HttpException ? exception.getResponse() : undefined;
    const structured = typeof raw === 'object' && raw !== null && 'error' in raw
      ? (raw as { error?: { code?: string; message?: string; fields?: Record<string, string[]>; conflicts?: unknown[] } }).error
      : undefined;
    const fallback = messages[status] ?? { code: status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR', message: status >= 500 ? 'An error occurred.' : 'The request could not be processed.' };
    if (status >= 500) {
      const errorCode = typeof candidate?.code === 'string' && /^[A-Z0-9_]+$/.test(candidate.code)
        ? candidate.code
        : undefined;
      const stackLocation = exception instanceof Error
        ? exception.stack?.split('\n').slice(1).map((line) => line.trim()).find((line) => line.includes('/src/') || line.includes('\\src\\'))
        : undefined;
      this.logger.error(JSON.stringify({
        event: 'request_failed',
        exceptionType: exception instanceof Error ? exception.name.slice(0, 48) : 'UnknownError',
        ...(errorCode ? { errorCode } : {}),
        ...(stackLocation ? { stackLocation: stackLocation.slice(0, 200) } : {}),
      }));
    }
    response.status(status).json({ error: {
      code: structured?.code ?? fallback.code,
      message: structured?.message ?? fallback.message,
      ...(structured?.fields ? { fields: structured.fields } : {}),
      ...(structured?.conflicts ? { conflicts: structured.conflicts } : {}),
    } });
  }
}
