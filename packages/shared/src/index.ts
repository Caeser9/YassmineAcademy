import { z } from 'zod';

export const supportedLocales = ['fr', 'en'] as const;

function isCalendarDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthLengths = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= monthLengths[month - 1]!;
}

/** True when someone born on this date (YYYY-MM-DD) is under 18. */
export function isMinor(dateOfBirth: string, today = new Date()) {
  const [year, month, day] = dateOfBirth.split('-').map(Number);
  return new Date(Date.UTC(year! + 18, month! - 1, day!)) > today;
}

const parentName = z.string().trim().min(2, 'Enter the name of a parent.').max(120);
const parentPhone = z.string().trim().regex(/^\+?[\d\s().-]{8,19}$/, 'Enter a valid phone number.');
const emptyToNull = (value: unknown) => typeof value === 'string' && !value.trim() ? null : value;

export const signupSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(12).max(128),
  passwordConfirmation: z.string().min(1),
  dateOfBirth: z.string().refine(isCalendarDate, 'Enter a valid date of birth.'),
  /** Required for a student under 18: who the teacher contacts. */
  parentName: z.preprocess(emptyToNull, parentName.nullable().optional()),
  parentPhone: z.preprocess(emptyToNull, parentPhone.nullable().optional()),
  /** Required under 18: a parent agrees to the account and to the use of the child's data. */
  parentConsent: z.boolean().optional(),
  termsAccepted: z.boolean().refine((accepted) => accepted, 'Accept the Terms of use to continue.'),
  timeZone: z.string().min(1).max(64).refine((value) => {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; }
  }, 'Choose a valid IANA time zone.'),
  locale: z.enum(supportedLocales),
}).strict().refine((value) => value.password === value.passwordConfirmation, {
  path: ['passwordConfirmation'], message: 'Passwords do not match.',
}).superRefine((value, context) => {
  if (!isMinor(value.dateOfBirth)) return;
  if (!value.parentName) context.addIssue({ code: z.ZodIssueCode.custom, path: ['parentName'], message: 'Enter the name of a parent.' });
  if (!value.parentConsent) context.addIssue({ code: z.ZodIssueCode.custom, path: ['parentConsent'], message: 'A parent or legal guardian must agree.' });
  if (!value.parentPhone) context.addIssue({ code: z.ZodIssueCode.custom, path: ['parentPhone'], message: 'Enter the phone number of a parent.' });
});

export type SignupInput = z.input<typeof signupSchema>;
export type SignupResponse = { message: string };
export type ApiError = { error: { code: string; message: string; fields?: Record<string, string[]>; conflicts?: { startsAt: string; endsAt: string; reason: string }[] } };

export const verifyEmailSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'The verification link is invalid.'),
}).strict();

export type VerifyEmailInput = z.input<typeof verifyEmailSchema>;
export type VerifyEmailResponse = { verified: boolean; message: string };

export const passwordResetRequestSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
}).strict();
export const passwordResetSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'This link is invalid.'),
  password: z.string().min(12, 'Use at least 12 characters.').max(128),
  passwordConfirmation: z.string().min(1, 'Enter the password again.'),
}).strict().refine((value) => value.password === value.passwordConfirmation, { path: ['passwordConfirmation'], message: 'Passwords do not match.' });

export const loginSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
}).strict();

export type LoginInput = z.input<typeof loginSchema>;
export type SessionUser = { email: string; role: 'student' | 'teacher' | 'admin' };
export type LoginResponse =
  | { mfaRequired?: false; message: string; user: SessionUser; mfaEnrollmentRequired: boolean }
  | { mfaRequired: true; message: string };
export type SessionResponse = { authenticated: boolean; user?: SessionUser; mfaEnrollmentRequired?: boolean };

export const totpCodeSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app.'),
}).strict();
export const loginMfaSchema = z.union([
  totpCodeSchema,
  z.object({ recoveryCode: z.string().trim().min(12).max(20) }).strict(),
]);
export type LoginMfaInput = z.input<typeof loginMfaSchema>;
/** `qrCodeDataUrl` is an SVG image of `otpauthUri`, to scan with an authenticator app. */
export type TotpSetupResponse = { secret: string; otpauthUri: string; qrCodeDataUrl: string };
export type TotpEnableResponse = { message: string; recoveryCodes: string[] };


export const studentProfileSchema = z.object({
  displayName: z.string().trim().min(2).max(120),
  timeZone: z.string().min(1).max(64).refine((value) => {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; }
  }, 'Choose a valid IANA time zone.'),
  locale: z.enum(supportedLocales),
  learningGoal: z.string().trim().min(2).max(500),
  parentName: z.preprocess(emptyToNull, parentName.nullable().optional()),
  parentPhone: z.preprocess(emptyToNull, parentPhone.nullable().optional()),
}).strict();

export type StudentProfileInput = z.input<typeof studentProfileSchema>;
export type StudentDashboardProfile = {
  email: string;
  displayName: string | null;
  avatarPath: string | null;
  timeZone: string;
  locale: (typeof supportedLocales)[number];
  learningGoal: string | null;
  /** Under 18: the contact of a parent is expected. */
  minor: boolean;
  parentName: string | null;
  parentPhone: string | null;
};

export type StudentDashboardLesson = {
  id: string;
  startsAt: string;
  endsAt: string;
  level: 'beginner' | 'elementary' | 'intermediate' | 'upper_intermediate' | 'advanced' | 'unsure';
  goal: string;
  teacherTimeZone: string;
  status: LessonStatus;
  kind: LessonKind;
  /** Name of the class for a class session. */
  className?: string | null;
  /** Class sessions only. */
  absence?: LessonAbsence | null;
  /** No credit left for this class session: no link until it is paid or allowed by the teacher. */
  paymentRequired?: boolean;
  /** When the join button opens; `videoUrl` stays null until then. */
  joinOpensAt?: string;
  /** No link yet and the teacher creates it by starting the lesson (manual mode): the student waits for her. */
  waitsForTeacher?: boolean;
  cancellationDeadline?: string;
  canCancel?: boolean;
  videoUrl?: string | null;
};

