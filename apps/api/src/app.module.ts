import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { EmailService } from './auth/email.service';
import { AuditService } from './auth/audit.service';
import { Database } from './db/database';
import { DashboardController } from './dashboard/dashboard.controller';
import { DashboardService } from './dashboard/dashboard.service';
import { OnboardingController } from './onboarding/onboarding.controller';
import { OnboardingService } from './onboarding/onboarding.service';
import { TeacherController } from './teacher/teacher.controller';
import { TeacherScheduleService } from './teacher/teacher-schedule.service';
import { LessonController } from './lesson/lesson.controller';
import { LessonService } from './lesson/lesson.service';
import { RemindersService } from './lesson/reminders.service';
import { NotificationsController } from './notifications/notifications.controller';
import { NotificationsService } from './notifications/notifications.service';
import { ClassesService } from './classes/classes.service';
import { ClassMessagesService } from './classes/class-messages.service';
import { GroupsService } from './classes/groups.service';
import { GroupsController } from './classes/groups.controller';
import { CreditsService } from './credits/credits.service';
import { CreditsController } from './credits/credits.controller';
import { PaymentsService } from './payments/payments.service';
import { PaymentsController } from './payments/payments.controller';
import { JitsiMeetingService } from './meeting/jitsi-meeting.service';
import { JitsiTokenService } from './meeting/jitsi-token.service';
import { ServicesService } from './services/services.service';
import { LearningService } from './services/learning.service';
import { LearningController, PublicOfferController } from './services/learning.controller';
import { TeacherServicesController } from './services/services.controller';
import { CourseController, TeacherClassesController } from './classes/classes.controller';

const limit = Number(process.env.SIGNUP_RATE_LIMIT ?? 5);
const ttl = Number(process.env.SIGNUP_RATE_WINDOW_MS ?? 60_000);

@Module({
  imports: [ThrottlerModule.forRoot([{ ttl, limit }])],
  controllers: [AuthController, DashboardController, OnboardingController, TeacherController, LessonController, NotificationsController, TeacherClassesController, CourseController, TeacherServicesController, LearningController, PublicOfferController, GroupsController, CreditsController, PaymentsController],
  providers: [AuthService, AuditService, EmailService, DashboardService, OnboardingService, TeacherScheduleService, LessonService, RemindersService, NotificationsService, ClassesService, ClassMessagesService, GroupsService, CreditsService, PaymentsService, ServicesService, LearningService, JitsiMeetingService, JitsiTokenService, Database, { provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
