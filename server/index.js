require('dotenv').config();

const express = require('express');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const session = require('express-session');
const passport = require('passport');
const LocalStrategy = require('passport-local').Strategy;
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const { createClient } = require('@supabase/supabase-js');
const WebSocket = require('ws');

const app = express();
const prisma = new PrismaClient();
const port = process.env.PORT || 3001;
const isProduction = process.env.NODE_ENV === 'production';
const sessionCookieName = 'felt.sid';
if (isProduction) {
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
    throw new Error('Set SESSION_SECRET to a random value of at least 32 characters in production.');
  }
  app.set('trust proxy', 1);
}
app.use(express.json());

class PrismaSessionStore extends session.Store {
  get(sid, callback) {
    prisma.session.findUnique({ where: { sid } })
      .then(async (record) => {
        if (!record) return callback(null, null);
        if (record.expiresAt <= new Date()) {
          await prisma.session.deleteMany({ where: { sid } });
          return callback(null, null);
        }
        callback(null, JSON.parse(record.data));
      })
      .catch(callback);
  }

  set(sid, value, callback = () => {}) {
    const expiresAt = value.cookie?.expires
      ? new Date(value.cookie.expires)
      : new Date(Date.now() + (value.cookie?.maxAge || 24 * 60 * 60 * 1000));
    prisma.session.upsert({ where: { sid }, create: { sid, data: JSON.stringify(value), expiresAt }, update: { data: JSON.stringify(value), expiresAt } })
      .then(() => callback(null))
      .catch(callback);
  }

  touch(sid, value, callback) { this.set(sid, value, callback); }

  destroy(sid, callback = () => {}) {
    prisma.session.deleteMany({ where: { sid } }).then(() => callback(null)).catch(callback);
  }
}

app.use(session({
  name: sessionCookieName,
  secret: process.env.SESSION_SECRET || 'local-development-secret-change-before-deploying',
  store: new PrismaSessionStore(),
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: isProduction, maxAge: 7 * 24 * 60 * 60 * 1000 },
}));

passport.use(new LocalStrategy({ usernameField: 'email', passwordField: 'password' }, async (email, password, done) => {
  try {
    const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) return done(null, false, { message: 'Email or password is incorrect.' });
    return done(null, user);
  } catch (error) { return done(error); }
}));
passport.serializeUser((user, done) => done(null, user.id));
passport.deserializeUser(async (id, done) => {
  try { done(null, await prisma.user.findUnique({ where: { id } })); }
  catch (error) { done(error); }
});
app.use(passport.initialize());
app.use(passport.session());

function publicAvatarUrl(avatarPath) {
  if (!avatarPath || !process.env.SUPABASE_URL) return null;
  const baseUrl = process.env.SUPABASE_URL.replace(/\/+$/, '');
  const bucket = encodeURIComponent(process.env.SUPABASE_AVATAR_BUCKET || 'avatars');
  const objectPath = avatarPath.split('/').map(encodeURIComponent).join('/');
  return `${baseUrl}/storage/v1/object/public/${bucket}/${objectPath}`;
}

const publicUser = (user) => ({ id: user.id, email: user.email, username: user.username, createdAt: user.createdAt, avatarUrl: publicAvatarUrl(user.avatarPath) });
const requireAuth = (req, res, next) => req.isAuthenticated() ? next() : res.status(401).json({ error: 'Please log in to save your progress.' });

let supabaseStorageClient;
let supabaseStorageClientConfig;
let supabaseAvatarBucketReady = false;

function supabaseStorageConfig() {
  const baseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, '');
  const apiKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!baseUrl || !apiKey) return null;
  const bucket = process.env.SUPABASE_AVATAR_BUCKET || 'avatars';
  const clientConfig = `${baseUrl}:${apiKey}:${bucket}`;
  if (clientConfig !== supabaseStorageClientConfig) {
    supabaseStorageClient = createClient(baseUrl, apiKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
      realtime: { transport: WebSocket },
    });
    supabaseStorageClientConfig = clientConfig;
    supabaseAvatarBucketReady = false;
  }
  return { baseUrl, bucket, storage: supabaseStorageClient.storage.from(bucket) };
}

