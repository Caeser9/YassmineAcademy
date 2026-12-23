'use client';

import { useEffect, useState } from 'react';
import type { ServiceCatalogueResponse, TeacherStudentListResponse } from '@yassmine/shared';
import { apiFetch } from '@/lib/api-fetch';
import { availabilityText } from '../../../components/availability';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useServerList } from '../../../components/list-controls';
import { studentName, useTeacherDashboard } from '../components/teacher-dashboard-provider';
import { focusLabels, levelLabels } from '../../../components/track-fields';
import { lazyText, t } from '@/lib/i18n';

const tracks = lazyText([['all', 'All tracks'], ['support', 'School support'], ['training', 'English course']] as const);
const stages = lazyText([['all', 'All levels'], ['primary', 'Primary'], ['middle', 'Middle school'], ['secondary', 'Secondary'], ['baccalaureate', 'Baccalaureate']] as const);
const assessments = lazyText([['all', 'Any'], ['done', 'Completed'], ['pending', 'Pending']] as const);
const memberships = lazyText([['all', 'Any'], ['in_class', 'In a class'], ['no_class', 'Waiting for a class']] as const);
const trackLabels = lazyText({ support: 'School support', training: 'English course' } as const);
const formatLabels = lazyText({ group: 'Small group', individual: 'One-to-one' } as const);
const stageLabels = lazyText({ primary: 'Primary', middle: 'Middle school', secondary: 'Secondary', baccalaureate: 'Baccalaureate' } as const);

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
    <section className="dashboard-hero"><p className="home-eyebrow">{t('Students')}</p><h1>{t('Every learner.')}</h1><p>{t('Review each learner’s assessment, objective and priorities before planning their next lesson.')}</p></section>
    <section className="dashboard-section" aria-label={t('Students')}>
      <ListToolbar list={list} placeholder={t('Name, email, goal or class')}>
        <FilterSelect label={t('Track')} value={filters.track} options={tracks} onChange={(value) => list.setFilter('track', value)} />
        {filters.track !== 'training' ? <FilterSelect label={t('School level')} value={filters.schoolStage} options={stages} onChange={(value) => list.setFilter('schoolStage', value)} /> : null}
        {filters.track !== 'support' && services.length ? <FilterSelect label={t('Service')} value={filters.serviceId} options={[['all', t('All services')], ...services.map((service) => [service.id, service.archived ? t('{name} (archived)', { name: service.name }) : service.name] as const)]} onChange={(value) => list.setFilter('serviceId', value)} /> : null}
        <FilterSelect label={t('Class')} value={filters.membership} options={memberships} onChange={(value) => list.setFilter('membership', value)} />
        <FilterSelect label={t('Level test')} value={filters.assessment} options={assessments} onChange={(value) => list.setFilter('assessment', value)} />
      </ListToolbar>
      {error ? <p className="class-notice class-notice-error" role="alert">{error}</p> : null}
      <ListSummary list={list} noun="student" />
      {data?.students.length
        ? <div className={`teacher-student-list${list.loading ? ' is-loading' : ''}`}>{data.students.map((student) => <article className="teacher-student-card" key={student.id}>
            <div className="teacher-student-heading">
              <span className="teacher-avatar">{student.avatarPath ? <img src={`${apiBaseUrl}${student.avatarPath}`} alt="" /> : studentName(student).charAt(0).toUpperCase()}</span>
              <div><h2>{studentName(student)}</h2><p>{student.email}</p></div>
              <span className="teacher-level">{student.estimatedLevel ? levelLabels[student.estimatedLevel] : t('Assessment pending')}</span>
            </div>
            <dl>
              <div><dt>{t('Track')}</dt><dd>{student.track ? `${trackLabels[student.track]}${student.schoolStage ? ` · ${stageLabels[student.schoolStage]}` : student.preferredFormat ? ` · ${formatLabels[student.preferredFormat]}` : ''}` : t('Not chosen yet')}</dd></div>
              {student.track === 'training' ? <div><dt>{t('Services')}</dt><dd>{student.services.length ? student.services.map((service) => service.name).join(', ') : t('Not chosen yet')}</dd></div> : null}
              <div><dt>{student.classes.length > 1 ? t('Classes') : t('Class')}</dt><dd>{student.classes.length ? student.classes.map((item, index) => <span key={item.id}>{index ? ', ' : ''}<a href={`/teacher/dashboard/classes/${item.id}`}>{item.name}</a></span>) : t('Waiting for a class')}</dd></div>
              {student.classes.length && waitingServices(student).length ? <div><dt>{t('Still waiting for')}</dt><dd>{waitingServices(student).join(', ')}</dd></div> : null}
              {student.availability.length ? <div><dt>{t('Free times')}</dt><dd>{availabilityText(student.availability)}</dd></div> : null}
              <div><dt>{t('Learning goal')}</dt><dd>{student.learningGoal ?? t('Not provided')}</dd></div>
              <div><dt>{t('Priorities')}</dt><dd>{student.focusAreas.length ? student.focusAreas.map((area) => focusLabels[area]).join(', ') : t('Not provided')}</dd></div>
              <div><dt>{t('Additional needs')}</dt><dd>{student.additionalNeeds || t('None provided')}</dd></div>
              <div><dt>{t('Next lesson')}</dt><dd>{student.nextLessonAt ? new Intl.DateTimeFormat().format(new Date(student.nextLessonAt)) : t('No lesson scheduled')}</dd></div>
            </dl>
            <a className="teacher-profile-link" href={`/teacher/dashboard/students/${student.id}`}>{t('View student profile')}</a>
          </article>)}</div>
        : data && !list.loading ? <ListEmpty list={list} title={t('No students yet')} text={t('Students appear here once they choose school support or an English course.')} /> : null}
      <Pagination list={list} label={t('Student pages')} />
    </section>
  </>;
}
