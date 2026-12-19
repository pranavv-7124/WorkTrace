/**
 * WorkTrace application guide used by the assistant for "how do I…" questions.
 *
 * Keep this in step with the product: every workflow the UI offers should have an entry, and each
 * entry says what each portal can do. Answers are plain markdown; links are in-app paths only.
 */
import type { MemberPermission } from '../database/schema/index.js';
import type { OrgRole } from '../common/security/roles.js';

export type Portal = 'admin' | 'manager' | 'employee';
export interface HelpContext { role: OrgRole; portal: Portal; permissions: MemberPermission[] }
export interface HelpTopic {
  id: string;
  title: string;
  /** Words and phrases that point to this topic. Multi-word phrases score higher. */
  keywords: string[];
  answer: (c: HelpContext) => string;
  links?: { title: string; url: string }[];
}

const isAdmin = (c: HelpContext) => c.role === 'ORG_ADMIN';
const isManager = (c: HelpContext) => c.portal === 'manager';
const has = (c: HelpContext, p: MemberPermission) => isAdmin(c) || c.permissions.includes(p);
const steps = (...s: string[]) => s.map((x, i) => `${i + 1}. ${x}`).join('\n');

export const HELP_TOPICS: HelpTopic[] = [
  {
    id: 'create-project', title: 'Creating a project',
    keywords: ['create project', 'new project', 'add project', 'make project', 'project'],
    links: [{ title: 'Projects', url: '/projects' }],
    answer: (c) => c.portal === 'employee'
      ? "Projects are created by admins and managers. You see your team's projects under [Projects](/projects); ask your manager if you need a new one."
      : steps('Open [Projects](/projects) and choose **New project**.', 'Give it a name, and pick its department and team. Employees on that team will see it.',
        isAdmin(c) ? 'Optionally set an owner and start and target dates, then **Create project**.' : 'You can place projects only in the departments you manage or the teams you can see. Then choose **Create project**.'),
  },
  {
    id: 'upload-meeting', title: 'Uploading a meeting transcript',
    keywords: ['upload meeting', 'upload transcript', 'add meeting', 'meeting transcript', 'transcript', 'upload', 'pdf', 'docx', 'notes', 'meeting'],
    links: [{ title: 'Meetings', url: '/meetings' }],
    answer: (c) => c.portal === 'employee'
      ? 'Meetings are added by team leads, managers and admins. If you have notes from a meeting, send them to your manager; the commitments they confirm will appear in [My commitments](/commitments).'
      : steps('Open [Meetings](/meetings) and choose **New meeting**: pick the project, date and participants.',
        'On the meeting page, drop a **TXT, PDF or DOCX** transcript (up to 10 MB), or paste typed notes.',
        'Choose **Process** to let the AI read it. Its suggestions go to the [Review center](/review); nothing becomes a commitment until someone confirms it.'),
  },
  {
    id: 'review', title: 'Reviewing AI suggestions',
    keywords: ['review center', 'review', 'suggestion', 'confirm', 'reject', 'ambiguous', 'merge', 'extracted'],
    links: [{ title: 'Review center', url: '/review' }],
    answer: (c) => c.portal === 'employee'
      ? "Reviewing meeting suggestions is done by team leads, managers and admins. Once they confirm a commitment that's yours, it appears in [My commitments](/commitments) and you get a notification."
      : steps('Open the [Review center](/review). Each suggestion shows the exact transcript line it came from.',
        'Use **J/K** to move, **C** to confirm (check the owner and deadline first), and **R** to reject. Mark unclear items **ambiguous**, or merge duplicates.',
        'Confirmed commitments get an owner, a deadline and a link back to the meeting.'),
  },
  {
    id: 'assign', title: 'Creating and assigning a commitment',
    keywords: ['assign commitment', 'assign work', 'assign task', 'create commitment', 'new commitment', 'add commitment', 'assign', 'reassign', 'owner'],
    links: [{ title: 'Commitments', url: '/commitments' }],
    answer: (c) => c.portal === 'employee'
      ? steps('You can add a commitment for **yourself**: open [My commitments](/commitments) and choose **New commitment**.',
        'Assigning work to someone else is done by your team lead, manager or an admin.')
      : steps(`Open [${isAdmin(c) ? 'Commitments' : 'Team commitments'}](/commitments) and choose **New commitment**.`,
        `Pick the project and the owner${isAdmin(c) ? '' : ' (you can choose people in your teams and departments)'}, then set a deadline and priority.`,
        'To reassign, open the commitment and change its owner. The change is logged, and the new owner is notified.'),
  },
  {
    id: 'status', title: 'Updating a commitment status',
    keywords: ['update status', 'change status', 'mark done', 'mark completed', 'complete', 'in progress', 'status', 'mark blocked', 'start work'],
    links: [{ title: 'My commitments', url: '/commitments' }],
    answer: (c) => steps('Open the commitment, from your [dashboard](/) or [My commitments](/commitments).',
      'In **Update status**, choose the next step: start work, mark blocked, mark completed, or cancel.',
      'Blocking asks for a reason, so your manager knows what to unblock.',
      c.portal === 'employee' ? 'You can change the status of commitments you own. Your team lead or manager handles the rest.' : "As a lead you can update your team's commitments, not only your own."),
  },
  {
    id: 'blocker', title: 'Reporting a blocker',
    keywords: ['report blocker', 'blocked', 'blocker', 'stuck', 'report a problem'],
    answer: () => steps('Open the commitment and choose **Mark blocked**.', 'Say what is blocking it, e.g. "Waiting for API credentials from the client".',
      "Your manager sees it straight away on their dashboard. When it's resolved, choose **Start work** again."),
  },
  {
    id: 'deadline', title: 'Changing a deadline',
    keywords: ['update deadline', 'change deadline', 'move deadline', 'extend deadline', 'deadline', 'due date'],
    answer: (c) => c.portal === 'employee'
      ? "Deadlines and owners are changed by team leads and managers, so the plan stays agreed. Post a comment on the commitment explaining the new date you need, or tell your lead; they'll update it. Every change is recorded."
      : steps('Open the commitment and choose **Edit**.', 'Set the new deadline and save. The change is logged with who changed it and when.', 'Moving a deadline repeatedly raises the "Deadline moved repeatedly" risk signal.'),
  },
  {
    id: 'evidence', title: 'Adding evidence of completed work',
    keywords: ['upload evidence', 'add evidence', 'completion evidence', 'evidence', 'proof', 'attach', 'pull request', 'link'],
    answer: (c) => steps('Open the commitment.', 'Under **Supporting evidence**, choose **Add link** (e.g. a pull request or document) or **Add note**.',
      c.portal === 'employee' ? 'You can add evidence to commitments you own.' : 'You can add evidence to your team\'s commitments.', 'Then mark the commitment completed if the work is done.'),
  },
  {
    id: 'comments', title: 'Adding a progress update',
    keywords: ['comment', 'progress update', 'add update', 'post update', 'progress'],
    answer: () => steps('Open the commitment.', 'Write your update in the box under **Activity** and choose **Post**.', 'The owner and the team can see it, and the owner is notified about comments from others.'),
  },
  {
    id: 'invite', title: 'Inviting a team member',
    keywords: ['invite team member', 'invite employee', 'invite someone', 'invite people', 'add employee', 'add user', 'new user', 'invite', 'invitation', 'onboard'],
    links: [{ title: 'People', url: '/people' }],
    answer: (c) => {
      if (isAdmin(c)) return steps('Open [People](/people) and choose **Invite people**.', 'Enter their name, work email and role, and optionally a job title, department and team. For managers you can grant extra permissions.',
        'They get a one-time link (emailed if email is set up; otherwise copy it from the banner) and set their own password.', 'Track it under **Invitations**: send a new link or revoke it any time.');
      if (isManager(c) && has(c, 'INVITE_EMPLOYEES')) return steps('Open [My team](/people) and choose **Invite an employee**.', 'Enter their name and work email, and choose one of your teams. Managers can invite employees and viewers.',
        'They set their own password from the link. Inviting managers is done by an admin.');
      if (isManager(c)) return 'Inviting people needs the **Invite employees** permission, which an organization admin can grant you. Until then, ask an admin to send the invitation.';
      return "Inviting people is done by your organization's **admin**, or by a **manager** an admin has allowed to invite employees. Ask them, and the new person will receive their own invitation link.";
    },
  },
  {
    id: 'people', title: 'Roles, deactivating and removing people',
    keywords: ['change role', 'deactivate', 'reactivate', 'remove member', 'remove user', 'permissions', 'make admin', 'make manager', 'role'],
    links: [{ title: 'People', url: '/people' }],
    answer: (c) => isAdmin(c)
      ? steps('Open [People](/people) and use the **⋯** menu on a person.', '**Edit role and permissions** changes their role and, for managers, extra rights: company-wide access, inviting employees, managing structure.',
        "**Deactivate** blocks access immediately but keeps their history; you can reactivate them. **Remove** takes them out of the company completely.")
      : "Roles, permissions and deactivation are managed by your organization's **admin** in People. Ask them if someone's access needs to change.",
  },
  {
    id: 'structure', title: 'Departments, teams and department managers',
    keywords: ['department', 'team', 'create team', 'add department', 'department manager', 'structure', 'team members'],
    links: [{ title: 'Departments and teams', url: '/settings?tab=structure' }],
    answer: (c) => has(c, 'MANAGE_STRUCTURE')
      ? steps('Open [Settings → Departments & teams](/settings?tab=structure).', 'Add departments and teams, and use **Members** on a team to choose who is on it.',
        isAdmin(c) ? "Use **Managers** on a department to choose its managers. They'll see its teams, people and projects." : 'Department managers are assigned by an admin.')
      : isManager(c)
        ? 'As a department manager you can change who is on the teams in your departments ([Settings → Departments & teams](/settings?tab=structure), **Members**). Creating or removing departments and teams needs the **Manage departments and teams** permission from an admin.'
        : 'Departments and teams are set up by admins. Your teams are shown on your [dashboard](/).',
  },
  {
    id: 'notifications', title: 'Notifications',
    keywords: ['notification', 'notifications', 'alerts', 'bell', 'notified'],
    links: [{ title: 'Notifications', url: '/notifications' }],
    answer: (c) => steps('Select the **bell** at the top right for the latest ones, or open [Notifications](/notifications) for all of them.',
      `You're told when work is assigned to you, is due within two days or overdue, when work you wait on is blocked, and about comments${c.portal === 'employee' ? '' : ', plus meetings waiting for review'}.`,
      'On the Notifications page you can switch each kind on or off.'),
  },
  {
    id: 'dependencies', title: 'How dependencies work',
    keywords: ['dependency', 'dependencies', 'depends on', 'waits on', 'graph', 'downstream', 'upstream', 'link commitments'],
    links: [{ title: 'Dependencies', url: '/dependencies' }],
    answer: (c) => [
      'A dependency means one commitment **waits on** another. For example, the frontend integration waits on the authentication API.',
      'WorkTrace suggests links it heard in meetings ("once the API is ready"). Nothing is linked until a lead accepts it, and loops are refused.',
      "If a prerequisite is late or blocked, the work waiting on it is flagged as at risk. The commitment page shows what it waits for and what it would affect if it slips.",
      c.portal === 'employee' ? 'You see these links on each commitment page. Adding or removing links is done by team leads and managers.' : 'Open [Dependencies](/dependencies) for the graph; select a card to see its impact. Use **Add dependency** to link work.',
    ].join('\n\n'),
  },
  {
    id: 'risk', title: 'Risk labels',
    keywords: ['risk', 'high risk', 'medium risk', 'risk label', 'at risk'],
    answer: () => 'Risk labels come from fixed, readable rules, not predictions about people:\n- **High:** past its deadline, or blocked by its owner.\n- **Medium:** waiting on late or blocked work, due before its prerequisite, deadline moved repeatedly, no owner, or due soon with no recent update.\n\nEach label shows its reason on the commitment page.',
  },
  {
    id: 'decisions', title: 'Decisions',
    keywords: ['decision', 'decisions', 'decided'],
    links: [{ title: 'Decisions', url: '/decisions' }],
    answer: (c) => `Decisions are confirmed from meetings in the Review center, each with the exact quote it came from. Open [Decisions](/decisions) to see them${c.portal === 'employee' ? " for your team's projects" : ''}.${c.portal === 'employee' ? '' : ' Leads can link a decision to the commitments that carry it out and track its implementation status.'}`,
  },
  {
    id: 'analytics', title: 'Analytics and reports',
    keywords: ['analytics', 'report', 'reports', 'chart', 'weekly report', 'export', 'pdf report'],
    links: [{ title: 'Analytics', url: '/analytics' }, { title: 'Reports', url: '/reports' }],
    answer: (c) => c.portal === 'employee'
      ? "Analytics and reports are management tools for team leads, managers and admins. Your own numbers are on your [dashboard](/), and you can ask me, e.g. \"what's due this week?\""
      : steps(`[Analytics](/analytics) shows ${isAdmin(c) ? "the company's" : "your teams'"} commitments by week, status and owner, counted from confirmed records.`,
        '[Reports](/reports) builds a weekly summary, a project report or an overdue list. Each line quotes where it came from. Print or save it as PDF, or download it as Markdown.'),
  },
  {
    id: 'password', title: 'Changing or resetting your password',
    keywords: ['password', 'change password', 'reset password', 'forgot password', 'sign in', 'login', 'log in'],
    links: [{ title: 'Your account', url: '/settings?tab=account' }],
    answer: () => steps('To change it: open [Settings → Your account](/settings?tab=account), enter your current password and a new one. Other devices are signed out.',
      'Forgot it? On your portal\'s sign-in page choose **Forgot your password?** and follow the link you receive. It works once and expires in 30 minutes.'),
  },
  {
    id: 'portals', title: 'Portals and roles',
    keywords: ['portal', 'portals', 'admin portal', 'manager portal', 'employee portal', 'what can i see', 'access', 'my role'],
    answer: (c) => `You're using the **${c.portal}** portal.\n- **Admins** see the whole company and manage people, structure and settings.\n- **Managers and team leads** see the departments and teams assigned to them, review meetings and assign work.\n- **Employees** see their own work and their team's projects, and update what they own.\n\nWhat you can see is enforced by the server, including in my answers.`,
  },
  {
    id: 'assistant', title: 'What the assistant can do',
    keywords: ['what can you do', 'help', 'who are you', 'assistant', 'how do you work', 'privacy', 'my data'],
    answer: (c) => [
      'I answer questions about your WorkTrace data and how to use WorkTrace. I use only the records you are allowed to see, and every number comes from the database, not a guess.',
      'I can also search what was said in meetings, e.g. "What was said about the pricing page?" or "Who mentioned the vendor contract?", and link to the exact transcript line.',
      `Try: ${c.portal === 'employee' ? '"What is assigned to me?", "What is due this week?", "What is blocking my task?"' : c.portal === 'manager' ? '"Show my team\'s pending commitments", "What needs my attention?", "Summarize our latest meeting"' : '"How many commitments are overdue?", "Which department has the most pending work?", "Give me a summary of the company\'s progress"'}.`,
      "I can't change anything yet. To update work, open the commitment I link to.",
    ].join('\n\n'),
  },
];

const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2);

/** Best matching topic for a question, or null. Phrases count more than single words. */
export function findHelpTopic(question: string): HelpTopic | null {
  const q = ` ${question.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ')} `;
  const qt = new Set(tokens(question));
  let best: { t: HelpTopic; score: number } | null = null;
  for (const t of HELP_TOPICS) {
    let score = 0;
    for (const k of t.keywords) {
      if (k.includes(' ')) { if (q.includes(` ${k} `) || q.includes(` ${k}s `)) score += 3 * k.split(' ').length; }
      else if (qt.has(k) || qt.has(`${k}s`) || (k.endsWith('s') && qt.has(k.slice(0, -1)))) score += 1;
    }
    if (score > (best?.score ?? 0)) best = { t, score };
  }
  return best && best.score > 0 ? best.t : null;
}
