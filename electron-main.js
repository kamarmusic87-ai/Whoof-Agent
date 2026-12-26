const { app, BrowserWindow, Tray, Menu, nativeImage, dialog } = require('electron');
const path = require('path');

let autoUpdater = null;
try {
  autoUpdater = require('electron-updater').autoUpdater;
} catch {}

const PORT = process.env.PORT || 3001;
process.env.PORT = String(PORT);

let mainWindow = null;
let tray = null;
let isQuitting = false;

// Ensure single instance — never boot server.js in a second instance!
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (!mainWindow.isVisible()) mainWindow.show();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

const updaterState = {
  isElectron: true,
  isPackaged: false,
  state: 'idle', // idle | checking | available | up-to-date | downloading | downloaded | error
  version: '',
  percent: 0,
  transferred: 0,
  total: 0,
  bytesPerSecond: 0,
  error: '',
  userRequestedInstall: false,
};

async function flushAndQuitInstall() {
  isQuitting = true;
  didFlushBeforeQuit = true;
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      await Promise.race([
        mainWindow.webContents.executeJavaScript(
          '(async () => { try { if (typeof syncToSqliteNow === "function") await syncToSqliteNow(); } catch {} })()',
          true
        ),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    }
  } catch {}
  try {
    if (serverModule && typeof serverModule.shutdownServer === 'function') {
      serverModule.shutdownServer();
    }
  } catch {}
  if (autoUpdater) {
    autoUpdater.quitAndInstall(false, true);
  }
}

global.__whoofUpdaterBridge = {
  getState: () => ({ ...updaterState, isPackaged: app.isPackaged }),
  startDownloadAndInstall: async () => {
    if (!autoUpdater || !app.isPackaged) {
      return { ok: false, error: 'Mode folder lokal: gunakan update file langsung.' };
    }
    updaterState.userRequestedInstall = true;
    updaterState.error = '';
    if (updaterState.state === 'downloaded') {
      setTimeout(() => { flushAndQuitInstall(); }, 600);
      return { ok: true, state: updaterState.state };
    }
    if (updaterState.state === 'downloading') {
      return { ok: true, state: updaterState.state };
    }
    try {
      updaterState.state = 'checking';
      updaterState.percent = 0;
      const res = await autoUpdater.checkForUpdates();
      if (!res || !res.updateInfo || res.updateInfo.version === app.getVersion()) {
        updaterState.state = 'up-to-date';
        updaterState.userRequestedInstall = false;
        return { ok: true, state: 'up-to-date' };
      }
      updaterState.version = res.updateInfo.version || '';
      updaterState.state = 'downloading';
      autoUpdater.downloadUpdate().catch((err) => {
        updaterState.state = 'error';
        updaterState.error = err?.message || String(err);
        updaterState.userRequestedInstall = false;
      });
      return { ok: true, state: 'downloading', version: updaterState.version };
    } catch (err) {
      updaterState.state = 'error';
      updaterState.error = err?.message || String(err);
      updaterState.userRequestedInstall = false;
      return { ok: false, error: updaterState.error };
    }
  },
};

