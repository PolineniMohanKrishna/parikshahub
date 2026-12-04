import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { Request, Response, NextFunction } from 'express';
import { getConfig } from './env';

export type UserRole =
  | 'CANDIDATE'
  | 'ADMIN'
  | 'SUBJECT_EXPERT'
  | 'REVIEWER'
  | 'DEPARTMENT'
  | 'HUB';

export interface AuthClaims {
  sub: string;
  email: string;
  role: UserRole;
  jti?: string;
  departmentId?: string;
  hubId?: string;
}

const revokedTokenIds = new Set<string>();

export function revokeTokenId(jti?: string): void {
  if (jti) revokedTokenIds.add(jti);
}

export function isTokenRevoked(jti?: string): boolean {
  return Boolean(jti && revokedTokenIds.has(jti));
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthClaims;
    }
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function signToken(claims: AuthClaims): string {
  const { jwtSecret } = getConfig();
  const jti = claims.jti || crypto.randomUUID();
  return jwt.sign({ ...claims, jti }, jwtSecret, { expiresIn: '24h' });
}

export function verifyToken(token: string): AuthClaims {
  const { jwtSecret } = getConfig();
  return jwt.verify(token, jwtSecret) as AuthClaims;
}

export function requireAuth(...allowedRoles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.header('authorization');
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    if (!token) {
      res.status(401).json({ error: 'Authentication required', traceId: req.traceId });
      return;
    }
    try {
      const claims = verifyToken(token);
      if (isTokenRevoked(claims.jti)) {
        res.status(401).json({ error: 'Token has been revoked', traceId: req.traceId });
        return;
      }
      if (allowedRoles.length > 0 && !allowedRoles.includes(claims.role)) {
        res.status(403).json({ error: 'Forbidden for role ' + claims.role, traceId: req.traceId });
        return;
      }
      req.user = claims;
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired token', traceId: req.traceId });
    }
  };
}