export type StudentDashboardResponse = {
  profile: StudentDashboardProfile;
  upcomingLessons: StudentDashboardLesson[];
  pastLessons: StudentDashboardLesson[];
  /** Sessions left in all, every service together. */
  lessonCredits: number;
  homeworkCount: number;
  vocabularyToReview: number;
  latestLessonNote: string | null;
  unreadNotificationsCount?: number;
  recentNotifications?: NotificationItem[];
  /** The guided tour was finished or skipped: it no longer opens by itself. */
  tourSeen: boolean;
};

export type UpdateStudentProfileResponse = { profile: StudentDashboardProfile };
export type UpdateStudentAvatarResponse = { profile: StudentDashboardProfile };

export const onboardingProfileSchema = z.object({
  firstName: z.string().trim().min(2).max(80),
  lastName: z.string().trim().min(2).max(80),
  timeZone: z.string().min(1).max(64).refine((value) => {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; }
  }, 'Choose a valid IANA time zone.'),
  locale: z.enum(supportedLocales),
  learningGoal: z.string().trim().min(2).max(500),
  track: z.enum(['support', 'training']),
  schoolStage: z.enum(['primary', 'middle', 'secondary', 'baccalaureate']).nullable().optional(),
  preferredFormat: z.enum(['group', 'individual']).nullable().optional(),
  serviceIds: z.array(z.string().uuid()).max(20).optional(),
}).strict().superRefine((value, context) => refineStudentTrack(value, context));

export const learningFocusAreas = ['speaking', 'listening', 'reading', 'writing', 'grammar', 'vocabulary'] as const;
export const assessmentLevels = ['beginner', 'elementary', 'intermediate', 'upper_intermediate', 'advanced'] as const;

export const levelAssessmentSchema = z.object({
  answers: z.array(z.object({
    questionId: z.string().regex(/^q(?:[1-9]|10)$/),
    answer: z.number().int().min(0).max(3),
  }).strict()).length(10),
  focusAreas: z.array(z.enum(learningFocusAreas)).min(1).max(4),
  additionalNeeds: z.string().trim().max(500),
}).strict().superRefine((value, context) => {
  if (new Set(value.answers.map((answer) => answer.questionId)).size !== 10) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['answers'], message: 'Answer each question once.' });
  }
  if (new Set(value.focusAreas).size !== value.focusAreas.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['focusAreas'], message: 'Choose each focus area once.' });
  }
});

export type OnboardingProfileInput = z.input<typeof onboardingProfileSchema>;
export type LevelAssessmentInput = z.input<typeof levelAssessmentSchema>;
export type LevelTestQuestion = { id: string; prompt: string; choices: string[] };
export type OnboardingStatusResponse = { profileCompleted: boolean; assessmentCompleted: boolean; nextPath: '/onboarding/profile' | '/onboarding/course' | '/onboarding/level-test' | '/dashboard' | '/teacher/dashboard' };
export type LevelTestResponse = { questions: LevelTestQuestion[] };
export type LevelAssessmentResponse = { estimatedLevel: (typeof assessmentLevels)[number]; score: number; message: string };
export type TeacherStudentOverview = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  displayName: string | null;
  email: string;
  avatarPath: string | null;
  learningGoal: string | null;
  parentName: string | null;
  parentPhone: string | null;
  estimatedLevel: (typeof assessmentLevels)[number] | null;
  assessmentScore: number | null;
  focusAreas: (typeof learningFocusAreas)[number][];
  additionalNeeds: string | null;
  assessmentCompletedAt: string | null;
  nextLessonAt: string | null;
  track: 'support' | 'training' | null;
  schoolStage: 'primary' | 'middle' | 'secondary' | 'baccalaureate' | null;
  preferredFormat: 'group' | 'individual' | null;
  /** The English course services the student wants. */
  services: { id: string; name: string }[];
  availability: AvailabilitySlot[];
  /** The classes the student is in now: at most one per service. */
  classes: { id: string; name: string; serviceId: string | null }[];
};
export type TeacherStudentsResponse = { students: TeacherStudentOverview[] };

export type TeacherLessonOverview = {
  status: LessonStatus;
  kind: LessonKind;
  id: string;
  startsAt: string;
  endsAt: string;
  /** Null for a class session; `studentName` then holds the class name. */
  studentId: string | null;
  studentName: string;
  studentEmail: string | null;
  classId: string | null;
  estimatedLevel: (typeof assessmentLevels)[number] | null;
  goal: string;
};

export type TeacherDashboardResponse = {
  teacherName: string;
  timeZone: string;
  activeStudents: number;
  completedAssessments: number;
  upcomingLessons: TeacherLessonOverview[];
  /** Number of scheduled sessions not finished yet (the list holds at most 20). */
  upcomingCount: number;
  /** The very next scheduled session, including one already in progress. */
  nextLesson: TeacherLessonOverview | null;
  /** Requests to join a group, waiting for an answer. */
  pendingRequests: number;
  /** Payments declared by families, waiting for an answer. */
  pendingPayments: number;
  unreadNotifications: number;
  recentStudents: TeacherStudentOverview[];
};
// ---------- lists: search, filters and pagination (filtered by the API) ----------
// Enum values are written out here: the track constants are declared further down this file.
const listSearch = z.string().trim().max(80).optional().transform((value) => value || undefined);
const listPage = {
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(5).max(50).default(10),
};
/** A page of a list, with the number of matching items. */
export type ListPage = { total: number; page: number; pageSize: number };

