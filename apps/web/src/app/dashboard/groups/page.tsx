'use client';

import { OpenGroups } from '../../components/open-groups';

export default function StudentGroupsPage() {
  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">Find a group</p><h1>Choose the group that suits you.</h1><p>Check the level, the timetable and the price before you ask to join.</p></section>
    <OpenGroups path="/learning" canAct />
  </>;
}
