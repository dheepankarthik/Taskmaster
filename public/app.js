const THEME_STORAGE_KEY = 'taskmaster_theme';
const RING_CIRCUMFERENCE = 2 * Math.PI * 18;

const state = {
  user: null,
  tasks: [],
  filter: 'all',
  authMode: 'login',
  editingTaskId: null,
  submittingAuth: false,
  submittingTask: false,
  toastTimer: null,
};

const els = {
  loadingScreen: document.getElementById('loading-screen'),
  authView: document.getElementById('auth-view'),
  appView: document.getElementById('app-view'),

  // Auth
  tabLogin: document.getElementById('tab-login'),
  tabRegister: document.getElementById('tab-register'),
  authSubtitle: document.getElementById('auth-subtitle'),
  authForm: document.getElementById('auth-form'),
  nameField: document.getElementById('name-field'),
  authName: document.getElementById('auth-name'),
  authEmail: document.getElementById('auth-email'),
  authPassword: document.getElementById('auth-password'),
  passwordHint: document.getElementById('password-hint'),
  passwordToggle: document.getElementById('password-toggle'),
  authError: document.getElementById('auth-error'),
  authSubmit: document.getElementById('auth-submit'),

  // Theme toggles
  themeToggles: [
    document.getElementById('auth-theme-toggle'),
    document.getElementById('app-theme-toggle'),
    document.getElementById('mobile-theme-toggle'),
  ],

  // User display
  userAvatar: document.getElementById('user-avatar'),
  userName: document.getElementById('user-name'),
  userEmail: document.getElementById('user-email'),
  mobileUserAvatar: document.getElementById('mobile-user-avatar'),
  popoverName: document.getElementById('popover-name'),
  popoverEmail: document.getElementById('popover-email'),
  logoutBtn: document.getElementById('logout-btn'),
  mobileLogoutBtn: document.getElementById('mobile-logout-btn'),
  mobileAccountBtn: document.getElementById('mobile-account-btn'),
  accountPopover: document.getElementById('account-popover'),

  // Progress & counts
  sidebarProgressCircle: document.getElementById('sidebar-progress-circle'),
  sidebarProgressPct: document.getElementById('sidebar-progress-pct'),
  sidebarProgressLabel: document.getElementById('sidebar-progress-label'),
  mobileProgressPill: document.getElementById('mobile-progress-pill'),
  workspaceProgressBar: document.getElementById('workspace-progress-bar'),
  countAll: document.getElementById('count-all'),
  countActive: document.getElementById('count-active'),
  countCompleted: document.getElementById('count-completed'),
  mCountAll: document.getElementById('m-count-all'),
  mCountActive: document.getElementById('m-count-active'),
  mCountCompleted: document.getElementById('m-count-completed'),

  // Workspace
  workspaceTitle: document.getElementById('workspace-title'),
  workspaceDate: document.getElementById('workspace-date'),
  clearCompletedBtn: document.getElementById('clear-completed-btn'),
  taskForm: document.getElementById('task-form'),
  taskInput: document.getElementById('task-input'),
  taskSubmit: document.getElementById('task-submit'),
  taskList: document.getElementById('task-list'),
  emptyState: document.getElementById('empty-state'),
  emptyTitle: document.getElementById('empty-title'),
  emptySubtitle: document.getElementById('empty-subtitle'),
  filterButtons: Array.from(document.querySelectorAll('[data-filter]')),

  // Feedback
  toast: document.getElementById('toast'),
  srAnnouncer: document.getElementById('sr-announcer'),
};

function initTheme() {
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  const preferredDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const theme = saved === 'light' || saved === 'dark' ? saved : preferredDark ? 'dark' : 'light';
  applyTheme(theme, false);
}

function applyTheme(theme, persist = true) {
  document.documentElement.setAttribute('data-theme', theme);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme === 'dark' ? '#0c0e14' : '#4f46e5');
  }
  if (persist) {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  }
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  applyTheme(current === 'dark' ? 'light' : 'dark');
}

function announce(message) {
  els.srAnnouncer.textContent = '';
  requestAnimationFrame(() => {
    els.srAnnouncer.textContent = message;
  });
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 2800);
}

