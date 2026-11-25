import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { EmailService } from './auth/email.service';
import { AuditService } from './auth/audit.service';
import { Database } from './db/database';
import { BookingController } from './booking/booking.controller';
import { BookingService } from './booking/booking.service';
import { DashboardController } from './dashboard/dashboard.controller';
import { DashboardService } from './dashboard/dashboard.service';
import { OnboardingController } from './onboarding/onboarding.controller';
import { OnboardingService } from './onboarding/onboarding.service';
import { TeacherController } from './teacher/teacher.controller';
import { TeacherScheduleService } from './teacher/teacher-schedule.service';
import { LessonController } from './lesson/lesson.controller';
import { LessonService } from './lesson/lesson.service';
import { NotificationsController } from './notifications/notifications.controller';
import { NotificationsService } from './notifications/notifications.service';
import { GuardianController } from './guardian/guardian.controller';
import { GuardianService } from './guardian/guardian.service';

const limit = Number(process.env.SIGNUP_RATE_LIMIT ?? 5);
const ttl = Number(process.env.SIGNUP_RATE_WINDOW_MS ?? 60_000);

@Module({
  imports: [ThrottlerModule.forRoot([{ ttl, limit }])],
  controllers: [AuthController, BookingController, DashboardController, OnboardingController, TeacherController, LessonController, NotificationsController, GuardianController],
  providers: [AuthService, AuditService, EmailService, BookingService, DashboardService, OnboardingService, TeacherScheduleService, LessonService, NotificationsService, GuardianService, Database, { provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