async function ensureAvatarBucket(config) {
  if (supabaseAvatarBucketReady) return;
  const { data: existingBucket, error: lookupError } = await supabaseStorageClient.storage.getBucket(config.bucket);
  if (!lookupError && existingBucket) {
    if (!existingBucket.public) throw new Error(`The Supabase bucket "${config.bucket}" must be public for profile pictures.`);
    supabaseAvatarBucketReady = true;
    return;
  }

  const { error: createError } = await supabaseStorageClient.storage.createBucket(config.bucket, {
    public: true,
    fileSizeLimit: 5 * 1024 * 1024,
    allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
  });
  if (createError) {
    const { data: bucketAfterCreate, error: verifyError } = await supabaseStorageClient.storage.getBucket(config.bucket);
    if (verifyError || !bucketAfterCreate?.public) throw createError;
  }
  supabaseAvatarBucketReady = true;
}

function avatarExtension(buffer, declaredType) {
  if (declaredType === 'image/jpeg' && buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (declaredType === 'image/png' && buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (declaredType === 'image/webp' && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

async function deleteAvatarObject(config, objectPath) {
  const { error } = await config.storage.remove([objectPath]);
  if (error) throw error;
}

async function getProgressStats(userId, client = prisma) {
  const [attempts, imports, playDays] = await Promise.all([
    client.handAttempt.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } }),
    client.progressImport.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } }),
    client.playDay.findMany({ where: { userId }, select: { date: true } }),
  ]);
  const hands = attempts.length + imports.reduce((total, entry) => total + entry.hands, 0);
  const correct = attempts.filter((attempt) => attempt.isCorrect).length + imports.reduce((total, entry) => total + entry.correct, 0);
  const activeDays = new Set([...attempts.map((attempt) => attempt.createdAt.toISOString().slice(0, 10)), ...playDays.map((day) => day.date)]);
  const cursor = new Date();
  cursor.setUTCHours(0, 0, 0, 0);
  if (!activeDays.has(cursor.toISOString().slice(0, 10))) cursor.setUTCDate(cursor.getUTCDate() - 1);
  let streak = 0;
  while (activeDays.has(cursor.toISOString().slice(0, 10))) {
    streak += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return { hands, correct, accuracy: hands ? Math.round((correct / hands) * 100) : 0, streak };
}

app.get('/api/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true, database: 'connected' });
  } catch (error) {
    res.status(503).json({ ok: false, database: 'unavailable', error: process.env.NODE_ENV === 'production' ? 'Database unavailable.' : error.message });
  }
});
app.get('/api/auth/me', (req, res) => res.json({ user: req.user ? publicUser(req.user) : null }));

app.get('/api/auth/availability', async (req, res, next) => {
  try {
    const email = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
    const username = typeof req.query.username === 'string' ? req.query.username.trim().toLowerCase() : '';
    const [emailMatch, usernameMatch] = await Promise.all([
      email ? prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true } }) : null,
      username ? prisma.user.findFirst({ where: { username: { equals: username, mode: 'insensitive' } }, select: { id: true } }) : null,
    ]);
    res.json({ emailAvailable: !emailMatch, usernameAvailable: !usernameMatch });
  } catch (error) { next(error); }
});

app.post('/api/auth/register', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const username = String(req.body.username || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) return res.status(400).json({ error: 'Username must be 3–24 letters, numbers, or underscores.' });
    if (password.length < 8 || password.length > 128) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    const [emailMatch, usernameMatch] = await Promise.all([
      prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true } }),
      prisma.user.findFirst({ where: { username: { equals: username, mode: 'insensitive' } }, select: { id: true } }),
    ]);
    if (emailMatch) return res.status(409).json({ error: 'That email is already registered.' });
    if (usernameMatch) return res.status(409).json({ error: 'That username is already taken.' });
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await prisma.user.create({ data: { email, username, passwordHash } });
    req.logIn(user, (error) => {
      if (error) return next(error);
      res.status(201).json({ user: publicUser(user) });
    });
  } catch (error) {
    if (error.code === 'P2002') return res.status(409).json({ error: 'That email or username is already in use. Please choose another.' });
    next(error);
  }
});