/**
 * Sessions of one audience (the teacher's or a student's).
 * upcoming: not finished yet, soonest first; past: finished, latest first.
 * Cancelled sessions only appear with status "cancelled".
 */
export const lessonListStatuses = ['all', 'completed', 'no_show', 'to_record', 'cancelled'] as const;
export const lessonListQuerySchema = z.object({
  relation: z.enum(['upcoming', 'past']).default('upcoming'),
  q: listSearch,
  type: z.enum(['all', 'class', 'individual']).default('all'),
  classId: z.string().uuid().optional(),
  /** Teacher only: the sessions one student attends. */
  studentId: z.string().uuid().optional(),
  status: z.enum(['all', 'completed', 'no_show', 'to_record', 'cancelled']).default('all'),
  /** Period boundaries computed by the browser in the viewer's time zone. */
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  ...listPage,
}).strict();
export type LessonListQuery = z.input<typeof lessonListQuerySchema>;
export type LessonListResponse<T> = ListPage & {
  lessons: T[];
  /** Classes of this audience, for the class filter. */
  classes: { id: string; name: string }[];
};
/** @deprecated kept for the overview: same as lessonListQuerySchema. */
export const teacherUpcomingQuerySchema = lessonListQuerySchema;
export type TeacherUpcomingQuery = LessonListQuery;
export type TeacherUpcomingLessonsResponse = LessonListResponse<TeacherLessonOverview>;
export type StudentLessonListResponse = LessonListResponse<StudentDashboardLesson>;

export const teacherStudentListQuerySchema = z.object({
  q: listSearch,
  track: z.enum(['all', 'support', 'training']).default('all'),
  schoolStage: z.enum(['all', 'primary', 'middle', 'secondary', 'baccalaureate']).default('all'),
  assessment: z.enum(['all', 'done', 'pending']).default('all'),
  membership: z.enum(['all', 'in_class', 'no_class']).default('all'),
  serviceId: z.string().uuid().optional(),
  ...listPage,
}).strict();
export type TeacherStudentListQuery = z.input<typeof teacherStudentListQuerySchema>;
export type TeacherStudentListResponse = ListPage & { students: TeacherStudentOverview[] };

export const notificationListQuerySchema = z.object({
  q: listSearch,
  state: z.enum(['all', 'unread', 'read']).default('all'),
  type: z.enum(['all', 'google_meet', 'lesson_update', 'general']).default('all'),
  ...listPage,
}).strict();
export type NotificationListQuery = z.input<typeof notificationListQuerySchema>;

export type TeacherLessonsResponse = { upcomingLessons: TeacherLessonOverview[]; pastLessons: TeacherLessonOverview[] };

export type TeacherStudentDetailResponse = { student: TeacherStudentOverview; upcomingLessons: TeacherLessonOverview[]; pastLessons: TeacherLessonOverview[] };

const ianaTimeZone = z.string().min(1).max(64).refine((value) => {
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; }
}, 'Choose a valid IANA time zone.');
const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Choose a valid time.');

export const teacherAvailabilitySchema = z.object({
  timeZone: ianaTimeZone,
  rules: z.array(z.object({ weekday: z.number().int().min(0).max(6), startsAt: clockTime, endsAt: clockTime }).strict()).max(21),
}).strict().superRefine((value, context) => {
  const byDay = new Map<number, { startsAt: string; endsAt: string; index: number }[]>();
  value.rules.forEach((rule, index) => byDay.set(rule.weekday, [...(byDay.get(rule.weekday) ?? []), { ...rule, index }]));
  for (const rules of byDay.values()) {
    const ordered = [...rules].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    ordered.forEach((rule, index) => {
      if (rule.startsAt >= rule.endsAt) context.addIssue({ code: z.ZodIssueCode.custom, path: ['rules', rule.index, 'endsAt'], message: 'End time must be after start time.' });
      if (index && ordered[index - 1]!.endsAt > rule.startsAt) context.addIssue({ code: z.ZodIssueCode.custom, path: ['rules', rule.index], message: 'Time ranges cannot overlap.' });
    });
  }
});
export const teacherUnavailabilitySchema = z.object({
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
  reason: z.string().trim().max(300).optional(),
}).strict().refine((value) => new Date(value.endsAt) > new Date(value.startsAt), { path: ['endsAt'], message: 'End time must be after start time.' });
export type TeacherAvailabilityInput = z.input<typeof teacherAvailabilitySchema>;
export type TeacherUnavailabilityInput = z.input<typeof teacherUnavailabilitySchema>;
export type TeacherAvailabilityResponse = { timeZone: string; durationMinutes: number; rules: { id: string; weekday: number; startsAt: string; endsAt: string }[]; unavailabilities: { id: string; startsAt: string; endsAt: string; reason: string | null }[] };

