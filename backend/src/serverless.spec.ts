import { describe, expect, it } from 'vitest';
import { withoutRewriteParam } from './serverless.js';

describe('serverless entry', () => {
  it('drops the path parameter a rewrite adds, keeping the real ones', () => {
    expect(withoutRewriteParam('/api/v1/organizations/o1/decisions?path=organizations%2Fo1%2Fdecisions')).toBe('/api/v1/organizations/o1/decisions');
    expect(withoutRewriteParam('/api/v1/organizations/o1/commitments?scope=mine&status=open&path=organizations%2Fo1%2Fcommitments'))
      .toBe('/api/v1/organizations/o1/commitments?scope=mine&status=open');
  });

  it('leaves a genuine path parameter and plain URLs alone', () => {
    expect(withoutRewriteParam('/api/v1/search?path=docs%2Fa')).toBe('/api/v1/search?path=docs%2Fa');
    expect(withoutRewriteParam('/api/v1/health')).toBe('/api/v1/health');
  });
});
