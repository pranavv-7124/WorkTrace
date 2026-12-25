import { describe, expect, it } from 'vitest';
import { topoSort } from './copy-legacy.js';

describe('copying to a new database', () => {
  it('puts parents before children', () => {
    const order = topoSort(['comments', 'commitments', 'organizations', 'users'], [
      { child: 'comments', parent: 'commitments' }, { child: 'commitments', parent: 'organizations' },
      { child: 'comments', parent: 'users' }, { child: 'commitments', parent: 'users' },
    ]);
    expect(order.indexOf('organizations')).toBeLessThan(order.indexOf('commitments'));
    expect(order.indexOf('users')).toBeLessThan(order.indexOf('comments'));
    expect(order.indexOf('commitments')).toBeLessThan(order.indexOf('comments'));
  });

  it('refuses a cycle instead of copying part of the data', () => {
    expect(() => topoSort(['a', 'b'], [{ child: 'a', parent: 'b' }, { child: 'b', parent: 'a' }])).toThrow(/cycle/);
  });
});
