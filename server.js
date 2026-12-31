import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_DB_PATH = path.join(__dirname, 'data', 'taskmaster.db');
const SESSION_COOKIE_NAME = 'taskmaster_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_BODY_BYTES = 64 * 1024;
const MAX_TITLE_LENGTH = 200;
const MAX_NAME_LENGTH = 80;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.includes(':')) {
    return false;
  }
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) {
    return false;
  }
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') {
    return cookies;
  }
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

function isHttpsRequest(req) {
  if (req.socket?.encrypted) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    return proto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

function buildSessionCookie(token, maxAgeSeconds, secure) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function sendNoContent(res, extraHeaders = {}) {
  res.writeHead(204, {
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end();
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let totalBytes = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        const err = new Error('Request payload is too large.');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const err = new Error('Expected a JSON object.');
          err.statusCode = 400;
          reject(err);
          return;
        }
        resolve(parsed);
      } catch {
        const err = new Error('Invalid JSON payload.');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', () => {
      const err = new Error('Failed to read request body.');
      err.statusCode = 400;
      reject(err);
    });
  });
}

function formatUser(row) {
  return {
    id: row.id,
    email: row.email,
    name: row.display_name,
    createdAt: row.created_at,
  };
}

function formatTask(row) {
  return {
    id: row.id,
    title: row.title,
    completed: Boolean(row.completed),
    createdAt: row.created_at,
    completedAt: row.completed_at,
    updatedAt: row.updated_at,
  };
}

function normalizeEmail(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase();
}