app.post('/api/auth/login', (req, res, next) => {
  passport.authenticate('local', (error, user, info) => {
    if (error) return next(error);
    if (!user) return res.status(401).json({ error: info?.message || 'Unable to log in.' });
    req.logIn(user, (loginError) => {
      if (loginError) return next(loginError);
      res.json({ user: publicUser(user) });
    });
  })(req, res, next);
});

app.post('/api/auth/logout', (req, res, next) => {
  req.logout((logoutError) => {
    if (logoutError) return next(logoutError);
    req.session.destroy((sessionError) => {
      if (sessionError) return next(sessionError);
      res.clearCookie(sessionCookieName, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' });
      res.json({ ok: true });
    });
  });
});

app.patch('/api/profile', requireAuth, async (req, res, next) => {
  try {
    const username = String(req.body.username || '').trim().toLowerCase();
    const email = String(req.body.email || '').trim().toLowerCase();
    const currentPassword = String(req.body.currentPassword || '');
    const newPassword = String(req.body.newPassword || '');
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) return res.status(400).json({ error: 'Username must be 3–24 letters, numbers, or underscores.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    const [emailMatch, usernameMatch] = await Promise.all([
      prisma.user.findFirst({ where: { id: { not: req.user.id }, email: { equals: email, mode: 'insensitive' } }, select: { id: true } }),
      prisma.user.findFirst({ where: { id: { not: req.user.id }, username: { equals: username, mode: 'insensitive' } }, select: { id: true } }),
    ]);
    if (emailMatch) return res.status(409).json({ error: 'That email is already in use.' });
    if (usernameMatch) return res.status(409).json({ error: 'That username is already in use.' });

    const update = { username, email };
    if (newPassword) {
      if (newPassword.length < 8 || newPassword.length > 128) return res.status(400).json({ error: 'New password must be at least 8 characters.' });
      if (!currentPassword) return res.status(400).json({ error: 'Enter your current password to set a new one.' });
      const user = await prisma.user.findUnique({ where: { id: req.user.id } });
      if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) return res.status(400).json({ error: 'Your current password is incorrect.' });
      update.passwordHash = await bcrypt.hash(newPassword, 12);
    }

    const user = await prisma.user.update({ where: { id: req.user.id }, data: update });
    res.json({ user: publicUser(user) });
  } catch (error) {
    if (error.code === 'P2002') return res.status(409).json({ error: 'That username or email is already in use.' });
    next(error);
  }
});

app.put('/api/profile/avatar', requireAuth, express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '5mb' }), async (req, res, next) => {
  let uploadedPath;
  let storageConfig;
  try {
    storageConfig = supabaseStorageConfig();
    if (!storageConfig) return res.status(503).json({ error: 'Profile picture storage is not configured yet.' });
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: 'Choose a JPG, PNG, or WebP image.' });
    const declaredType = String(req.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const extension = avatarExtension(req.body, declaredType);
    if (!extension) return res.status(415).json({ error: 'The image must be a valid JPG, PNG, or WebP file.' });

    await ensureAvatarBucket(storageConfig);
    const objectPath = `${req.user.id}/${crypto.randomUUID()}.${extension}`;
    const { error: uploadError } = await storageConfig.storage.upload(objectPath, req.body, {
      contentType: declaredType,
      cacheControl: '3600',
      upsert: false,
    });
    if (uploadError) {
      console.error('Supabase avatar upload failed:', uploadError.message);
      return res.status(502).json({ error: 'Could not upload your profile picture. Check the Supabase Storage setup.' });
    }
    uploadedPath = objectPath;

    const previousPath = req.user.avatarPath;
    const user = await prisma.user.update({ where: { id: req.user.id }, data: { avatarPath: objectPath } });
    if (previousPath && previousPath.startsWith(`${req.user.id}/`) && previousPath !== objectPath) {
      try {
        await deleteAvatarObject(storageConfig, previousPath);
      } catch (error) { console.warn('Could not remove the previous profile picture:', error.message); }
    }
    res.json({ user: publicUser(user) });
  } catch (error) {
    if (uploadedPath && storageConfig) {
      try { await deleteAvatarObject(storageConfig, uploadedPath); } catch { /* The upload can be cleaned up manually if Storage is unavailable. */ }
    }
    next(error);
  }
});

