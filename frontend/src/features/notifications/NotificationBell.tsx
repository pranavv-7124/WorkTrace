import { useState } from 'react'
import { Link } from 'react-router'
import * as Popover from '@radix-ui/react-dialog'
import { Bell } from 'lucide-react'
import { useNotificationActions, useNotifications, useUnreadCount, type Notification } from './api'
import { NotificationRow } from './NotificationRow'

/** Header bell: unread count and the latest few notifications. */
export function NotificationBell() {
  const [open, setOpen] = useState(false)
  const unread = useUnreadCount().data?.count ?? 0
  const list = useNotifications('all')
  const { read, readAll } = useNotificationActions()
  const openItem = (n: Notification) => { if (!n.readAt) read.mutate(n.id); setOpen(false) }
  const items = (list.data ?? []).slice(0, 6)
  return (
    <Popover.Root open={open} onOpenChange={setOpen} modal={false}>
      <Popover.Trigger aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        className="relative grid size-8 place-items-center rounded-md text-slate transition-colors hover:bg-paper hover:text-ink data-[state=open]:bg-paper">
        <Bell className="size-4" />
        {unread > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-danger px-1 text-center text-[10px] font-semibold leading-4 text-white">{unread > 9 ? '9+' : unread}</span>}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content aria-describedby={undefined} onInteractOutside={() => setOpen(false)}
          className="fixed right-4 top-14 z-50 w-[380px] max-w-[calc(100vw-2rem)] rounded-lg border border-rule bg-surface shadow-[0_16px_40px_-16px_rgb(0_0_0/0.4)] animate-[wt-pop_120ms_ease-out] md:right-8">
          <div className="flex items-center justify-between border-b border-rule px-4 py-3">
            <Popover.Title className="text-sm font-semibold text-ink">Notifications</Popover.Title>
            {unread > 0 && <button type="button" onClick={() => readAll.mutate()} className="text-xs font-medium text-signal hover:underline">Mark all read</button>}
          </div>
          <div className="max-h-[420px] overflow-y-auto p-1.5">
            {items.length === 0
              ? <p className="px-3 py-8 text-center text-[13px] text-mist">Nothing new. You're all caught up.</p>
              : items.map((n) => <NotificationRow key={n.id} n={n} onOpen={openItem} compact />)}
          </div>
          <Link to="/notifications" onClick={() => setOpen(false)} className="block border-t border-rule px-4 py-2.5 text-center text-[13px] font-medium text-signal hover:bg-paper">See all notifications</Link>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
