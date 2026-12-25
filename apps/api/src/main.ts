import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { json } from 'express';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppModule } from './app.module';
import { ApiExceptionFilter } from './http/api-exception.filter';
import { uploadRootDirectory } from './dashboard/avatar-storage';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false, logger: ['log', 'error', 'warn'] });
  // Behind a proxy, the visitor's address comes from it. Without this, every visitor would share one
  // address, and one person could use up the sign-in attempts of everybody.
  if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY));
  const securityHeaders: RequestHandler = (_request, response, next) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    if (process.env.NODE_ENV === 'production') response.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  };
  app.use(securityHeaders);
  // Course units carry longer text; every other route keeps the small 8 KiB limit.
  app.use('/v1/teacher', json({ limit: '64kb' }));
  app.use(json({ limit: '8kb' }));
  const bodyParserErrors: ErrorRequestHandler = (error, _request, response, next) => {
    if (response.headersSent) return next(error);
    const status = Number(error?.status) === 413 ? 413 : 400;
    response.status(status).json({ error: {
      code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON',
      message: status === 413 ? 'The request exceeds the allowed size.' : 'The request body is not valid JSON.',
    } });
  };
  app.use(bodyParserErrors);
  app.setGlobalPrefix('v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: false }));
  app.useGlobalFilters(new ApiExceptionFilter());
  app.useStaticAssets(uploadRootDirectory(), { prefix: '/uploads/' });
  const allowedOrigins = new Set(
    (process.env.WEB_ORIGINS ?? process.env.WEB_ORIGIN ?? 'http://localhost:3000')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  );
  app.enableCors({
    origin: (origin, callback) => callback(null, !origin || allowedOrigins.has(origin)),
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type'],
    credentials: true,
    maxAge: 600,
  });
  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port, '0.0.0.0');
  new Logger('Bootstrap').log(`Yassmine Academy API ready on port ${port}.`);
}
//test
void bootstrap();
