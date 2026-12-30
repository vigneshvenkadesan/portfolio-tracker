import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import type { AuthProviderType, AuthUser } from '../../shared/types.ts';
import { isMongoConnected } from '../lib/mongodb.ts';
import {
  FolioGoalMappingModel,
  GoalModel,
  HoldingModel,
  InvestmentModel,
  PasswordResetTokenModel,
  PortfolioSnapshotModel,
  RedemptionModel,
  SessionModel,
  SipScheduleModel,
  UserModel,
  UserSettingsModel,
} from '../models/schemas.ts';
import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  parseCookieHeader,
  RESET_TOKEN_TTL_MS,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  verifyPassword,
} from './crypto.ts';

export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
  }
}

interface LocalAuthUser {
  _id: string;
  name: string;
  email: string;
  passwordHash: string | null;
  providers: AuthProviderType[];
  googleSub?: string;
  image: string | null;
  role: 'admin' | 'user';
  createdAt: string;
  updatedAt: string;
}

interface LocalSession {
  tokenHash: string;
  userId: string;
  userAgent: string;
  expiresAt: string;
  createdAt: string;
}

interface LocalResetToken {
  tokenHash: string;
  userId: string;
  expiresAt: string;
  usedAt: string | null;
}

interface LocalAuthDb {
  users: LocalAuthUser[];
  sessions: LocalSession[];
  resetTokens: LocalResetToken[];
}

const LOCAL_AUTH_FILE = path.join(process.cwd(), '.data', 'glidepath-auth.json');

function readLocalAuth(): LocalAuthDb {
  try {
    if (!fs.existsSync(LOCAL_AUTH_FILE)) {
      return { users: [], sessions: [], resetTokens: [] };
    }
    const raw = fs.readFileSync(LOCAL_AUTH_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<LocalAuthDb>;
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      resetTokens: Array.isArray(parsed.resetTokens) ? parsed.resetTokens : [],
    };
  } catch {
    return { users: [], sessions: [], resetTokens: [] };
  }
}

