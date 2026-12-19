import type { ReactNode } from 'react'
import { Link } from 'react-router'

function Mark() {
  return (
    <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
      <rect width="32" height="32" rx="7" fill="#13213F" />
      <rect x="0.5" y="0.5" width="31" height="31" rx="6.5" fill="none" stroke="rgb(255 255 255 / 0.14)" />
      <path d="M9 10.5v11M9 16h7.5a3 3 0 0 1 3 3v2.5" stroke="#8FB0FF" strokeWidth="2.4" strokeLinecap="round" fill="none" />
      <circle cx="19.5" cy="10.5" r="2.6" fill="#fff" />
    </svg>
  )
}

/** Split layout: the form on the left, the product's idea on the right (hidden on small screens). */
export function AuthLayout({ title, subtitle, children, footer }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="grid min-h-svh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <Link to="/" className="flex w-fit items-center gap-2.5">
          <Mark /><span className="text-[16px] font-semibold tracking-[-0.01em] text-ink">WorkTrace</span>
        </Link>
        <div className="flex flex-1 items-center">
          <div className="mx-auto w-full max-w-[380px] py-10">
            <h1 className="text-[26px] font-semibold tracking-[-0.015em] text-ink">{title}</h1>
            {subtitle && <p className="mt-1.5 text-slate">{subtitle}</p>}
            <div className="mt-8">{children}</div>
            {footer && <div className="mt-6 text-[13.5px] text-slate">{footer}</div>}
          </div>
        </div>
        <p className="text-xs text-mist">Commitments are only recorded after a person confirms them.</p>
      </div>

      <aside className="relative hidden overflow-hidden bg-[#13213F] lg:flex lg:flex-col lg:justify-center lg:px-14" aria-hidden>
        <div className="absolute inset-0 opacity-[0.07]" style={{ backgroundImage: 'radial-gradient(#fff 1px, transparent 1px)', backgroundSize: '22px 22px' }} />
        <div className="relative max-w-[520px] space-y-8">
          <p className="text-[15px] text-[#9fb0d4]">Turn conversations into accountable execution.</p>
          <div className="space-y-4">
            {[
              { who: 'Om', line: <>I’ll finish the <u className="decoration-[#8FB0FF] underline-offset-4">authentication API</u> <u className="decoration-[#8FB0FF] underline-offset-4">by Friday</u>.</> },
              { who: 'Saniya', line: <>I’ll integrate the frontend <u className="decoration-[#8FB0FF] underline-offset-4">once the API is ready</u>.</> },
            ].map((q) => (
              <figure key={q.who} className="rounded-lg border border-white/10 bg-white/[0.04] px-5 py-4">
                <blockquote className="font-serif text-[19px] italic leading-relaxed text-white">“{q.line}”</blockquote>
                <figcaption className="mt-2 text-[13px] text-[#9fb0d4]">{q.who}</figcaption>
              </figure>
            ))}
          </div>
          <div className="rounded-lg bg-white px-5 py-4 text-[#13213F] shadow-[0_20px_50px_-20px_rgb(0_0_0/0.6)]">
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-semibold">Frontend integration</span>
              <span className="rounded-sm bg-[#fdf3e2] px-1.5 py-0.5 text-xs font-medium text-[#a35f00]">Waiting on API</span>
            </div>
            <p className="mt-1 text-[13px] text-[#4a5670]">Saniya · depends on <span className="font-medium text-[#13213F]">Authentication API</span> (Om, due Fri)</p>
          </div>
        </div>
      </aside>
    </div>
  )
}