async function apiRequest(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (response.status === 204) {
    return null;
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const err = new Error(data?.error || 'Request failed. Please try again.');
    err.status = response.status;
    throw err;
  }
  return data;
}

function formatToday() {
  return new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

function getInitials(name, email) {
  const source = (name || email || 'U').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function setAuthMode(mode) {
  state.authMode = mode;
  const isRegister = mode === 'register';

  els.tabLogin.classList.toggle('is-active', !isRegister);
  els.tabLogin.setAttribute('aria-selected', String(!isRegister));
  els.tabRegister.classList.toggle('is-active', isRegister);
  els.tabRegister.setAttribute('aria-selected', String(isRegister));

  els.nameField.hidden = !isRegister;
  els.passwordHint.hidden = !isRegister;
  els.authPassword.setAttribute('autocomplete', isRegister ? 'new-password' : 'current-password');
  els.authPassword.placeholder = isRegister ? 'Create a password' : 'Enter your password';
  els.authSubtitle.textContent = isRegister
    ? 'Create your account to start checking off tasks anywhere.'
    : 'Sign in to keep your tasks in sync on mobile and desktop.';
  els.authSubmit.querySelector('.btn-label').textContent = isRegister ? 'Create account' : 'Log in';
  hideAuthError();
}

function showAuthError(message) {
  els.authError.textContent = message;
  els.authError.hidden = false;
}

function hideAuthError() {
  els.authError.textContent = '';
  els.authError.hidden = true;
}

function showAuthView() {
  state.user = null;
  state.tasks = [];
  state.editingTaskId = null;
  closeAccountPopover();
  els.loadingScreen.hidden = true;
  els.appView.hidden = true;
  els.authView.hidden = false;
  els.authPassword.value = '';
  setTimeout(() => els.authEmail.focus(), 0);
}

function showAppView(user) {
  state.user = user;
  const initials = getInitials(user.name, user.email);
  els.userAvatar.textContent = initials;
  els.mobileUserAvatar.textContent = initials;
  els.userName.textContent = user.name;
  els.userEmail.textContent = user.email;
  els.popoverName.textContent = user.name;
  els.popoverEmail.textContent = user.email;
  els.workspaceDate.textContent = formatToday();

  els.loadingScreen.hidden = true;
  els.authView.hidden = true;
  els.appView.hidden = false;
  render();
}

function closeAccountPopover() {
  els.accountPopover.hidden = true;
  els.mobileAccountBtn.setAttribute('aria-expanded', 'false');
}

function getFilteredTasks() {
  if (state.filter === 'active') {
    return state.tasks.filter((t) => !t.completed);
  }
  if (state.filter === 'completed') {
    return state.tasks.filter((t) => t.completed);
  }
  return state.tasks;
}

function createSvgIcon(paths) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const spec of paths) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', spec.tag);
    for (const [k, v] of Object.entries(spec.attrs)) {
      el.setAttribute(k, v);
    }
    svg.appendChild(el);
  }
  return svg;
}