function setupAutoUpdater() {
  if (!autoUpdater || !app.isPackaged) return;
  updaterState.isPackaged = true;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    if (updaterState.state !== 'downloading') updaterState.state = 'checking';
  });

  autoUpdater.on('update-available', (info) => {
    updaterState.version = info?.version || '';
    if (updaterState.state !== 'downloading') updaterState.state = 'available';
  });

  autoUpdater.on('update-not-available', () => {
    if (!updaterState.userRequestedInstall) {
      updaterState.state = 'up-to-date';
      updaterState.percent = 0;
    }
  });

  autoUpdater.on('download-progress', (p) => {
    updaterState.state = 'downloading';
    updaterState.percent = Math.max(0, Math.min(100, Math.round(p?.percent || 0)));
    updaterState.transferred = p?.transferred || 0;
    updaterState.total = p?.total || 0;
    updaterState.bytesPerSecond = p?.bytesPerSecond || 0;
  });

  autoUpdater.on('update-downloaded', (info) => {
    updaterState.state = 'downloaded';
    updaterState.version = info?.version || updaterState.version;
    updaterState.percent = 100;
    if (updaterState.userRequestedInstall) {
      setTimeout(() => { flushAndQuitInstall(); }, 900);
      return;
    }
    dialog
      .showMessageBox(mainWindow || null, {
        type: 'info',
        buttons: ['Restart & Pasang Sekarang', 'Nanti Saat Tutup'],
        defaultId: 0,
        title: 'Update Whoof Agent Tersedia',
        message: `Versi baru v${info?.version || ''} sudah selesai diunduh.`,
        detail: 'Database SQLite dan sesi WhatsApp Anda tetap aman. Restart aplikasi sekarang untuk memasang pembaruan?',
      })
      .then(({ response }) => {
        if (response === 0) {
          flushAndQuitInstall();
        }
      })
      .catch(() => {});
  });

  autoUpdater.on('error', (err) => {
    updaterState.state = 'error';
    updaterState.error = err?.message || String(err);
    updaterState.userRequestedInstall = false;
  });

  const checkNow = () => {
    autoUpdater.checkForUpdates().catch(() => {});
  };
  setTimeout(checkNow, 5000);
  setInterval(checkNow, 4 * 60 * 60 * 1000);
}

function createWindow() {
  const iconPath = path.join(__dirname, 'logo.ico');
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'Whoof Agent',
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  mainWindow.loadURL(`http://localhost:${activePort}`);

  // Hide to System Tray instead of quitting when clicking X so WhatsApp stays online!
  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

function createTray() {
  const iconPath = path.join(__dirname, 'logo-icon.png');
  const icon = nativeImage.createFromPath(iconPath);
  tray = new Tray(icon.isEmpty() ? path.join(__dirname, 'logo.ico') : icon);
  tray.setToolTip('Whoof Agent — WhatsApp Gateway Aktif');

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Buka Dashboard Whoof Agent',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    {
      label: 'Cek Update Online',
      click: () => {
        if (autoUpdater && app.isPackaged) {
          autoUpdater.checkForUpdatesAndNotify().catch(() => {});
        } else if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Keluar & Matikan Server WA',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);
  tray.on('double-click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

let activePort = Number(process.env.PORT || 3001);
let serverModule = null;
let serverReadyResolve = null;
const serverReadyPromise = new Promise((resolve) => { serverReadyResolve = resolve; });

app.whenReady().then(async () => {
  if (!gotLock) return;
  // Boot local Express + SQLite + WhatsApp Bridge server inside Electron
  const srv = require('./server.js');
  serverModule = srv;
  if (srv && srv.readyPromise) {
    try {
      activePort = await srv.readyPromise;
    } catch {}
  }
  createTray();
  createWindow();
  setupAutoUpdater();
});

let didFlushBeforeQuit = false;

app.on('before-quit', async (e) => {
  isQuitting = true;
  if (!didFlushBeforeQuit) {
    didFlushBeforeQuit = true;
    e.preventDefault();
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        await Promise.race([
          mainWindow.webContents.executeJavaScript(
            '(async () => { try { if (typeof syncToSqliteNow === "function") await syncToSqliteNow(); } catch {} })()',
            true
          ),
          new Promise((resolve) => setTimeout(resolve, 1800)),
        ]);
      }
    } catch {}
    try {
      if (serverModule && typeof serverModule.shutdownServer === 'function') {
        serverModule.shutdownServer();
      }
    } catch {}
    app.quit();
    return;
  }
  try {
    if (serverModule && typeof serverModule.shutdownServer === 'function') {
      serverModule.shutdownServer();
    }
  } catch {}
});

app.on('window-all-closed', (e) => {
  // Keep running in System Tray
  if (!isQuitting) e.preventDefault();
});
