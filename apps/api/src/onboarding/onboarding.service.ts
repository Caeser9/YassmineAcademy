import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { LevelAssessmentInput, LevelAssessmentResponse, LevelTestQuestion, OnboardingProfileInput, OnboardingStatusResponse } from '@yassmine/shared';
import { Database } from '../db/database';
import { LearningService } from '../services/learning.service';

type StudentAccount = { id: string; email: string; role: 'student' | 'teacher' | 'admin' };

const questions: Array<LevelTestQuestion & { correctAnswer: number }> = [
  { id: 'q1', prompt: 'Choose the correct sentence.', choices: ['She go to work every day.', 'She goes to work every day.', 'She going to work every day.', 'She gone to work every day.'], correctAnswer: 1 },
  { id: 'q2', prompt: 'Complete the sentence: “I ___ English for two years.”', choices: ['study', 'have studied', 'am study', 'was study'], correctAnswer: 1 },
  { id: 'q3', prompt: 'Choose the best reply: “Could you help me, please?”', choices: ['Yes, I could yesterday.', 'Yes, of course.', 'Yes, I help.', 'Yes, I am.'], correctAnswer: 1 },
  { id: 'q4', prompt: 'Complete the sentence: “If I ___ more time, I would travel.”', choices: ['have', 'had', 'will have', 'am having'], correctAnswer: 1 },
  { id: 'q5', prompt: 'Choose the correct word: “The meeting was ___ because the manager was ill.”', choices: ['put off', 'put on', 'put up', 'put out'], correctAnswer: 0 },
  { id: 'q6', prompt: 'Complete the sentence: “By next June, I ___ my course.”', choices: ['finish', 'will finish', 'will have finished', 'finished'], correctAnswer: 2 },
  { id: 'q7', prompt: 'Choose the most natural sentence.', choices: ['I am interested to learn more.', 'I am interested in learning more.', 'I am interesting in learn more.', 'I interested learning more.'], correctAnswer: 1 },
  { id: 'q8', prompt: 'Complete the sentence: “The report ___ before Friday.”', choices: ['must complete', 'must be completed', 'must be completing', 'must to complete'], correctAnswer: 1 },
  { id: 'q9', prompt: 'Choose the correct sentence.', choices: ['Despite it was late, we continued.', 'Despite of the late hour, we continued.', 'Although it was late, we continued.', 'Although of it was late, we continued.'], correctAnswer: 2 },
  { id: 'q10', prompt: 'Complete the sentence: “I wish I ___ more confidently in meetings.”', choices: ['speak', 'spoke', 'will speak', 'have spoken'], correctAnswer: 1 },
];

function levelForScore(score: number): LevelAssessmentResponse['estimatedLevel'] {
  if (score <= 2) return 'beginner';
  if (score <= 4) return 'elementary';
  if (score <= 6) return 'intermediate';
  if (score <= 8) return 'upper_intermediate';
  return 'advanced';
}

@Injectable()
export class OnboardingService {
  constructor(@Inject(Database) private readonly db: Database, @Inject(LearningService) private readonly learning: LearningService) {}

  async status(account: StudentAccount): Promise<OnboardingStatusResponse> {
    if (account.role !== 'student') return { profileCompleted: true, assessmentCompleted: true, nextPath: '/teacher/dashboard' };
    const result = await this.db.pool.query<{ profile_completed: boolean; needs_service: boolean; needs_assessment: boolean; assessment_completed: boolean }>(
      // Students created before tracks existed go back to the profile step to choose one.
      `SELECT users.onboarding_profile_completed_at IS NOT NULL AND users.track IS NOT NULL AS profile_completed,
              users.track = 'training' AND NOT EXISTS (SELECT 1 FROM student_services WHERE student_id = users.id) AS needs_service,
              users.track = 'training' AS needs_assessment,
              EXISTS (SELECT 1 FROM level_assessments WHERE user_id = users.id) AS assessment_completed
       FROM users WHERE users.id = $1`,
      [account.id],
    );
    const progress = result.rows[0] ?? { profile_completed: false, needs_service: false, needs_assessment: false, assessment_completed: false };
    return {
      profileCompleted: progress.profile_completed,
      assessmentCompleted: progress.assessment_completed,
      nextPath: !progress.profile_completed ? '/onboarding/profile' : progress.needs_service ? '/onboarding/course' : progress.needs_assessment && !progress.assessment_completed ? '/onboarding/level-test' : '/dashboard',
    };
  }

  async saveProfile(account: StudentAccount, input: OnboardingProfileInput) {
    const displayName = `${input.firstName} ${input.lastName}`;
    const { track, schoolStage, preferredFormat, serviceIds } = input;
    const added = await this.db.transaction(async (client) => {
      const wanted = await this.learning.save(client, account.id, { track, schoolStage, preferredFormat, serviceIds });
      await client.query(
        `UPDATE users SET first_name = $2, last_name = $3, display_name = $4, time_zone = $5, locale = $6,
         learning_goal = $7, onboarding_profile_completed_at = now() WHERE id = $1`,
        [account.id, input.firstName, input.lastName, displayName, input.timeZone, input.locale, input.learningGoal],
      );
      return wanted;
    });
    await this.learning.tellTeacher(account.id, added);
    return this.status(account);
  }

  levelTest() {
    return { questions: questions.map(({ correctAnswer: _correctAnswer, ...question }) => question) };
  }

  async submitAssessment(account: StudentAccount, input: LevelAssessmentInput): Promise<LevelAssessmentResponse> {
    const byId = new Map(input.answers.map((answer) => [answer.questionId, answer.answer]));
    const score = questions.reduce((total, question) => total + Number(byId.get(question.id) === question.correctAnswer), 0);
    const estimatedLevel = levelForScore(score);
    try {
      await this.db.pool.query(
        `INSERT INTO level_assessments (user_id, score, estimated_level, answers, focus_areas, additional_needs)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6)
         ON CONFLICT (user_id) DO UPDATE SET score = EXCLUDED.score, estimated_level = EXCLUDED.estimated_level,
         answers = EXCLUDED.answers, focus_areas = EXCLUDED.focus_areas, additional_needs = EXCLUDED.additional_needs, completed_at = now()`,
        [account.id, score, estimatedLevel, JSON.stringify(input.answers), input.focusAreas, input.additionalNeeds],
      );
    } catch (error) {
      throw new BadRequestException({ error: { code: 'ASSESSMENT_NOT_SAVED', message: 'Your level test could not be saved. Please try again.' } });
    }
    return { estimatedLevel, score, message: 'Your initial English level has been recorded.' };
  }
}
