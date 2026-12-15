'use client';

import { useEffect, useState } from 'react';
import type { ServiceCatalogueResponse, TeacherStudentListResponse } from '@yassmine/shared';
import { apiFetch } from '@/lib/api-fetch';
import { availabilityText } from '../../../components/availability';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useServerList } from '../../../components/list-controls';
import { studentName, useTeacherDashboard } from '../components/teacher-dashboard-provider';

const tracks = [['all', 'All tracks'], ['support', 'School support'], ['training', 'English course']] as const;
const stages = [['all', 'All levels'], ['primary', 'Primary'], ['middle', 'Middle school'], ['secondary', 'Secondary'], ['baccalaureate', 'Baccalaureate']] as const;
const assessments = [['all', 'Any'], ['done', 'Completed'], ['pending', 'Pending']] as const;
const memberships = [['all', 'Any'], ['in_class', 'In a class'], ['no_class', 'Waiting for a class']] as const;
const trackLabels = { support: 'School support', training: 'English course' } as const;
const formatLabels = { group: 'Small group', individual: 'One-to-one' } as const;
const stageLabels = { primary: 'Primary', middle: 'Middle school', secondary: 'Secondary', baccalaureate: 'Baccalaureate' } as const;

type StudentFilters = { track: string; schoolStage: string; assessment: string; membership: string; serviceId: string };
const initialFilters: StudentFilters = { track: 'all', schoolStage: 'all', assessment: 'all', membership: 'all', serviceId: 'all' };

/** Chosen services the student has no class for yet. */
function waitingServices(student: TeacherStudentListResponse['students'][number]) {
  return student.services.filter((service) => !student.classes.some((item) => item.serviceId === service.id)).map((service) => service.name);
}

export default function TeacherStudentsPage() {
  const { apiBaseUrl } = useTeacherDashboard();
  const [services, setServices] = useState<ServiceCatalogueResponse['services']>([]);
  useEffect(() => {
    // The list works without the service filter, so a failure here only hides it.
    void apiFetch(`${apiBaseUrl}/v1/teacher/services`, { credentials: 'include' })
      .then(async (response) => { if (response.ok) setServices((await response.json() as ServiceCatalogueResponse).services); })
      .catch(() => undefined);
  }, [apiBaseUrl]);
  const { list, data, error } = useServerList<TeacherStudentListResponse, StudentFilters>(`${apiBaseUrl}/v1/teacher/students/search`, initialFilters, 12, {
    // The school level only applies to school support, the service to the English course.
    toParams: (filters) => ({
      ...filters,
      schoolStage: filters.track === 'training' ? 'all' : filters.schoolStage,
      serviceId: filters.track === 'support' || filters.serviceId === 'all' ? undefined : filters.serviceId,
    }),
  });
  const { filters } = list;

  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">Students</p><h1>Every learner.</h1><p>Review each learner’s assessment, objective and priorities before planning their next lesson.</p></section>
    <section className="dashboard-section" aria-label="Students">
      <ListToolbar list={list} placeholder="Name, email, goal or class">
        <FilterSelect label="Track" value={filters.track} options={tracks} onChange={(value) => list.setFilter('track', value)} />
        {filters.track !== 'training' ? <FilterSelect label="School level" value={filters.schoolStage} options={stages} onChange={(value) => list.setFilter('schoolStage', value)} /> : null}
        {filters.track !== 'support' && services.length ? <FilterSelect label="Service" value={filters.serviceId} options={[['all', 'All services'], ...services.map((service) => [service.id, service.archived ? `${service.name} (archived)` : service.name] as const)]} onChange={(value) => list.setFilter('serviceId', value)} /> : null}
        <FilterSelect label="Class" value={filters.membership} options={memberships} onChange={(value) => list.setFilter('membership', value)} />
        <FilterSelect label="Level test" value={filters.assessment} options={assessments} onChange={(value) => list.setFilter('assessment', value)} />
      </ListToolbar>
      {error ? <p className="class-notice class-notice-error" role="alert">{error}</p> : null}
      <ListSummary list={list} noun="student" />
      {data?.students.length
        ? <div className={`teacher-student-list${list.loading ? ' is-loading' : ''}`}>{data.students.map((student) => <article className="teacher-student-card" key={student.id}>
            <div className="teacher-student-heading">
              <span className="teacher-avatar">{student.avatarPath ? <img src={`${apiBaseUrl}${student.avatarPath}`} alt="" /> : studentName(student).charAt(0).toUpperCase()}</span>
              <div><h2>{studentName(student)}</h2><p>{student.email.endsWith('@yassmine.invalid') ? 'Child profile, managed by a parent' : student.email}</p></div>
              <span className="teacher-level">{student.estimatedLevel?.replace('_', '-') ?? 'Assessment pending'}</span>
            </div>
            <dl>
              <div><dt>Track</dt><dd>{student.track ? `${trackLabels[student.track]}${student.schoolStage ? ` · ${stageLabels[student.schoolStage]}` : student.preferredFormat ? ` · ${formatLabels[student.preferredFormat]}` : ''}` : 'Not chosen yet'}</dd></div>
              {student.track === 'training' ? <div><dt>Services</dt><dd>{student.services.length ? student.services.map((service) => service.name).join(', ') : 'Not chosen yet'}</dd></div> : null}
              <div><dt>{student.classes.length > 1 ? 'Classes' : 'Class'}</dt><dd>{student.classes.length ? student.classes.map((item, index) => <span key={item.id}>{index ? ', ' : ''}<a href={`/teacher/dashboard/classes/${item.id}`}>{item.name}</a></span>) : 'Waiting for a class'}</dd></div>
              {student.classes.length && waitingServices(student).length ? <div><dt>Still waiting for</dt><dd>{waitingServices(student).join(', ')}</dd></div> : null}
              {student.availability.length ? <div><dt>Free times</dt><dd>{availabilityText(student.availability)}</dd></div> : null}
              <div><dt>Learning goal</dt><dd>{student.learningGoal ?? 'Not provided'}</dd></div>
              <div><dt>Priorities</dt><dd>{student.focusAreas.length ? student.focusAreas.join(', ') : 'Not provided'}</dd></div>
              <div><dt>Additional needs</dt><dd>{student.additionalNeeds || 'None provided'}</dd></div>
              <div><dt>Next lesson</dt><dd>{student.nextLessonAt ? new Intl.DateTimeFormat().format(new Date(student.nextLessonAt)) : 'No lesson scheduled'}</dd></div>
            </dl>
            <a className="teacher-profile-link" href={`/teacher/dashboard/students/${student.id}`}>View student profile</a>
          </article>)}</div>
        : data && !list.loading ? <ListEmpty list={list} title="No students yet" text="Students appear here once they choose school support or an English course." /> : null}
      <Pagination list={list} label="Student pages" />
    </section>
  </>;
}