function renderTaskElement(task) {
  const li = document.createElement('li');
  li.className = 'task-item';
  li.dataset.taskId = task.id;
  if (task.completed) li.classList.add('is-completed');
  if (state.editingTaskId === task.id) li.classList.add('is-editing');

  // Tickbox control
  const label = document.createElement('label');
  label.className = 'tickbox-label';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.className = 'tickbox-input';
  checkbox.checked = task.completed;
  checkbox.setAttribute(
    'aria-label',
    task.completed ? `Mark "${task.title}" as incomplete` : `Mark "${task.title}" as complete`
  );
  checkbox.addEventListener('change', () => toggleTask(task.id, checkbox.checked));

  const visual = document.createElement('span');
  visual.className = 'tickbox-visual';
  const checkSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  checkSvg.setAttribute('viewBox', '0 0 16 16');
  checkSvg.setAttribute('fill', 'none');
  const checkPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  checkPath.setAttribute('d', 'M3.2 8.4L6.4 11.6L12.8 4.8');
  checkPath.setAttribute('stroke', 'currentColor');
  checkPath.setAttribute('stroke-width', '2.4');
  checkPath.setAttribute('stroke-linecap', 'round');
  checkPath.setAttribute('stroke-linejoin', 'round');
  checkSvg.appendChild(checkPath);
  visual.appendChild(checkSvg);

  label.append(checkbox, visual);
  li.appendChild(label);

  // Title or inline edit input
  if (state.editingTaskId === task.id) {
    const editInput = document.createElement('input');
    editInput.type = 'text';
    editInput.className = 'task-edit-input';
    editInput.value = task.title;
    editInput.maxLength = 200;
    editInput.setAttribute('aria-label', 'Edit task name');

    let finished = false;
    const commit = async () => {
      if (finished) return;
      finished = true;
      const nextTitle = editInput.value.trim();
      state.editingTaskId = null;
      if (!nextTitle || nextTitle === task.title) {
        render();
        return;
      }
      await renameTask(task.id, nextTitle);
    };
    const cancel = () => {
      if (finished) return;
      finished = true;
      state.editingTaskId = null;
      render();
    };

    editInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cancel();
      }
    });
    editInput.addEventListener('blur', commit);
    li.appendChild(editInput);
    requestAnimationFrame(() => {
      editInput.focus();
      editInput.setSelectionRange(editInput.value.length, editInput.value.length);
    });
  } else {
    const titleBtn = document.createElement('button');
    titleBtn.type = 'button';
    titleBtn.className = 'task-title-btn';
    titleBtn.textContent = task.title;
    titleBtn.title = 'Click to edit task';
    titleBtn.addEventListener('click', () => {
      state.editingTaskId = task.id;
      render();
    });
    li.appendChild(titleBtn);
  }

  // Row actions
  const actions = document.createElement('div');
  actions.className = 'task-actions';

  if (state.editingTaskId !== task.id) {
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'task-action-btn';
    editBtn.setAttribute('aria-label', `Edit "${task.title}"`);
    editBtn.title = 'Edit';
    editBtn.appendChild(
      createSvgIcon([
        { tag: 'path', attrs: { d: 'M12 20h9' } },
        { tag: 'path', attrs: { d: 'M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z' } },
      ])
    );
    editBtn.addEventListener('click', () => {
      state.editingTaskId = task.id;
      render();
    });
    actions.appendChild(editBtn);
  }

  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'task-action-btn task-action-btn--delete';
  deleteBtn.setAttribute('aria-label', `Delete "${task.title}"`);
  deleteBtn.title = 'Delete';
  deleteBtn.appendChild(
    createSvgIcon([
      { tag: 'path', attrs: { d: 'M3 6h18' } },
      { tag: 'path', attrs: { d: 'M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2' } },
      { tag: 'path', attrs: { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' } },
    ])
  );
  deleteBtn.addEventListener('click', () => deleteTask(task.id));
  actions.appendChild(deleteBtn);

  li.appendChild(actions);
  return li;
}

function render() {
  const total = state.tasks.length;
  const completed = state.tasks.filter((t) => t.completed).length;
  const active = total - completed;
  const pct = total === 0 ? 0 : Math.round((completed / total) * 100);

  // Update counts
  els.countAll.textContent = String(total);
  els.countActive.textContent = String(active);
  els.countCompleted.textContent = String(completed);
  els.mCountAll.textContent = String(total);
  els.mCountActive.textContent = String(active);
  els.mCountCompleted.textContent = String(completed);

  // Update progress ring & bar
  const offset = RING_CIRCUMFERENCE * (1 - pct / 100);
  els.sidebarProgressCircle.style.strokeDashoffset = String(offset);
  els.sidebarProgressCircle.classList.toggle('is-done', total > 0 && completed === total);
  els.sidebarProgressPct.textContent = `${pct}%`;
  els.sidebarProgressLabel.textContent =
    total === 0 ? 'No tasks yet' : `${completed} of ${total} completed`;
  els.mobileProgressPill.textContent = `${completed}/${total}`;
  els.workspaceProgressBar.style.width = `${pct}%`;
  els.workspaceProgressBar.classList.toggle('is-done', total > 0 && completed === total);

  // Update filter button active state
  const filterTitles = {
    all: 'All tasks',
    active: 'Active tasks',
    completed: 'Completed tasks',
  };
  els.workspaceTitle.textContent = filterTitles[state.filter] || 'All tasks';

  for (const btn of els.filterButtons) {
    const isActive = btn.dataset.filter === state.filter;
    btn.classList.toggle('is-active', isActive);
    if (btn.getAttribute('role') === 'tab') {
      btn.setAttribute('aria-selected', String(isActive));
    }
  }

  els.clearCompletedBtn.hidden = completed === 0;

  // Render list
  const visibleTasks = getFilteredTasks();
  els.taskList.innerHTML = '';

  if (visibleTasks.length === 0) {
    els.emptyState.hidden = false;
    if (total === 0) {
      els.emptyTitle.textContent = 'No tasks yet';
      els.emptySubtitle.textContent = 'Enter a task to generate your first checklist item.';
    } else if (state.filter === 'active') {
      els.emptyTitle.textContent = 'All caught up';
      els.emptySubtitle.textContent = 'Every task on your list is ticked off.';
    } else {
      els.emptyTitle.textContent = 'No completed tasks yet';
      els.emptySubtitle.textContent = 'Tick the box next to a task when you finish it.';
    }
    return;
  }

  els.emptyState.hidden = true;
  const fragment = document.createDocumentFragment();
  for (const task of visibleTasks) {
    fragment.appendChild(renderTaskElement(task));
  }
  els.taskList.appendChild(fragment);
}

async function loadTasks() {
  const data = await apiRequest('/api/tasks');
  state.tasks = Array.isArray(data.tasks) ? data.tasks : [];
  render();
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  if (state.submittingAuth) return;
  hideAuthError();

  const email = els.authEmail.value.trim();
  const password = els.authPassword.value;
  const name = els.authName.value.trim();

  if (!email || !password) {
    showAuthError('Please enter your email and password.');
    return;
  }

  if (state.authMode === 'register' && password.length < 8) {
    showAuthError('Password must be at least 8 characters long.');
    return;
  }

  state.submittingAuth = true;
  els.authSubmit.disabled = true;
  const labelEl = els.authSubmit.querySelector('.btn-label');
  const prevLabel = labelEl.textContent;
  labelEl.textContent = state.authMode === 'register' ? 'Creating…' : 'Logging in…';

  try {
    const endpoint = state.authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
    const payload = state.authMode === 'register' ? { name, email, password } : { email, password };
    const { user } = await apiRequest(endpoint, { method: 'POST', body: payload });
    els.authForm.reset();
    showAppView(user);
    await loadTasks();
    announce(`Welcome, ${user.name}.`);
  } catch (err) {
    showAuthError(err.message);
  } finally {
    state.submittingAuth = false;
    els.authSubmit.disabled = false;
    labelEl.textContent = prevLabel;
  }
}

async function handleLogout() {
  closeAccountPopover();
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } catch {
    // Still return to login view cleanly.
  }
  showAuthView();
  announce('You have logged out.');
}

