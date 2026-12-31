import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createTaskmasterServer } from '../server.js';

async function startTestServer() {
  const server = createTaskmasterServer({ dbPath: ':memory:' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

function extractCookie(response) {
  const header = response.headers.get('set-cookie');
  if (!header) return '';
  return header.split(';')[0];
}

async function api(baseUrl, path, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  if (response.status !== 204) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }
  return { response, data, cookie: extractCookie(response) };
}

test('auth, tasks, tickbox toggle, logout, and per-user isolation', async (t) => {
  const { server, baseUrl } = await startTestServer();
  t.after(() => server.close());

  // Unauthenticated access is blocked.
  const unauthMe = await api(baseUrl, '/api/auth/me');
  assert.equal(unauthMe.response.status, 401);
  const unauthTasks = await api(baseUrl, '/api/tasks');
  assert.equal(unauthTasks.response.status, 401);

  // Register Alice.
  const regAlice = await api(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { name: 'Alice', email: 'alice@example.com', password: 'password123' },
  });
  assert.equal(regAlice.response.status, 201);
  assert.equal(regAlice.data.user.email, 'alice@example.com');
  assert.equal(regAlice.data.user.name, 'Alice');
  assert.ok(regAlice.cookie.startsWith('taskmaster_session='));
  const aliceCookie = regAlice.cookie;

  // Duplicate email is rejected.
  const dupReg = await api(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { name: 'Alice 2', email: 'ALICE@example.com', password: 'password123' },
  });
  assert.equal(dupReg.response.status, 409);

  // Short password is rejected.
  const shortPw = await api(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { name: 'Short', email: 'short@example.com', password: '123' },
  });
  assert.equal(shortPw.response.status, 400);

  // Create two tasks as Alice.
  const emptyTask = await api(baseUrl, '/api/tasks', {
    method: 'POST',
    cookie: aliceCookie,
    body: { title: '   ' },
  });
  assert.equal(emptyTask.response.status, 400);

  const task1 = await api(baseUrl, '/api/tasks', {
    method: 'POST',
    cookie: aliceCookie,
    body: { title: 'Buy groceries' },
  });
  assert.equal(task1.response.status, 201);
  assert.equal(task1.data.task.title, 'Buy groceries');
  assert.equal(task1.data.task.completed, false);
  assert.equal(task1.data.task.completedAt, null);

  const task2 = await api(baseUrl, '/api/tasks', {
    method: 'POST',
    cookie: aliceCookie,
    body: { title: 'Finish report' },
  });
  assert.equal(task2.response.status, 201);

  // Tick task 1 complete.
  const tick1 = await api(baseUrl, `/api/tasks/${task1.data.task.id}`, {
    method: 'PATCH',
    cookie: aliceCookie,
    body: { completed: true },
  });
  assert.equal(tick1.response.status, 200);
  assert.equal(tick1.data.task.completed, true);
  assert.ok(typeof tick1.data.task.completedAt === 'number');

  // Rename task 2.
  const rename2 = await api(baseUrl, `/api/tasks/${task2.data.task.id}`, {
    method: 'PATCH',
    cookie: aliceCookie,
    body: { title: 'Finish quarterly report' },
  });
  assert.equal(rename2.response.status, 200);
  assert.equal(rename2.data.task.title, 'Finish quarterly report');

  // Register Bob and verify strict account isolation.
  const regBob = await api(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { name: 'Bob', email: 'bob@example.com', password: 'bobpassword1' },
  });
  assert.equal(regBob.response.status, 201);
  const bobCookie = regBob.cookie;

  const bobList = await api(baseUrl, '/api/tasks', { cookie: bobCookie });
  assert.equal(bobList.response.status, 200);
  assert.equal(bobList.data.tasks.length, 0);

  const bobPatchAlice = await api(baseUrl, `/api/tasks/${task1.data.task.id}`, {
    method: 'PATCH',
    cookie: bobCookie,
    body: { completed: false },
  });
  assert.equal(bobPatchAlice.response.status, 404);

  const bobDeleteAlice = await api(baseUrl, `/api/tasks/${task1.data.task.id}`, {
    method: 'DELETE',
    cookie: bobCookie,
  });
  assert.equal(bobDeleteAlice.response.status, 404);

  // Alice clears completed tasks.
  const cleared = await api(baseUrl, '/api/tasks/completed', {
    method: 'DELETE',
    cookie: aliceCookie,
  });
  assert.equal(cleared.response.status, 200);
  assert.equal(cleared.data.deleted, 1);

  const aliceAfterClear = await api(baseUrl, '/api/tasks', { cookie: aliceCookie });
  assert.equal(aliceAfterClear.data.tasks.length, 1);
  assert.equal(aliceAfterClear.data.tasks[0].title, 'Finish quarterly report');

  // Alice deletes remaining task.
  const del2 = await api(baseUrl, `/api/tasks/${task2.data.task.id}`, {
    method: 'DELETE',
    cookie: aliceCookie,
  });
  assert.equal(del2.response.status, 204);

  // Wrong password rejected; correct login succeeds.
  const badLogin = await api(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'alice@example.com', password: 'wrongpassword' },
  });
  assert.equal(badLogin.response.status, 401);

  const goodLogin = await api(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'alice@example.com', password: 'password123' },
  });
  assert.equal(goodLogin.response.status, 200);
  assert.equal(goodLogin.data.user.email, 'alice@example.com');

  // Logout invalidates the session.
  const logout = await api(baseUrl, '/api/auth/logout', {
    method: 'POST',
    cookie: goodLogin.cookie,
  });
  assert.equal(logout.response.status, 204);

  const afterLogout = await api(baseUrl, '/api/auth/me', { cookie: goodLogin.cookie });
  assert.equal(afterLogout.response.status, 401);
});

test('static server blocks path traversal and serves app shell', async (t) => {
  const { server, baseUrl } = await startTestServer();
  t.after(() => server.close());

  const home = await fetch(`${baseUrl}/`);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /<title>Taskmaster<\/title>/);

  const traversal = await fetch(`${baseUrl}/%2e%2e/server.js`);
  assert.ok(traversal.status === 403 || traversal.status === 404);
});
