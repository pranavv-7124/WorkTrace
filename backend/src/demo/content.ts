/**
 * Sample content for the demo workspace. Everything here is fictional and clearly
 * labelled as a demo in the product. Dates are relative to the day the demo is created.
 */
export const DEMO_PEOPLE = [
  { key: 'neha', name: 'Neha Kapoor', role: 'MANAGER', title: 'Engineering manager' },
  { key: 'arjun', name: 'Arjun Rao', role: 'EMPLOYEE', title: 'Backend engineer' },
  { key: 'priya', name: 'Priya Nair', role: 'EMPLOYEE', title: 'Frontend engineer' },
  { key: 'vikram', name: 'Vikram Shah', role: 'EMPLOYEE', title: 'Database engineer' },
  { key: 'meera', name: 'Dr. Meera Iyer', role: 'MANAGER', title: 'Principal investigator' },
  { key: 'rohan', name: 'Rohan Das', role: 'EMPLOYEE', title: 'PhD researcher' },
  { key: 'ananya', name: 'Ananya Sen', role: 'TEAM_LEAD', title: 'Lab manager' },
] as const;
export type PersonKey = (typeof DEMO_PEOPLE)[number]['key'];

export interface DemoMeeting {
  key: string; project: 'portal' | 'battery'; title: string; daysAgo: number; hour: number
  participants: [string, PersonKey][]; transcript: string; review: 'reviewed' | 'pending'
}

export const DEMO_MEETINGS: DemoMeeting[] = [
  {
    key: 'sprint', project: 'portal', title: 'Sprint 13 planning', daysAgo: 10, hour: 10, review: 'reviewed',
    participants: [['Neha', 'neha'], ['Arjun', 'arjun'], ['Priya', 'priya'], ['Vikram', 'vikram']],
    transcript: `Sprint 13 planning - Customer Portal 2.0
Attendees: Neha, Arjun, Priya, Vikram

[00:00:15] Neha: Welcome everyone. The goal for this sprint is the new login and the session store.
[00:01:02] Arjun: I will complete the backend authentication API by Friday.
[00:01:40] Priya: I'll integrate the login screens once the API is available.
[00:02:12] Vikram: The database migration has to land first. I'll finish it before Thursday.
[00:03:05] Neha: We have decided to use PostgreSQL for the new session store.
[00:03:48] Arjun: We cannot continue the SSO work until the client shares the test credentials.
[00:04:20] Neha: I'll chase the client for the credentials today.
[00:05:02] Priya: We should try to refresh the dashboard design this sprint too.
[00:05:30] Neha: Let's keep that as a stretch goal. Thanks everyone.`,
  },
  {
    key: 'lab', project: 'battery', title: 'Materials lab weekly', daysAgo: 6, hour: 15, review: 'reviewed',
    participants: [['Dr. Meera Iyer', 'meera'], ['Rohan', 'rohan'], ['Ananya', 'ananya']],
    transcript: `Materials lab weekly - Battery Materials Study
Attendees: Dr. Meera Iyer, Rohan, Ananya

Dr. Meera Iyer: Thanks all. Let's go through the coating experiments first.
Dr. Meera Iyer: We have decided to use the new spectrometer for all coating samples.
Rohan: I will send the calibration dataset by Monday.
Ananya: I'll book the spectrometer slots for next week.
Rohan: We cannot start the second batch until the ethics approval arrives.
Dr. Meera Iyer: I'll follow up with the ethics committee tomorrow.
Rohan: Once the calibration dataset is ready, I can run the baseline analysis.
Ananya: Maybe we can submit the workshop paper by the end of the month.
Dr. Meera Iyer: Good. Same time next week.`,
  },
  {
    key: 'checkin', project: 'portal', title: 'Sprint 13 mid-sprint check-in', daysAgo: 1, hour: 11, review: 'pending',
    participants: [['Neha', 'neha'], ['Arjun', 'arjun'], ['Priya', 'priya'], ['Vikram', 'vikram']],
    transcript: `Sprint 13 mid-sprint check-in
Attendees: Neha, Arjun, Priya, Vikram

[00:00:10] Neha: Quick check-in on the login work.
[00:00:42] Arjun: The authentication API slipped a little. I will finish the token refresh endpoint by Wednesday.
[00:01:20] Priya: I'll write the end-to-end tests for login after the API is done.
[00:01:55] Vikram: I'll set up the staging database tomorrow.
[00:02:30] Neha: We agreed to move the release review to next Friday.
[00:03:05] Arjun: Still waiting on the security team for the penetration test results.
[00:03:40] Priya: Hopefully we can demo the new login to the client next week.
[00:04:10] Neha: Thanks, let's regroup on Friday.`,
  },
];
