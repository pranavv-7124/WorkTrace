import { createBrowserRouter } from 'react-router'
import { AppShell } from './AppShell'
import { NotFoundPage } from './NotFoundPage'
import { Navigate } from 'react-router'
import { PublicOnly, RequireAuth, RequireOrg, RequireRole } from './auth/guards'
import { WelcomePage } from '@/features/auth/WelcomePage'
import { DashboardPage } from '@/features/dashboard/DashboardPage'
import { PeoplePage } from '@/features/people/PeoplePage'
import { LoginPage } from '@/features/auth/LoginPage'
import { RegisterPage } from '@/features/auth/RegisterPage'
import { ForgotPasswordPage } from '@/features/auth/ForgotPasswordPage'
import { ResetPasswordPage } from '@/features/auth/ResetPasswordPage'
import { InvitePage } from '@/features/auth/InvitePage'
import { OnboardingPage } from '@/features/onboarding/OnboardingPage'
import { CommitmentsPage } from '@/features/commitments/CommitmentsPage'
import { CommitmentDetailPage } from '@/features/commitments/CommitmentDetailPage'
import { ReviewPage } from '@/features/review/ReviewPage'
import { MeetingsPage } from '@/features/meetings/MeetingsPage'
import { DecisionsPage } from '@/features/decisions/DecisionsPage'
import { DependenciesPage } from '@/features/dependencies/DependenciesPage'
import { ProjectsPage } from '@/features/projects/ProjectsPage'
import { ProjectDetailPage } from '@/features/projects/ProjectDetailPage'
import { MeetingDetailPage } from '@/features/meetings/MeetingDetailPage'
import { AnalyticsPage } from '@/features/analytics/AnalyticsPage'
import { ReportsPage } from '@/features/reports/ReportsPage'
import { NotificationsPage } from '@/features/notifications/NotificationsPage'
import { AssistantPage } from '@/features/assistant/AssistantPage'
import { SettingsPage } from '@/features/settings/SettingsPage'
import { PlatformPage } from '@/features/platform/PlatformPage'
import type { OrgRole } from './auth/types'

const MANAGERS = ['ORG_ADMIN', 'MANAGER', 'TEAM_LEAD'] as const satisfies readonly OrgRole[]

export const appRoutes = [
  { index: true, element: <DashboardPage /> },
  { path: 'commitments', element: <CommitmentsPage /> },
  { path: 'commitments/:id', element: <CommitmentDetailPage /> },
  { path: 'review', element: <RequireRole roles={[...MANAGERS]}><ReviewPage /></RequireRole> },
  { path: 'meetings', element: <RequireRole roles={[...MANAGERS]}><MeetingsPage /></RequireRole> },
  { path: 'meetings/:id', element: <MeetingDetailPage /> },
  { path: 'decisions', element: <DecisionsPage /> },
  { path: 'dependencies', element: <RequireRole roles={[...MANAGERS]}><DependenciesPage /></RequireRole> },
  { path: 'people', element: <RequireRole roles={[...MANAGERS]}><PeoplePage /></RequireRole> },
  { path: 'projects', element: <ProjectsPage /> },
  { path: 'projects/:id', element: <ProjectDetailPage /> },
  { path: 'analytics', element: <RequireRole roles={[...MANAGERS]}><AnalyticsPage /></RequireRole> },
  { path: 'reports', element: <RequireRole roles={[...MANAGERS]}><ReportsPage /></RequireRole> },
  { path: 'assistant', element: <AssistantPage /> },
  { path: 'notifications', element: <NotificationsPage /> },
  { path: 'settings', element: <SettingsPage /> },
  { path: 'platform', element: <PlatformPage /> },
  { path: '*', element: <NotFoundPage /> },
]

export const router = createBrowserRouter([
  {
    element: <PublicOnly />,
    children: [
      { path: 'welcome', element: <WelcomePage /> },
      { path: 'login', element: <Navigate to="/welcome" replace /> },
      { path: 'login/:portal', element: <LoginPage /> },
      { path: 'register', element: <RegisterPage /> },
      { path: 'forgot-password', element: <ForgotPasswordPage /> },
    ],
  },
  { path: 'reset-password', element: <ResetPasswordPage /> },
  { path: 'invite/:token', element: <InvitePage /> },
  {
    element: <RequireAuth />,
    children: [
      { path: 'onboarding', element: <OnboardingPage /> },
      { path: 'onboarding/new', element: <OnboardingPage /> },
      { element: <RequireOrg><AppShell /></RequireOrg>, children: appRoutes },
    ],
  },
])