export const lessonStatuses = ['scheduled', 'cancelled', 'completed', 'no_show'] as const;
export type LessonStatus = (typeof lessonStatuses)[number];
export type LessonKind = 'trial' | 'paid';
/** What happened in a finished lesson: the student attended, or did not show up. */
export const lessonOutcomes = ['completed', 'no_show'] as const;
export const teacherLessonUpdateSchema = z.object({
  videoUrl: z.string().url().max(2000).refine((value) => value.startsWith('https://'), 'Use an HTTPS video link.').nullable().optional(),
  outcome: z.enum(lessonOutcomes).optional(),
  /** Visible to the student. */
  sharedNotes: z.string().trim().max(4000).nullable().optional(),
  /** Teacher only; never returned to students. */
  privateNotes: z.string().trim().max(4000).nullable().optional(),
}).strict();
export const homeworkCreateSchema = z.object({ title: z.string().trim().min(2).max(160), instructions: z.string().trim().min(2).max(2000), dueAt: z.string().refine(isCalendarDate, 'Enter a valid due date.').nullable().optional() }).strict();
export const vocabularyCreateSchema = z.object({ term: z.string().trim().min(1).max(160), definition: z.string().trim().min(1).max(600), example: z.string().trim().max(1000).nullable().optional() }).strict();
export type TeacherLessonUpdateInput = z.input<typeof teacherLessonUpdateSchema>;
export type HomeworkCreateInput = z.input<typeof homeworkCreateSchema>;
export type VocabularyCreateInput = z.input<typeof vocabularyCreateSchema>;
export type LessonHomework = {
  id: string; title: string; instructions: string; dueAt: string | null; completedAt: string | null;
  /** Confirmed before the end of the due date, in the academy's time zone. Null until it is confirmed, or without a due date. */
  onTime: boolean | null;
  /** The due date is over and the homework is not confirmed. */
  overdue: boolean;
  /** Teacher only: who confirmed it. */
  students?: { id: string; name: string; completedAt: string | null; onTime: boolean | null }[];
};
export type LessonVocabulary = { id: string; term: string; definition: string; example: string | null; reviewedAt: string | null };
export type LessonDetailResponse = { id: string; startsAt: string; endsAt: string; status: LessonStatus; kind: LessonKind; /** Student only, for a class session. */ absence?: LessonAbsence | null; /** Student only: no credit left, so no link. */ paymentRequired?: boolean; level: StudentDashboardLesson['level']; goal: string; teacherTimeZone: string; videoUrl: string | null; sharedNotes: string | null; privateNotes?: string | null; className?: string | null; /** When the join button opens (5 minutes before the start). `videoUrl` is null for students before then. */ joinOpensAt: string; /** Teacher only: when the students were told that the lesson started. */ studentsNotifiedAt?: string | null; /** The Meet is created when the teacher starts the lesson (manual mode) and does not exist yet. */ waitsForTeacher?: boolean; classId?: string | null; student?: { id: string; name: string; email: string }; homework: LessonHomework[]; vocabulary: LessonVocabulary[]; canCancel: boolean };
export type StudentLearningResponse = { homework: LessonHomework[]; vocabulary: LessonVocabulary[]; notes: { lessonId: string; startsAt: string; notes: string }[] };

export const notificationTypes = ['google_meet', 'lesson_update', 'general'] as const;
export type NotificationType = (typeof notificationTypes)[number];

export type NotificationItem = {
  id: string;
  lessonId: string | null;
  type: NotificationType;
  title: string;
  message: string;
  linkUrl: string | null;
  readAt: string | null;
  createdAt: string;
};

export type NotificationsResponse = {
  notifications: NotificationItem[];
  unreadCount: number;
  /** Present when the list is paged (search, filters). */
  total?: number;
  page?: number;
  pageSize?: number;
};

export const startMeetSchema = z.object({
  meetUrl: z.string().url().max(2000).refine((value) => value.startsWith('https://'), 'Use an HTTPS link.').optional(),
}).strict();

export type StartMeetInput = z.input<typeof startMeetSchema>;
export type StartMeetResponse = {
  success: boolean;
  meetUrl: string;
  message: string;
  emailSent: boolean;
  notificationId?: string;
  /** False when the students had already been told: the meeting is only reopened. */
  notified: boolean;
  /** When the students were (last) told that the lesson started. */
  notifiedAt: string | null;
  /** Students who were not given the link because they have no credit left. */
  withoutCredit: number;
};

/** Students and the teacher can join a lesson from this many minutes before it starts. */
export const LESSON_JOIN_LEAD_MINUTES = 5;

/** When the "Join lesson" button opens, and whether it is open at `now` (until the lesson ends). */
export function lessonJoinWindow(startsAt: string | Date, endsAt: string | Date, now: number = Date.now()) {
  const opensAt = new Date(new Date(startsAt).getTime() - LESSON_JOIN_LEAD_MINUTES * 60_000);
  const closesAt = new Date(endsAt);
  return { opensAt, closesAt, open: now >= opensAt.getTime() && now < closesAt.getTime(), ended: now >= closesAt.getTime() };
}

export function isLessonDay(startsAt: string, endsAt: string, timeZone: string): boolean {
  try {
    const now = new Date();
    const start = new Date(startsAt);
    const end = new Date(endsAt);
    if (now >= start && now <= end) return true;

    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const todayStr = formatter.format(now);
    const lessonDayStr = formatter.format(start);

    const twoHoursAfterEnd = end.getTime() + 2 * 60 * 60 * 1000;
    return todayStr === lessonDayStr && now.getTime() <= twoHoursAfterEnd;
  } catch {
    return false;
  }
}

export function isLessonFutureDay(startsAt: string, timeZone: string): boolean {
  try {
    const now = new Date();
    const start = new Date(startsAt);
    if (start <= now) return false;

    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const todayStr = formatter.format(now);
    const lessonDayStr = formatter.format(start);

    return lessonDayStr > todayStr;
  } catch {
    return false;
  }
}

// ---------- Student tracks, classes and course plans (ADR 0003) ----------

export const studentTracks = ['support', 'training'] as const;
export const schoolStages = ['primary', 'middle', 'secondary', 'baccalaureate'] as const;
export const classFormats = ['group', 'individual'] as const;
export type StudentTrack = (typeof studentTracks)[number];
export type SchoolStage = (typeof schoolStages)[number];
export type ClassFormat = (typeof classFormats)[number];

/** School support is always a group of up to 10; training is a group of up to 4 or one-to-one. */
export function maxClassCapacity(track: StudentTrack, format: ClassFormat) {
  if (track === 'support') return format === 'group' ? 10 : 0;
  return format === 'group' ? 4 : 1;
}

/** The usual length of a session, proposed by default. The teacher can change it for each weekly time. */
export const sessionMinutes: Record<StudentTrack, number> = { support: 90, training: 60 };

