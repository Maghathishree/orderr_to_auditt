import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { Request, Response, NextFunction } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';

export type UserRole = 'salesman' | 'admin' | 'production' | 'accountant' | 'owner';

export interface AuthenticatedUser {
  id: number;
  uid: string;
  username: string;
  email: string;
  fullName: string;
  role: UserRole;
  assignedRegion: string;
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
}

const EPHEMERAL_FALLBACK = crypto.randomBytes(32).toString('hex');
function getSessionSecret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (process.env.SQL_PASSWORD) {
    return crypto
      .createHmac('sha256', process.env.SQL_PASSWORD)
      .update(`ota-session:${process.env.SQL_DB_NAME || 'postgres'}`)
      .digest('hex');
  }
  return EPHEMERAL_FALLBACK;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function signSessionToken(user: { id: number; uid: string; role: string }): string {
  const payload = {
    sub: user.id,
    uid: user.uid,
    role: user.role,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');
  return `ota.${payloadB64}.${sig}`;
}

function verifySessionToken(token: string): { sub: number; uid: string; role: string } | null {
  if (!token.startsWith('ota.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payloadB64, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!parsed.exp || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function getOrCreateFirebaseUser(uid: string, email: string) {
  const [existing] = await db.select().from(users).where(eq(users.uid, String(uid)));
  if (existing) return existing;

  const [existingByEmail] = await db.select().from(users).where(eq(users.email, String(email)));
  if (existingByEmail) {
    const [updated] = await db
      .update(users)
      .set({ uid: String(uid), updatedAt: new Date() })
      .where(eq(users.id, existingByEmail.id))
      .returning();
    return updated ?? existingByEmail;
  }

  const uniqueUsername = `owner_${String(uid).slice(0, 6).toLowerCase()}`;
  const now = new Date();
  const [upserted] = await db
    .insert(users)
    .values({
      uid: String(uid),
      username: uniqueUsername,
      email: String(email),
      fullName: 'Owner',
      role: 'owner',
      passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
      phone: '',
      assignedRegion: '',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: {
        email: String(email),
        updatedAt: now,
      },
    })
    .returning();

  if (!upserted) {
    throw new Error('Failed to create or retrieve Firebase user.');
  }
  return upserted;
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  const token = authHeader.slice('Bearer '.length).trim();

  if (token.startsWith('ota.')) {
    const payload = verifySessionToken(token);
    if (!payload) {
      return res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    }
    try {
      const [u] = await db.select().from(users).where(eq(users.id, Number(payload.sub)));
      if (!u || !u.isActive) {
        return res.status(401).json({ error: 'Account inactive or not found.' });
      }
      req.authUser = {
        id: u.id,
        uid: u.uid,
        username: u.username,
        email: u.email,
        fullName: u.fullName,
        role: u.role as UserRole,
        assignedRegion: u.assignedRegion || '',
      };
      return next();
    } catch (err) {
      console.error('Auth database lookup failed:', err);
      return res.status(503).json({ error: 'Database temporarily unavailable. Please retry.' });
    }
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const dbUser = await getOrCreateFirebaseUser(
      decoded.uid,
      decoded.email || `${decoded.uid}@firebase.local`
    );
    if (!dbUser.isActive) {
      return res.status(403).json({ error: 'User account is disabled.' });
    }
    req.authUser = {
      id: dbUser.id,
      uid: dbUser.uid,
      username: dbUser.username,
      email: dbUser.email,
      fullName: dbUser.fullName,
      role: dbUser.role as UserRole,
      assignedRegion: dbUser.assignedRegion || '',
    };
    return next();
  } catch (err) {
    console.error('Token verification failed:', err);
    return res.status(401).json({ error: 'Invalid authentication token.' });
  }
};

export function requireRole(...allowedRoles: UserRole[]) {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    const checkRole = () => {
      if (!req.authUser) {
        return res.status(401).json({ error: 'Authentication required.' });
      }
      if (!allowedRoles.includes(req.authUser.role)) {
        return res.status(403).json({
          error: `Access denied. Role '${req.authUser.role}' cannot perform this action.`,
        });
      }
      return next();
    };

    if (req.authUser) {
      return checkRole();
    }
    return requireAuth(req, res, checkRole);
  };
}
