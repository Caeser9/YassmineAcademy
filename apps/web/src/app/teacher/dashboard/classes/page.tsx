'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { formatDinars, maxClassCapacity, schoolStages, sessionMinutes, type ClassFormat, type ClassSummary, type SchoolStage, type ServiceCatalogueResponse, type StudentTrack, type TeacherClassDetailResponse, type TeacherClassesResponse } from '@yassmine/shared';
import { formatTeacherDate, useTeacherDashboard } from '../components/teacher-dashboard-provider';
import { levelLabels, stageLabels } from '../../../components/track-fields';
import { CandidatePicker } from './candidate-picker';
import { classKind, errorText, slotLabel } from './class-labels';
import { previewSchedule, ScheduleEditor, supportSchedule, type ScheduleValue } from './schedule-editor';
import { ClassRequests } from '../components/class-requests';
import { WaitingStudents } from '../components/waiting-students';
import { Meter } from '../../../components/meter';
import { MeetingPlatformCard } from './meeting-platform-card';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from '../../../components/list-controls';
import { LoadingState } from '../../../components/page-loader';
import { t } from '@/lib/i18n';

type ClassFilters = { state: string; track: string; format: string; schoolStage: string; serviceId: string; seats: string };
const classFilters: ClassFilters = { state: 'active', track: 'all', format: 'all', schoolStage: 'all', serviceId: 'all', seats: 'all' };
const classTests: { [K in keyof ClassFilters]: (item: ClassSummary, value: string) => boolean } = {
  state: (item, value) => (value === 'archived') === item.archived,
  track: (item, value) => item.track === value,
  format: (item, value) => item.format === value,
  schoolStage: (item, value) => item.schoolStage === value,
  serviceId: (item, value) => item.service?.id === value,
  seats: (item, value) => (value === 'open') === (item.memberCount < item.capacity),
};
const classText = (item: ClassSummary) => `${item.name} ${classKind(item)}`;

