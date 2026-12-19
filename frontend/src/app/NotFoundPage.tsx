import { Link } from 'react-router'
import { Button } from '@/components/ui/button'

export function NotFoundPage() {
  return (
    <div className="max-w-md space-y-3 py-16">
      <h1 className="text-[22px] font-semibold">This page doesn't exist</h1>
      <p className="text-slate">The address may be mistyped, or the page may have moved.</p>
      <Button asChild variant="secondary"><Link to="/">Go to overview</Link></Button>
    </div>
  )
}
