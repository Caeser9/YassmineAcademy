'use client';

import { apiFetch } from '@/lib/api-fetch';

import { use, useEffect, useState, type FormEvent } from 'react';
import type { ClassCandidatesResponse, ClassSession, CourseUnitView, GoogleConnectionStatus, ServiceCatalogueResponse, TeacherClassDetailResponse } from '@yassmine/shared';
import { formatTeacherDate, useTeacherDashboard } from '../../components/teacher-dashboard-provider';
import { availabilityText } from '../../../../components/availability';
import { formatLabels, levelLabels, stageLabels } from '../../../../components/track-fields';
import { classKind, errorText, slotLabel } from '../class-labels';
import { candidateDetail } from '../candidate-picker';
import { Meter } from '../../../../components/meter';
import { previewSchedule, ScheduleEditor, type ScheduleValue } from '../schedule-editor';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from '../../../../components/list-controls';
import { LoadingState } from '../../../../components/page-loader';
import { lazyText, t } from '@/lib/i18n';

type SessionFilters = { when: string; status: string };
type UnitFilters = { state: string };

type Tab = 'course' | 'students' | 'sessions' | 'settings';
const tabs: [Tab, string][] = lazyText([['course', 'Course plan'], ['students', 'Students'], ['sessions', 'Sessions'], ['settings', 'Settings']]);
const statusLabels: Record<ClassSession['status'], string> = lazyText({ scheduled: 'Scheduled', cancelled: 'Cancelled', completed: 'Done', no_show: 'Absent' });

function fileSize(bytes: number) {
  return bytes >= 1024 * 1024 ? t('{size} MB', { size: (bytes / 1024 / 1024).toFixed(1) }) : t('{size} KB', { size: Math.max(1, Math.round(bytes / 1024)) });
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || '?';
}

