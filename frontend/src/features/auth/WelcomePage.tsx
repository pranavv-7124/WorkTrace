import { Link } from 'react-router'
import { ChevronRight } from 'lucide-react'
import { AuthLayout } from './AuthLayout'
import { PORTALS } from './portals'
import { TryDemo } from './TryDemo'

/** Sign-in starts with who you are: each portal has its own login page. */
export function WelcomePage() {
  return (
    <AuthLayout
      title="Sign in to WorkTrace"
      subtitle="Choose the portal that matches your role in your company."
      footer={<div className="space-y-2">
        <p>Starting WorkTrace for your company? <Link to="/register" className="font-medium text-signal hover:underline">Register your company</Link></p>
        <p className="text-mist">Managers and employees get their accounts from an invitation sent by their company.</p>
      </div>}
    >
      <nav aria-label="Sign-in portals" className="space-y-3">
        {PORTALS.map((p) => (
          <Link key={p.portal} to={`/login/${p.portal}`}
            className="group flex items-center gap-4 rounded-lg border border-rule bg-surface px-4 py-3.5 transition-colors hover:border-signal hover:bg-signal-wash focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal/50">
            <span className="grid size-10 shrink-0 place-items-center rounded-md bg-paper text-ink group-hover:bg-surface"><p.icon className="size-5" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold text-ink">{p.title} login</span>
              <span className="block text-[13px] text-slate">{p.who}</span>
            </span>
            <ChevronRight className="size-4 text-mist transition-transform group-hover:translate-x-0.5 group-hover:text-signal" />
          </Link>
        ))}
      </nav>
      <TryDemo />
    </AuthLayout>
  )
}
