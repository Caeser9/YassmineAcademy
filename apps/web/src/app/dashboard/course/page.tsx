'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, StudentCourseResponse } from '@yassmine/shared';
import { formatDateTime, useStudentDashboard } from '../components/student-dashboard-provider';
import { formatLabels, stageLabels, trackLabels } from '../../components/track-fields';
import { Meter } from '../../components/meter';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from '../../components/list-controls';
import { LoadingState } from '../../components/page-loader';
import { lazyText, t } from '@/lib/i18n';

const UNITS_PER_PAGE = 10;

const weekdays = lazyText(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);

function fileSize(bytes: number) {
  return bytes >= 1024 * 1024 ? t('{size} MB', { size: (bytes / 1024 / 1024).toFixed(1) }) : t('{size} KB', { size: Math.max(1, Math.round(bytes / 1024)) });
}

/** Renders the unit text with clickable https links, without interpreting any HTML. */
function UnitText({ text }: { text: string }) {
  return <div className="course-unit-text">{text.split('\n').map((line, index) => <p key={index}>{line.split(/(https:\/\/[^\s]+)/g).map((part, position) => part.startsWith('https://')
    ? <a key={position} href={part} target="_blank" rel="noopener noreferrer">{part}</a>
    : part)}</p>)}</div>;
}

