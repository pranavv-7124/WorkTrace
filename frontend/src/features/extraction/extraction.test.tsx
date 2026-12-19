import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ExtractedItemCard } from './ExtractedItemCard'
import type { ExtractedItem } from '@/features/workspace/api'

const base: ExtractedItem = {
  id: 'i1', type: 'COMMITMENT', description: 'Complete the backend authentication API', ownerText: 'Om', ownerMemberId: 'm1', ownerName: 'Om Akolkar',
  deadlineExpression: 'by Friday', deadlineResolved: '2026-12-18', deadlineConfidence: 0.85, condition: null, dependsOnText: null,
  evidenceText: 'I will complete the backend authentication API by Friday.', speaker: 'Om', lineNumber: 5, documentId: 'd1', confidence: 0.8,
  signals: { evidence_matched: true, owner_supported: true, owner_linked_to_member: true, deadline_resolved: true }, explicitFields: ['owner', 'deadline'],
  reviewStatus: 'PENDING', jobId: 'j1',
}

describe('ExtractedItemCard', () => {
  it('shows the owner, the phrase and the computed date, and the evidence', () => {
    render(<ExtractedItemCard item={base} />)
    expect(screen.getByText('Om Akolkar')).toBeInTheDocument()
    expect(screen.getByText(/“by Friday”/)).toBeInTheDocument()
    expect(screen.getByText('I will complete the backend authentication API by Friday.')).toHaveClass('font-serif')
  })

  it('flags a commitment with no stated owner instead of inventing one', () => {
    render(<ExtractedItemCard item={{ ...base, ownerText: null, ownerMemberId: null, ownerName: null, signals: { ...base.signals, owner_supported: false } }} />)
    expect(screen.getByText('No owner stated')).toBeInTheDocument()
    expect(screen.getByText('Reviewer must assign an owner')).toBeInTheDocument()
  })

  it('jumps to the transcript line when the quote is clicked', () => {
    const spy = vi.fn()
    render(<ExtractedItemCard item={base} onShowInTranscript={spy} />)
    fireEvent.click(screen.getByText(/show in transcript/))
    expect(spy).toHaveBeenCalled()
  })
})