async function handleCreateTask(event) {
  event.preventDefault();
  if (state.submittingTask) return;

  const title = els.taskInput.value.trim();
  if (!title) {
    els.taskInput.focus();
    return;
  }

  state.submittingTask = true;
  els.taskSubmit.disabled = true;

  try {
    const { task } = await apiRequest('/api/tasks', {
      method: 'POST',
      body: { title },
    });
    state.tasks.unshift(task);
    els.taskInput.value = '';
    if (state.filter === 'completed') {
      state.filter = 'all';
    }
    render();
    announce(`Task "${task.title}" added.`);
    els.taskInput.focus();
  } catch (err) {
    if (err.status === 401) {
      showAuthView();
      return;
    }
    showToast(err.message);
  } finally {
    state.submittingTask = false;
    els.taskSubmit.disabled = false;
  }
}

async function toggleTask(taskId, completed) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return;

  const previous = task.completed;
  const previousAt = task.completedAt;
  task.completed = completed;
  task.completedAt = completed ? Date.now() : null;
  render();
  announce(completed ? `"${task.title}" completed.` : `"${task.title}" marked active.`);

  try {
    const { task: updated } = await apiRequest(`/api/tasks/${encodeURIComponent(taskId)}`, {
      method: 'PATCH',
      body: { completed },
    });
    Object.assign(task, updated);
    render();
  } catch (err) {
    if (err.status === 401) {
      showAuthView();
      return;
    }
    task.completed = previous;
    task.completedAt = previousAt;
    render();
    showToast(err.message);
  }
}