function UnitEditor({ unit, total, busy, canMove = true, onSave, onDelete, onMove, onUpload, onDeleteFile, apiBaseUrl, viewerTimeZone }: {
  unit: CourseUnitView; total: number; busy: boolean; canMove?: boolean; apiBaseUrl: string; viewerTimeZone: string;
  onSave: (title: string, body: string) => Promise<boolean>; onDelete: () => void; onMove: (direction: -1 | 1) => void;
  onUpload: (file: File) => void; onDeleteFile: (fileId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(unit.title);
  const [body, setBody] = useState(unit.body ?? '');
  useEffect(() => { setTitle(unit.title); setBody(unit.body ?? ''); }, [unit.title, unit.body]);
  const empty = !unit.body && !unit.files?.length;
  const dirty = title !== unit.title || body !== (unit.body ?? '');
  const state = unit.unlocked ? t('Open to students')
    : unit.unlocksAt ? t('Locked · opens after the session of {formatTeacherDate}', { formatTeacherDate: formatTeacherDate(unit.unlocksAt, viewerTimeZone) })
    : t('Locked · no session scheduled for it yet');
  return <li className={`course-unit${unit.unlocked ? '' : ' course-unit-is-locked'}${open ? ' course-unit-is-open' : ''}`}>
    <div className="course-unit-heading">
      <span className="course-unit-number">{unit.position}</span>
      <button className="course-unit-title" type="button" onClick={() => setOpen((current) => !current)} aria-expanded={open}>
        <strong>{unit.title}</strong>
        <span className={unit.unlocked ? 'course-unit-open' : 'course-unit-locked'}>{state}</span>
        <span className="course-unit-meta">
          {unit.files?.length ? t('{files} file{v1}', { files: unit.files.length, v1: unit.files.length === 1 ? '' : 's' }) : null}
          {empty ? <em className="course-unit-empty">{t('No content yet')}</em> : null}
        </span>
      </button>
      <div className="course-unit-actions">
        <button className="icon-button" type="button" disabled={busy || !canMove || unit.position === 1} onClick={() => onMove(-1)} aria-label={t('Move “{title}” up', { title: unit.title })} title={t('Move up')}>↑</button>
        <button className="icon-button" type="button" disabled={busy || !canMove || unit.position === total} onClick={() => onMove(1)} aria-label={t('Move “{title}” down', { title: unit.title })} title={t('Move down')}>↓</button>
      </div>
    </div>
    {open ? <div className="course-unit-body">
      <label>{t('Title')}<input required minLength={2} maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <label>{t('Content')} <small>{t('Text, instructions and https:// links, shown to students when the unit opens.')}</small>
        <textarea rows={8} maxLength={20000} value={body} onChange={(event) => setBody(event.target.value)} />
      </label>
      <div className="course-files">
        <p className="dashboard-card-label">{t('Files')}</p>
        {unit.files?.length ? <ul className="course-file-list">{unit.files.map((file) => <li key={file.id}>
          <a href={`${apiBaseUrl}/v1/course/files/${file.id}`}>{file.name}</a><span>{fileSize(file.sizeBytes)}</span>
          <button className="link-button danger" type="button" disabled={busy} onClick={() => { if (window.confirm(t('Delete {name}?', { name: file.name }))) onDeleteFile(file.id); }}>{t('Remove')}</button>
        </li>)}</ul> : null}
        <label className="course-file-drop">
          <span><strong>{t('+ Add a file')}</strong><small>{t('PDF, image, Word, PowerPoint, Excel, MP3 or text · 20 MB max')}</small></span>
          <input className="visually-hidden" type="file" disabled={busy} accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.ppt,.pptx,.xlsx,.mp3,.m4a,.txt"
            onChange={(event) => { const file = event.target.files?.[0]; if (file) onUpload(file); event.target.value = ''; }} />
        </label>
      </div>
      <div className="course-unit-buttons">
        <button className="register-button compact" type="button" disabled={busy || title.trim().length < 2 || !dirty} onClick={() => void onSave(title, body)}>{t('Save changes')}</button>
        <button className="text-button" type="button" onClick={() => setOpen(false)}>{t('Close')}</button>
        <button className="link-button danger" type="button" disabled={busy} onClick={() => { if (window.confirm(t('Delete “{title}” and its files?', { title: unit.title }))) onDelete(); }}>{t('Delete unit')}</button>
      </div>
    </div> : null}
  </li>;
}

export default function TeacherClassPage({ params }: { params: Promise<{ classId: string }> }) {
  const { classId } = use(params);
  const { apiBaseUrl, viewerTimeZone, dashboard } = useTeacherDashboard();
  const [detail, setDetail] = useState<TeacherClassDetailResponse | null>(null);
  const [candidates, setCandidates] = useState<ClassCandidatesResponse['students'] | null>(null);
  const [selected, setSelected] = useState('');
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [unitTitle, setUnitTitle] = useState('');
  const [unitBody, setUnitBody] = useState('');
  const [schedule, setSchedule] = useState<ScheduleValue | null>(null);
  const [meetingDraft, setMeetingDraft] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [google, setGoogle] = useState<GoogleConnectionStatus | null>(null);
  useEffect(() => { void apiFetch(`${apiBaseUrl}/v1/teacher/google`).then(async (r) => r.ok ? setGoogle(await r.json() as GoogleConnectionStatus) : undefined).catch(() => undefined); }, [apiBaseUrl]);
  const [services, setServices] = useState<ServiceCatalogueResponse['services']>([]);
  const [serviceDraft, setServiceDraft] = useState('');
  const [enrolment, setEnrolment] = useState<{ level: string; openToRequests: boolean } | null>(null);
  useEffect(() => { void apiFetch(`${apiBaseUrl}/v1/teacher/services`).then(async (r) => r.ok ? setServices((await r.json() as ServiceCatalogueResponse).services) : undefined).catch(() => undefined); }, [apiBaseUrl]);
  const [tab, setTab] = useState<Tab>('course');
  const base = `${apiBaseUrl}/v1/teacher`;

  useEffect(() => {
    const fromHash = window.location.hash.slice(1) as Tab;
    if (tabs.some(([value]) => value === fromHash)) setTab(fromHash);
  }, []);
  function selectTab(next: Tab) { setTab(next); setNotice(null); window.history.replaceState(null, '', `#${next}`); }

  async function request(url: string, init: RequestInit, success: string) {
    setBusy(true); setNotice(null);
    try {
      const response = await apiFetch(url, init);
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(errorText(payload, t('The change could not be saved.'), dashboard.timeZone));
      setDetail(payload as TeacherClassDetailResponse);
      setNotice({ kind: 'success', text: success });
      return true;
    } catch (error) {
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : t('The change could not be saved.') });
      return false;
    } finally { setBusy(false); }
  }
  const json = (method: string, body?: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

  const loadCandidates = () => void apiFetch(`${base}/classes/${classId}/candidates`).then(async (response) => response.ok ? (await response.json() as ClassCandidatesResponse).students : []).then(setCandidates).catch(() => setCandidates([]));
  useEffect(() => {
    void apiFetch(`${base}/classes/${classId}`)
      .then(async (response) => { const payload: unknown = await response.json().catch(() => null); if (!response.ok) throw new Error(errorText(payload, t('This class could not be loaded.'), viewerTimeZone)); return payload as TeacherClassDetailResponse; })
      .then(setDetail).catch((error: unknown) => setNotice({ kind: 'error', text: error instanceof Error ? error.message : t('This class could not be loaded.') }));
    loadCandidates();
  }, [base, classId]);

  // Lists of the tabs (searched and paged in the browser: a class has at most a few hundred sessions).
  const sessionsNow = Date.now();
  const sortedSessions = [
    ...(detail?.sessions ?? []).filter((session) => new Date(session.endsAt).getTime() > sessionsNow),
    ...(detail?.sessions ?? []).filter((session) => new Date(session.endsAt).getTime() <= sessionsNow).reverse(),
  ];
  const sessions = useClientList<ClassSession, SessionFilters>(sortedSessions, {
    text: (session) => `${formatTeacherDate(session.startsAt, viewerTimeZone)} ${statusLabels[session.status]}`,
    filters: {
      when: (session, value) => (value === 'upcoming') === (new Date(session.endsAt).getTime() > sessionsNow),
      status: (session, value) => session.status === value,
    },
    initialFilters: { when: 'upcoming', status: 'all' },
    pageSize: 10,
  });
  const unitList = useClientList<CourseUnitView, UnitFilters>(detail?.units ?? [], {
    text: (unit) => `${unit.position} ${unit.title} ${unit.body ?? ''} ${(unit.files ?? []).map((file) => file.name).join(' ')}`,
    filters: { state: (unit, value) => (value === 'open') === unit.unlocked },
    initialFilters: { state: 'all' },
    pageSize: 10,
  });
  const candidateList = useClientList<ClassCandidatesResponse['students'][number], Record<string, string>>(candidates ?? [], {
    text: (student) => `${student.name} ${student.email ?? ''} ${candidateDetail(student)}`,
    pageSize: 50,
  });

  if (!detail) return <LoadingState message={notice?.text ?? t('Loading class…')} />;
  const info = detail.class;
  const units = detail.units;
  const opened = units.filter((unit) => unit.unlocked).length;
  const now = Date.now();
  // The n-th non-cancelled session opens unit n.
  const unlocks = new Map<string, number>();
  detail.sessions.filter((session) => session.status !== 'cancelled').forEach((session, index) => { if (index < units.length) unlocks.set(session.id, index + 1); });
  const upcoming = detail.sessions.filter((session) => new Date(session.endsAt).getTime() > now);
  const past = detail.sessions.filter((session) => new Date(session.endsAt).getTime() <= now).reverse();
  const full = info.memberCount >= info.capacity;

  const offered = services.filter((service) => !service.archived && service.id !== info.service?.id && service.prices[info.format] !== null);
  const enrolmentValue = enrolment ?? { level: info.level ?? 'all', openToRequests: info.openToRequests };
  async function saveEnrolment(event: FormEvent) {
    event.preventDefault();
    const body = { level: enrolmentValue.level === 'all' ? null : enrolmentValue.level, openToRequests: enrolmentValue.openToRequests };
    if (await request(`${base}/classes/${classId}/enrolment`, json('PUT', body), t('Level and requests saved.'))) setEnrolment(null);
  }
  async function saveService(event: FormEvent) {
    event.preventDefault();
    const next = offered.find((service) => service.id === serviceDraft);
    if (!next) return;
    const count = t('{memberCount} student{v1}', { memberCount: info.memberCount, v1: info.memberCount > 1 ? 's' : '' });
    if (info.service && info.memberCount && !window.confirm(t('Change the service from {name} to {name_}? The {count} will stay in the class.', { name: info.service.name, name_: next.name, count }))) return;
    if (await request(`${base}/classes/${classId}/service`, json('PUT', { serviceId: serviceDraft }), t('Service saved. Only students who want it are now listed.'))) { setServiceDraft(''); loadCandidates(); }
  }
  async function addMember(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    if (await request(`${base}/classes/${classId}/members`, json('POST', { studentId: selected }), t('Student added to the class.'))) { setSelected(''); loadCandidates(); }
  }
  async function removeMember(studentId: string, name: string) {
    if (!window.confirm(t('Remove {name} from this class? Their past lessons stay in their history.', { name }))) return;
    if (await request(`${base}/classes/${classId}/members/${studentId}`, { method: 'DELETE' }, t('{name} removed from the class.', { name }))) loadCandidates();
  }
  async function addUnit(event: FormEvent) {
    event.preventDefault();
    if (await request(`${base}/classes/${classId}/units`, json('POST', { title: unitTitle, body: unitBody || null }), t('Unit {v0} added. Open it to attach files.', { v0: units.length + 1 }))) { setUnitTitle(''); setUnitBody(''); }
  }
  function move(unit: CourseUnitView, direction: -1 | 1) {
    const order = units.map((item) => item.id);
    const index = order.indexOf(unit.id);
    [order[index], order[index + direction]] = [order[index + direction]!, order[index]!];
    void request(`${base}/classes/${classId}/units/order`, json('PUT', { unitIds: order }), t('Order updated.'));
  }
  function upload(unitId: string, file: File) {
    if (file.size > 20 * 1024 * 1024) { setNotice({ kind: 'error', text: t('Files must be 20 MB or less.') }); return; }
    const form = new FormData(); form.append('file', file);
    void request(`${base}/units/${unitId}/files`, { method: 'POST', body: form }, t('{name} uploaded.', { name: file.name }));
  }
  async function saveSchedule(event: FormEvent) {
    event.preventDefault();
    if (!schedule) return;
    if (!window.confirm(t('Future sessions will be replaced by the new timetable. Past sessions are kept. Continue?'))) return;
    if (await request(`${base}/classes/${classId}/schedule`, json('PUT', schedule), t('Timetable updated and future sessions regenerated.'))) setSchedule(null);
  }
  async function saveName(event: FormEvent) {
    event.preventDefault();
    if (nameDraft === null) return;
    if (await request(`${base}/classes/${classId}/name`, json('PUT', { name: nameDraft.trim() }), t('Class name saved.'))) setNameDraft(null);
  }
  async function saveMeeting(event: FormEvent) {
    event.preventDefault();
    if (await request(`${base}/classes/${classId}/meeting`, json('PUT', { meetingUrl: meetingDraft?.trim() || null }), t('Meeting link saved. Students get it 5 minutes before each session.'))) setMeetingDraft(null);
  }
  async function archive() {
    if (!window.confirm(t('Archive this class? Future sessions are cancelled and students leave the class. History is kept.'))) return;
    await request(`${base}/classes/${classId}/archive`, { method: 'POST' }, t('Class archived.'));
  }

  const sessionRow = (session: ClassSession) => <li key={session.id} className={`session-row session-row-${session.status}`}>
    <div>
      <strong>{formatTeacherDate(session.startsAt, viewerTimeZone)}</strong>
      <span>
        <span className={`lesson-status lesson-status-${session.status}`}>{statusLabels[session.status]}</span>
        {unlocks.has(session.id) ? <span className="session-unlocks">{t('Opens unit {unit} · {title}', { unit: unlocks.get(session.id), title: units[unlocks.get(session.id)! - 1]?.title })}</span> : null}
      </span>
    </div>
    <a className="teacher-profile-link" href={`/teacher/dashboard/lessons/${session.id}`}>{t('Open')}</a>
  </li>;

  return <>
    <a className="teacher-back-link" href="/teacher/dashboard/classes">{t('← All classes')}</a>
    <section className="dashboard-hero class-detail-hero">
      <p className="home-eyebrow">{classKind(info)}{info.archived ? t(' · Archived') : ''}</p>
      <h1>{info.name}</h1>
      <ul className="class-slot-chips" aria-label={t('Weekly timetable')}>{info.slots.map((slot) => <li key={`${slot.weekday}-${slot.startTime}`}>{slotLabel(slot)}</li>)}</ul>
    </section>

    <div className="class-stats">
      <div className="class-stat"><Meter value={info.memberCount} max={info.capacity} label={t('Students')} /></div>
      <div className="class-stat"><Meter value={info.sessionsDone} max={info.sessionsTotal} label={t('Sessions done')} /></div>
      <div className="class-stat"><Meter value={opened} max={units.length} label={t('Units open')} /></div>
      <div className="class-stat class-stat-next"><span>{t('Next session')}</span><strong>{info.nextSessionAt ? formatTeacherDate(info.nextSessionAt, viewerTimeZone) : '—'}</strong>
        {upcoming[0] && upcoming[0].status === 'scheduled' ? <a href={`/teacher/dashboard/lessons/${upcoming[0].id}`}>{t('Open session')}</a> : null}</div>
    </div>

    {info.track === 'training' && !info.service && !info.archived ? <p className="class-notice class-notice-warning">{t('This class has no service yet, so you cannot add students.')} <button className="link-button" type="button" onClick={() => selectTab('settings')}>{t('Choose its service')}</button></p> : null}
    {!info.archived && !info.meetingUrl && google && !google.connected ? <p className="class-notice class-notice-warning">{t('No meeting link: students cannot join yet.')} <a href="/teacher/dashboard/classes">{t('Connect your Google account')}</a> {t('to create a Google Meet automatically for each session, or')} <button className="link-button" type="button" onClick={() => selectTab('settings')}>{t('add a fixed link')}</button>.</p> : null}

    <nav className="class-tabs" aria-label={t('Class sections')}>
      {tabs.map(([value, label]) => <button key={value} type="button" className={tab === value ? 'class-tab-active' : ''} aria-current={tab === value ? 'page' : undefined} onClick={() => selectTab(value)}>
        {label}{value === 'students' ? ` (${info.memberCount})` : value === 'course' ? ` (${units.length})` : ''}
      </button>)}
    </nav>

    {notice ? <p className={`class-notice class-notice-${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.text}</p> : null}

    {tab === 'course' ? <section className="dashboard-section class-tab-panel" aria-label={t('Course plan')}>
      <p className="teacher-muted">{t('Students see every title from the start. Unit 1 opens after the first session, unit 2 after the second, and so on. Click a unit to edit it and attach files.')}</p>
      {units.length > 1 ? <ListToolbar list={unitList.list} placeholder={t('Title, content or file name')}>
        <FilterSelect label={t('State')} value={unitList.list.filters.state} options={[['all', t('All units')], ['open', t('Open to students')], ['locked', t('Locked')]]} onChange={(value) => unitList.list.setFilter('state', value)} />
      </ListToolbar> : null}
      {units.length > 1 ? <ListSummary list={unitList.list} noun="unit" /> : null}
      {units.length && !unitList.pageItems.length ? <ListEmpty list={unitList.list} title={t('No course unit yet')} text="" /> : null}
      {unitList.pageItems.length ? <ol className="course-unit-list">{unitList.pageItems.map((unit) => <UnitEditor key={unit.id} unit={unit} total={units.length} busy={busy} canMove={!unitList.list.active} apiBaseUrl={apiBaseUrl} viewerTimeZone={viewerTimeZone}
        onSave={(title, body) => request(`${base}/units/${unit.id}`, json('PUT', { title, body: body || null }), t('Unit saved.'))}
        onDelete={() => void request(`${base}/units/${unit.id}`, { method: 'DELETE' }, t('Unit deleted.'))}
        onMove={(direction) => move(unit, direction)}
        onUpload={(file) => upload(unit.id, file)}
        onDeleteFile={(fileId) => void request(`${base}/course-files/${fileId}`, { method: 'DELETE' }, t('File removed.'))} />)}</ol>
        : units.length ? null : <div className="class-empty"><h3>{t('No course unit yet')}</h3><p>{t('Add the units of your course in order. You can upload the material of every unit now; students only see it after the matching session.')}</p></div>}
      <Pagination list={unitList.list} label={t('Course unit pages')} />
      {unitList.list.active ? <p className="teacher-muted">{t('Clear the search and filters to reorder units.')}</p> : null}
      {units.length > info.sessionsTotal ? <p className="class-notice class-notice-warning">{t('There are more units ({units}) than sessions ({sessionsTotal}). The last units will only open if you extend the timetable.', { units: units.length, sessionsTotal: info.sessionsTotal })}</p> : null}
      {!info.archived ? <form className="class-form class-add-unit" onSubmit={(event) => void addUnit(event)}>
        <h3>{t('Add unit {v1}', { v1: units.length + 1 })}</h3>
        <label>{t('Title')}<input required minLength={2} maxLength={160} value={unitTitle} onChange={(event) => setUnitTitle(event.target.value)} placeholder={t('e.g. Present simple and daily routines')} /></label>
        <label>{t('Content')} <small>{t('Optional — you can also attach files once the unit is created.')}</small><textarea rows={3} maxLength={20000} value={unitBody} onChange={(event) => setUnitBody(event.target.value)} /></label>
        <div><button className="register-button compact" type="submit" disabled={busy || unitTitle.trim().length < 2}>{t('Add unit')}</button></div>
      </form> : null}
    </section> : null}

    {tab === 'students' ? <section className="dashboard-section class-tab-panel" aria-label={t('Students')}>
      {detail.members.length ? <ul className="member-list">{detail.members.map((member) => <li key={member.id}>
        <span className="member-avatar" aria-hidden="true">{initials(member.name)}</span>
        <div><strong>{member.name}</strong><span>{t('{v0} · joined {formatTeacherDate}', { v0: member.email ?? t('Child profile, managed by a parent'), formatTeacherDate: formatTeacherDate(member.joinedAt, viewerTimeZone) })}</span></div>
        {!info.archived ? <button className="link-button danger" type="button" disabled={busy} onClick={() => void removeMember(member.id, member.name)}>{t('Remove')}</button> : null}
      </li>)}</ul> : <div className="class-empty"><h3>{t('No student yet')}</h3><p>{t('Add students who are waiting for this class.')}</p></div>}
      {!info.archived ? (full
        ? <p className="class-notice class-notice-warning">{t('This class is full ({capacity} student{v3}).', { capacity: info.capacity, v3: info.capacity > 1 ? 's' : '' })}</p>
        : <form className="class-member-form" onSubmit={(event) => void addMember(event)}>
            {(candidates?.length ?? 0) > 5 ? <>
              <label>{t('Find a student')}<input type="search" placeholder={t('Name or email')} value={candidateList.list.search} maxLength={80} onChange={(event) => candidateList.list.setSearch(event.target.value)} /></label>
            </> : null}
            <label>{t('Add a student')}{candidateList.list.active ? t(' ({total} match{v1})', { total: candidateList.list.total, v1: candidateList.list.total === 1 ? '' : 'es' }) : ''}
              <select value={selected} onChange={(event) => setSelected(event.target.value)} disabled={!candidateList.pageItems.length}>
                <option value="">{candidates === null ? t('Loading…') : !candidates.length ? t('No student is waiting for this class') : candidateList.pageItems.length ? t('Choose a student…') : t('No student matches')}</option>
                {candidateList.pageItems.map((student) => <option key={student.id} value={student.id}>{student.name} · {candidateDetail(student)}{student.availability.length ? t(' · free {availabilityText}', { availabilityText: availabilityText(student.availability) }) : ''}</option>)}
              </select>
            </label>
            <button className="register-button compact" type="submit" disabled={busy || !selected}>{t('Add to class')}</button>
          </form>) : null}
      <p className="teacher-muted">{t('Only students who want {v1} and have no class for it are listed.', { v1: info.track === 'support' ? t('school support ({v0})', { v0: info.schoolStage ? stageLabels[info.schoolStage] : '' }) : `${info.service?.name ?? t('this service')} (${formatLabels[info.format].toLowerCase()})` })}</p>
    </section> : null}

    {tab === 'sessions' ? <section className="dashboard-section class-tab-panel" aria-label={t('Sessions')}>
      <ListToolbar list={sessions.list} placeholder={t('Date, e.g. 12 March')}>
        <FilterSelect label={t('When')} value={sessions.list.filters.when} options={[['upcoming', t('Upcoming ({upcoming})', { upcoming: upcoming.length })], ['past', t('Past ({past})', { past: past.length })]]} onChange={(value) => sessions.list.setFilter('when', value)} />
        <FilterSelect label={t('Status')} value={sessions.list.filters.status} options={[['all', t('All')], ['scheduled', t('Scheduled')], ['completed', t('Done')], ['no_show', t('Absent')], ['cancelled', t('Cancelled')]]} onChange={(value) => sessions.list.setFilter('status', value)} />
      </ListToolbar>
      <ListSummary list={sessions.list} noun="session" />
      {sessions.pageItems.length ? <ul className="session-list">{sessions.pageItems.map(sessionRow)}</ul>
        : <ListEmpty list={sessions.list} title={sessions.list.filters.when === 'past' ? t('No past session yet') : t('No upcoming session')} text={sessions.list.filters.when === 'past' ? t('Finished sessions appear here.') : t('The timetable ends on {endsOn}.', { endsOn: info.endsOn })} />}
      <Pagination list={sessions.list} label={t('Session pages')} />
    </section> : null}

    {tab === 'settings' ? <section className="dashboard-section class-tab-panel" aria-label={t('Settings')}>
      <h3>{t('Name')}</h3>
      {nameDraft === null
        ? <div className="class-name-setting">
            <p>{info.name}</p>
            <button className="text-button" type="button" onClick={() => setNameDraft(info.name)}>{t('Rename')}</button>
          </div>
        : <form className="class-name-form" onSubmit={(event) => void saveName(event)}>
            <label className="visually-hidden" htmlFor="class-name-input">{t('Class name')}</label>
            <input id="class-name-input" required minLength={2} maxLength={120} autoFocus value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') setNameDraft(null); }} />
            <button className="register-button compact" type="submit" disabled={busy || nameDraft.trim().length < 2 || nameDraft.trim() === info.name}>{t('Save')}</button>
            <button className="text-button" type="button" onClick={() => setNameDraft(null)}>{t('Cancel')}</button>
          </form>}
      <p className="teacher-muted">{t('Students see the new name in their space. Sessions, members and the course plan do not change.')}</p>
      {info.track === 'training' ? <>
        <h3>{t('Service')}</h3>
        <p>{info.service?.name ?? t('Not chosen yet.')}</p>
        {!info.archived ? <form className="class-member-form" onSubmit={(event) => void saveService(event)}>
          <label>{info.service ? t('Change the service') : t('Choose the service')}<select required value={serviceDraft} onChange={(event) => setServiceDraft(event.target.value)}>
            <option value="">{offered.length ? t('Choose…') : t('No other service in this format')}</option>
            {offered.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
          </select></label>
          <button className="register-button compact" type="submit" disabled={busy || !serviceDraft}>{t('Save service')}</button>
        </form> : null}
        {!info.archived && info.memberCount ? <p className="teacher-muted">{t('The {memberCount} student{v3} already in the class will stay, and the new service will be added to their choices. The timetable and the course plan do not change. Credits already used in this class move to the new service.', { memberCount: info.memberCount, v3: info.memberCount > 1 ? 's' : '' })}</p> : null}
      </> : null}
      {!info.archived && (info.track === 'training' || info.format === 'group') ? <>
        <h3>{info.format === 'group' ? t('Level and requests') : t('Level')}</h3>
        <form className="class-form" onSubmit={(event) => void saveEnrolment(event)}>
          {info.track === 'training' ? <label>{t('English level')}<select value={enrolmentValue.level} onChange={(event) => setEnrolment({ ...enrolmentValue, level: event.target.value })}>
            <option value="all">{t('All levels')}</option>
            {Object.entries(levelLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label> : null}
          {info.format === 'group' ? <label className="candidate-option"><input type="checkbox" checked={enrolmentValue.openToRequests} onChange={(event) => setEnrolment({ ...enrolmentValue, openToRequests: event.target.checked })} />
            <span>{t('Open to requests')}<small>{t('Students who want this kind of class see its timetable, level and price, and can ask to join. Closing it cancels the requests waiting for an answer.')}</small></span></label> : null}
          <div><button className="register-button compact" type="submit" disabled={busy || !enrolment}>{t('Save')}</button></div>
        </form>
      </> : null}
      <h3>{t('Meeting link')}</h3>
      <p className="teacher-muted">{google?.connected
        ? <>{t('Leave this empty: each session gets its own Google Meet, {v1} (account {v3}). Add a fixed link only if you prefer to reuse the same room.', { v1: google.creationMode === 'manual' ? t('created when you click “Start lesson”') : t('created automatically 5 minutes before it starts'), v3: google.email ?? t('connected') })}</>
        : <>{t('Connect your Google account on the Classes page to create a Google Meet automatically for each session. Or paste one reusable link here (Google Meet:')} <strong>{t('New meeting → Create a meeting for later')}</strong>).</>}
        {' '}{t('Students get the link 5 minutes before each session.')}</p>
      {meetingDraft === null
        ? <div className="meeting-link">
            {info.meetingUrl ? <p><a href={info.meetingUrl} target="_blank" rel="noopener noreferrer">{info.meetingUrl}</a></p> : <p className="teacher-muted">{google?.connected ? (google.creationMode === 'manual' ? t('A Google Meet is created when you start each session.') : t('Automatic Google Meet for each session.')) : t('No meeting link yet.')}</p>}
            {!info.archived ? <div className="course-unit-buttons">
              <button className="text-button" type="button" onClick={() => setMeetingDraft(info.meetingUrl ?? '')}>{info.meetingUrl ? t('Change link') : t('Use a fixed link')}</button>
              {info.meetingUrl && google?.connected ? <button className="link-button" type="button" disabled={busy} onClick={() => void request(`${base}/classes/${classId}/meeting`, json('PUT', { meetingUrl: null }), t('Fixed link removed: each session now gets its own Google Meet.'))}>{t('Use automatic links instead')}</button> : null}
            </div> : null}
          </div>
        : <form className="meeting-link-form" onSubmit={(event) => void saveMeeting(event)}>
            <input type="url" placeholder="https://meet.google.com/abc-defg-hij" value={meetingDraft} onChange={(event) => setMeetingDraft(event.target.value)} />
            <button className="register-button compact" type="submit" disabled={busy}>{t('Save')}</button>
            <button className="text-button" type="button" onClick={() => setMeetingDraft(null)}>{t('Cancel')}</button>
          </form>}
      <h3>{t('Timetable')}</h3>
      <p>{t('{v0} · from {startsOn} to {endsOn} ({timeZone})', { v0: info.slots.map(slotLabel).join(' · '), startsOn: info.startsOn, endsOn: info.endsOn, timeZone: info.timeZone })}</p>
      {!info.archived ? (schedule
        ? <form className="class-form" onSubmit={(event) => void saveSchedule(event)}>
            <ScheduleEditor idPrefix="edit-class" track={info.track} value={schedule} onChange={setSchedule} timeZone={info.timeZone} />
            <div className="course-unit-buttons"><button className="register-button compact" type="submit" disabled={busy || !previewSchedule(schedule, info.timeZone).count}>{t('Save timetable')}</button><button className="text-button" type="button" onClick={() => setSchedule(null)}>{t('Cancel')}</button></div>
          </form>
        : <button className="text-button" type="button" onClick={() => setSchedule({ startsOn: info.startsOn, endsOn: info.endsOn, slots: info.slots })}>{t('Change timetable')}</button>) : null}
      {!info.archived ? <div className="class-danger-zone">
        <h3>{t('Archive the class')}</h3>
        <p>{t('Future sessions are cancelled and students leave the class. Past sessions, notes and materials are kept.')}</p>
        <button className="text-button danger" type="button" disabled={busy} onClick={() => void archive()}>{t('Archive this class')}</button>
      </div> : <p className="teacher-muted">{t('This class is archived.')}</p>}
    </section> : null}
  </>;
}