function writeLocalAuth(db: LocalAuthDb): void {
  const dir = path.dirname(LOCAL_AUTH_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(LOCAL_AUTH_FILE, JSON.stringify(db, null, 2), 'utf-8');
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function serializeUser(doc: any): AuthUser {
  return {
    id: String(doc._id),
    name: String(doc.name ?? ''),
    email: String(doc.email ?? '').toLowerCase(),
    providers: Array.isArray(doc.providers) ? (doc.providers as AuthProviderType[]) : ['credentials'],
    image: doc.image ? String(doc.image) : null,
    role: doc.role === 'admin' ? 'admin' : 'user',
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : new Date().toISOString(),
  };
}

function normalizeEmail(email: string): string {
  return String(email ?? '').trim().toLowerCase();
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/**
 * Safely migrates legacy financial records lacking a real user ownerId (missing, null, or 'primary-owner')
 * to the initial administrator account without deleting or modifying any financial amounts.
 */
export async function migrateLegacyRecordsToUser(adminUserId: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  if (!isMongoConnected()) return counts;

  const legacyFilter = {
    $or: [
      { ownerId: 'primary-owner' },
      { ownerId: null },
      { ownerId: '' },
      { ownerId: { $exists: false } },
    ],
  };

  const targets: Array<[string, mongoose.Model<unknown>]> = [
    ['goals', GoalModel],
    ['investments', InvestmentModel],
    ['redemptions', RedemptionModel],
    ['holdings', HoldingModel],
    ['folioGoalMappings', FolioGoalMappingModel],
    ['portfolioSnapshots', PortfolioSnapshotModel],
    ['sipSchedules', SipScheduleModel],
    ['userSettings', UserSettingsModel],
  ];

  for (const [name, Model] of targets) {
    const res = await Model.updateMany(legacyFilter, { $set: { ownerId: adminUserId } });
    counts[name] = res.modifiedCount ?? 0;
  }

  return counts;
}

/**
 * Creates a server-side session record storing only the SHA-256 hash of the opaque cookie token.
 */
export async function createSession(userId: string, userAgent = ''): Promise<string> {
  const rawToken = generateOpaqueToken();
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  if (isMongoConnected()) {
    await SessionModel.create({
      tokenHash,
      userId: new mongoose.Types.ObjectId(userId),
      userAgent: userAgent.slice(0, 300),
      expiresAt,
    });
    return rawToken;
  }

  const db = readLocalAuth();
  db.sessions = db.sessions.filter((s) => new Date(s.expiresAt).getTime() > Date.now());
  db.sessions.push({
    tokenHash,
    userId,
    userAgent: userAgent.slice(0, 300),
    expiresAt: expiresAt.toISOString(),
    createdAt: new Date().toISOString(),
  });
  writeLocalAuth(db);
  return rawToken;
}

/**
 * Resolves the authenticated session & sanitized user strictly from the HTTP-only cookie.
 */
export async function getSessionFromToken(rawToken: string | null | undefined): Promise<{
  userId: string;
  user: AuthUser;
} | null> {
  if (!rawToken || rawToken.length < 16) return null;
  const tokenHash = hashToken(rawToken);

  if (isMongoConnected()) {
    const session = await SessionModel.findOne({ tokenHash }).lean();
    if (!session || new Date(session.expiresAt).getTime() <= Date.now()) {
      return null;
    }
    const userDoc = await UserModel.findById(session.userId).lean();
    if (!userDoc) return null;
    const user = serializeUser(userDoc);
    return { userId: user.id, user };
  }

  const db = readLocalAuth();
  const session = db.sessions.find((s) => s.tokenHash === tokenHash);
  if (!session || new Date(session.expiresAt).getTime() <= Date.now()) return null;
  const userDoc = db.users.find((u) => u._id === session.userId);
  if (!userDoc) return null;
  const user = serializeUser(userDoc);
  return { userId: user.id, user };
}

export async function getSessionFromRequest(request: Request): Promise<{
  userId: string;
  user: AuthUser;
} | null> {
  const token = parseCookieHeader(request.headers.get('cookie'), SESSION_COOKIE_NAME);
  return getSessionFromToken(token);
}

export async function revokeSession(rawToken: string | null | undefined): Promise<void> {
  if (!rawToken) return;
  const tokenHash = hashToken(rawToken);
  if (isMongoConnected()) {
    await SessionModel.deleteOne({ tokenHash });
    return;
  }
  const db = readLocalAuth();
  db.sessions = db.sessions.filter((s) => s.tokenHash !== tokenHash);
  writeLocalAuth(db);
}

export async function revokeAllUserSessions(userId: string): Promise<void> {
  if (isMongoConnected()) {
    await SessionModel.deleteMany({ userId: new mongoose.Types.ObjectId(userId) });
    return;
  }
  const db = readLocalAuth();
  db.sessions = db.sessions.filter((s) => s.userId !== userId);
  writeLocalAuth(db);
}

/**
 * Registers a new email/password account. The very first registered user becomes admin
 * and safely inherits any legacy un-migrated 'primary-owner' financial records.
 */
export async function registerWithPassword(params: {
  name: string;
  email: string;
  password: string;
  userAgent?: string;
}): Promise<{ user: AuthUser; sessionToken: string }> {
  const name = String(params.name ?? '').trim();
  const email = normalizeEmail(params.email);
  const password = String(params.password ?? '');

  if (name.length < 2) throw new AuthError('Please enter your full name (at least 2 characters).', 400);
  if (!isValidEmail(email)) throw new AuthError('Please enter a valid email address.', 400);
  if (password.length < 8) {
    throw new AuthError('Password must be at least 8 characters long.', 400);
  }

  const passwordHash = hashPassword(password);

  if (isMongoConnected()) {
    const existing = await UserModel.findOne({ email }).lean();
    if (existing) {
      if (
        Array.isArray(existing.providers) &&
        existing.providers.includes('google') &&
        !existing.providers.includes('credentials')
      ) {
        throw new AuthError(
          'An account with this email already uses Google Sign-In. Sign in with Google or use Forgot Password to set a password.',
          409
        );
      }
      throw new AuthError('An account with this email already exists.', 409);
    }

    const totalUsers = await UserModel.countDocuments();
    const role: 'admin' | 'user' = totalUsers === 0 ? 'admin' : 'user';
    const created = await UserModel.create({
      name,
      email,
      passwordHash,
      providers: ['credentials'],
      role,
    });
    const user = serializeUser(created.toObject());
    if (role === 'admin') {
      await migrateLegacyRecordsToUser(user.id);
    }
    const sessionToken = await createSession(user.id, params.userAgent);
    return { user, sessionToken };
  }

  const db = readLocalAuth();
  const existing = db.users.find((u) => u.email === email);
  if (existing) {
    throw new AuthError('An account with this email already exists.', 409);
  }
  const nowIso = new Date().toISOString();
  const role: 'admin' | 'user' = db.users.length === 0 ? 'admin' : 'user';
  const doc: LocalAuthUser = {
    _id: crypto.randomBytes(12).toString('hex'),
    name,
    email,
    passwordHash,
    providers: ['credentials'],
    image: null,
    role,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  db.users.push(doc);
  writeLocalAuth(db);
  const user = serializeUser(doc);
  const sessionToken = await createSession(user.id, params.userAgent);
  return { user, sessionToken };
}

/**
 * Authenticates an existing user via email & password using constant-time scrypt verification.
 */
export async function loginWithPassword(params: {
  email: string;
  password: string;
  userAgent?: string;
}): Promise<{ user: AuthUser; sessionToken: string }> {
  const email = normalizeEmail(params.email);
  const password = String(params.password ?? '');

  if (!isValidEmail(email) || !password) {
    throw new AuthError('Invalid email or password.', 401);
  }

  if (isMongoConnected()) {
    const doc = await UserModel.findOne({ email }).lean();
    if (!doc || !doc.passwordHash) {
      throw new AuthError('Invalid email or password.', 401);
    }
    if (!verifyPassword(password, doc.passwordHash)) {
      throw new AuthError('Invalid email or password.', 401);
    }
    const user = serializeUser(doc);
    const sessionToken = await createSession(user.id, params.userAgent);
    return { user, sessionToken };
  }

  const db = readLocalAuth();
  const doc = db.users.find((u) => u.email === email);
  if (!doc || !verifyPassword(password, doc.passwordHash)) {
    throw new AuthError('Invalid email or password.', 401);
  }
  const user = serializeUser(doc);
  const sessionToken = await createSession(user.id, params.userAgent);
  return { user, sessionToken };
}

/**
 * Signs in or links a verified Google OAuth user securely.
 */
export async function findOrCreateGoogleUser(params: {
  sub: string;
  email: string;
  name: string;
  picture: string | null;
  emailVerified: boolean;
  userAgent?: string;
}): Promise<{ user: AuthUser; sessionToken: string }> {
  const email = normalizeEmail(params.email);
  if (!params.emailVerified || !isValidEmail(email)) {
    throw new AuthError('Google account email is not verified.', 403);
  }

  if (isMongoConnected()) {
    let doc = await UserModel.findOne({
      $or: [{ googleSub: params.sub }, { email }],
    }).lean();

    if (doc) {
      const providers = new Set<AuthProviderType>(
        Array.isArray(doc.providers) ? doc.providers : []
      );
      providers.add('google');
      const updated = await UserModel.findByIdAndUpdate(
        doc._id,
        {
          $set: {
            googleSub: params.sub,
            providers: Array.from(providers),
            ...(params.picture && !doc.image ? { image: params.picture } : {}),
            ...(params.name && !doc.name ? { name: params.name } : {}),
          },
        },
        { new: true }
      ).lean();
      doc = updated ?? doc;
      const user = serializeUser(doc);
      const sessionToken = await createSession(user.id, params.userAgent);
      return { user, sessionToken };
    }

    const totalUsers = await UserModel.countDocuments();
    const role: 'admin' | 'user' = totalUsers === 0 ? 'admin' : 'user';
    const created = await UserModel.create({
      name: params.name.trim() || email.split('@')[0],
      email,
      passwordHash: null,
      providers: ['google'],
      googleSub: params.sub,
      image: params.picture,
      role,
    });
    const user = serializeUser(created.toObject());
    if (role === 'admin') {
      await migrateLegacyRecordsToUser(user.id);
    }
    const sessionToken = await createSession(user.id, params.userAgent);
    return { user, sessionToken };
  }

  const db = readLocalAuth();
  let doc = db.users.find((u) => u.googleSub === params.sub || u.email === email);
  const nowIso = new Date().toISOString();
  if (doc) {
    const providers = new Set<AuthProviderType>(doc.providers);
    providers.add('google');
    doc.providers = Array.from(providers);
    doc.googleSub = params.sub;
    if (!doc.image && params.picture) doc.image = params.picture;
    doc.updatedAt = nowIso;
    writeLocalAuth(db);
  } else {
    const role: 'admin' | 'user' = db.users.length === 0 ? 'admin' : 'user';
    doc = {
      _id: crypto.randomBytes(12).toString('hex'),
      name: params.name.trim() || email.split('@')[0],
      email,
      passwordHash: null,
      providers: ['google'],
      googleSub: params.sub,
      image: params.picture,
      role,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.users.push(doc);
    writeLocalAuth(db);
  }

  const user = serializeUser(doc);
  const sessionToken = await createSession(user.id, params.userAgent);
  return { user, sessionToken };
}

/**
 * Generates a single-use password reset token (1-hour expiry).
 * Dispatches via Resend when `RESEND_API_KEY` is configured; otherwise logs server-side cleanly.
 */
export async function requestPasswordReset(params: {
  email: string;
  origin: string;
}): Promise<{ dispatched: boolean; devResetUrl?: string }> {
  const email = normalizeEmail(params.email);
  if (!isValidEmail(email)) return { dispatched: true };

  let userId: string | null = null;
  if (isMongoConnected()) {
    const doc = await UserModel.findOne({ email }).lean();
    if (doc) userId = String(doc._id);
  } else {
    const db = readLocalAuth();
    const doc = db.users.find((u) => u.email === email);
    if (doc) userId = doc._id;
  }

  // Always return neutral response to prevent email enumeration
  if (!userId) return { dispatched: true };

  const rawToken = generateOpaqueToken();
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);

  if (isMongoConnected()) {
    await PasswordResetTokenModel.create({
      tokenHash,
      userId: new mongoose.Types.ObjectId(userId),
      expiresAt,
      usedAt: null,
    });
  } else {
    const db = readLocalAuth();
    db.resetTokens.push({
      tokenHash,
      userId,
      expiresAt: expiresAt.toISOString(),
      usedAt: null,
    });
    writeLocalAuth(db);
  }

  const resetUrl = `${params.origin.replace(/\/$/, '')}/reset-password?token=${encodeURIComponent(rawToken)}`;

  if (process.env.RESEND_API_KEY) {
    try {
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: process.env.EMAIL_FROM || 'GlidePath <onboarding@resend.dev>',
          to: [email],
          subject: 'Reset your GlidePath password',
          html: `<p>Click the link below to reset your GlidePath password (expires in 1 hour):</p><p><a href="${resetUrl}">${resetUrl}</a></p><p>If you didn't request this, you can safely ignore this email.</p>`,
        }),
      });
    } catch (err) {
      console.error('[GlidePath Auth] Failed sending reset email via Resend:', err);
    }
  } else {
    console.info(`[GlidePath Auth] Password reset link for ${email}: ${resetUrl}`);
  }

  return {
    dispatched: true,
    ...(process.env.NODE_ENV !== 'production' ? { devResetUrl: resetUrl } : {}),
  };
}