export const studentTrackFields = {
  track: z.enum(studentTracks),
  schoolStage: z.enum(schoolStages).nullable().optional(),
  preferredFormat: z.enum(classFormats).nullable().optional(),
  serviceIds: z.array(z.string().uuid()).max(20).optional(),
};

/** Support students give their school stage; training students choose group or one-to-one, then their services. */
export function refineStudentTrack(value: { track?: StudentTrack; schoolStage?: SchoolStage | null; preferredFormat?: ClassFormat | null; serviceIds?: string[] }, context: z.RefinementCtx) {
  if (value.track === 'support' && !value.schoolStage) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['schoolStage'], message: 'Choose the school stage.' });
  }
  if (value.track === 'training' && !value.preferredFormat) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['preferredFormat'], message: 'Choose group or one-to-one lessons.' });
  }
  if (value.track === 'training' && !value.serviceIds?.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['serviceIds'], message: 'Choose at least one service.' });
  }
}

const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use the HH:MM format.');
const calendarDate = z.string().refine(isCalendarDate, 'Enter a valid date.');
const uuidString = z.string().uuid();

export const classScheduleSlotSchema = z.object({
  weekday: z.number().int().min(0).max(6),
  startTime: timeOfDay,
  /** The usual length of the track (sessionMinutes) when missing. */
  durationMinutes: z.number().int().min(30).max(240).optional(),
}).strict();

const scheduleFields = {
  startsOn: calendarDate,
  endsOn: calendarDate,
  slots: z.array(classScheduleSlotSchema).min(1, 'Add at least one weekly time.').max(14),
};

function refineSchedule(value: { startsOn: string; endsOn: string }, context: z.RefinementCtx) {
  const days = (Date.parse(`${value.endsOn}T00:00:00Z`) - Date.parse(`${value.startsOn}T00:00:00Z`)) / 86_400_000;
  if (days < 0) context.addIssue({ code: z.ZodIssueCode.custom, path: ['endsOn'], message: 'The end date must be after the start date.' });
  if (days > 400) context.addIssue({ code: z.ZodIssueCode.custom, path: ['endsOn'], message: 'A class can last at most 400 days.' });
}

export const classScheduleSchema = z.object(scheduleFields).strict().superRefine(refineSchedule);

export const classCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  track: z.enum(studentTracks),
  format: z.enum(classFormats),
  schoolStage: z.enum(schoolStages).nullable().optional(),
  /** The service taught in an English course class. */
  serviceId: z.string().uuid().nullable().optional(),
  /** The English level of the group; null when every level is welcome. */
  level: z.enum(assessmentLevels).nullable().optional(),
  /** Students can see the group and ask to join it. */
  openToRequests: z.boolean().optional(),
  /** Students added as soon as the class is created. */
  studentIds: z.array(z.string().uuid()).max(10).optional(),
  capacity: z.number().int().min(1).max(10).optional(),
  meetingUrl: z.string().trim().url().max(2000).refine((value) => value.startsWith('https://'), 'Use an https:// meeting link.').nullable().optional(),
  ...scheduleFields,
}).strict().superRefine((value, context) => {
  refineSchedule(value, context);
  const max = maxClassCapacity(value.track, value.format);
  if (!max) context.addIssue({ code: z.ZodIssueCode.custom, path: ['format'], message: 'School support classes are always groups.' });
  if (value.capacity !== undefined && value.capacity > max) context.addIssue({ code: z.ZodIssueCode.custom, path: ['capacity'], message: `This class can have at most ${max} students.` });
  if (value.track === 'support' && !value.schoolStage) context.addIssue({ code: z.ZodIssueCode.custom, path: ['schoolStage'], message: 'Choose the school stage.' });
  if (value.track === 'training' && value.schoolStage) context.addIssue({ code: z.ZodIssueCode.custom, path: ['schoolStage'], message: 'Training classes have no school stage.' });
  if (value.track === 'training' && !value.serviceId) context.addIssue({ code: z.ZodIssueCode.custom, path: ['serviceId'], message: 'Choose the service of this class.' });
  if (value.track === 'support' && value.serviceId) context.addIssue({ code: z.ZodIssueCode.custom, path: ['serviceId'], message: 'School support classes have no service.' });
  if (value.track === 'support' && value.level) context.addIssue({ code: z.ZodIssueCode.custom, path: ['level'], message: 'School support classes use the school level.' });
  if (value.format !== 'group' && value.openToRequests) context.addIssue({ code: z.ZodIssueCode.custom, path: ['openToRequests'], message: 'Only a group can be open to requests.' });
  if (new Set(value.studentIds ?? []).size > (value.capacity ?? max)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['studentIds'], message: 'You selected more students than the class can have.' });
});

export const classEnrolmentSchema = z.object({ level: z.enum(assessmentLevels).nullable(), openToRequests: z.boolean() }).strict();
export type ClassEnrolmentInput = z.infer<typeof classEnrolmentSchema>;
export const classServiceSchema = z.object({ serviceId: z.string().uuid() }).strict();

/** The kind of class to find waiting students for. */
export const classCandidatesQuerySchema = z.discriminatedUnion('track', [
  z.object({ track: z.literal('support'), schoolStage: z.enum(schoolStages) }).strict(),
  z.object({ track: z.literal('training'), format: z.enum(classFormats), serviceId: z.string().uuid() }).strict(),
]);
export type ClassCandidatesQuery = z.infer<typeof classCandidatesQuerySchema>;

