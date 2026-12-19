import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { ParticipantPicker } from './ParticipantPicker'
import { TranscriptView } from './TranscriptView'
import type { Participant } from '@/features/workspace/api'
import type { Member } from '@/features/settings/useOrgData'

const members: Member[] = [{ id: 'm1', userId: 'u1', displayName: 'Om Akolkar', email: 'om@x.dev', role: 'ORG_ADMIN', jobTitle: null, joinedAt: '', status: 'ACTIVE' as const, teams: [], managedDepartments: [] }]

function Harness({ onChange }: { onChange: (v: Participant[]) => void }) {
  const [v, setV] = useState<Participant[]>([])
  return <ParticipantPicker value={v} onChange={(n) => { setV(n); onChange(n) }} members={members} suggestions={['Saniya', 'Om Akolkar']} />
}

describe('ParticipantPicker', () => {
  it('links a typed first name to the matching member', () => {
    const spy = vi.fn()
    render(<Harness onChange={spy} />)
    const input = screen.getByLabelText('Add participant')
    fireEvent.change(input, { target: { value: 'Om' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(spy).toHaveBeenLastCalledWith([{ memberId: 'm1', displayName: 'Om' }])
  })

  it('adds names suggested from the transcript as name-only participants, without duplicates', () => {
    const spy = vi.fn()
    render(<Harness onChange={spy} />)
    fireEvent.click(screen.getByRole('button', { name: 'Saniya' }))
    expect(spy).toHaveBeenLastCalledWith([{ memberId: null, displayName: 'Saniya' }])
    expect(screen.queryByRole('button', { name: 'Saniya' })).not.toBeInTheDocument()
  })
})

describe('TranscriptView', () => {
  it('numbers lines and separates the speaker from what they said', () => {
    render(<TranscriptView text={'Sprint planning\n[00:01:10] Om: I will complete the API by Friday.'} speakers={['Om']} />)
    expect(screen.getByText('Om')).toHaveClass('font-semibold')
    expect(screen.getByText('I will complete the API by Friday.')).toHaveClass('font-serif')
    expect(screen.getByText('2')).toBeInTheDocument()
  })
})