function today(offsetDays = 0) {
  const date = new Date(Date.now() + offsetDays * 86_400_000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function ClassCard({ item, viewerTimeZone }: { item: ClassSummary; viewerTimeZone: string }) {
  return <li className={`class-card${item.archived ? ' class-card-archived' : ''}`}>
    <div className="class-card-header">
      <span className={`class-chip class-chip-${item.track}`}>{classKind(item)}</span>
      {item.track === 'training' ? <span className="class-chip">{item.level ? levelLabels[item.level] : t('All levels')}</span> : null}
      {item.openToRequests && !item.archived ? <span className="class-chip group-chip-good">{t('Open to requests')}</span> : null}
      {item.archived ? <span className="class-chip">{t('Archived')}</span> : null}
    </div>
    <h3><a href={`/teacher/dashboard/classes/${item.id}`}>{item.name}</a></h3>
    <ul className="class-slot-chips" aria-label={t('Weekly timetable')}>{item.slots.map((slot) => <li key={`${slot.weekday}-${slot.startTime}`}>{slotLabel(slot)}</li>)}</ul>
    <Meter value={item.memberCount} max={item.capacity} label={t('Students')} />
    <Meter value={item.track === 'support' ? item.sessionsDone % 4 : item.sessionsDone} max={item.track === 'support' ? 4 : item.sessionsTotal} label={item.track === 'support' ? t('Sessions completed this month') : t('Sessions done')} />
    <div className="class-card-footer">
      <span>{item.nextSessionAt ? <>{t('Next session')}<strong>{formatTeacherDate(item.nextSessionAt, viewerTimeZone)}</strong></> : item.archived ? t('Class archived') : t('No upcoming session')}</span>
      <span>{t('{unitCount} course unit{v2}', { unitCount: item.unitCount, v2: item.unitCount === 1 ? '' : 's' })}</span>
    </div>
  </li>;
}

export default function TeacherClassesPage() {
  const { apiBaseUrl, viewerTimeZone, dashboard } = useTeacherDashboard();
  const [classes, setClasses] = useState<TeacherClassesResponse['classes'] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [accepted, setAccepted] = useState(0);
  const formSection = useRef<HTMLElement>(null);
  // The form is below the requests: bring it into view when the teacher asks for it.
  const showForm = useRef(false);
  const openForm = () => { showForm.current = true; setFormOpen(true); };
  useEffect(() => { if (formOpen && showForm.current) { showForm.current = false; formSection.current?.scrollIntoView({ block: 'start' }); } }, [formOpen]);
  const [formError, setFormError] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [track, setTrack] = useState<StudentTrack>('support');
  const [format, setFormat] = useState<ClassFormat>('group');
  const [stage, setStage] = useState<SchoolStage>('primary');
  const [capacity, setCapacity] = useState(10);
  const [catalogue, setCatalogue] = useState<ServiceCatalogueResponse | null>(null);
  const [serviceId, setServiceId] = useState('');
  const [level, setLevel] = useState('');
  const [openToRequests, setOpenToRequests] = useState(true);
  const [studentIds, setStudentIds] = useState<string[]>([]);
  const [meetingUrl, setMeetingUrl] = useState('');
  const [schedule, setSchedule] = useState<ScheduleValue>({ startsOn: today(), endsOn: today(90), slots: [{ weekday: 2, startTime: '17:00', durationMinutes: sessionMinutes.support }] });
  /** Times still at the usual length follow the new track; lengths the teacher changed stay. */
  function chooseTrack(next: StudentTrack) {
    setSchedule((current) => ({ ...current, slots: current.slots.map((slot) => slot.durationMinutes === sessionMinutes[track] ? { ...slot, durationMinutes: sessionMinutes[next] } : slot) }));
    setTrack(next);
  }
  const effectiveFormat: ClassFormat = track === 'support' ? 'group' : format;
  const max = maxClassCapacity(track, effectiveFormat);

  const loadClasses = () => {
    void apiFetch(`${apiBaseUrl}/v1/teacher/classes`)
      .then(async (response) => { const payload: unknown = await response.json().catch(() => null); if (!response.ok) throw new Error(errorText(payload, t('Classes could not be loaded.'), viewerTimeZone)); return payload as TeacherClassesResponse; })
      .then((result) => { setClasses(result.classes); if (!result.classes.length) setFormOpen(true); })
      .catch((error: unknown) => setLoadError(error instanceof Error ? error.message : t('Classes could not be loaded.')));
  };
  useEffect(loadClasses, [apiBaseUrl]);
  useEffect(() => { setCapacity(max); }, [max]);
  useEffect(() => {
    void apiFetch(`${apiBaseUrl}/v1/teacher/services`, { credentials: 'include' })
      .then(async (response) => { if (!response.ok) throw new Error(); setCatalogue(await response.json() as ServiceCatalogueResponse); })
      .catch(() => setLoadError(t('The services could not be loaded. Refresh the page before creating an English course class.')));
  }, [apiBaseUrl]);
  // "Create a class" links of the overview fill in the kind of class.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const wanted = params.get('track');
    if (wanted !== 'support' && wanted !== 'training') return;
    chooseTrack(wanted);
    if (params.get('format') === 'group' || params.get('format') === 'individual') setFormat(params.get('format') as ClassFormat);
    if (params.get('service')) setServiceId(params.get('service')!);
    if (schoolStages.includes(params.get('stage') as SchoolStage)) setStage(params.get('stage') as SchoolStage);
    openForm();
  }, []);
  const offered = catalogue?.services.filter((service) => !service.archived && service.prices[effectiveFormat] !== null) ?? [];
  const service = track === 'training' ? offered.find((item) => item.id === serviceId) : undefined;
  const candidateQuery = track === 'support'
    ? new URLSearchParams({ track, schoolStage: stage }).toString()
    : service ? new URLSearchParams({ track, format: effectiveFormat, serviceId: service.id }).toString() : null;
  // Another kind of class has other students.
  useEffect(() => { setStudentIds([]); }, [candidateQuery]);

  async function create(event: FormEvent) {
    event.preventDefault();
    setCreating(true); setFormError('');
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/teacher/classes`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, track, format: effectiveFormat, schoolStage: track === 'support' ? stage : null, serviceId: service?.id ?? null, level: track === 'training' && level !== 'all' ? level : null, openToRequests: effectiveFormat === 'group' && openToRequests, studentIds, capacity: Math.min(capacity, max), meetingUrl: meetingUrl.trim() || null, ...(track === 'support' ? supportSchedule(schedule) : schedule) }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(errorText(payload, t('The class could not be created.'), dashboard.timeZone));
      window.location.assign(`/teacher/dashboard/classes/${(payload as TeacherClassDetailResponse).class.id}`);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : t('The class could not be created.'));
    } finally { setCreating(false); }
  }

  const active = classes?.filter((item) => !item.archived) ?? [];
  const { list, pageItems } = useClientList(classes ?? [], { text: classText, filters: classTests, initialFilters: classFilters, pageSize: 9 });
  const { filters } = list;
  const students = active.reduce((sum, item) => sum + item.memberCount, 0);

  return <>
    <section className="dashboard-hero class-page-hero">
      <div>
        <p className="home-eyebrow">{t('Classes')}</p>
        <h1>{t('Groups and one-to-one courses.')}</h1>
        <p>{t('Each class has a weekly timetable and its own course plan. Course content opens for students one session at a time.')}</p>
      </div>
      {classes && !formOpen ? <button className="register-button" type="button" onClick={openForm}>{t('+ New class')}</button> : null}
    </section>

    <ClassRequests apiBaseUrl={apiBaseUrl} timeZone={viewerTimeZone} showEmpty onAccepted={() => { loadClasses(); setAccepted((count) => count + 1); }} />
    <WaitingStudents apiBaseUrl={apiBaseUrl} reloadKey={accepted} />
    <MeetingPlatformCard />

    {formOpen ? <section ref={formSection} className="dashboard-section class-panel" aria-labelledby="new-class-title">
      <div className="class-panel-heading">
        <div><p className="dashboard-card-label">{t('New class')}</p><h2 id="new-class-title">{t('Create a class')}</h2></div>
        {classes?.length ? <button className="text-button" type="button" onClick={() => setFormOpen(false)}>{t('Close')}</button> : null}
      </div>
      <form className="class-form" onSubmit={(event) => void create(event)}>
        <label>{t('Class name')}<input required minLength={2} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder={t('e.g. Primary group – Tuesday')} /></label>
        <fieldset className="class-choice">
          <legend>{t('Type of class')}</legend>
          <div className="track-options">
            <label className={`track-option${track === 'support' ? ' track-option-selected' : ''}`}>
              <input type="radio" name="class-track" checked={track === 'support'} onChange={() => chooseTrack('support')} />
              <span><strong>{t('School support')}</strong><small>{t('Group of up to 10 pupils at the same school stage.')}</small></span>
            </label>
            <label className={`track-option${track === 'training' ? ' track-option-selected' : ''}`}>
              <input type="radio" name="class-track" checked={track === 'training'} onChange={() => chooseTrack('training')} />
              <span><strong>{t('English course')}</strong><small>{t('Small group of up to 4, or one-to-one.')}</small></span>
            </label>
          </div>
        </fieldset>
        <div className="class-form-row">
          {track === 'support'
            ? <label>{t('School stage')}<select value={stage} onChange={(event) => setStage(event.target.value as SchoolStage)}>{(Object.keys(stageLabels) as SchoolStage[]).map((value) => <option key={value} value={value}>{stageLabels[value]}{catalogue ? t(' ({v0} waiting)', { v0: catalogue.supportWaiting[value] }) : ''}</option>)}</select></label>
            : <label>{t('Format')}<select value={format} onChange={(event) => setFormat(event.target.value as ClassFormat)}><option value="group">{t('Small group')}</option><option value="individual">{t('One-to-one')}</option></select></label>}
          {track === 'training' ? <label>{t('Service')}<select required value={service?.id ?? ''} onChange={(event) => setServiceId(event.target.value)}>
            <option value="">{!catalogue ? t('Loading…') : offered.length ? t('Choose the service…') : t('No service in this format')}</option>
            {offered.map((item) => <option key={item.id} value={item.id}>{t('{name} · {formatDinars} ({v4} waiting)', { name: item.name, formatDinars: formatDinars(item.prices[effectiveFormat]!), v4: item.waiting[effectiveFormat] })}</option>)}
          </select></label> : null}
          {track === 'training' ? <label>{t('English level')}<select required value={level} onChange={(event) => setLevel(event.target.value)}>
            <option value="">{t('Choose the level…')}</option>
            <option value="all">{t('All levels')}</option>
            {Object.entries(levelLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label> : null}
          {max > 1 ? <label>{t('Maximum students')}<input type="number" min={1} max={max} value={capacity} onChange={(event) => setCapacity(Number(event.target.value))} /></label> : <p className="teacher-muted class-form-note">{t('One student only.')}</p>}
        </div>
        {effectiveFormat === 'group' ? <label className="candidate-option"><input type="checkbox" checked={openToRequests} onChange={(event) => setOpenToRequests(event.target.checked)} />
          <span>{t('Open to requests')}<small>{t('Students who want this kind of class see its timetable, level and price, and can ask to join. You accept or decline each request.')}</small></span></label> : null}
        <fieldset className="class-choice">
          <legend>{t('Students')}</legend>
          <CandidatePicker url={`${apiBaseUrl}/v1/teacher/class-candidates`} query={candidateQuery} max={Math.max(1, Math.min(capacity || 1, max))} selected={studentIds} onChange={setStudentIds} />
        </fieldset>
        <label>{t('Fixed meeting link')} <small>{t('Optional. Leave empty to generate a private Jitsi room for every session. Students get the link five minutes before each session.')}</small>
          <input type="url" value={meetingUrl} onChange={(event) => setMeetingUrl(event.target.value)} placeholder="https://meet.yassmineacademy.com/room-name" />
        </label>
        <fieldset className="class-choice">
          <legend>{t('Dates and weekly times')}</legend>
          <ScheduleEditor idPrefix="new-class" track={track} value={schedule} onChange={setSchedule} timeZone={dashboard.timeZone} />
        </fieldset>
        {formError ? <p className="signup-feedback form-error" role="alert">{formError}</p> : null}
        <button className="register-button" type="submit" disabled={creating || !previewSchedule(schedule, dashboard.timeZone, track).count}>{creating ? t('Creating sessions…') : t('Create class and sessions')}</button>
      </form>
    </section> : null}

    <section className="dashboard-section" aria-labelledby="active-classes-title">
      <div className="class-panel-heading">
        <div><p className="dashboard-card-label">{t('Your classes')}</p><h2 id="active-classes-title">{filters.state === 'archived' ? t('Archived classes') : t('Active classes')}</h2></div>
        {active.length ? <p className="teacher-muted">{t('{active} active class{v2} · {students} student{v6}', { active: active.length, v2: active.length > 1 ? 'es' : '', students, v6: students === 1 ? '' : 's' })}</p> : null}
      </div>
      {classes?.length ? <ListToolbar list={list} placeholder={t('Class name')}>
        <FilterSelect label={t('Show')} value={filters.state} options={[['active', t('Active')], ['archived', t('Archived')]]} onChange={(value) => list.setFilter('state', value)} />
        <FilterSelect label={t('Track')} value={filters.track} options={[['all', t('All tracks')], ['support', t('School support')], ['training', t('English training')]]} onChange={(value) => list.setFilter('track', value)} />
        {filters.track !== 'support' ? <FilterSelect label={t('Format')} value={filters.format} options={[['all', t('All formats')], ['group', t('Group')], ['individual', t('One-to-one')]]} onChange={(value) => list.setFilter('format', value)} /> : null}
        {filters.track !== 'support' && catalogue?.services.length ? <FilterSelect label={t('Service')} value={filters.serviceId} options={[['all', t('All services')], ...catalogue.services.map((item) => [item.id, item.name] as const)]} onChange={(value) => list.setFilter('serviceId', value)} /> : null}
        {filters.track !== 'training' ? <FilterSelect label={t('School level')} value={filters.schoolStage} options={[['all', t('All levels')], ['primary', t('Primary')], ['middle', t('Middle school')], ['secondary', t('Secondary')], ['baccalaureate', t('Baccalaureate')]]} onChange={(value) => list.setFilter('schoolStage', value)} /> : null}
        <FilterSelect label={t('Seats')} value={filters.seats} options={[['all', t('Any')], ['open', t('Seats left')], ['full', t('Full')]]} onChange={(value) => list.setFilter('seats', value)} />
      </ListToolbar> : null}
      {classes?.length ? <ListSummary list={list} noun="class" plural="classes" /> : null}
      {!classes ? <LoadingState message={loadError || t('Loading classes…')} />
        : pageItems.length ? <ul className="class-cards">{pageItems.map((item) => <ClassCard key={item.id} item={item} viewerTimeZone={viewerTimeZone} />)}</ul>
        : !classes.length ? <div className="class-empty"><h3>{t('No class yet')}</h3><p>{t('Create your first group or one-to-one course above. Sessions are generated from its weekly timetable.')}</p></div>
        : <ListEmpty list={list} title={filters.state === 'archived' ? t('No archived class') : t('No active class')} text={filters.state === 'archived' ? t('Archived classes appear here.') : t('Create a class above.')} />}
      <Pagination list={list} label={t('Class pages')} />
    </section>
  </>;
}
