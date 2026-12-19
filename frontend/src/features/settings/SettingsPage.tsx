import { useSearchParams } from 'react-router'
import { PageHeader } from '@/components/common/PageHeader'
import { useAuth } from '@/app/auth/AuthProvider'
import { can } from '@/app/auth/types'
import { cn } from '@/lib/utils'
import { AppearancePanel } from './AppearancePanel'
import { AccountPanel } from './AccountPanel'
import { OrganizationPanel } from './OrganizationPanel'
import { StructurePanel } from './StructurePanel'

type Tab = 'organization' | 'structure' | 'account' | 'appearance'

export function SettingsPage() {
  const [params, setParams] = useSearchParams()
  const { activeOrg } = useAuth()
  const isAdmin = activeOrg?.role === 'ORG_ADMIN'
  // Company settings are for admins; structure also for managers (read, staff their teams, or edit if allowed).
  const tabs: { id: Tab; label: string }[] = [
    ...(isAdmin ? [{ id: 'organization' as const, label: 'Company' }] : []),
    ...(isAdmin || can(activeOrg, 'MANAGE_STRUCTURE') || activeOrg?.role === 'MANAGER' || activeOrg?.role === 'TEAM_LEAD' ? [{ id: 'structure' as const, label: 'Departments & teams' }] : []),
    { id: 'account', label: 'Your account' },
    { id: 'appearance', label: 'Appearance' },
  ]
  const tab = tabs.find((t) => t.id === params.get('tab'))?.id ?? tabs[0]!.id

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description={isAdmin ? `Company settings for ${activeOrg?.name}, and your account.` : 'Your account and how WorkTrace looks.'} />
      <div role="tablist" aria-label="Settings sections" className="flex gap-1 overflow-x-auto border-b border-rule">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setParams({ tab: t.id }, { replace: true })}
            className={cn('-mb-px shrink-0 border-b-2 px-3 pb-2.5 pt-1 text-[13.5px] transition-colors',
              tab === t.id ? 'border-signal font-medium text-ink' : 'border-transparent text-slate hover:text-ink')}>
            {t.label}
          </button>
        ))}
      </div>
      <section role="tabpanel" className="rounded-lg border border-rule bg-surface px-6 py-6">
        {tab === 'organization' && activeOrg && <OrganizationPanel orgId={activeOrg.organizationId} />}
        {tab === 'structure' && <StructurePanel />}
        {tab === 'account' && <AccountPanel />}
        {tab === 'appearance' && <AppearancePanel />}
      </section>
    </div>
  )
}