export const classMemberAddSchema = z.object({ studentId: uuidString }).strict();
/** The teacher renames a class: same rule as when creating it. */
export const classNameSchema = z.object({ name: z.string().trim().min(2, 'The name needs at least 2 characters.').max(120, 'The name can have 120 characters at most.') }).strict();
export const classMeetingSchema = z.object({ meetingUrl: z.string().trim().url().max(2000).refine((value) => value.startsWith('https://'), 'Use an https:// meeting link.').nullable() }).strict();
export const courseUnitSchema = z.object({
  title: z.string().trim().min(2).max(160),
  body: z.string().max(20000).nullable().optional(),
}).strict();
export const courseUnitOrderSchema = z.object({ unitIds: z.array(uuidString).min(1).max(300) }).strict();

/** A weekly time as the API receives it. */
export type ClassScheduleTime = z.infer<typeof classScheduleSlotSchema>;
export type ClassScheduleSlot = ClassScheduleTime & { durationMinutes: number };
export type ClassScheduleInput = z.input<typeof classScheduleSchema>;
export type ClassCreateInput = z.input<typeof classCreateSchema>;
export type CourseUnitInput = z.input<typeof courseUnitSchema>;

export type ClassSummary = {
  id: string;
  name: string;
  track: StudentTrack;
  format: ClassFormat;
  schoolStage: SchoolStage | null;
  /** Null for school support, and for English course classes created before services existed. */
  service: { id: string; name: string } | null;
  /** The English level of the class; null when every level is welcome. */
  level: (typeof assessmentLevels)[number] | null;
  openToRequests: boolean;
  capacity: number;
  memberCount: number;
  startsOn: string;
  endsOn: string;
  archived: boolean;
  timeZone: string;
  slots: ClassScheduleSlot[];
  /** The class's video meeting link. Only sent to the teacher. */
  meetingUrl: string | null;
  nextSessionAt: string | null;
  sessionsDone: number;
  sessionsTotal: number;
  unitCount: number;
};
export type ClassMember = { id: string; name: string; email: string; joinedAt: string };
export type ClassCandidate = { id: string; name: string; email: string; estimatedLevel: (typeof assessmentLevels)[number] | null; availability: AvailabilitySlot[] };
export type ClassSession = { id: string; startsAt: string; endsAt: string; status: LessonStatus };
export type CourseUnitFile = { id: string; name: string; mimeType: string; sizeBytes: number };
/** A unit as a member sees it: `body` and `files` are only present once it is unlocked. */
export type CourseUnitView = {
  id: string;
  position: number;
  title: string;
  unlocked: boolean;
  /** End of the session that unlocks this unit, when it is scheduled. */
  unlocksAt: string | null;
  body?: string | null;
  files?: CourseUnitFile[];
};
export type TeacherClassesResponse = { classes: ClassSummary[] };
export type TeacherClassDetailResponse = {
  class: ClassSummary;
  members: ClassMember[];
  sessions: ClassSession[];
  units: CourseUnitView[];
};
export type ClassCandidatesResponse = { students: ClassCandidate[] };
/** `classes` lists every class of the student; the other fields describe the requested one. */
export type StudentCourseResponse = { classes: { id: string; name: string }[]; class: ClassSummary | null; units: CourseUnitView[] };
export type ClassScheduleConflict = { startsAt: string; endsAt: string; reason: 'lesson' | 'unavailable' };

/** The teacher's Google account, used to create Google Meet links automatically. */
/** automatic: the platform creates each session's Google Meet 5 minutes before it; manual: only when the teacher clicks "Start lesson". */
export const googleMeetCreationModes = ['automatic', 'manual'] as const;
export type GoogleMeetCreationMode = (typeof googleMeetCreationModes)[number];
export const googleMeetCreationModeSchema = z.object({ creationMode: z.enum(['automatic', 'manual']) }).strict();

export type GoogleConnectionStatus = {
  creationMode: GoogleMeetCreationMode;
  /** The server has Google OAuth credentials. */
  configured: boolean;
  connected: boolean;
  email: string | null;
  connectedAt: string | null;
  /** Last failure when creating a Meet (e.g. access revoked), cleared on the next success. */
  lastError: string | null;
  lastErrorAt: string | null;
};

// ---------- Services and session prices (docs/plans/0003-services-et-paiements.md) ----------

/** Amounts are whole millimes (1 DT = 1000 millimes), so no rounding ever happens. */
const sessionPrice = z.number().int().min(1, 'Enter a price above zero.').max(10_000_000, 'This price is too high.');

export const serviceSchema = z.object({
  name: z.string().trim().min(2, 'Give the service a name.').max(80),
  description: z.string().trim().max(1000),
  /** The price of one session for one student; null when the format is not offered. */
  prices: z.object({ group: sessionPrice.nullable(), individual: sessionPrice.nullable() }).strict()
    .refine((prices) => prices.group !== null || prices.individual !== null, 'Give at least one price: group or one-to-one.'),
}).strict();
export type ServiceInput = z.infer<typeof serviceSchema>;

export const supportPricesSchema = z.object({
  primary: sessionPrice, middle: sessionPrice, secondary: sessionPrice, baccalaureate: sessionPrice,
}).strict();
export type SupportPricesInput = z.infer<typeof supportPricesSchema>;

export type ServiceView = { id: string; name: string; description: string; archived: boolean; prices: Record<ClassFormat, number | null>; waiting: Record<ClassFormat, number> };
/** `waiting` counts the students who want a service (or school level) and have no class for it yet. */
export type ServiceCatalogueResponse = { services: ServiceView[]; supportPrices: Record<SchoolStage, number | null>; supportWaiting: Record<SchoolStage, number> };

/** "32.5" or "32,5" dinars to millimes; undefined when it is not a valid amount from 0.001 to 10000. */
export function parseDinars(value: string): number | undefined {
  const match = /^(\d{1,5})(?:[.,](\d{1,3}))?$/.exec(value.trim());
  if (!match) return undefined;
  const millimes = Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'));
  return millimes > 0 && millimes <= 10_000_000 ? millimes : undefined;
}