app.get('/api/progress', requireAuth, async (req, res, next) => {
  try {
    res.json({ stats: await getProgressStats(req.user.id) });
  } catch (error) { next(error); }
});

app.post('/api/progress/import', requireAuth, async (req, res, next) => {
  try {
    const { transferId, hands, correct, streak, playDates } = req.body;
    const modeStats = req.body.modeStats && typeof req.body.modeStats === 'object' ? req.body.modeStats : {};
    const byMode = Object.fromEntries(['easy', 'medium', 'hard'].map((mode) => {
      const value = modeStats[mode] || {};
      return [mode, { hands: value.hands ?? 0, correct: value.correct ?? 0 }];
    }));
    const dates = Array.isArray(playDates) ? [...new Set(playDates)] : [];
    if (typeof transferId !== 'string' || transferId.length < 8 || transferId.length > 100 ||
      !Number.isInteger(hands) || hands < 1 || hands > 100000 ||
      !Number.isInteger(correct) || correct < 0 || correct > hands ||
      !Number.isInteger(streak) || streak < 0 || streak > hands ||
      Object.values(byMode).some((value) => !Number.isInteger(value.hands) || value.hands < 0 || !Number.isInteger(value.correct) || value.correct < 0 || value.correct > value.hands) ||
      Object.values(byMode).reduce((total, value) => total + value.hands, 0) > hands ||
      Object.values(byMode).reduce((total, value) => total + value.correct, 0) > correct ||
      (playDates !== undefined && !Array.isArray(playDates)) || dates.length > 3660) {
      return res.status(400).json({ error: 'Guest progress is invalid.' });
    }
    const today = new Date().toISOString().slice(0, 10);
    if (dates.some((date) => typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00.000Z`)) || new Date(`${date}T00:00:00.000Z`).toISOString().slice(0, 10) !== date || date > today)) {
      return res.status(400).json({ error: 'Guest play dates are invalid.' });
    }
    const uniqueWhere = { userId_transferId: { userId: req.user.id, transferId } };
    const existing = await prisma.progressImport.findUnique({ where: uniqueWhere });
    if (!existing) {
      const current = await getProgressStats(req.user.id);
      try {
        await prisma.progressImport.create({ data: {
          userId: req.user.id, transferId, hands, correct,
          easyHands: byMode.easy.hands, easyCorrect: byMode.easy.correct,
          mediumHands: byMode.medium.hands, mediumCorrect: byMode.medium.correct,
          hardHands: byMode.hard.hands, hardCorrect: byMode.hard.correct,
          streak,
          resultingStreak: streak < hands ? streak : current.streak + streak,
        } });
      } catch (error) {
        if (error.code !== 'P2002') throw error;
      }
    }
    if (dates.length) await prisma.playDay.createMany({ data: dates.map((date) => ({ userId: req.user.id, date })), skipDuplicates: true });
    res.json({ stats: await getProgressStats(req.user.id) });
  } catch (error) { next(error); }
});

app.post('/api/attempts', requireAuth, async (req, res, next) => {
  try {
    const { mode, position, hand, action, recommended, potOdds, potOddsGuess, betSize } = req.body;
    if (![mode, position, hand, action, recommended].every((value) => typeof value === 'string')) {
      return res.status(400).json({ error: 'mode, position, hand, action and recommended are required.' });
    }
    const actionCorrect = action === recommended;
    const oddsCorrect = !Number.isFinite(potOddsGuess) || potOddsGuess === potOdds;
    const attempt = await prisma.handAttempt.create({ data: {
      userId: req.user.id, mode, position, hand, action, recommended, actionCorrect,
      isCorrect: actionCorrect && oddsCorrect,
      potOdds: Number.isFinite(potOdds) ? potOdds : null,
      potOddsGuess: Number.isFinite(potOddsGuess) ? potOddsGuess : null,
      betSize: Number.isFinite(betSize) ? betSize : null,
    } });
    res.status(201).json({ correct: attempt.isCorrect });
  } catch (error) { next(error); }
});

app.get('/api/leaderboard/player-search', async (req, res, next) => {
  try {
    const username = typeof req.query.username === 'string' ? req.query.username.trim().slice(0, 40) : '';
    if (username.length < 2) return res.json([]);
    const requestedRank = req.query.rank ? Number(req.query.rank) : null;
    if (requestedRank !== null && (!Number.isInteger(requestedRank) || requestedRank < 1)) return res.json([]);
    const users = await prisma.user.findMany({
      select: {
        username: true,
        avatarPath: true,
        attempts: { select: { mode: true, isCorrect: true, createdAt: true } },
        progressImports: { select: { hands: true, correct: true, easyHands: true, easyCorrect: true, mediumHands: true, mediumCorrect: true, hardHands: true, hardCorrect: true } },
        playDays: { select: { date: true } },
      },
    });
    const rankedUsers = users.map((user) => {
      const hands = user.attempts.length + user.progressImports.reduce((total, entry) => total + entry.hands, 0);
      const correct = user.attempts.filter((attempt) => attempt.isCorrect).length + user.progressImports.reduce((total, entry) => total + entry.correct, 0);
      return { username: user.username, hands, correct, accuracy: hands ? Math.round((correct / hands) * 100) : 0 };
    }).filter((player) => player.hands > 0).sort((a, b) => b.correct - a.correct || b.accuracy - a.accuracy || b.hands - a.hands || a.username.localeCompare(b.username)).map((player, index) => ({ ...player, rank: index + 1 }));
    const match = users.find((user) => user.username.toLowerCase() === username.toLowerCase());
    if (!match) return res.json([]);
    const matchedRank = rankedUsers.find((player) => player.username === match.username)?.rank ?? null;
    if (requestedRank !== null && requestedRank !== matchedRank) return res.json([]);
    const { username: playerName, avatarPath, attempts, progressImports, playDays } = match;
    const player = (() => {
      const categoryStats = Object.fromEntries(['easy', 'medium', 'hard'].map((mode) => {
        const modeAttempts = attempts.filter((attempt) => attempt.mode === mode);
        const hands = modeAttempts.length + progressImports.reduce((total, entry) => total + entry[`${mode}Hands`], 0);
        const correct = modeAttempts.filter((attempt) => attempt.isCorrect).length + progressImports.reduce((total, entry) => total + entry[`${mode}Correct`], 0);
        return [mode, { hands, correct, accuracy: hands ? Math.round((correct / hands) * 100) : 0 }];
      }));
      const hands = attempts.length + progressImports.reduce((total, entry) => total + entry.hands, 0);
      const correct = attempts.filter((attempt) => attempt.isCorrect).length + progressImports.reduce((total, entry) => total + entry.correct, 0);
      const activeDays = new Set([...attempts.map((attempt) => attempt.createdAt.toISOString().slice(0, 10)), ...playDays.map((day) => day.date)]);
      const cursor = new Date();
      cursor.setUTCHours(0, 0, 0, 0);
      if (!activeDays.has(cursor.toISOString().slice(0, 10))) cursor.setUTCDate(cursor.getUTCDate() - 1);
      let streak = 0;
      while (activeDays.has(cursor.toISOString().slice(0, 10))) {
        streak += 1;
        cursor.setUTCDate(cursor.getUTCDate() - 1);
      }
      return { username: playerName, avatarUrl: publicAvatarUrl(avatarPath), overall: { hands, correct, accuracy: hands ? Math.round((correct / hands) * 100) : 0 }, modes: categoryStats, streak, overallRank: matchedRank };
    })();
    res.json([player]);
  } catch (error) { next(error); }
});

app.get('/api/leaderboard', async (req, res, next) => {
  try {
    const mode = req.query.mode || 'overall';
    if (!['overall', 'easy', 'medium', 'hard'].includes(mode)) return res.status(400).json({ error: 'Choose overall, easy, medium, or hard.' });
    const page = Number(req.query.page || 1);
    const position = req.query.position ? Number(req.query.position) : null;
    const usernameQuery = typeof req.query.username === 'string' ? req.query.username.trim().slice(0, 40).toLocaleLowerCase() : '';
    if (!Number.isInteger(page) || page < 1 || (position !== null && (!Number.isInteger(position) || position < 1))) {
      return res.status(400).json({ error: 'Page and position must be positive whole numbers.' });
    }
    const users = await prisma.user.findMany({ select: {
      username: true,
      attempts: { select: { mode: true, isCorrect: true } },
      progressImports: { select: { hands: true, correct: true, easyHands: true, easyCorrect: true, mediumHands: true, mediumCorrect: true, hardHands: true, hardCorrect: true } },
    } });
    const rankedRows = users.map(({ username, attempts, progressImports }) => {
      const selectedAttempts = mode === 'overall' ? attempts : attempts.filter((attempt) => attempt.mode === mode);
      const importedHands = mode === 'overall' ? 'hands' : `${mode}Hands`;
      const importedCorrect = mode === 'overall' ? 'correct' : `${mode}Correct`;
      const hands = selectedAttempts.length + progressImports.reduce((total, entry) => total + entry[importedHands], 0);
      const correct = selectedAttempts.filter((attempt) => attempt.isCorrect).length + progressImports.reduce((total, entry) => total + entry[importedCorrect], 0);
      return { username, hands, correct, accuracy: hands ? Math.round((correct / hands) * 100) : 0 };
    }).filter((row) => row.hands > 0).sort((a, b) => b.correct - a.correct || b.accuracy - a.accuracy || b.hands - a.hands || a.username.localeCompare(b.username)).map((row, index) => ({ ...row, rank: index + 1 }));
    const filteredRows = rankedRows.filter((row) => (!usernameQuery || row.username.toLocaleLowerCase().includes(usernameQuery)) && (position === null || row.rank === position));
    const pageSize = 25;
    const total = filteredRows.length;
    const pageCount = Math.ceil(total / pageSize);
    res.json({ rows: filteredRows.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total, pageCount });
  } catch (error) { next(error); }
});

const clientDir = path.join(__dirname, '..', 'dist');
const clientIndex = path.join(clientDir, 'index.html');
if (fs.existsSync(clientIndex)) {
  app.use(express.static(clientDir));
  app.get('/', (_req, res) => res.sendFile(clientIndex));
  app.get(/.*/, (req, res, next) => req.path.startsWith('/api/') ? next() : res.sendFile(clientIndex));
} else {
  app.get('/', (_req, res) => res.status(503).type('text').send('The React app has not been built yet. Run `npm run build`, then reload this page. For live development, use `npm run dev` and open http://localhost:5173.'));
}

app.use((error, _req, res, _next) => {
  console.error(error);
  if (error.status === 413) return res.status(413).json({ error: 'Choose an image smaller than 5 MB.' });
  res.status(500).json({ error: process.env.NODE_ENV === 'production' ? 'Something went wrong.' : error.message || 'Something went wrong.' });
});

app.listen(port, '0.0.0.0', () => console.log(`Poker trainer API listening on port ${port}`));