export default function StudentCoursePage() {
  const { apiBaseUrl, viewerTimeZone } = useStudentDashboard();
  const [course, setCourse] = useState<StudentCourseResponse | null>(null);
  const [message, setMessage] = useState(t('Loading your course…'));
  const [classId, setClassId] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void apiFetch(`${apiBaseUrl}/v1/course${classId ? `?classId=${classId}` : ''}`)
      .then(async (response) => { const payload: unknown = await response.json().catch(() => null); if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('Your course could not be loaded.')); return payload as StudentCourseResponse; })
      .then((result) => { if (current) setCourse(result); }).catch((error: unknown) => setMessage(error instanceof Error ? error.message : t('Your course could not be loaded.')));
    return () => { current = false; };
  }, [apiBaseUrl, classId]);

  const unitList = useClientList<StudentCourseResponse['units'][number], { state: string }>(course?.units ?? [], {
    text: (unit) => `${unit.position} ${unit.title} ${unit.unlocked ? `${unit.body ?? ''} ${(unit.files ?? []).map((file) => file.name).join(' ')}` : ''}`,
    filters: { state: (unit, value) => (value === 'open') === unit.unlocked },
    initialFilters: { state: 'all' },
    pageSize: UNITS_PER_PAGE,
  });

  if (!course) return <LoadingState message={message} />;
  const info = course.class;
  if (!info) {
    return <><section className="dashboard-hero"><p className="home-eyebrow">{t('My course')}</p><h1>{t('Your class is being prepared.')}</h1><p>{t('Your timetable and course plan will appear here once you are in a class.')} <a href="/dashboard/groups">{t('See the open groups')}</a>.</p></section></>;
  }
  const opened = course.units.filter((unit) => unit.unlocked).length;
  const latest = [...course.units].reverse().find((unit) => unit.unlocked);
  const nextUnit = course.units.find((unit) => !unit.unlocked);
  return <>
    {course.classes.length > 1 ? <nav className="class-tabs" aria-label={t('Your classes')}>
      {course.classes.map((item) => <button key={item.id} type="button" className={item.id === info.id ? 'class-tab-active' : ''} aria-current={item.id === info.id ? 'page' : undefined} onClick={() => { unitList.list.reset(); setClassId(item.id); }}>{item.name}</button>)}
    </nav> : null}
    <section className="dashboard-hero">
      <p className="home-eyebrow">{info.service?.name ?? trackLabels[info.track]} · {info.track === 'support' && info.schoolStage ? stageLabels[info.schoolStage] : formatLabels[info.format]}</p>
      <h1>{info.name}</h1>
      <ul className="class-slot-chips" aria-label={t('Weekly timetable')}>{info.slots.map((slot) => <li key={`${slot.weekday}-${slot.startTime}`}>{t('{v0} {startTime} · {durationMinutes} min', { v0: weekdays[slot.weekday], startTime: slot.startTime, durationMinutes: slot.durationMinutes })}</li>)}</ul>
    </section>

    <div className="class-stats course-stats">
      <div className="class-stat"><Meter value={opened} max={course.units.length} label={t('Units open')} /></div>
      <div className="class-stat"><Meter value={info.track === 'support' ? course.supportProgress?.completed ?? 0 : info.sessionsDone} max={info.track === 'support' ? course.supportProgress?.total ?? 0 : info.sessionsTotal} label={t('Sessions done')} /></div>
      <div className="class-stat class-stat-next"><span>{t('Next session')}</span><strong>{info.nextSessionAt ? formatDateTime(info.nextSessionAt, viewerTimeZone) : '—'}</strong>{nextUnit ? <small>{t('Opens unit {position} after it', { position: nextUnit.position })}</small> : null}</div>
    </div>

    {latest ? <a className="course-latest" href={`#unit-${latest.position}`} onClick={() => { unitList.list.reset(); unitList.list.setPage(Math.ceil(latest.position / UNITS_PER_PAGE)); }}><span>{t('Latest unit')}</span><strong>{latest.position}. {latest.title}</strong></a> : null}

    <section className="dashboard-section">
      <p className="dashboard-card-label">{t('Course plan')}</p>
      <h2>{t('Your units')}</h2>
      <p className="teacher-muted">{t('Times are shown in your time zone ({viewerTimeZone}). A new unit opens after each session.', { viewerTimeZone })}</p>
      {course.units.length > 3 ? <ListToolbar list={unitList.list} placeholder={t('Title, content or file name')}>
        <FilterSelect label={t('Show')} value={unitList.list.filters.state} options={[['all', t('All units')], ['open', t('Open now')], ['locked', t('Locked')]]} onChange={(value) => unitList.list.setFilter('state', value)} />
      </ListToolbar> : null}
      {course.units.length > 3 ? <ListSummary list={unitList.list} noun="unit" /> : null}
      {course.units.length && !unitList.pageItems.length ? <ListEmpty list={unitList.list} title={t('No unit')} text="" /> : null}
      {unitList.pageItems.length ? <ol className="course-unit-list">{unitList.pageItems.map((unit) => <li key={unit.id} id={`unit-${unit.position}`} className={`course-unit${unit.unlocked ? '' : ' course-unit-is-locked'}`}>
        <div className="course-unit-heading">
          <span className="course-unit-number">{unit.position}</span>
          <div>
            <strong>{unit.title}</strong>
            <span className={unit.unlocked ? 'course-unit-open' : 'course-unit-locked'}>{unit.unlocked ? t('Open now') : unit.unlocksAt ? t('Locked · opens after your session of {formatDateTime}', { formatDateTime: formatDateTime(unit.unlocksAt, viewerTimeZone) }) : t('Locked · opens after a future session')}</span>
          </div>
        </div>
        {unit.unlocked ? <div className="course-unit-body">
          {unit.body ? <UnitText text={unit.body} /> : null}
          {unit.files?.length ? <ul className="course-file-list">{unit.files.map((file) => <li key={file.id}><a href={`${apiBaseUrl}/v1/course/files/${file.id}`}>{file.name}</a><span>{fileSize(file.sizeBytes)}</span></li>)}</ul> : null}
          {!unit.body && !unit.files?.length ? <p className="teacher-muted">{t('Your teacher has not added material to this unit yet.')}</p> : null}
        </div> : null}
      </li>)}</ol> : course.units.length ? null : <p className="teacher-muted">{t('Your teacher has not published the course plan yet.')}</p>}
      <Pagination list={unitList.list} label={t('Course unit pages')} />
    </section>
  </>;
}
