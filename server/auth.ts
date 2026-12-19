import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db, getConfig, setConfig } from './db.ts';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  return process.env.SESSION_SECRET || EPHEMERAL_SECRET;
}

export type UserRole = 'viewer' | 'distributor' | 'admin';
export type DistributorStatus = 'none' | 'pending' | 'approved' | 'rejected';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  distributorStatus: DistributorStatus;
  distributorRequestNote: string;
  distributorRejectionReason: string;
  companyName: string | null;
  bio: string;
  walletCredits: number;
  isActive: boolean;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, expectedHash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expectedBuf);
}

interface TokenPayload {
  sub: string;
  role: UserRole;
  exp: number;
}

export function signToken(userId: string, role: UserRole): string {
  const payload: TokenPayload = {
    sub: userId,
    role,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

export function verifyToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.sub || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function loadUserById(userId: string): AuthUser | null {
  const row = db
    .prepare(
      `SELECT id, email, display_name, role, distributor_status, distributor_request_note,
              distributor_rejection_reason, company_name, bio, wallet_credits, is_active
       FROM users WHERE id = ?`
    )
    .get(userId) as
    | {
        id: string;
        email: string;
        display_name: string;
        role: UserRole;
        distributor_status: DistributorStatus | null;
        distributor_request_note: string | null;
        distributor_rejection_reason: string | null;
        company_name: string | null;
        bio: string | null;
        wallet_credits: number;
        is_active: number;
      }
    | undefined;
  if (!row || row.is_active !== 1) return null;
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    distributorStatus: row.distributor_status || (row.role === 'distributor' ? 'approved' : 'none'),
    distributorRequestNote: row.distributor_request_note || '',
    distributorRejectionReason: row.distributor_rejection_reason || '',
    companyName: row.company_name,
    bio: row.bio || '',
    walletCredits: row.wallet_credits,
    isActive: row.is_active === 1,
  };
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : null;
  return queryToken || null;
}

export function optionalAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (token) {
    const payload = verifyToken(token);
    if (payload) {
      const user = loadUserById(payload.sub);
      if (user) {
        req.user = user;
      }
    }
  }
  next();
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  optionalAuth(req, res, () => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    next();
  });
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    requireAuth(req, res, () => {
      if (!req.user || !roles.includes(req.user.role)) {
        res.status(403).json({
          error:
            roles.includes('distributor') && req.user?.distributorStatus === 'pending'
              ? 'Your distributor application is pending admin approval.'
              : 'Approved distributor or administrator access is required for this workspace.',
        });
        return;
      }
      if (
        req.user.role === 'distributor' &&
        roles.includes('distributor') &&
        req.user.distributorStatus !== 'approved'
      ) {
        res.status(403).json({
          error: 'Your distributor account must be approved by an administrator first.',
        });
        return;
      }
      next();
    });
  };
}

export function getAdminBootstrapStatus(): { configuredViaEnv: boolean; claimed: boolean } {
  const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
  const claimedHash = getConfig('admin_claimed_hash');
  return {
    configuredViaEnv: envPasscode.length > 0,
    claimed: Boolean(claimedHash),
  };
}

export function verifyAdminPasscode(passcode: string): boolean {
  const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
  if (envPasscode.length > 0) {
    const a = Buffer.from(passcode);
    const b = Buffer.from(envPasscode);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  const claimedHash = getConfig('admin_claimed_hash');
  const claimedSalt = getConfig('admin_claimed_salt');
  if (!claimedHash || !claimedSalt) {
    return false;
  }
  return verifyPassword(passcode, claimedHash, claimedSalt);
}

export function claimAdminPasscodeOnce(passcode: string): boolean {
  const status = getAdminBootstrapStatus();
  if (status.configuredViaEnv || status.claimed) {
    return false;
  }
  const { hash, salt } = hashPassword(passcode);
  setConfig('admin_claimed_hash', hash);
  setConfig('admin_claimed_salt', salt);
  return true;
}