function isValidEmail(email) {
  return email.length > 3 && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function initDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      completed_at INTEGER,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_user_created ON tasks(user_id, created_at DESC);
  `);

  // Prune expired sessions on startup.
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
  return db;
}

export function createTaskmasterServer(options = {}) {
  const dbPath = options.dbPath ?? process.env.TASKMASTER_DB ?? DEFAULT_DB_PATH;
  const publicDir = options.publicDir ?? PUBLIC_DIR;
  const db = initDatabase(dbPath);

  const stmts = {
    findUserByEmail: db.prepare(
      'SELECT id, email, display_name, password_hash, created_at FROM users WHERE email = ?'
    ),
    findUserById: db.prepare(
      'SELECT id, email, display_name, created_at FROM users WHERE id = ?'
    ),
    insertUser: db.prepare(
      'INSERT INTO users (id, email, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)'
    ),
    insertSession: db.prepare(
      'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
    ),
    findSessionWithUser: db.prepare(`
      SELECT u.id, u.email, u.display_name, u.created_at, s.expires_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    deleteExpiredSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
    listTasksByUser: db.prepare(
      'SELECT id, user_id, title, completed, created_at, completed_at, updated_at FROM tasks WHERE user_id = ? ORDER BY created_at DESC, rowid DESC'
    ),
    findTaskByIdForUser: db.prepare(
      'SELECT id, user_id, title, completed, created_at, completed_at, updated_at FROM tasks WHERE id = ? AND user_id = ?'
    ),
    insertTask: db.prepare(
      'INSERT INTO tasks (id, user_id, title, completed, created_at, completed_at, updated_at) VALUES (?, ?, ?, 0, ?, NULL, ?)'
    ),
    updateTask: db.prepare(
      'UPDATE tasks SET title = ?, completed = ?, completed_at = ?, updated_at = ? WHERE id = ? AND user_id = ?'
    ),
    deleteTask: db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?'),
    deleteCompletedTasks: db.prepare('DELETE FROM tasks WHERE user_id = ? AND completed = 1'),
  };

  function getAuthenticatedUser(req) {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE_NAME];
    if (!token) return null;

    const tokenHash = hashToken(token);
    const row = stmts.findSessionWithUser.get(tokenHash);
    if (!row) return null;
    if (row.expires_at <= Date.now()) {
      stmts.deleteSession.run(tokenHash);
      return null;
    }
    return { user: formatUser(row), tokenHash };
  }

  function createSession(userId, req) {
    const token = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    const expiresAt = now + SESSION_TTL_MS;
    stmts.deleteExpiredSessions.run(now);
    stmts.insertSession.run(hashToken(token), userId, expiresAt, now);
    return buildSessionCookie(token, Math.floor(SESSION_TTL_MS / 1000), isHttpsRequest(req));
  }

  async function handleApi(req, res, pathname) {
    const method = req.method || 'GET';

    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, { status: 'ok' });
    }

    if (pathname === '/api/auth/register' && method === 'POST') {
      const body = await readJsonBody(req);
      const email = normalizeEmail(body.email);
      const password = typeof body.password === 'string' ? body.password : '';
      const rawName = typeof body.name === 'string' ? body.name.trim() : '';

      if (!isValidEmail(email)) {
        return sendJson(res, 400, { error: 'Please enter a valid email address.' });
      }
      if (password.length < MIN_PASSWORD_LENGTH) {
        return sendJson(res, 400, {
          error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
        });
      }
      if (password.length > MAX_PASSWORD_LENGTH) {
        return sendJson(res, 400, {
          error: `Password must be at most ${MAX_PASSWORD_LENGTH} characters long.`,
        });
      }
      if (rawName.length > MAX_NAME_LENGTH) {
        return sendJson(res, 400, {
          error: `Name must be at most ${MAX_NAME_LENGTH} characters long.`,
        });
      }

      const existing = stmts.findUserByEmail.get(email);
      if (existing) {
        return sendJson(res, 409, { error: 'An account with this email already exists.' });
      }

      const displayName = rawName || email.split('@')[0].slice(0, MAX_NAME_LENGTH);
      const userId = crypto.randomUUID();
      const now = Date.now();
      const passwordHash = hashPassword(password);

      try {
        stmts.insertUser.run(userId, email, displayName, passwordHash, now);
      } catch (err) {
        if (String(err?.message).includes('UNIQUE')) {
          return sendJson(res, 409, { error: 'An account with this email already exists.' });
        }
        throw err;
      }

      const user = formatUser(stmts.findUserById.get(userId));
      const cookie = createSession(userId, req);
      return sendJson(res, 201, { user }, { 'Set-Cookie': cookie });
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readJsonBody(req);
      const email = normalizeEmail(body.email);
      const password = typeof body.password === 'string' ? body.password : '';

      if (!email || !password) {
        return sendJson(res, 400, { error: 'Please enter both your email and password.' });
      }

      const row = stmts.findUserByEmail.get(email);
      if (!row || !verifyPassword(password, row.password_hash)) {
        return sendJson(res, 401, { error: 'Incorrect email or password.' });
      }

      const cookie = createSession(row.id, req);
      return sendJson(res, 200, { user: formatUser(row) }, { 'Set-Cookie': cookie });
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[SESSION_COOKIE_NAME];
      if (token) {
        stmts.deleteSession.run(hashToken(token));
      }
      const clearCookie = buildSessionCookie('', 0, isHttpsRequest(req));
      return sendNoContent(res, { 'Set-Cookie': clearCookie });
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      const auth = getAuthenticatedUser(req);
      if (!auth) {
        return sendJson(res, 401, { error: 'Please log in to continue.' });
      }
      return sendJson(res, 200, { user: auth.user });
    }

    // All task endpoints require an authenticated session.
    if (pathname === '/api/tasks' || pathname.startsWith('/api/tasks/')) {
      const auth = getAuthenticatedUser(req);
      if (!auth) {
        return sendJson(res, 401, { error: 'Please log in to manage your tasks.' });
      }
      const userId = auth.user.id;

      if (pathname === '/api/tasks' && method === 'GET') {
        const rows = stmts.listTasksByUser.all(userId);
        return sendJson(res, 200, { tasks: rows.map(formatTask) });
      }

      if (pathname === '/api/tasks' && method === 'POST') {
        const body = await readJsonBody(req);
        const title = typeof body.title === 'string' ? body.title.trim() : '';
        if (!title) {
          return sendJson(res, 400, { error: 'Please enter a task name.' });
        }
        if (title.length > MAX_TITLE_LENGTH) {
          return sendJson(res, 400, {
            error: `Task name must be at most ${MAX_TITLE_LENGTH} characters long.`,
          });
        }

        const taskId = crypto.randomUUID();
        const now = Date.now();
        stmts.insertTask.run(taskId, userId, title, now, now);
        const created = stmts.findTaskByIdForUser.get(taskId, userId);
        return sendJson(res, 201, { task: formatTask(created) });
      }

      if (pathname === '/api/tasks/completed' && method === 'DELETE') {
        const result = stmts.deleteCompletedTasks.run(userId);
        return sendJson(res, 200, { deleted: Number(result.changes || 0) });
      }

      const taskMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/);
      if (taskMatch) {
        const taskId = decodeURIComponent(taskMatch[1]);

        if (method === 'PATCH') {
          const existing = stmts.findTaskByIdForUser.get(taskId, userId);
          if (!existing) {
            return sendJson(res, 404, { error: 'Task not found.' });
          }

          const body = await readJsonBody(req);
          let nextTitle = existing.title;
          let nextCompleted = existing.completed;
          let nextCompletedAt = existing.completed_at;

          if (Object.prototype.hasOwnProperty.call(body, 'title')) {
            const candidate = typeof body.title === 'string' ? body.title.trim() : '';
            if (!candidate) {
              return sendJson(res, 400, { error: 'Task name cannot be empty.' });
            }
            if (candidate.length > MAX_TITLE_LENGTH) {
              return sendJson(res, 400, {
                error: `Task name must be at most ${MAX_TITLE_LENGTH} characters long.`,
              });
            }
            nextTitle = candidate;
          }

          if (Object.prototype.hasOwnProperty.call(body, 'completed')) {
            if (typeof body.completed !== 'boolean') {
              return sendJson(res, 400, { error: 'Completed must be a boolean.' });
            }
            nextCompleted = body.completed ? 1 : 0;
            nextCompletedAt = body.completed ? existing.completed_at ?? Date.now() : null;
          }

          const now = Date.now();
          stmts.updateTask.run(nextTitle, nextCompleted, nextCompletedAt, now, taskId, userId);
          const updated = stmts.findTaskByIdForUser.get(taskId, userId);
          return sendJson(res, 200, { task: formatTask(updated) });
        }

        if (method === 'DELETE') {
          const result = stmts.deleteTask.run(taskId, userId);
          if (!result.changes) {
            return sendJson(res, 404, { error: 'Task not found.' });
          }
          return sendNoContent(res);
        }
      }
    }

    return sendJson(res, 404, { error: 'Not found.' });
  }

  function serveStatic(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    if (decodedPath.includes('\0')) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    const relativePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
    const resolvedPublic = path.resolve(publicDir);
    let filePath = path.resolve(resolvedPublic, relativePath);

    // Block path traversal outside publicDir.
    if (filePath !== resolvedPublic && !filePath.startsWith(resolvedPublic + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      // SPA fallback only for extension-less navigation routes.
      if (!path.extname(relativePath)) {
        filePath = path.join(resolvedPublic, 'index.html');
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const data = fs.readFileSync(filePath);
    const cacheControl =
      ext === '.html' || ext === '.js' || ext === '.css' || path.basename(filePath) === 'sw.js'
        ? 'no-cache'
        : 'public, max-age=86400';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': data.length,
      'Cache-Control': cacheControl,
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(data);
  }

  const server = http.createServer(async (req, res) => {
    applySecurityHeaders(res);

    let url;
    try {
      url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    } catch {
      return sendJson(res, 400, { error: 'Invalid request URL.' });
    }

    try {
      if (url.pathname.startsWith('/api/')) {
        await handleApi(req, res, url.pathname);
        return;
      }
      serveStatic(req, res, url.pathname);
    } catch (err) {
      if (res.headersSent) {
        res.end();
        return;
      }
      const status = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
      if (status >= 500) {
        console.error('[Taskmaster]', err);
      }
      sendJson(res, status, {
        error: status >= 500 ? 'Something went wrong. Please try again.' : err.message,
      });
    }
  });

  server.on('close', () => {
    try {
      db.close();
    } catch {
      // Ignore if already closed.
    }
  });

  return server;
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const server = createTaskmasterServer();

  server.listen(port, host, () => {
    const addr = server.address();
    const displayHost = host === '0.0.0.0' ? 'localhost' : host;
    console.log(`Taskmaster is running at http://${displayHost}:${addr.port}`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