async function renameTask(taskId, title) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return;

  const previous = task.title;
  task.title = title;
  render();

  try {
    const { task: updated } = await apiRequest(`/api/tasks/${encodeURIComponent(taskId)}`, {
      method: 'PATCH',
      body: { title },
    });
    Object.assign(task, updated);
    render();
    announce(`Task renamed to "${task.title}".`);
  } catch (err) {
    if (err.status === 401) {
      showAuthView();
      return;
    }
    task.title = previous;
    render();
    showToast(err.message);
  }
}

async function deleteTask(taskId) {
  const index = state.tasks.findIndex((t) => t.id === taskId);
  if (index === -1) return;

  const [removed] = state.tasks.splice(index, 1);
  render();
  announce(`Deleted "${removed.title}".`);

  try {
    await apiRequest(`/api/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' });
  } catch (err) {
    if (err.status === 401) {
      showAuthView();
      return;
    }
    state.tasks.splice(index, 0, removed);
    render();
    showToast(err.message);
  }
}

async function handleClearCompleted() {
  const completedCount = state.tasks.filter((t) => t.completed).length;
  if (completedCount === 0) return;

  const snapshot = [...state.tasks];
  state.tasks = state.tasks.filter((t) => !t.completed);
  render();

  try {
    const { deleted } = await apiRequest('/api/tasks/completed', { method: 'DELETE' });
    showToast(`Cleared ${deleted} completed ${deleted === 1 ? 'task' : 'tasks'}.`);
  } catch (err) {
    if (err.status === 401) {
      showAuthView();
      return;
    }
    state.tasks = snapshot;
    render();
    showToast(err.message);
  }
}

function bindEvents() {
  els.tabLogin.addEventListener('click', () => setAuthMode('login'));
  els.tabRegister.addEventListener('click', () => setAuthMode('register'));
  els.authForm.addEventListener('submit', handleAuthSubmit);

  els.passwordToggle.addEventListener('click', () => {
    const show = els.authPassword.type === 'password';
    els.authPassword.type = show ? 'text' : 'password';
    els.passwordToggle.setAttribute('aria-pressed', String(show));
    els.passwordToggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });

  for (const btn of els.themeToggles) {
    btn.addEventListener('click', toggleTheme);
  }

  els.logoutBtn.addEventListener('click', handleLogout);
  els.mobileLogoutBtn.addEventListener('click', handleLogout);

  els.mobileAccountBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = els.accountPopover.hidden;
    els.accountPopover.hidden = !isHidden;
    els.mobileAccountBtn.setAttribute('aria-expanded', String(isHidden));
  });

  document.addEventListener('click', (e) => {
    if (!els.accountPopover.hidden && !els.accountPopover.contains(e.target)) {
      closeAccountPopover();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !els.accountPopover.hidden) {
      closeAccountPopover();
    }
  });

  els.taskForm.addEventListener('submit', handleCreateTask);
  els.clearCompletedBtn.addEventListener('click', handleClearCompleted);

  for (const btn of els.filterButtons) {
    btn.addEventListener('click', () => {
      state.filter = btn.dataset.filter;
      state.editingTaskId = null;
      render();
    });
  }
}

async function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('/sw.js');
    } catch {
      // Service worker is optional; app works fully without it.
    }
  }
}

async function bootstrap() {
  initTheme();
  bindEvents();
  setAuthMode('login');
  registerServiceWorker();

  try {
    const { user } = await apiRequest('/api/auth/me');
    showAppView(user);
    await loadTasks();
  } catch {
    showAuthView();
  }
}

bootstrap();
