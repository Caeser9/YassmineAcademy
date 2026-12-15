'use client';

import { OpenGroups } from '../../../components/open-groups';
import { guardianStudentName, useGuardianDashboard } from '../components/guardian-dashboard-provider';

export default function GuardianGroupsPage() {
  const { dashboard, selectedStudent, selectStudent } = useGuardianDashboard();
  const students = dashboard.students.filter((student) => student.status === 'active');
  const student = students.find((item) => item.id === selectedStudent?.id) ?? students[0];
  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">Find a group</p><h1>Choose the right group.</h1><p>Check the level, the timetable and the price before you ask to join.</p></section>
    {student ? <>
      <section className="dashboard-section">
        <label htmlFor="group-student">Student</label>
        <select id="group-student" value={student.id} onChange={(event) => selectStudent(event.target.value)}>{students.map((item) => <option key={item.id} value={item.id}>{guardianStudentName(item)}</option>)}</select>
        {student.hasLogin ? <p className="teacher-muted">{guardianStudentName(student)} manages their own account, so only they can ask to join a group.</p> : null}
      </section>
      <OpenGroups key={student.id} path={`/guardian/students/${student.id}`} canAct={!student.hasLogin} />
    </> : <section className="dashboard-section dashboard-empty"><h2>No student yet</h2><p>Add a child profile or link a student account first.</p><a className="home-primary-action" href="/guardian/dashboard/students">Manage students</a></section>}
  </>;
}