/**
 * Consumes a single-use reset token, updates the password hash, links credentials provider,
 * and revokes all active sessions for that user.
 */
export async function resetPasswordWithToken(params: {
  token: string;
  newPassword: string;
}): Promise<{ reset: boolean }> {
  const token = String(params.token ?? '').trim();
  const newPassword = String(params.newPassword ?? '');

  if (!token) throw new AuthError('Invalid or missing reset token.', 400);
  if (newPassword.length < 8) {
    throw new AuthError('New password must be at least 8 characters long.', 400);
  }

  const tokenHash = hashToken(token);
  const passwordHash = hashPassword(newPassword);
  const now = new Date();

  if (isMongoConnected()) {
    const tokenDoc = await PasswordResetTokenModel.findOne({ tokenHash }).lean();
    if (!tokenDoc || tokenDoc.usedAt || new Date(tokenDoc.expiresAt).getTime() <= now.getTime()) {
      throw new AuthError('This password reset link is invalid or has expired.', 400);
    }

    const claimed = await PasswordResetTokenModel.findOneAndUpdate(
      { _id: tokenDoc._id, usedAt: null },
      { $set: { usedAt: now } },
      { new: true }
    );
    if (!claimed) {
      throw new AuthError('This password reset link has already been used.', 400);
    }

    await UserModel.updateOne(
      { _id: tokenDoc.userId },
      {
        $set: { passwordHash },
        $addToSet: { providers: 'credentials' },
      }
    );
    await revokeAllUserSessions(String(tokenDoc.userId));
    return { reset: true };
  }

  const db = readLocalAuth();
  const tokenDoc = db.resetTokens.find((t) => t.tokenHash === tokenHash);
  if (!tokenDoc || tokenDoc.usedAt || new Date(tokenDoc.expiresAt).getTime() <= now.getTime()) {
    throw new AuthError('This password reset link is invalid or has expired.', 400);
  }
  tokenDoc.usedAt = now.toISOString();
  const userDoc = db.users.find((u) => u._id === tokenDoc.userId);
  if (!userDoc) throw new AuthError('User account not found.', 404);
  userDoc.passwordHash = passwordHash;
  if (!userDoc.providers.includes('credentials')) userDoc.providers.push('credentials');
  userDoc.updatedAt = now.toISOString();
  writeLocalAuth(db);
  await revokeAllUserSessions(userDoc._id);
  return { reset: true };
}

