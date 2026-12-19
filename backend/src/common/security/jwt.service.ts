import { Injectable } from '@nestjs/common';
import { jwtVerify, SignJWT } from 'jose';
import { env } from '../../config/env.js';

export interface AccessClaims { sub: string; email: string; sa?: boolean }

const key = new TextEncoder().encode(env.JWT_SECRET);
const ISSUER = 'worktrace-api';
const AUDIENCE = 'worktrace-web';

@Injectable()
export class JwtService {
  async signAccess(claims: AccessClaims): Promise<{ token: string; expiresIn: number }> {
    const expiresIn = env.JWT_ACCESS_TTL_MINUTES * 60;
    const token = await new SignJWT({ email: claims.email, ...(claims.sa ? { sa: true } : {}) })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(claims.sub)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${expiresIn}s`)
      .sign(key);
    return { token, expiresIn };
  }

  async verifyAccess(token: string): Promise<AccessClaims> {
    const { payload } = await jwtVerify(token, key, { issuer: ISSUER, audience: AUDIENCE, algorithms: ['HS256'] });
    return { sub: String(payload.sub), email: String(payload.email), sa: payload.sa === true };
  }
}
