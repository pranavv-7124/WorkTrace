import { describe, expect, it } from 'vitest';
import { isFollowUp, isSpecific, parse, windowOf } from './intents.js';
import { findHelpTopic, HELP_TOPICS } from './knowledge.js';

process.env.JWT_SECRET ??= 'x'.repeat(40);
const { validate } = await import('./compose.js');

describe('question parsing', () => {
  it.each([
    ['How many commitments are currently overdue?', 'count'],
    ['Which department has the highest number of pending commitments?', 'departments'],
    ['Show all high-risk blockers', 'blockers'],
    ['What important decisions were made this week?', 'decisions'],
    ['Which projects are falling behind schedule?', 'projects'],
    ["Give me a summary of the company's progress", 'summary'],
    ['Which teams need management attention?', 'teams'],
    ['Show upcoming deadlines across the organization', 'due'],
    ["Which of my team's commitments are due tomorrow?", 'due'],
    ['What is blocking Project Alpha?', 'blockers'],
    ['Summarize our latest team meeting', 'meeting'],
    ['Which commitments require my attention?', 'attention'],
    ['Show the progress of my team', 'team_progress'],
    ['What tasks are assigned to me?', 'list'],
    ['Explain my assigned commitment', 'commitment'],
    ['What exactly do I need to complete?', 'commitment'],
    ['What is the current status of my work?', 'summary'],
    ['How do I update my commitment status?', 'help'],
    ['How do I invite a team member?', 'help'],
    ['Where can I find my notifications?', 'help'],
    ['How does the dependency system work?', 'help'],
    ['hello', 'greeting'],
  ])('%s → %s', (q, kind) => expect(parse(q).kind).toBe(kind));

  it('reads who the question is about, with "my attention" meaning the reader’s area', () => {
    expect(parse('What tasks are assigned to me?').subject).toBe('me');
    expect(parse("Show my team's pending work").subject).toBe('team');
    expect(parse('Show upcoming deadlines across the organization').subject).toBe('org');
    expect(parse('Which commitments require my attention?').subject).toBeNull();
  });

  it('reads time windows and statuses', () => {
    expect(windowOf(' due tomorrow ')).toBe('tomorrow');
    expect(windowOf(' due this week ')).toBe('week');
    expect(parse('Which commitments are overdue?').overdue).toBe(true);
    expect(parse('Show blocked commitments').status).toBe('blocked');
  });

  it('notices specific names it will have to match, and ignores generic words', () => {
    expect(parse('What is blocking Q1 Renewals?').targetHint).toBe('q1 renewals');
    expect(isSpecific(parse('What is blocking my task?').targetHint)).toBe(false);
    expect(isSpecific(parse('What is Kavya working on?').targetHint)).toBe(true);
    expect(isSpecific(parse('Show all pending commitments').targetHint)).toBe(false);
  });

  it('recognises short follow-ups', () => {
    expect(isFollowUp('and tomorrow?')).toBe(true);
    expect(isFollowUp('What is the status of the migration project for the client team')).toBe(false);
  });
});

describe('model answer checks', () => {
  const draft = 'There are **2** overdue commitments.\n- [Ship the API](/commitments/abc) · due Fri 11 Dec';
  it('accepts rephrasing that keeps to the records', () => {
    expect(validate('You have **2** overdue items:\n1. [Ship the API](/commitments/abc), due 11 Dec.', draft).ok).toBe(true);
  });
  it('rejects new numbers, unknown links, outside links and empty text', () => {
    expect(validate('You have **3** overdue items.', draft).ok).toBe(false);
    expect(validate('See [this](/commitments/zzz).', draft).ok).toBe(false);
    expect(validate('More at https://example.com', draft).ok).toBe(false);
    expect(validate('See [x](//evil.example.com/a)', draft).ok).toBe(false);
    expect(validate('   ', draft).ok).toBe(false);
  });
});

