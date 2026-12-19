import { findCycle, layers, reach } from './graph.js';
import { assessRisks, type RiskInput } from './risk.js';
import { suggestDependencies } from './suggest.js';

// migration ← api ← frontend ← testing ← release
const E = [{ from: 'api', to: 'mig' }, { from: 'fe', to: 'api' }, { from: 'test', to: 'fe' }, { from: 'rel', to: 'test' }];

describe('dependency graph', () => {
  it('detects a cycle and explains it', () => {
    expect(findCycle(E, 'mig', 'rel')).toEqual(['mig', 'rel', 'test', 'fe', 'api', 'mig']);
    expect(findCycle(E, 'rel', 'mig')).toBeNull();
    expect(findCycle(E, 'x', 'x')).toEqual(['x', 'x']);
  });
  it('finds everything downstream with distances and paths', () => {
    expect(reach(E, 'mig', 'down').map((r) => [r.id, r.depth])).toEqual([['api', 1], ['fe', 2], ['test', 3], ['rel', 4]]);
    expect(reach(E, 'fe', 'up').map((r) => r.id)).toEqual(['api', 'mig']);
    expect(reach(E, 'mig', 'down')[1].via).toEqual(['mig', 'api', 'fe']);
  });
  it('lays prerequisites out to the left', () => {
    const l = layers(['rel', 'mig', 'api', 'fe', 'test', 'solo'], E);
    expect([l.get('mig'), l.get('api'), l.get('rel'), l.get('solo')]).toEqual([0, 1, 4, 0]);
  });
});

describe('risk rules', () => {
  const now = new Date('2026-12-20T09:00:00Z');
  const base = { ownerMemberId: 'm', deadlineChanges: 0, confirmedAt: '2026-12-01', lastProgressAt: null } as const;
  const items: RiskInput[] = [
    { ...base, id: 'mig', title: 'Database migration', status: 'IN_PROGRESS', deadline: '2026-12-17' },   // overdue
    { ...base, id: 'api', title: 'Auth API', status: 'CONFIRMED', deadline: '2026-12-18' },                  // overdue too
    { ...base, id: 'fe', title: 'Frontend integration', status: 'CONFIRMED', deadline: '2026-12-30' },       // upstream delayed only
    { ...base, id: 'test', title: 'Testing', status: 'CONFIRMED', deadline: null, ownerMemberId: null },     // no owner
    { ...base, id: 'rel', title: 'Release', status: 'COMPLETED', deadline: '2026-12-01' },                   // done = low
  ];
  const r = assessRisks(items, E, now);

  it('overdue is high and explains by how much', () => {
    expect(r.get('mig')!.level).toBe('HIGH');
    expect(r.get('mig')!.indicators[0].reason).toMatch(/passed 3 days ago/);
  });
  it('downstream work is flagged as possibly affected, not as late', () => {
    const fe = r.get('fe')!;
    expect(fe.level).toBe('MEDIUM');
    expect(fe.indicators.map((i) => i.code)).toEqual(['UPSTREAM_DELAYED']);
    expect(fe.indicators[0].reason).toMatch(/may be affected; it isn't necessarily late/);
    expect(fe.indicators[0].relatedIds).toEqual(['api', 'mig']);
  });
  it('missing owner is medium; completed work carries no risk', () => {
    expect(r.get('test')!.indicators.map((i) => i.code)).toContain('NO_OWNER');
    expect(r.get('rel')).toEqual({ level: 'LOW', indicators: [] });
  });
  it('flags deadlines that conflict with a prerequisite and quiet work due soon', () => {
    const rr = assessRisks([
      { ...base, id: 'a', title: 'A', status: 'CONFIRMED', deadline: '2026-12-22' },
      { ...base, id: 'b', title: 'B', status: 'CONFIRMED', deadline: '2026-12-28' },
    ], [{ from: 'a', to: 'b' }], now);
    expect(rr.get('a')!.indicators.map((i) => i.code)).toEqual(['DEADLINE_CONFLICT', 'NO_PROGRESS']);
  });
  it('unknown when there is no deadline and nothing else to go on', () => {
    expect(assessRisks([{ ...base, id: 'x', title: 'X', status: 'CONFIRMED', deadline: null }], [], now).get('x')!.level).toBe('UNKNOWN');
  });
});

describe('dependency suggestions', () => {
  it('matches “once the API is available” to the API commitment in the same project', () => {
    const s = suggestDependencies(
      [{ commitmentId: 'fe', title: 'Integrate the frontend', projectId: 'p', dependsOnText: 'The API', condition: 'once the API is available', evidence: null }],
      [{ id: 'api', title: 'Complete the backend authentication API', projectId: 'p' }, { id: 'other', title: 'Write the API docs', projectId: 'q' }],
      new Set(),
    );
    expect(s).toEqual([expect.objectContaining({ fromId: 'fe', toId: 'api', phrase: 'The API' })]);
  });
  it('does not suggest what already exists', () => {
    expect(suggestDependencies([{ commitmentId: 'fe', title: 'F', projectId: 'p', dependsOnText: 'the API', condition: null, evidence: null }],
      [{ id: 'api', title: 'Auth API', projectId: 'p' }], new Set(['fe>api']))).toEqual([]);
  });
});
