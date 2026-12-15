'use client';

import { CreditsView } from '../../../components/credits-view';
import { guardianStudentName, useGuardianDashboard } from '../components/guardian-dashboard-provider';

export default function GuardianCreditsPage() {
  const { dashboard, selectedStudent, selectStudent, viewerTimeZone } = useGuardianDashboard();
  const students = dashboard.students.filter((student) => student.status === 'active');
  const student = students.find((item) => item.id === selectedStudent?.id) ?? students[0];
  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">Credits</p><h1>Sessions left.</h1><p>See how many sessions are left and how they were used. To add some, contact the teacher.</p></section>
    {student ? <>
      <section className="dashboard-section">
        <label htmlFor="credit-student">Student</label>
        <select id="credit-student" value={student.id} onChange={(event) => selectStudent(event.target.value)}>{students.map((item) => <option key={item.id} value={item.id}>{guardianStudentName(item)}</option>)}</select>
      </section>
      <CreditsView key={student.id} path={`/guardian/students/${student.id}`} timeZone={viewerTimeZone} />
    </> : <section className="dashboard-section dashboard-empty"><h2>No student yet</h2><p>Add a child profile or link a student account first.</p><a className="home-primary-action" href="/guardian/dashboard/students">Manage students</a></section>}
  </>;
}
