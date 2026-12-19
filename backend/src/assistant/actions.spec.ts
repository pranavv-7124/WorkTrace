import { describe, expect, it } from 'vitest';
import { parseAction, resolveDate } from './actions.js';

describe('change requests', () => {
  it.each([
    ['Mark the login page as done', { type: 'complete', target: 'login page' }],
    ['please mark it as completed', { type: 'complete', target: null }],
    ["I've finished the API docs", { type: 'complete', target: 'API docs' }],
    ['The session API is done.', { type: 'complete', target: 'session API' }],
    ['Complete the database migration', { type: 'complete', target: 'database migration' }],
    ['Start the API docs', { type: 'start', target: 'API docs' }],
    ['mark my task as in progress', { type: 'start', target: null }],
    ['I started working on the login page', { type: 'start', target: 'login page' }],
    ['Mark the login page as blocked because the API keys are missing', { type: 'block', target: 'login page', text: 'the API keys are missing' }],
    ['The login page is blocked by the design review', { type: 'block', target: 'login page', text: 'the design review' }],
    ['mark it blocked', { type: 'block', target: null, text: null }],
    ['Move the deadline of the login page to Friday', { type: 'deadline', target: 'login page', when: 'Friday' }],
    ['Can you push the API docs back to 24 Dec?', { type: 'deadline', target: 'API docs', when: '24 Dec?' }],
    ['Extend the deadline to next Monday', { type: 'deadline', target: null, when: 'next Monday' }],
    ['Comment on the login page: Waiting for the final copy from Neha', { type: 'comment', target: 'login page', text: 'Waiting for the final copy from Neha' }],
    ['add a note: Shipped to staging', { type: 'comment', target: null, text: 'Shipped to staging' }],
  ])('%s', (q, want) => expect(parseAction(q)).toMatchObject(want));

  it('leaves questions and unrelated messages alone', () => {
    for (const q of ['How do I mark a commitment as done?', 'Is the login page done?', 'What is blocking the login page?', 'Which commitments are due this week?',
      'Show my tasks', 'What was said about the deadline?', 'Explain my assigned commitment', 'Did Arjun finish the API?']) expect(parseAction(q)).toBeNull();
  });
});

describe('reading dates', () => {
  const today = '2026-12-19'; // a Saturday
  it.each([
    ['today', '2026-12-19'], ['tomorrow', '2026-12-20'], ['in 3 days', '2026-12-22'], ['in 2 weeks', '2027-01-02'],
    ['Friday', '2026-12-25'], ['friday.', '2026-12-25'], ['Saturday', '2026-12-26'], ['next Monday', '2026-12-28'], ['Monday', '2026-12-21'],
    ['24 Dec', '2026-12-24'], ['December 24th', '2026-12-24'], ['the 24th of december', '2026-12-24'], ['24/12', '2026-12-24'], ['3 Jan', '2027-01-03'],
    ['2027-01-15', '2027-01-15'], ['5 Jan 2027', '2027-01-05'], ['31 Feb', null], ['soon', null], ['the end of the week', '2026-12-25'],
  ])('%s → %s', (raw, want) => expect(resolveDate(raw, today)).toBe(want));
});