describe('help guide', () => {
  const ctx = (role: 'ORG_ADMIN' | 'MANAGER' | 'EMPLOYEE', permissions: ('INVITE_EMPLOYEES')[] = []) =>
    ({ role, portal: role === 'ORG_ADMIN' ? 'admin' : role === 'MANAGER' ? 'manager' : 'employee', permissions } as const);
  it('finds the right topic for common questions', () => {
    expect(findHelpTopic('How do I create a project?')?.id).toBe('create-project');
    expect(findHelpTopic('How do I upload a meeting transcript?')?.id).toBe('upload-meeting');
    expect(findHelpTopic('How do I assign a commitment?')?.id).toBe('assign');
    expect(findHelpTopic('How do I update a deadline?')?.id).toBe('deadline');
    expect(findHelpTopic('How do I invite a team member?')?.id).toBe('invite');
    expect(findHelpTopic('Where can I find my notifications?')?.id).toBe('notifications');
    expect(findHelpTopic('How does the dependency system work?')?.id).toBe('dependencies');
  });
  it('adapts answers to the role and its permissions', () => {
    const invite = HELP_TOPICS.find((t) => t.id === 'invite')!;
    expect(invite.answer(ctx('EMPLOYEE'))).toMatch(/done by your organization's \*\*admin\*\*/);
    expect(invite.answer(ctx('MANAGER'))).toMatch(/needs the \*\*Invite employees\*\* permission/);
    expect(invite.answer(ctx('MANAGER', ['INVITE_EMPLOYEES']))).toMatch(/Invite an employee/);
    expect(invite.answer(ctx('ORG_ADMIN'))).toMatch(/Invite people/);
  });
  it('only links inside the app', () => {
    for (const t of HELP_TOPICS) for (const r of ['ORG_ADMIN', 'MANAGER', 'EMPLOYEE'] as const) {
      for (const m of t.answer(ctx(r)).matchAll(/\]\(([^)]+)\)/g)) expect(m[1]!.startsWith('/')).toBe(true);
    }
  });
});

describe('transcript search questions', () => {
  it.each([
    ['What was said about the pricing page?', 'pricing page'],
    ['What did Neha say about the vendor contract in the meetings?', 'vendor contract'],
    ['Who mentioned the database migration?', 'database migration'],
    ['Search the meetings for SSO', 'sso'],
    ['find budget approval in transcripts', 'budget approval'],
    ['Where did we discuss the launch date?', 'launch date'],
    ['When did we talk about onboarding last week?', 'onboarding'],
    ['What did we decide about the logo?', 'logo'],
    ['Has anyone mentioned the client demo?', 'client demo'],
  ])('%s → search for "%s"', (q, terms) => {
    const p = parse(q);
    expect(p.kind).toBe('search');
    expect(p.searchTerms).toBe(terms);
  });

  it('does not turn ordinary questions into searches', () => {
    expect(parse('What did we decide about my project?').kind).toBe('decisions');
    expect(parse('What decisions were made this week?').kind).toBe('decisions');
    expect(parse('Summarize our latest team meeting').kind).toBe('meeting');
    expect(parse('Where can I find my notifications?').kind).toBe('help');
    expect(parse('What is blocking my task?').kind).toBe('blockers');
  });
});

describe('model answer checks (hardened after the local model test)', () => {
  const draft = 'There are **3** overdue commitments:\n- [Chase the client](/commitments/c1) · due Sat 5 Dec\n- [Finish the migration](/commitments/c2) · due Thu 10 Dec';
  it('rejects HTML, dropped items and dropped figures', () => {
    expect(validate('<ul><li>Chase the client</li></ul>', draft, draft).ok).toBe(false);
    expect(validate('There are **3** overdue: [Chase the client](/commitments/c1).', draft, draft)).toMatchObject({ ok: false, reason: 'dropped /commitments/c2' });
    expect(validate('Two are overdue: [Chase the client](/commitments/c1), [Finish the migration](/commitments/c2).', draft, draft)).toMatchObject({ ok: false, reason: 'dropped the figure 3' });
  });
  it('accepts a faithful rewording', () => {
    expect(validate('You have **3** overdue items. [Chase the client](/commitments/c1) was due Sat 5 Dec, and [Finish the migration](/commitments/c2) Thu 10 Dec.', draft, draft).ok).toBe(true);
  });
});
