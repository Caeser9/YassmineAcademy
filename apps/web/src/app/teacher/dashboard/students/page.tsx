'use client';

import type { TeacherStudentListResponse } from '@yassmine/shared';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useServerList } from '../../../components/list-controls';
import { studentName, useTeacherDashboard } from '../components/teacher-dashboard-provider';

const tracks = [['all', 'All tracks'], ['support', 'School support'], ['training', 'English training']] as const;
const stages = [['all', 'All levels'], ['primary', 'Primary'], ['middle', 'Middle school'], ['secondary', 'Secondary']] as const;
const assessments = [['all', 'Any'], ['done', 'Completed'], ['pending', 'Pending']] as const;
const memberships = [['all', 'Any'], ['in_class', 'In a class'], ['no_class', 'Waiting for a class']] as const;
const trackLabels = { support: 'School support', training: 'English training' } as const;
const stageLabels = { primary: 'Primary', middle: 'Middle school', secondary: 'Secondary' } as const;

type StudentFilters = { track: string; schoolStage: string; assessment: string; membership: string };
const initialFilters: StudentFilters = { track: 'all', schoolStage: 'all', assessment: 'all', membership: 'all' };

export default function TeacherStudentsPage() {
  const { apiBaseUrl } = useTeacherDashboard();
  const { list, data, error } = useServerList<TeacherStudentListResponse, StudentFilters>(`${apiBaseUrl}/v1/teacher/students/search`, initialFilters, 12, {
    // The school level only applies to school support.
    toParams: (filters) => ({ ...filters, schoolStage: filters.track === 'training' ? 'all' : filters.schoolStage }),
  });
  const { filters } = list;

  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">Students</p><h1>Every learner.</h1><p>Review each learner’s assessment, objective and priorities before planning their next lesson.</p></section>
    <section className="dashboard-section" aria-label="Students">
      <ListToolbar list={list} placeholder="Name, email, goal or class">
        <FilterSelect label="Track" value={filters.track} options={tracks} onChange={(value) => list.setFilter('track', value)} />
        {filters.track !== 'training' ? <FilterSelect label="School level" value={filters.schoolStage} options={stages} onChange={(value) => list.setFilter('schoolStage', value)} /> : null}
        <FilterSelect label="Class" value={filters.membership} options={memberships} onChange={(value) => list.setFilter('membership', value)} />
        <FilterSelect label="Level test" value={filters.assessment} options={assessments} onChange={(value) => list.setFilter('assessment', value)} />
      </ListToolbar>
      {error ? <p className="class-notice class-notice-error" role="alert">{error}</p> : null}
      <ListSummary list={list} noun="student" />
      {data?.students.length
        ? <div className={`teacher-student-list${list.loading ? ' is-loading' : ''}`}>{data.students.map((student) => <article className="teacher-student-card" key={student.id}>
            <div className="teacher-student-heading">
              <span className="teacher-avatar">{student.avatarPath ? <img src={`${apiBaseUrl}${student.avatarPath}`} alt="" /> : studentName(student).charAt(0).toUpperCase()}</span>
              <div><h2>{studentName(student)}</h2><p>{student.email}</p></div>
              <span className="teacher-level">{student.estimatedLevel?.replace('_', '-') ?? 'Assessment pending'}</span>
            </div>
            <dl>
              <div><dt>Track</dt><dd>{student.track ? `${trackLabels[student.track]}${student.schoolStage ? ` · ${stageLabels[student.schoolStage]}` : ''}` : 'Not chosen yet'}</dd></div>
              <div><dt>Class</dt><dd>{student.classId ? <a href={`/teacher/dashboard/classes/${student.classId}`}>{student.className}</a> : 'Waiting for a class'}</dd></div>
              <div><dt>Learning goal</dt><dd>{student.learningGoal ?? 'Not provided'}</dd></div>
              <div><dt>Priorities</dt><dd>{student.focusAreas.length ? student.focusAreas.join(', ') : 'Not provided'}</dd></div>
              <div><dt>Additional needs</dt><dd>{student.additionalNeeds || 'None provided'}</dd></div>
              <div><dt>Next lesson</dt><dd>{student.nextLessonAt ? new Intl.DateTimeFormat().format(new Date(student.nextLessonAt)) : 'No lesson scheduled'}</dd></div>
            </dl>
            <a className="teacher-profile-link" href={`/teacher/dashboard/students/${student.id}`}>View student profile</a>
          </article>)}</div>
        : data && !list.loading ? <ListEmpty list={list} title="No students yet" text="Students appear here once they join one of your classes." /> : null}
      <Pagination list={list} label="Student pages" />
    </section>
  </>;
}
