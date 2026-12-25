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

function setupAutoUpdater() {
  if (!autoUpdater || !app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('update-downloaded', (info) => {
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
          isQuitting = true;
          autoUpdater.quitAndInstall();
        }
      })
      .catch(() => {});
  });

  const checkNow = () => {
    autoUpdater.checkForUpdatesAndNotify().catch(() => {});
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