export function formatDinars(millimes: number) {
  return `${millimes % 1000 ? (millimes / 1000).toFixed(3) : millimes / 1000} DT`;
}

/** What a student wants to learn. */
export const learningChoiceSchema = z.object(studentTrackFields).strict().superRefine(refineStudentTrack);
export type LearningChoiceInput = z.infer<typeof learningChoiceSchema>;
export type LearningChoiceResponse = { track: StudentTrack | null; schoolStage: SchoolStage | null; preferredFormat: ClassFormat | null; services: { id: string; name: string }[] };
/** What anyone can see without an account: never the prices. */
export type PublicOfferResponse = { services: { id: string; name: string; description: string; formats: ClassFormat[] }[] };
export type LearningOptionsResponse = { services: Omit<ServiceView, 'archived' | 'waiting'>[]; supportPrices: Record<SchoolStage, number | null> };

// ---------- Open groups, requests to join and free times ----------

/** A weekly free time, on the academy's clock like the class timetables. */
export type AvailabilitySlot = { weekday: number; startsAt: string; endsAt: string };
export const availabilitySchema = z.object({
  slots: z.array(z.object({ weekday: z.number().int().min(0).max(6), startsAt: timeOfDay, endsAt: timeOfDay }).strict()).max(14),
}).strict().superRefine((value, context) => {
  const ordered = [...value.slots].sort((a, b) => a.weekday - b.weekday || a.startsAt.localeCompare(b.startsAt));
  if (ordered.some((slot) => slot.startsAt >= slot.endsAt)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['slots'], message: 'Each end time must be after its start time.' });
  if (ordered.some((slot, index) => index > 0 && ordered[index - 1]!.weekday === slot.weekday && ordered[index - 1]!.endsAt > slot.startsAt)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['slots'], message: 'Two times overlap on the same day.' });
  }
});
export const classRequestSchema = z.object({ message: z.string().trim().max(300).nullable().optional().transform((value) => value || null) }).strict();

/** A group as a student sees it before joining: never the other students or the meeting link. */
export type OpenGroup = {
  id: string;
  name: string;
  track: StudentTrack;
  serviceName: string | null;
  level: (typeof assessmentLevels)[number] | null;
  schoolStage: SchoolStage | null;
  slots: ClassScheduleSlot[];
  startsOn: string;
  endsOn: string;
  sessionsLeft: number;
  nextSessionAt: string;
  priceMillimes: number | null;
  capacity: number;
  placesLeft: number;
  request: 'pending' | 'declined' | null;
};
export type OpenGroupsResponse = {
  timeZone: string;
  track: StudentTrack | null;
  preferredFormat: ClassFormat | null;
  estimatedLevel: (typeof assessmentLevels)[number] | null;
  availability: AvailabilitySlot[];
  groups: OpenGroup[];
};
export type ClassRequestView = {
  id: string;
  message: string | null;
  createdAt: string;
  class: { id: string; name: string; serviceName: string | null; level: (typeof assessmentLevels)[number] | null; placesLeft: number };
  student: { id: string; name: string; email: string; estimatedLevel: (typeof assessmentLevels)[number] | null; learningGoal: string | null; availability: AvailabilitySlot[] };
};
/** A student who wants a service (or school support) and has no class for it yet: one entry per service. */
export type WaitingStudent = {
  id: string;
  name: string;
  email: string;
  estimatedLevel: (typeof assessmentLevels)[number] | null;
  availability: AvailabilitySlot[];
  /** Null for school support. */
  service: { id: string; name: string } | null;
  format: ClassFormat;
  schoolStage: SchoolStage | null;
  since: string;
};
export type WaitingStudentsResponse = { students: WaitingStudent[] };
export type ClassRequestsResponse = { requests: ClassRequestView[] };

// ---------- Session credits, absences and attendance ----------

/** Sessions left for a service and format, or for school support at a level. Negative: sessions to pay. */
export type CreditBalance = {
  /** Null for school support. */
  service: { id: string; name: string } | null;
  format: ClassFormat;
  schoolStage: SchoolStage | null;
  balance: number;
  inClass: boolean;
  /** Current price of one session. */
  priceMillimes: number | null;
};
export type CreditBalancesResponse = { balances: CreditBalance[] };
export type TeacherCreditRow = CreditBalance & { student: { id: string; name: string; email: string } };
export type TeacherCreditsResponse = { rows: TeacherCreditRow[] };

export type CreditEntry = {
  id: string;
  /** Positive: added or given back. Negative: used or removed. */
  sessions: number;
  kind: 'manual' | 'session' | 'payment';
  note: string | null;
  createdAt: string;
  serviceName: string | null;
  format: ClassFormat;
  schoolStage: SchoolStage | null;
  className: string | null;
  lessonStartsAt: string | null;
};
export type CreditEntryListResponse = ListPage & { entries: CreditEntry[] };
export const creditEntryListQuerySchema = z.object({ q: listSearch, kind: z.enum(['all', 'added', 'session']).default('all'), ...listPage }).strict();

export const creditAdjustSchema = z.object({
  serviceId: z.string().uuid().nullable().optional(),
  schoolStage: z.enum(schoolStages).nullable().optional(),
  format: z.enum(classFormats),
  sessions: z.number().int().min(-100).max(100).refine((value) => value !== 0, 'Enter at least one session.'),
  note: z.string().trim().max(300).nullable().optional().transform((value) => value || null),
  /** Generated by the form: sending it twice adds the sessions once. */
  requestId: z.string().uuid(),
}).strict().superRefine((value, context) => {
  if (Boolean(value.serviceId) === Boolean(value.schoolStage)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['serviceId'], message: 'Choose a service or a school level.' });
  if (value.schoolStage && value.format !== 'group') context.addIssue({ code: z.ZodIssueCode.custom, path: ['format'], message: 'School support is always in a group.' });
});
export type CreditAdjustInput = z.infer<typeof creditAdjustSchema>;