/**
 * Permanently deletes a user account, all sessions, password reset tokens,
 * and every financial record owned by that user across all 8 collections.
 * Never affects any other user's data.
 */
export async function deleteUserAccount(userId: string): Promise<{ deleted: boolean }> {
  if (!userId) throw new AuthError('Invalid user ID.', 400);

  if (isMongoConnected()) {
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      throw new AuthError('Invalid user ID.', 400);
    }
    const oid = new mongoose.Types.ObjectId(userId);
    await Promise.all([
      GoalModel.deleteMany({ ownerId: userId }),
      InvestmentModel.deleteMany({ ownerId: userId }),
      RedemptionModel.deleteMany({ ownerId: userId }),
      HoldingModel.deleteMany({ ownerId: userId }),
      FolioGoalMappingModel.deleteMany({ ownerId: userId }),
      PortfolioSnapshotModel.deleteMany({ ownerId: userId }),
      SipScheduleModel.deleteMany({ ownerId: userId }),
      UserSettingsModel.deleteMany({ ownerId: userId }),
      SessionModel.deleteMany({ userId: oid }),
      PasswordResetTokenModel.deleteMany({ userId: oid }),
    ]);
    const res = await UserModel.findByIdAndDelete(oid);
    return { deleted: Boolean(res) };
  }

  const db = readLocalAuth();
  const before = db.users.length;
  db.users = db.users.filter((u) => u._id !== userId);
  db.sessions = db.sessions.filter((s) => s.userId !== userId);
  db.resetTokens = db.resetTokens.filter((t) => t.userId !== userId);
  writeLocalAuth(db);
  return { deleted: db.users.length !== before };
}
