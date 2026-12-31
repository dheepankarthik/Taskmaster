import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, shell } from 'electron';
import { createTaskmasterServer } from './app/server.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let server = null;
let mainWindow = null;

// Keep a single desktop instance running.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

async function startLocalServer() {
  const dbPath = path.join(app.getPath('userData'), 'taskmaster.db');
  const publicDir = path.join(__dirname, 'app', 'public');

  server = createTaskmasterServer({ dbPath, publicDir });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const addr = server.address();
  return `http://127.0.0.1:${addr.port}`;
}

async function createWindow() {
  const appUrl = await startLocalServer();

  mainWindow = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 380,
    minHeight: 560,
    title: 'Taskmaster',
    backgroundColor: '#f5f6fa',
    autoHideMenuBar: true,
    show: false,
    icon: path.join(__dirname, 'app', 'public', 'icon-512.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  // Open any external links in the user's default browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(appUrl)) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(appUrl);
}

app.whenReady().then(() => {
  if (!gotLock) return;
  createWindow().catch((err) => {
    console.error('[Taskmaster Desktop]', err);
    app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow().catch((err) => console.error('[Taskmaster Desktop]', err));
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  if (server) {
    try {
      server.close();
    } catch {
      // Ignore shutdown race.
    }
    server = null;
  }
});