export const absenceSchema = z.object({ reason: z.string().trim().max(300).nullable().optional().transform((value) => value || null) }).strict();
/** A student's announced absence from a class session. */
export type LessonAbsence = {
  announcedAt: string | null;
  /** Once announced: the session still costs a credit. Before: it is too late for a free absence. */
  counted: boolean;
  /** An absence announced until then is free. */
  freeUntil: string;
  canChange: boolean;
};

/** `charged: null` follows the rule: counted, unless the absence was announced in time. */
export const attendanceSchema = z.object({ attended: z.boolean().nullable(), charged: z.boolean().nullable(), /** Lets a student without credit join this session; left unchanged when absent. */ joinAllowed: z.boolean().optional() }).strict();
export type AttendanceInput = z.infer<typeof attendanceSchema>;
export type AttendanceStudent = {
  id: string;
  name: string;
  attended: boolean | null;
  charged: boolean | null;
  /** The result: this session costs a credit. */
  counted: boolean;
  /** No credit left: cannot join (or could not, once finished), and is not charged. */
  withoutCredit: boolean;
  joinAllowed: boolean;
  absence: { announcedAt: string; late: boolean; reason: string | null } | null;
};
export type AttendanceResponse = { credits: 'counted' | 'no_service' | 'before_credits'; students: AttendanceStudent[] };

// ---------- Payments made by hand ----------

export const paymentMethodKinds = ['cash', 'postal_order', 'bank_transfer', 'd17', 'flouci'] as const;
export type PaymentMethodKind = (typeof paymentMethodKinds)[number];
/** `details` is written by the teacher: where to send the money. */
export type PaymentMethod = { kind: PaymentMethodKind; details: string; enabled: boolean };
export type PaymentMethodsResponse = { methods: PaymentMethod[] };
export const paymentMethodsSchema = z.object({
  methods: z.array(z.object({ kind: z.enum(paymentMethodKinds), details: z.string().trim().max(1000), enabled: z.boolean() }).strict()).min(1).max(paymentMethodKinds.length),
}).strict().superRefine((value, context) => value.methods.forEach((method, index) => {
  if (method.enabled && method.kind !== 'cash' && !method.details) context.addIssue({ code: z.ZodIssueCode.custom, path: ['methods', index, 'details'], message: 'Write where to send the money.' });
}));
export type PaymentMethodsInput = z.infer<typeof paymentMethodsSchema>;

const paymentFields = {
  serviceId: z.string().uuid().nullable().optional(),
  schoolStage: z.enum(schoolStages).nullable().optional(),
  format: z.enum(classFormats),
  sessions: z.number().int().min(1, 'Enter at least one session.').max(100),
  method: z.enum(paymentMethodKinds),
  /** Transaction or order number. */
  reference: z.string().trim().max(120).nullable().optional().transform((value) => value || null),
  // One day of margin for time zones.
  paidOn: calendarDate.refine((value) => new Date(`${value}T00:00:00Z`).getTime() <= Date.now() + 86_400_000, 'The payment date cannot be in the future.'),
  /** Generated by the form: sending it twice creates one payment. */
  requestId: z.string().uuid(),
};
function refinePaymentTarget(value: { serviceId?: string | null; schoolStage?: SchoolStage | null }, context: z.RefinementCtx) {
  if (Boolean(value.serviceId) === Boolean(value.schoolStage)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['serviceId'], message: 'Choose a service or a school level.' });
}
const paymentAmount = z.number().int().min(1).max(10_000_000);
export const paymentDeclareSchema = z.object(paymentFields).strict().superRefine(refinePaymentTarget);
export type PaymentDeclareInput = z.infer<typeof paymentDeclareSchema>;
export const paymentRecordSchema = z.object({ ...paymentFields, amountMillimes: paymentAmount }).strict().superRefine(refinePaymentTarget);
export type PaymentRecordInput = z.infer<typeof paymentRecordSchema>;
/** What was really received: the teacher can correct the declaration. */
export const paymentConfirmSchema = z.object({ sessions: paymentFields.sessions, amountMillimes: paymentAmount }).strict();
export type PaymentConfirmInput = z.infer<typeof paymentConfirmSchema>;
export const paymentReasonSchema = z.object({ reason: z.string().trim().min(2).max(300) }).strict();

export const paymentStatuses = ['pending', 'confirmed', 'declined', 'withdrawn', 'cancelled'] as const;
export type PaymentStatus = (typeof paymentStatuses)[number];
export type PaymentView = {
  id: string;
  student: { id: string; name: string };
  /** Null for school support. */
  serviceName: string | null;
  schoolStage: SchoolStage | null;
  format: ClassFormat;
  sessions: number;
  amountMillimes: number;
  method: PaymentMethodKind;
  reference: string | null;
  paidOn: string;
  declaredBy: 'student' | 'teacher';
  status: PaymentStatus;
  reason: string | null;
  createdAt: string;
  /** Receipt number once confirmed; it stays after a cancellation. */
  receipt: string | null;
  /** The family joined a screenshot or photo. */
  hasProof: boolean;
};
/** Largest proof of payment: a JPEG, PNG or WebP image, or a PDF. */
export const PAYMENT_PROOF_MAX_BYTES = 5 * 1024 * 1024;
export type PaymentDeclareResponse = { id: string };
export const paymentListQuerySchema = z.object({ q: listSearch, status: z.enum(['all', ...paymentStatuses]).default('all'), method: z.enum(['all', ...paymentMethodKinds]).default('all'), ...listPage }).strict();
export type PaymentListResponse = ListPage & { payments: PaymentView[] };
/** `monthMillimes`: confirmed payments dated this month. */
export type TeacherPaymentListResponse = PaymentListResponse & { pending: number; monthMillimes: number };
