const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const QRCode = require('qrcode');
const pino = require('pino');
const { createTenantDbManager } = require('./db');

const app = express();
const PORT = process.env.PORT || 3001;

// Writable base data directory (supports standalone folder and packaged Electron app.asar)
function resolveBaseDataDir() {
  if (process.env.WHOOF_DATA_DIR) {
    return process.env.WHOOF_DATA_DIR;
  }
  if (__dirname.includes('app.asar')) {
    const baseData = process.env.APPDATA || process.env.LOCALAPPDATA || os.homedir();
    return path.join(baseData, 'WhoofAgent');
  }
  return __dirname;
}
const BASE_DATA_DIR = resolveBaseDataDir();
const tenantDb = createTenantDbManager({ baseDir: BASE_DATA_DIR });
const IS_OWNER_HOST_PC = tenantDb.hostInfo.machineTenantId === tenantDb.ownerMachineId;

// Isolate WhatsApp session folder per physical PC so copying folder to another PC never hijacks owner's WA!
const AUTH_DIR = IS_OWNER_HOST_PC
  ? path.join(BASE_DATA_DIR, 'wa_auth')
  : path.join(tenantDb.dbDir, `wa_auth_${tenantDb.hostInfo.machineTenantId}`);

app.use(cors());
app.use(express.json({ limit: '50mb' }));

// Never cache HTML or service worker so updated dashboard / knowledge logic always loads fresh
app.use((req, res, next) => {
  if (req.path === '/' || req.path.endsWith('.html') || req.path === '/sw.js') {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  next();
});

// Serve dashboard static files
app.use(express.static(__dirname, {
  etag: false,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html') || filePath.endsWith('sw.js')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    }
  },
}));

app.get('/', (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.sendFile(path.join(__dirname, 'DASBORD AKUNTAN.html'));
});

// WhatsApp Bridge State
let waState = {
  status: 'idle', // idle | starting | qr | qr_expired | pairing | connected | disconnected | unavailable
  qrRaw: null,
  qrPngBuffer: null,
  qrDataUrl: null,
  qrId: 0,
  qrAttempt: 0,
  qrMaxAttempts: 6,
  qrUpdatedAt: 0,
  pairingCode: null,
  pairingPhone: null,
  user: null,
  lastError: null,
};
let waSock = null;
let waReconnectTimer = null;

// Persisted WhatsApp Contact Auto-Save & Sync Store (isolated per physical PC)
const CONTACTS_FILE = IS_OWNER_HOST_PC
  ? path.join(BASE_DATA_DIR, 'saved_wa_contacts.json')
  : path.join(tenantDb.dbDir, `wa_contacts_${tenantDb.hostInfo.machineTenantId}.json`);
let savedContactsState = { autoSave: true, contacts: {} };
try {
  if (fs.existsSync(CONTACTS_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(CONTACTS_FILE, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      savedContactsState = {
        autoSave: parsed.autoSave !== false,
        contacts: (parsed.contacts && typeof parsed.contacts === 'object') ? parsed.contacts : {},
      };
    }
  }
} catch {}

function persistSavedContacts() {
  try {
    fs.writeFileSync(CONTACTS_FILE, JSON.stringify(savedContactsState, null, 2), 'utf8');
  } catch {}
}

function normalizeWaPersonalJid(jidOrPhone) {
  const raw = String(jidOrPhone || '').trim();
  if (!raw) return '';
  if (raw.includes('@')) {
    return raw.endsWith('@s.whatsapp.net') ? raw : '';
  }
  const digits = raw.replace(/\D/g, '');
  return digits ? `${digits}@s.whatsapp.net` : '';
}

async function syncContactToWhatsApp(sock, jid, rawName, { onlyIfUnsaved = true } = {}) {
  const targetJid = normalizeWaPersonalJid(jid);
  if (!sock || !targetJid) return { ok: false, saved: false };
  const existing = savedContactsState.contacts[targetJid];
  if (onlyIfUnsaved && existing) {
    return { ok: true, saved: false, alreadySaved: true, contact: existing };
  }
  const phone = targetJid.split('@')[0];
  const cleanName = String(rawName || '').trim();
  const contactName = (cleanName && !/^\+?\d+$/.test(cleanName))
    ? cleanName
    : `Client ${phone.slice(-4)}`;
  try {
    await sock.addOrEditContact(targetJid, {
      fullName: contactName,
      firstName: contactName,
      saveOnPrimaryAddressbook: true,
    });
    const record = { name: contactName, phone, savedAt: Date.now(), source: onlyIfUnsaved ? 'auto' : 'manual' };
    savedContactsState.contacts[targetJid] = record;
    persistSavedContacts();
    console.log(`📇 Kontak WA otomatis disimpan & disinkronkan: ${contactName} (+${phone})`);
    return { ok: true, saved: true, contact: record };
  } catch (err) {
    console.log(`⚠️ Gagal sinkronisasi kontak WA (${phone}): ${err.message}`);
    return { ok: false, saved: false, error: err.message };
  }
}
let isManualDisconnect = false;
let preserveAuthForPairingReconnect = false;
let connectionSeq = 0;
let consecutiveFailures = 0;
const incomingMessages = [];

function hasAuthCreds() {
  try {
    return fs.existsSync(path.join(AUTH_DIR, 'creds.json'));
  } catch {
    return false;
  }
}

function isCredsObjectRegistered(creds) {
  return Boolean(creds && (creds.registered === true || (creds.me && creds.me.id)));
}

function restoreAuthCredsFromBackup() {
  try {
    const credsPath = path.join(AUTH_DIR, 'creds.json');
    const bakPath = path.join(AUTH_DIR, 'creds.json.bak');
    if (!fs.existsSync(bakPath)) return false;
    const rawBak = fs.readFileSync(bakPath, 'utf8');
    const parsedBak = JSON.parse(rawBak);
    if (!parsedBak || typeof parsedBak !== 'object') return false;
    const tmpPath = `${credsPath}.restore.tmp`;
    fs.writeFileSync(tmpPath, rawBak, 'utf8');
    fs.renameSync(tmpPath, credsPath);
    console.log('🛡️  creds.json dipulihkan otomatis dari creds.json.bak — sesi WhatsApp tetap aman!');
    return true;
  } catch {
    return false;
  }
}

function backupAuthCreds() {
  try {
    const credsPath = path.join(AUTH_DIR, 'creds.json');
    const bakPath = path.join(AUTH_DIR, 'creds.json.bak');
    if (!fs.existsSync(credsPath)) return;
    const raw = fs.readFileSync(credsPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!isCredsObjectRegistered(parsed)) return;
    const tmpPath = `${bakPath}.tmp`;
    fs.writeFileSync(tmpPath, raw, 'utf8');
    fs.renameSync(tmpPath, bakPath);
  } catch {}
}

function hasRegisteredAuth() {
  try {
    const credsPath = path.join(AUTH_DIR, 'creds.json');
    if (!fs.existsSync(credsPath)) {
      if (!restoreAuthCredsFromBackup()) return false;
    }
    try {
      const creds = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
      if (isCredsObjectRegistered(creds)) return true;
    } catch {
      if (restoreAuthCredsFromBackup()) {
        const creds = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
        return isCredsObjectRegistered(creds);
      }
    }
    return false;
  } catch {
    return false;
  }
}

function isStaleUnregisteredAuth() {
  try {
    const credsPath = path.join(AUTH_DIR, 'creds.json');
    if (!fs.existsSync(credsPath)) {
      if (!restoreAuthCredsFromBackup()) return false;
    }
    let creds = null;
    try {
      const raw = fs.readFileSync(credsPath, 'utf8');
      creds = JSON.parse(raw);
    } catch {
      if (restoreAuthCredsFromBackup()) {
        const raw = fs.readFileSync(credsPath, 'utf8');
        creds = JSON.parse(raw);
      } else {
        // Corrupt creds.json with no valid backup
        return true;
      }
    }
    // Only treat as incomplete if never registered AND no user identity (me.id) was saved
    if (creds && creds.registered === false && !(creds.me && creds.me.id)) {
      return true;
    }
    return false;
  } catch {
    // Corrupt creds.json
    return true;
  }
}

function clearAuthDirSafely() {
  try {
    if (fs.existsSync(AUTH_DIR)) {
      fs.rmSync(AUTH_DIR, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    }
  } catch (err) {
    console.log('⚠️ Gagal hapus wa_auth langsung, mencoba hapus isi folder:', err.message);
    try {
      const files = fs.readdirSync(AUTH_DIR);
      for (const f of files) {
        try {
          fs.rmSync(path.join(AUTH_DIR, f), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        } catch {}
      }
    } catch {}
  }
}

function detachAndCloseSocket(sock) {
  if (!sock) return;
  try {
    sock.ev.removeAllListeners('creds.update');
    sock.ev.removeAllListeners('connection.update');
    sock.ev.removeAllListeners('messages.upsert');
    sock.ev.removeAllListeners('contacts.upsert');
    sock.ev.removeAllListeners('contacts.update');
  } catch {}
  try {
    if (sock.ws && typeof sock.ws.close === 'function') {
      sock.ws.close();
    }
  } catch {}
  try {
    sock.end(undefined);
  } catch {}
}

async function resetWhatsAppSession({ attemptLogout = false, reasonText = '', autoStart = true } = {}) {
  isManualDisconnect = true;
  preserveAuthForPairingReconnect = false;
  connectionSeq++;
  consecutiveFailures = 0;

  if (waReconnectTimer) {
    clearTimeout(waReconnectTimer);
    waReconnectTimer = null;
  }

  const oldSock = waSock;
  const wasConnected = waState.status === 'connected';
  waSock = null;

  if (oldSock) {
    try {
      oldSock.ev.removeAllListeners('creds.update');
      oldSock.ev.removeAllListeners('connection.update');
      oldSock.ev.removeAllListeners('messages.upsert');
      oldSock.ev.removeAllListeners('contacts.upsert');
      oldSock.ev.removeAllListeners('contacts.update');
    } catch {}

    if (attemptLogout && wasConnected) {
      try {
        await Promise.race([
          oldSock.logout().catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, 2500)),
        ]);
      } catch {}
    }
    detachAndCloseSocket(oldSock);
  }

  clearAuthDirSafely();

  waState.status = autoStart ? 'starting' : 'idle';
  waState.user = null;
  waState.qrRaw = null;
  waState.qrPngBuffer = null;
  waState.qrDataUrl = null;
  waState.qrId = 0;
  waState.qrAttempt = 0;
  waState.qrUpdatedAt = 0;
  waState.pairingCode = null;
  waState.pairingPhone = null;
  waState.lastError = null;

  if (reasonText) {
    console.log(reasonText);
  }

  if (autoStart) {
    waReconnectTimer = setTimeout(() => {
      startWhatsAppBridge();
    }, 600);
  }
}

function normalizePairingPhone(rawPhone) {
  let digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) {
    digits = '62' + digits.slice(1);
  }
  return digits;
}

function formatPairingCode(code) {
  const clean = String(code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return clean;
}

function requestWhatsAppPairingCode(rawPhone) {
  const phone = normalizePairingPhone(rawPhone);
  if (!phone || phone.length < 10 || phone.length > 15) {
    return Promise.reject(new Error('Nomor HP tidak valid. Gunakan format Indonesia (mis. 081234567890 atau 6281234567890).'));
  }

  return new Promise(async (resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('Timeout meminta kode pairing dari WhatsApp (20 dtk). Coba lagi.'));
    }, 20000);

    const doneOk = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({ code, phone });
    };
    const doneErr = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    try {
      await resetWhatsAppSession({
        attemptLogout: false,
        autoStart: false,
        reasonText: `🔑 Menyiapkan kode pairing 8 digit untuk nomor +${phone}...`,
      });
      waState.status = 'starting';
      waState.pairingPhone = phone;
      startWhatsAppBridge({
        pairingPhone: phone,
        onPairingCode: doneOk,
        onPairingError: doneErr,
      });
    } catch (err) {
      doneErr(err);
    }
  });
}

// Start Baileys WhatsApp Socket
async function startWhatsAppBridge({ pairingPhone = null, onPairingCode = null, onPairingError = null } = {}) {
  if (waReconnectTimer) {
    clearTimeout(waReconnectTimer);
    waReconnectTimer = null;
  }

  const mySeq = ++connectionSeq;
  isManualDisconnect = false;
  let pairingRequested = false;

  waState.status = 'starting';
  waState.qrRaw = null;
  waState.qrPngBuffer = null;
  waState.qrDataUrl = null;
  waState.qrId = 0;
  waState.qrAttempt = 0;
  waState.qrUpdatedAt = 0;
  if (!pairingPhone) {
    waState.pairingCode = null;
    waState.pairingPhone = null;
  }
  waState.lastError = null;

  // Clean up any leftover previous socket so ghost events never write back stale creds
  if (waSock) {
    detachAndCloseSocket(waSock);
    waSock = null;
  }

  let baileys;
  try {
    baileys = require('@whiskeysockets/baileys');
  } catch (err) {
    waState.status = 'unavailable';
    waState.lastError = 'Paket @whiskeysockets/baileys belum terinstall. Jalankan: npm install';
    console.log('⚠️  ' + waState.lastError);
    return;
  }

  const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    downloadMediaMessage,
    Browsers,
  } = baileys;

  try {
    // Auto-wipe broken/incomplete pairing auth so fresh QR appears right away
    if (isStaleUnregisteredAuth() && !preserveAuthForPairingReconnect) {
      console.log('🧹 Sesi wa_auth lama tidak lengkap (unregistered), membersihkan otomatis agar barcode baru muncul...');
      clearAuthDirSafely();
    }

    if (!fs.existsSync(AUTH_DIR)) fs.mkdirSync(AUTH_DIR, { recursive: true });

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    if (mySeq !== connectionSeq) return;

    let versionOpt = {};
    try {
      const verInfo = await fetchLatestBaileysVersion({ timeout: 4500 });
      if (verInfo?.version) {
        versionOpt = { version: verInfo.version };
      }
    } catch {
      // Fallback to Baileys bundled WA Web version
    }

    if (mySeq !== connectionSeq) return;

    const browserTuple = (Browsers && typeof Browsers.windows === 'function')
      ? Browsers.windows('Chrome')
      : ['Windows', 'Chrome', '10.0.22631'];

    const sock = makeWASocket({
      ...versionOpt,
      auth: state,
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false,
      browser: browserTuple,
      connectTimeoutMs: 25000,
      defaultQueryTimeoutMs: 30000,
      syncFullHistory: false,
    });
    waSock = sock;

    let credsSaveChain = Promise.resolve();
    sock.ev.on('creds.update', () => {
      if (mySeq !== connectionSeq) return;
      credsSaveChain = credsSaveChain.then(async () => {
        if (mySeq !== connectionSeq) return;
        try {
          await saveCreds();
          backupAuthCreds();
        } catch (err) {
          console.log('⚠️ Gagal simpan kredensial WA:', err.message);
        }
      });
    });

    sock.ev.on('connection.update', async (update) => {
      if (mySeq !== connectionSeq) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        if (pairingPhone) {
          if (!pairingRequested) {
            pairingRequested = true;
            try {
              const rawCode = await sock.requestPairingCode(pairingPhone);
              if (mySeq !== connectionSeq) return;
              const formatted = formatPairingCode(rawCode);
              waState.status = 'pairing';
              waState.pairingCode = formatted;
              waState.pairingPhone = pairingPhone;
              waState.qrRaw = null;
              waState.qrPngBuffer = null;
              waState.qrDataUrl = null;
              waState.qrId = 0;
              waState.lastError = null;
              consecutiveFailures = 0;
              console.log(`🔑 Kode Pairing WhatsApp (+${pairingPhone}): ${formatted}`);
              if (typeof onPairingCode === 'function') onPairingCode(formatted);
            } catch (pairErr) {
              waState.status = 'idle';
              waState.pairingCode = null;
              waState.lastError = 'Gagal meminta kode pairing: ' + (pairErr?.message || String(pairErr));
              console.log('⚠️ ' + waState.lastError);
              if (typeof onPairingError === 'function') onPairingError(pairErr);
            }
          }
          return;
        }

        try {
          const [pngBuf, dataUrl] = await Promise.all([
            QRCode.toBuffer(qr, { width: 320, margin: 2 }),
            QRCode.toDataURL(qr, { width: 320, margin: 2 }),
          ]);
          if (mySeq !== connectionSeq) return;
          waState.qrAttempt = Math.min(waState.qrMaxAttempts, (waState.qrAttempt || 0) + 1);
          waState.qrUpdatedAt = Date.now();
          waState.status = 'qr';
          waState.qrRaw = qr;
          waState.qrPngBuffer = pngBuf;
          waState.qrDataUrl = dataUrl;
          waState.qrId = Date.now();
          waState.pairingCode = null;
          waState.lastError = null;
          consecutiveFailures = 0;
          console.log(`📱 Barcode QR (${waState.qrAttempt}/${waState.qrMaxAttempts}) siap discan! Buka Dashboard atau http://localhost:${PORT}/wa-qr`);
        } catch (qrErr) {
          waState.lastError = 'Gagal merender gambar QR: ' + qrErr.message;
          console.log('⚠️ ' + waState.lastError);
        }
      }

      if (connection === 'open') {
        consecutiveFailures = 0;
        preserveAuthForPairingReconnect = false;
        try { await saveCreds(); } catch {}
        waState.status = 'connected';
        waState.qrRaw = null;
        waState.qrPngBuffer = null;
        waState.qrDataUrl = null;
        waState.qrId = 0;
        waState.qrAttempt = 0;
        waState.qrUpdatedAt = 0;
        waState.pairingCode = null;
        waState.pairingPhone = null;
        waState.user = sock.user || null;
        waState.lastError = null;
        console.log('✅ WhatsApp Business TERHUBUNG sebagai:', sock.user?.id || 'Connected');
      }

      if (connection === 'close') {
        if (isManualDisconnect || mySeq !== connectionSeq) return;
        const errObj = lastDisconnect?.error;
        const code = errObj?.output?.statusCode || errObj?.statusCode || 0;
        const errMsg = errObj?.message || '';
        consecutiveFailures++;

        const prevStatus = waState.status;
        waState.qrPngBuffer = null;
        waState.qrDataUrl = null;
        waState.qrRaw = null;
        waState.qrId = 0;

        const isRestartRequired = code === DisconnectReason.restartRequired || code === 515;

        if (isRestartRequired) {
          waState.status = 'starting';
          waState.lastError = null;
          preserveAuthForPairingReconnect = true;
          console.log('🔄 Pairing selesai (515 restartRequired), menyambungkan ulang sesi WhatsApp...');
          waReconnectTimer = setTimeout(() => startWhatsAppBridge(), 1000);
          return;
        }

        const isQrOrPairingTimeout =
          (code === 408 && /qr refs attempts ended/i.test(errMsg)) ||
          (code === 408 && !hasRegisteredAuth() && !preserveAuthForPairingReconnect);

        if (isQrOrPairingTimeout) {
          waState.status = 'qr_expired';
          waState.qrAttempt = 0;
          waState.qrUpdatedAt = 0;
          waState.pairingCode = null;
          waState.lastError = prevStatus === 'pairing'
            ? 'Kode pairing kedaluwarsa sebelum dimasukkan di HP. Minta kode baru saat HP sudah siap.'
            : 'Barcode QR kedaluwarsa (6x percobaan habis). Klik "Buat Barcode Baru" saat kamera HP sudah siap.';
          detachAndCloseSocket(sock);
          waSock = null;
          consecutiveFailures = 0;
          console.log('⏸️  Sesi scan QR/pairing kedaluwarsa (408). Auto-refresh dihentikan agar tidak looping — klik "Buat Barcode Baru" saat siap.');
          if (typeof onPairingError === 'function' && !pairingRequested) {
            onPairingError(new Error(waState.lastError));
          }
          return;
        }

        const isTrueLoggedOut =
          code === DisconnectReason.loggedOut ||
          code === 401;

        if (isTrueLoggedOut) {
          preserveAuthForPairingReconnect = false;
          waState.status = 'idle';
          waState.user = null;
          waState.qrAttempt = 0;
          waState.qrUpdatedAt = 0;
          waState.pairingCode = null;
          waState.pairingPhone = null;
          waState.lastError = `Sesi WA di-logout dari HP (kode ${code}). Buka Barcode WA untuk menghubungkan ulang.`;
          console.log(`🔒 Sesi WA di-logout (kode ${code} ${errMsg}). Sesi dibersihkan — mode standby sampai user klik scan ulang.`);
          detachAndCloseSocket(sock);
          waSock = null;
          clearAuthDirSafely();
          consecutiveFailures = 0;
          return;
        }

        // Only auto-reconnect if we already have a registered session (or mid-pairing reconnect)
        if (hasRegisteredAuth() || preserveAuthForPairingReconnect) {
          waState.status = 'disconnected';
          const retryMs = Math.min(15000, 3000 + consecutiveFailures * 1500);
          waState.lastError = `Koneksi WhatsApp terputus (kode ${code || 'network'}${errMsg ? ': ' + errMsg : ''}). Menghubungkan ulang...`;
          console.log(`🔄 Koneksi WA terputus (kode ${code || 'network'} ${errMsg}), mencoba ulang dalam ${Math.round(retryMs / 1000)} dtk (sesi wa_auth tetap dipertahankan)...`);
          waReconnectTimer = setTimeout(() => startWhatsAppBridge(), retryMs);
        } else {
          waState.status = 'qr_expired';
          waState.qrAttempt = 0;
          waState.qrUpdatedAt = 0;
          waState.pairingCode = null;
          waState.lastError = `Koneksi QR terhenti (kode ${code || 'network'}${errMsg ? ': ' + errMsg : ''}). Klik "Buat Barcode Baru" untuk mencoba lagi.`;
          detachAndCloseSocket(sock);
          waSock = null;
          console.log(`⏸️  Koneksi QR terhenti (kode ${code || 'network'} ${errMsg}). Menunggu klik manual dari user.`);
          if (typeof onPairingError === 'function' && !pairingRequested) {
            onPairingError(new Error(waState.lastError));
          }
        }
      }
    });

    const recordSyncedWaContacts = (contactsList) => {
      if (!Array.isArray(contactsList)) return;
      let updated = false;
      for (const c of contactsList) {
        const cJid = normalizeWaPersonalJid(c?.id);
        if (!cJid) continue;
        // c.name is set by WhatsApp when the contact is already saved in the user's phone/WA address book
        if (c.name && String(c.name).trim()) {
          savedContactsState.contacts[cJid] = {
            name: String(c.name).trim(),
            phone: cJid.split('@')[0],
            savedAt: Date.now(),
            source: 'wa_addressbook',
          };
          updated = true;
        }
      }
      if (updated) persistSavedContacts();
    };
    sock.ev.on('contacts.upsert', recordSyncedWaContacts);
    sock.ev.on('contacts.update', recordSyncedWaContacts);

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (mySeq !== connectionSeq) return;
      if (type !== 'notify' && type !== 'append') return;
      const nowSec = Math.floor(Date.now() / 1000);
      for (const msg of messages) {
        if (!msg.message || msg.key.fromMe) continue;
        // For 'append' (offline/missed sync on startup), only process recent messages (last 24h) and avoid duplicates
        const msgSec = Number(msg.messageTimestamp || 0);
        if (type === 'append' && msgSec > 0 && (nowSec - msgSec) > 86400) continue;
        if (incomingMessages.some((im) => im.id === msg.key.id)) continue;
        const rawJid = msg.key.remoteJid || '';
        const altJid = msg.key.remoteJidAlt || msg.key.senderPn || '';
        const jid = (rawJid.endsWith('@lid') && altJid && altJid.includes('@')) ? altJid : rawJid;
        // Skip WhatsApp Status / Story broadcasts, channels/newsletters, and non-user broadcasts
        if (!jid || jid === 'status@broadcast' || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) continue;
        const pushName = msg.pushName || jid.split('@')[0];
        // Unwrap ephemeral / viewOnce / documentWithCaption / edited containers
        const rawMsg = msg.message;
        const innerMsg =
          rawMsg?.ephemeralMessage?.message ||
          rawMsg?.viewOnceMessage?.message ||
          rawMsg?.viewOnceMessageV2?.message ||
          rawMsg?.viewOnceMessageV2Extension?.message ||
          rawMsg?.editedMessage?.message?.protocolMessage?.editedMessage ||
          rawMsg?.documentWithCaptionMessage?.message ||
          rawMsg;

        const text =
          innerMsg?.conversation ||
          innerMsg?.extendedTextMessage?.text ||
          innerMsg?.imageMessage?.caption ||
          innerMsg?.videoMessage?.caption ||
          innerMsg?.documentMessage?.caption ||
          innerMsg?.buttonsResponseMessage?.selectedDisplayText ||
          innerMsg?.listResponseMessage?.title ||
          '';
        // Download real incoming image or voice note (audio) from WhatsApp
        let attachment = null;
        try {
          if (innerMsg?.imageMessage) {
            const buffer = await downloadMediaMessage(
              { ...msg, message: innerMsg },
              'buffer',
              {},
              { logger: pino({ level: 'silent' }), reuploadRequest: sock.updateMediaMessage }
            );
            const mimeType = innerMsg.imageMessage.mimetype || 'image/jpeg';
            const base64 = buffer.toString('base64');
            attachment = {
              type: 'image',
              mimeType,
              dataUrl: `data:${mimeType};base64,${base64}`,
              base64,
              name: 'foto_client.jpg',
            };
            console.log(`📷 Foto dari ${pushName} berhasil diunduh (${Math.round(buffer.length / 1024)} KB)`);
          } else if (innerMsg?.audioMessage) {
            const buffer = await downloadMediaMessage(
              { ...msg, message: innerMsg },
              'buffer',
              {},
              { logger: pino({ level: 'silent' }), reuploadRequest: sock.updateMediaMessage }
            );
            const rawMime = innerMsg.audioMessage.mimetype || 'audio/ogg';
            const mimeType = rawMime.split(';')[0].trim() || 'audio/ogg';
            const base64 = buffer.toString('base64');
            attachment = {
              type: 'audio',
              mimeType,
              dataUrl: `data:${mimeType};base64,${base64}`,
              base64,
              name: 'voice_note.ogg',
            };
            console.log(`🎤 Voice Note dari ${pushName} berhasil diunduh (${Math.round(buffer.length / 1024)} KB)`);
          }
        } catch (mediaErr) {
          console.log('⚠️ Gagal unduh media WA:', mediaErr.message);
        }

        // Skip empty protocol/reaction/system packets with no text and no media
        if (!text && !attachment) continue;

        // Fetch real WhatsApp client profile picture (best effort)
        let avatarUrl = '';
        try {
          avatarUrl = await sock.profilePictureUrl(jid, 'image');
        } catch {}

        // Auto-save new unsaved personal client number & sync to WhatsApp app
        let contactSyncRes = { saved: false, alreadySaved: false };
        if (savedContactsState.autoSave !== false && jid.endsWith('@s.whatsapp.net')) {
          contactSyncRes = await syncContactToWhatsApp(sock, jid, pushName, { onlyIfUnsaved: true });
        }

        const incomingEntry = {
          id: msg.key.id,
          jid,
          phone: jid.split('@')[0],
          name: pushName,
          avatarUrl: avatarUrl || '',
          attachment,
          text: text || '',
          autoSavedContact: Boolean(contactSyncRes?.saved),
          contactSaved: Boolean(contactSyncRes?.saved || contactSyncRes?.alreadySaved),
          serverHandled: false,
          serverReplyText: '',
          serverReplyAgent: '',
          timestamp: Date.now(),
        };
        incomingMessages.unshift(incomingEntry);
        if (incomingMessages.length > 100) incomingMessages.pop();
        console.log(`💬 WA Masuk dari ${pushName}: ${text || '[Media]'}`);

        // Trigger 24/7 Server-Side AI Auto-Reply (works even when all browser tabs are closed!)
        if (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid')) {
          scheduleServerWaAutoReply(incomingEntry);
        }
      }
    });
  } catch (err) {
    waState.status = hasRegisteredAuth() ? 'disconnected' : 'qr_expired';
    waState.lastError = 'Gagal memulai bridge WhatsApp: ' + (err?.message || String(err));
    console.error('❌ ' + waState.lastError);
    if (typeof onPairingError === 'function') onPairingError(err);
    if (mySeq === connectionSeq && hasRegisteredAuth()) {
      waReconnectTimer = setTimeout(() => startWhatsAppBridge(), 4000);
    }
  }
}

// Standalone Browser WA Pairing Page (On-Demand QR + 8-Digit Pairing Code)
function renderLiveQrBrowserPage() {
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Hubungkan WhatsApp — Whoof Agent</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      background: radial-gradient(circle at top, #1f2937, #0f172a 70%); color: #f8fafc; padding: 20px;
    }
    .card {
      width: 100%; max-width: 440px; background: rgba(15, 23, 42, 0.88);
      border: 1px solid rgba(255,255,255,0.12); border-radius: 24px; padding: 24px;
      text-align: center; box-shadow: 0 24px 60px rgba(0,0,0,0.45);
    }
    h1 { font-size: 18px; margin: 0 0 6px; }
    .sub { font-size: 12px; color: #94a3b8; margin: 0 0 14px; }
    .tabs {
      display: grid; grid-template-columns: 1fr 1fr; gap: 6px; padding: 4px;
      background: rgba(0,0,0,0.35); border: 1px solid rgba(255,255,255,0.1);
      border-radius: 14px; margin-bottom: 14px;
    }
    .tab-btn {
      border: 0; border-radius: 10px; padding: 8px 10px; font-size: 12px; font-weight: 600;
      cursor: pointer; background: transparent; color: #94a3b8; transition: all 0.15s;
    }
    .tab-btn.active { background: rgba(255,255,255,0.14); color: #fff; }
    .badge {
      display: inline-block; padding: 5px 12px; border-radius: 999px; font-size: 12px; font-weight: 600;
      margin-bottom: 14px; border: 1px solid rgba(251,191,36,0.35); background: rgba(251,191,36,0.15); color: #fcd34d;
    }
    .badge.ok { border-color: rgba(52,211,153,0.4); background: rgba(16,185,129,0.18); color: #6ee7b7; }
    .badge.err { border-color: rgba(251,113,133,0.4); background: rgba(244,63,94,0.18); color: #fda4af; }
    .badge.idle { border-color: rgba(148,163,184,0.35); background: rgba(148,163,184,0.15); color: #cbd5e1; }
    .qr-box {
      background: #fff; border-radius: 20px; padding: 18px; min-height: 280px;
      display: flex; flex-direction: column; align-items: center; justify-content: center; margin-bottom: 14px;
    }
    #qr-img { width: 248px; height: 248px; object-fit: contain; display: none; }
    #qr-cycle {
      display: none; font-size: 11px; font-weight: 600; color: #047857;
      background: #ecfdf5; border: 1px solid #a7f3d0; padding: 3px 10px; border-radius: 999px; margin-bottom: 8px;
    }
    #qr-msg { color: #334155; font-size: 13px; font-weight: 500; line-height: 1.5; margin: 8px 0 0; }
    .pairing-box {
      display: none; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.12);
      border-radius: 20px; padding: 18px; margin-bottom: 14px; text-align: left;
    }
    .pairing-box label { display: block; font-size: 11px; color: #cbd5e1; margin-bottom: 6px; font-weight: 600; }
    .pairing-row { display: flex; gap: 8px; }
    .pairing-row input {
      flex: 1; min-width: 0; background: rgba(0,0,0,0.45); border: 1px solid rgba(255,255,255,0.16);
      border-radius: 12px; padding: 10px 12px; color: #fff; font-size: 13px; outline: none;
    }
    .pairing-row input:focus { border-color: #10b981; }
    .code-display {
      display: none; margin-top: 14px; padding: 14px; border-radius: 14px;
      background: rgba(16,185,129,0.12); border: 1px solid rgba(52,211,153,0.35); text-align: center;
    }
    .code-value {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 26px; font-weight: 800;
      letter-spacing: 3px; color: #6ee7b7; margin: 4px 0 10px;
    }
    .pair-msg { font-size: 12px; color: #cbd5e1; margin-top: 10px; line-height: 1.5; }
    .spinner {
      width: 36px; height: 36px; border: 3px solid #e2e8f0; border-top-color: #10b981;
      border-radius: 50%; animation: spin 0.9s linear infinite; margin-bottom: 10px; display: none;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
    .actions { display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; }
    button, a.btn {
      border: 0; border-radius: 999px; padding: 10px 16px; font-size: 12px; font-weight: 600;
      cursor: pointer; text-decoration: none; transition: opacity 0.15s;
    }
    button:hover, a.btn:hover { opacity: 0.9; }
    button:disabled { opacity: 0.5; cursor: not-allowed; }
    .btn-primary { background: #10b981; color: #052e16; }
    .btn-ghost { background: rgba(255,255,255,0.1); color: #e2e8f0; }
    .note { font-size: 11px; color: #94a3b8; margin-top: 14px; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Hubungkan WhatsApp Business</h1>
    <p class="sub">Mode On-Demand (berhenti otomatis jika tidak discan, tidak looping).</p>
    <div class="tabs">
      <button id="tab-qr" class="tab-btn active" onclick="switchMode('qr')">Scan Barcode QR</button>
      <button id="tab-pair" class="tab-btn" onclick="switchMode('pairing')">Kode Pairing 8 Digit</button>
    </div>
    <div id="badge" class="badge">Memuat status...</div>

    <div id="qr-pane" class="qr-box">
      <div id="qr-cycle">QR 1/6</div>
      <div id="spinner" class="spinner"></div>
      <img id="qr-img" alt="QR WhatsApp" />
      <p id="qr-msg">Menghubungi server WhatsApp...</p>
    </div>

    <div id="pairing-pane" class="pairing-box">
      <label for="pair-phone">Nomor WhatsApp Business Anda</label>
      <div class="pairing-row">
        <input id="pair-phone" type="tel" placeholder="Contoh: 081234567890" />
        <button id="btn-pair" class="btn-primary" onclick="requestPairing()">Minta Kode</button>
      </div>
      <div id="code-display" class="code-display">
        <div style="font-size:11px;color:#a7f3d0;">Masukkan kode ini di HP Anda:</div>
        <div id="code-value" class="code-value">---- ----</div>
        <button class="btn-ghost" onclick="copyPairingCode()">Salin Kode</button>
      </div>
      <p id="pair-msg" class="pair-msg">Di HP: buka <strong>WhatsApp → Perangkat Tertaut → Tautkan Perangkat → Tautkan dengan nomor telepon saja</strong>, lalu masukkan kode 8 digit di atas.</p>
    </div>

    <div class="actions">
      <button id="btn-new-qr" class="btn-primary" onclick="forceNewQr()">Buat Barcode Baru</button>
      <a class="btn btn-ghost" href="/">Kembali ke Dashboard</a>
    </div>
    <p class="note">Jika kamera QR sering gagal/refresh, gunakan tab <strong>Kode Pairing 8 Digit</strong> yang jauh lebih stabil.</p>
  </div>
  <script>
    let lastQrId = 0;
    let activeMode = 'qr';
    let autoStartedOnce = false;

    function switchMode(mode) {
      activeMode = mode;
      document.getElementById('tab-qr').classList.toggle('active', mode === 'qr');
      document.getElementById('tab-pair').classList.toggle('active', mode === 'pairing');
      document.getElementById('qr-pane').style.display = mode === 'qr' ? 'flex' : 'none';
      document.getElementById('pairing-pane').style.display = mode === 'pairing' ? 'block' : 'none';
      document.getElementById('btn-new-qr').style.display = mode === 'qr' ? 'inline-block' : 'none';
    }

    async function copyPairingCode() {
      const code = document.getElementById('code-value').textContent.trim();
      if (!code || code.includes('---')) return;
      try {
        await navigator.clipboard.writeText(code.replace(/-/g, ''));
        document.getElementById('pair-msg').textContent = '✅ Kode pairing disalin! Segera masukkan di HP Anda.';
      } catch {}
    }

    async function requestPairing() {
      const phone = document.getElementById('pair-phone').value.trim();
      const btn = document.getElementById('btn-pair');
      const msg = document.getElementById('pair-msg');
      const box = document.getElementById('code-display');
      if (!phone) {
        msg.textContent = '⚠️ Masukkan nomor WhatsApp terlebih dahulu (mis. 081234567890).';
        return;
      }
      btn.disabled = true;
      btn.textContent = 'Meminta...';
      box.style.display = 'none';
      msg.textContent = 'Menghubungi WhatsApp untuk membuat kode pairing 8 digit...';
      try {
        const res = await fetch('/api/wa/pairing-code', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Gagal membuat kode pairing');
        document.getElementById('code-value').textContent = data.code;
        box.style.display = 'block';
        msg.innerHTML = '✅ Kode siap untuk <strong>+' + data.phone + '</strong>! Buka WhatsApp di HP → Perangkat Tertaut → Tautkan dengan nomor telepon saja.';
      } catch (err) {
        msg.textContent = '❌ ' + err.message;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Minta Kode';
      }
    }

    async function pollQr() {
      const badge = document.getElementById('badge');
      const img = document.getElementById('qr-img');
      const msg = document.getElementById('qr-msg');
      const cycle = document.getElementById('qr-cycle');
      const spinner = document.getElementById('spinner');
      try {
        const res = await fetch('/api/wa/qr-data', { cache: 'no-store' });
        const data = await res.json();
        if (data.status === 'connected') {
          badge.className = 'badge ok';
          badge.textContent = '● Terhubung ke WhatsApp';
          spinner.style.display = 'none';
          img.style.display = 'none';
          cycle.style.display = 'none';
          const num = data.user && data.user.id ? data.user.id.split(':')[0] : 'Aktif';
          msg.innerHTML = '✅ WhatsApp sudah terhubung (<strong>' + num + '</strong>).<br><br>Klik <strong>Buat Barcode Baru</strong> jika ingin ganti nomor.';
          document.getElementById('code-display').style.display = 'none';
        } else if (data.status === 'pairing' && data.pairingCode) {
          badge.className = 'badge';
          badge.textContent = '🔑 Menunggu Input Kode Pairing di HP';
          document.getElementById('code-value').textContent = data.pairingCode;
          document.getElementById('code-display').style.display = 'block';
          spinner.style.display = 'none';
          img.style.display = 'none';
          cycle.style.display = 'none';
          msg.textContent = 'Sedang dalam mode Kode Pairing 8 digit (' + data.pairingCode + '). Pindah ke tab Kode Pairing atau klik Buat Barcode Baru.';
        } else if (data.status === 'qr' && data.qrDataUrl) {
          const att = data.qrAttempt || 1;
          const max = data.qrMaxAttempts || 6;
          badge.className = 'badge';
          badge.textContent = '📱 Siap Discan (QR ' + att + '/' + max + ')';
          spinner.style.display = 'none';
          if (data.qrId !== lastQrId) {
            lastQrId = data.qrId;
            img.src = data.qrDataUrl;
          }
          img.style.display = 'block';
          cycle.style.display = 'inline-block';
          cycle.textContent = 'QR ke-' + att + ' dari ' + max + ' • berlaku ±20 dtk';
          msg.textContent = 'Arahkan kamera WhatsApp di HP ke barcode di atas.';
        } else if (data.status === 'idle') {
          if (!autoStartedOnce && activeMode === 'qr') {
            autoStartedOnce = true;
            fetch('/api/wa/start', { method: 'POST' }).catch(() => {});
            badge.className = 'badge';
            badge.textContent = 'Menyiapkan Barcode...';
            spinner.style.display = 'block';
            img.style.display = 'none';
            cycle.style.display = 'none';
            msg.textContent = 'Meminta barcode segar dari server WhatsApp (3–6 detik)...';
            return;
          }
          badge.className = 'badge idle';
          badge.textContent = '⏸️ Mode Standby';
          spinner.style.display = 'none';
          img.style.display = 'none';
          cycle.style.display = 'none';
          msg.textContent = data.lastError || 'Siap menghubungkan WhatsApp. Klik "Buat Barcode Baru" saat kamera HP sudah siap.';
        } else if (data.status === 'qr_expired') {
          badge.className = 'badge err';
          badge.textContent = '⏸️ Barcode Kedaluwarsa (Auto-Refresh Dihentikan)';
          spinner.style.display = 'none';
          img.style.display = 'none';
          cycle.style.display = 'none';
          msg.textContent = data.lastError || 'Barcode QR sudah habis masa berlakunya. Klik "Buat Barcode Baru" atau gunakan Kode Pairing 8 Digit.';
        } else {
          badge.className = data.lastError ? 'badge err' : 'badge';
          badge.textContent = data.status === 'starting' ? 'Menyiapkan Barcode Baru...' : 'Menghubungkan Ulang...';
          spinner.style.display = 'block';
          img.style.display = 'none';
          cycle.style.display = 'none';
          msg.textContent = data.lastError || 'Menunggu barcode resmi dari server WhatsApp (3–8 detik)...';
        }
      } catch (e) {
        badge.className = 'badge err';
        badge.textContent = 'Server Tidak Merespons';
        spinner.style.display = 'none';
        img.style.display = 'none';
        cycle.style.display = 'none';
        msg.textContent = 'Server lokal belum berjalan. Jalankan JALANKAN_DASHBOARD.bat lalu muat ulang halaman ini.';
      }
    }
    async function forceNewQr() {
      const btn = document.getElementById('btn-new-qr');
      btn.disabled = true;
      btn.textContent = 'Menyiapkan Barcode...';
      lastQrId = 0;
      autoStartedOnce = true;
      try {
        await fetch('/api/wa/reset', { method: 'POST' });
      } catch {}
      setTimeout(() => {
        btn.disabled = false;
        btn.textContent = 'Buat Barcode Baru';
        pollQr();
      }, 1000);
    }
    pollQr();
    setInterval(pollQr, 1800);
  </script>
</body>
</html>`;
}

// --- API ENDPOINTS ---
// --- ONLINE AUTO-UPDATE (GITHUB RELEASES & RAW SYNC) ---
const GITHUB_OWNER = 'kamarmusic87-ai';
const GITHUB_REPO = 'Whoof-Agent';

function getLocalAppVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
    return String(pkg.version || '2.6.0').replace(/^v/i, '');
  } catch {
    return '2.6.0';
  }
}

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

app.get('/api/health', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, version: getLocalAppVersion(), waStatus: waState.status, authDir: AUTH_DIR });
});

// --- SUBSCRIPTION & LICENSE GATE ENGINE ---
// Nanti saat website lapak online, isi LICENSE_SERVER_URL ke API website Anda (mis: https://whoofagent.com/api/license/verify)
const LICENSE_SERVER_URL = process.env.WHOOF_LICENSE_URL || 'https://whoofagent.com/.netlify/functions/license-verify';
const LICENSE_STORE_URL = process.env.WHOOF_STORE_URL || 'https://whoofagent.com/#harga';
const LICENSE_SIGNING_SECRET = 'WHOOF_AGENT_PRO_SECRET_2026_KMR87';

function getCurrentMachineId() {
  return tenantDb.hostInfo.machineTenantId;
}

function verifySignedLicenseKey(rawKey, rawEmail) {
  const key = String(rawKey || '').trim().toUpperCase();
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!email || !email.includes('@')) {
    return { valid: false, reason: 'Masukkan alamat email yang valid.' };
  }
  const parts = key.split('-');
  if (parts.length !== 4 || parts[0] !== 'WHOOF') {
    return { valid: false, reason: 'Format Kode Lisensi tidak valid (harus diawali WHOOF-...).' };
  }
  const [, plan, expB36, sig] = parts;
  if (!['TRIAL', 'STARTER', 'PRO', 'AGENCY', 'VIP'].includes(plan)) {
    return { valid: false, reason: 'Paket lisensi tidak dikenali.' };
  }
  const expSec = parseInt(expB36, 36);
  if (Number.isNaN(expSec) || expSec < 0) {
    return { valid: false, reason: 'Tanggal kedaluwarsa lisensi tidak valid.' };
  }
  const expectedSig = crypto
    .createHmac('sha256', LICENSE_SIGNING_SECRET)
    .update(`${email}|${plan}|${expB36}`)
    .digest('hex')
    .slice(0, 10)
    .toUpperCase();

  if (sig !== expectedSig) {
    return { valid: false, reason: 'Kode Lisensi tidak cocok dengan Email ini.' };
  }

  const expiresAt = expSec === 0 ? null : expSec * 1000;
  if (expiresAt && Date.now() > expiresAt) {
    return {
      valid: false,
      expired: true,
      plan,
      expiresAt,
      reason: `Masa aktif paket ${plan} sudah berakhir pada ${new Date(expiresAt).toLocaleDateString('id-ID')}. Silakan perpanjang langganan.`,
    };
  }

  return { valid: true, expired: false, plan, expiresAt, email, licenseKey: key };
}

function readStoredLicense() {
  try {
    const { db } = tenantDb.getHostOwnerDb();
    const row = db.prepare(`SELECT value FROM tenant_meta WHERE key = 'license_record'`).get();
    if (!row || !row.value) return null;
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}

function writeStoredLicense(record) {
  const { db } = tenantDb.getHostOwnerDb();
  const now = Date.now();
  if (!record) {
    db.prepare(`DELETE FROM tenant_meta WHERE key = 'license_record'`).run();
    return;
  }
  db.prepare(`
    INSERT INTO tenant_meta (key, value, updated_at)
    VALUES ('license_record', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(JSON.stringify(record), now);
}

async function evaluateCurrentLicense({ refreshOnline = false } = {}) {
  const stored = readStoredLicense();
  const machineId = getCurrentMachineId();
  if (!stored || !stored.licenseKey || !stored.email) {
    return {
      active: false,
      status: 'unlicensed',
      machineId,
      storeUrl: LICENSE_STORE_URL,
      reason: 'Aplikasi belum diaktivasi. Masukkan Email & Kode Lisensi Anda.',
    };
  }

  if (stored.machineId && stored.machineId !== machineId) {
    return {
      active: false,
      status: 'machine_mismatch',
      machineId,
      storeUrl: LICENSE_STORE_URL,
      reason: 'Lisensi ini terdaftar di perangkat lain. Hubungi admin untuk reset perangkat.',
    };
  }

  // Optional online check against storefront website when LICENSE_SERVER_URL is configured
  if (LICENSE_SERVER_URL && refreshOnline) {
    try {
      const resp = await fetch(LICENSE_SERVER_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: stored.email,
          licenseKey: stored.licenseKey,
          machineId,
          appVersion: getLocalAppVersion(),
        }),
      });
      if (resp.ok) {
        const remote = await resp.json();
        if (!remote.valid) {
          return {
            active: false,
            status: remote.expired ? 'expired' : 'invalid',
            email: stored.email,
            plan: remote.plan || stored.plan,
            expiresAt: remote.expiresAt || stored.expiresAt,
            machineId,
            storeUrl: LICENSE_STORE_URL,
            reason: remote.reason || 'Lisensi tidak aktif atau masa berlangganan habis.',
          };
        }
        const updated = {
          ...stored,
          plan: remote.plan || stored.plan,
          expiresAt: remote.expiresAt ?? stored.expiresAt,
          lastVerifiedAt: Date.now(),
        };
        writeStoredLicense(updated);
        const daysLeft = updated.expiresAt ? Math.max(0, Math.ceil((updated.expiresAt - Date.now()) / 86400000)) : null;
        const planLimits = remote.limits || {
          TRIAL:   { maxAgents: 2,    kasirku: true, kalender: true, gcalSync: true,  radarLeads: true,  label: 'Trial' },
          STARTER: { maxAgents: 3,    kasirku: true, kalender: true, gcalSync: false, radarLeads: false, label: 'Starter' },
          PRO:     { maxAgents: 10,   kasirku: true, kalender: true, gcalSync: true,  radarLeads: true,  label: 'Pro' },
          AGENCY:  { maxAgents: null, kasirku: true, kalender: true, gcalSync: true,  radarLeads: true,  label: 'Agency' },
          VIP:     { maxAgents: null, kasirku: true, kalender: true, gcalSync: true,  radarLeads: true,  label: 'VIP' },
        }[String(updated.plan || 'PRO').toUpperCase()] || null;
        return { active: true, status: 'active', ...updated, limits: planLimits, daysLeft, machineId, storeUrl: LICENSE_STORE_URL };
      }
    } catch {}
  }

  const localCheck = verifySignedLicenseKey(stored.licenseKey, stored.email);
  if (!localCheck.valid) {
    return {
      active: false,
      status: localCheck.expired ? 'expired' : 'invalid',
      email: stored.email,
      plan: localCheck.plan || stored.plan,
      expiresAt: localCheck.expiresAt || stored.expiresAt,
      machineId,
      storeUrl: LICENSE_STORE_URL,
      reason: localCheck.reason,
    };
  }

  const PLAN_LIMITS = {
    TRIAL:   { maxAgents: 2,    kasirku: true, kalender: true, gcalSync: true,  radarLeads: true,  label: 'Trial' },
    STARTER: { maxAgents: 3,    kasirku: true, kalender: true, gcalSync: false, radarLeads: false, label: 'Starter' },
    PRO:     { maxAgents: 10,   kasirku: true, kalender: true, gcalSync: true,  radarLeads: true,  label: 'Pro' },
    AGENCY:  { maxAgents: null, kasirku: true, kalender: true, gcalSync: true,  radarLeads: true,  label: 'Agency' },
    VIP:     { maxAgents: null, kasirku: true, kalender: true, gcalSync: true,  radarLeads: true,  label: 'VIP' },
  };
  const daysLeft = localCheck.expiresAt ? Math.max(0, Math.ceil((localCheck.expiresAt - Date.now()) / 86400000)) : null;
  return {
    active: true,
    status: 'active',
    email: stored.email,
    plan: localCheck.plan,
    limits: PLAN_LIMITS[localCheck.plan] || PLAN_LIMITS.PRO,
    expiresAt: localCheck.expiresAt,
    daysLeft,
    activatedAt: stored.activatedAt,
    machineId,
    storeUrl: LICENSE_STORE_URL,
  };
}

app.get('/api/license/status', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const status = await evaluateCurrentLicense({ refreshOnline: req.query.online === '1' });
  res.json({ ok: true, ...status });
});

app.post('/api/license/activate', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const licenseKey = String(req.body?.licenseKey || '').trim().toUpperCase();
  const machineId = getCurrentMachineId();

  if (!email || !email.includes('@')) {
    return res.status(400).json({ ok: false, error: 'Masukkan alamat email yang valid.' });
  }
  if (!licenseKey) {
    return res.status(400).json({ ok: false, error: 'Masukkan Kode Lisensi Anda.' });
  }

  // Try online storefront verification first if configured
  if (LICENSE_SERVER_URL) {
    try {
      const resp = await fetch(LICENSE_SERVER_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, licenseKey, machineId, appVersion: getLocalAppVersion() }),
      });
      const remote = await resp.json().catch(() => ({}));
      if (resp.ok && remote.valid) {
        const record = {
          email,
          licenseKey,
          plan: remote.plan || 'PRO',
          expiresAt: remote.expiresAt || null,
          machineId,
          activatedAt: Date.now(),
          lastVerifiedAt: Date.now(),
        };
        writeStoredLicense(record);
        const status = await evaluateCurrentLicense({ refreshOnline: false });
        return res.json({ ok: true, ...status });
      }
      if (resp.status >= 400 && remote.reason) {
        return res.status(403).json({ ok: false, error: remote.reason });
      }
    } catch {}
  }

  // Offline / Signed HMAC License Key Verification
  const check = verifySignedLicenseKey(licenseKey, email);
  if (!check.valid) {
    return res.status(403).json({ ok: false, error: check.reason });
  }

  const record = {
    email,
    licenseKey: check.licenseKey,
    plan: check.plan,
    expiresAt: check.expiresAt,
    machineId,
    activatedAt: Date.now(),
    lastVerifiedAt: Date.now(),
  };
  writeStoredLicense(record);
  const status = await evaluateCurrentLicense({ refreshOnline: false });
  console.log(`🔑 Lisensi ${check.plan} diaktifkan untuk ${email} (${machineId})`);
  res.json({ ok: true, ...status });
});

app.post('/api/license/deactivate', (req, res) => {
  writeStoredLicense(null);
  res.json({ ok: true, active: false, status: 'unlicensed', machineId: getCurrentMachineId() });
});

app.get('/api/app/updater-status', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (global.__whoofUpdaterBridge && typeof global.__whoofUpdaterBridge.getState === 'function') {
    return res.json({ ok: true, ...global.__whoofUpdaterBridge.getState() });
  }
  return res.json({
    ok: true,
    isElectron: false,
    isPackaged: __dirname.includes('app.asar'),
    state: 'web',
    percent: 0,
  });
});

app.post('/api/app/download-install-update', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (global.__whoofUpdaterBridge && typeof global.__whoofUpdaterBridge.startDownloadAndInstall === 'function') {
      const bridgeState = global.__whoofUpdaterBridge.getState();
      if (bridgeState.isPackaged) {
        const result = await global.__whoofUpdaterBridge.startDownloadAndInstall();
        return res.json(result);
      }
    }
    return res.json({ ok: false, fallbackWeb: true, error: 'Bukan mode installer .exe' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || String(err) });
  }
});

app.get('/api/app/check-update', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const localVersion = getLocalAppVersion();
  const isPackaged = __dirname.includes('app.asar');
  try {
    let remoteVersion = localVersion;
    let notes = '';
    let exeUrl = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
    let apkUrl = exeUrl;
    let releaseUrl = exeUrl;

    // 1. Check version.json on main branch
    const verRes = await fetch(`https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/main/version.json?t=${Date.now()}`);
    if (verRes.ok) {
      const vJson = await verRes.json();
      if (vJson?.version) remoteVersion = String(vJson.version).replace(/^v/i, '');
      if (vJson?.notes) notes = String(vJson.notes);
      if (vJson?.exeUrl) exeUrl = vJson.exeUrl;
      if (vJson?.apkUrl) apkUrl = vJson.apkUrl;
      if (vJson?.releasesUrl) releaseUrl = vJson.releasesUrl;
    }

    // 2. Also check GitHub Releases API for newer tag + direct .exe / .apk assets
    try {
      const relRes = await fetch(`https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`, {
        headers: { 'User-Agent': 'Whoof-Agent-Updater' },
      });
      if (relRes.ok) {
        const rel = await relRes.json();
        const tagVer = String(rel.tag_name || '').replace(/^v/i, '');
        if (tagVer && compareSemver(tagVer, remoteVersion) >= 0) {
          remoteVersion = tagVer;
          if (rel.body) notes = String(rel.body).slice(0, 300);
          if (rel.html_url) releaseUrl = rel.html_url;
          const assets = Array.isArray(rel.assets) ? rel.assets : [];
          const exeAsset = assets.find(a => /\.exe$/i.test(a.name || ''));
          const apkAsset = assets.find(a => /\.apk$/i.test(a.name || ''));
          if (exeAsset?.browser_download_url) exeUrl = exeAsset.browser_download_url;
          if (apkAsset?.browser_download_url) apkUrl = apkAsset.browser_download_url;
        }
      }
    } catch {}

    const hasUpdate = compareSemver(remoteVersion, localVersion) > 0;
    res.json({
      ok: true,
      repo: `${GITHUB_OWNER}/${GITHUB_REPO}`,
      localVersion,
      remoteVersion,
      hasUpdate,
      isPackaged,
      notes,
      exeUrl,
      apkUrl,
      releaseUrl,
    });
  } catch (err) {
    res.status(500).json({ ok: false, localVersion, error: err.message });
  }
});

app.post('/api/app/apply-web-update', async (req, res) => {
  if (__dirname.includes('app.asar')) {
    return res.status(400).json({
      ok: false,
      error: 'Aplikasi berjalan dalam paket .exe. Gunakan auto-updater atau unduh installer terbaru dari GitHub Releases.',
    });
  }
  const filesToSync = [
    'DASBORD AKUNTAN.html',
    'js/app-core.js',
    'js/app-agents-wa.js',
    'js/app-calendar-theme.js',
    'js/app-kasir-leads.js',
    'server.js',
    'db.js',
    'electron-main.js',
    'package.json',
    'version.json',
  ];
  try {
    const updated = [];
    for (const fname of filesToSync) {
      const url = `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/main/${encodeURIComponent(fname)}?t=${Date.now()}`;
      const r = await fetch(url);
      if (!r.ok) continue;
      const content = await r.text();
      if (content && content.length > 20) {
        fs.writeFileSync(path.join(__dirname, fname), content, 'utf8');
        updated.push(fname);
      }
    }
    if (updated.length === 0) {
      throw new Error('Repo GitHub belum berisi file aplikasi atau cabang masih kosong.');
    }
    res.json({ ok: true, updated, message: 'File terbaru berhasil diunduh! Restart server untuk menerapkan pembaruan backend.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/wa/status', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    status: waState.status,
    user: waState.user,
    qrId: waState.qrId,
    qrAttempt: waState.qrAttempt,
    qrMaxAttempts: waState.qrMaxAttempts,
    qrUpdatedAt: waState.qrUpdatedAt,
    pairingCode: waState.pairingCode,
    pairingPhone: waState.pairingPhone,
    hasQr: Boolean(waState.qrDataUrl),
    lastError: waState.lastError,
  });
});

app.get('/api/wa/qr-data', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    status: waState.status,
    qrId: waState.qrId,
    qrAttempt: waState.qrAttempt,
    qrMaxAttempts: waState.qrMaxAttempts,
    qrUpdatedAt: waState.qrUpdatedAt,
    qrDataUrl: waState.qrDataUrl,
    pairingCode: waState.pairingCode,
    pairingPhone: waState.pairingPhone,
    user: waState.user,
    lastError: waState.lastError,
  });
});

app.post('/api/wa/start', (req, res) => {
  if (waState.status === 'connected' || waState.status === 'qr' || waState.status === 'starting' || waState.status === 'pairing') {
    return res.json({ ok: true, status: waState.status });
  }
  startWhatsAppBridge();
  res.json({ ok: true, status: 'starting' });
});

app.post('/api/wa/pairing-code', async (req, res) => {
  const { phone } = req.body || {};
  try {
    const result = await requestWhatsAppPairingCode(phone);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || String(err) });
  }
});

app.get('/wa-qr', (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(renderLiveQrBrowserPage());
});

// Live QR code endpoint:
// - Opened directly in a browser tab (Accept: text/html) -> live auto-refreshing QR HTML page (never blank/error!)
// - Loaded as raw image (<img src="/api/wa/qr?raw=1"> or Accept: image/*) -> PNG image
async function handleQrImageRequest(req, res) {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const accept = String(req.headers.accept || '');
    const wantsHtml = !req.query.raw && accept.includes('text/html') && !accept.startsWith('image/');
    if (wantsHtml) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.send(renderLiveQrBrowserPage());
    }
    if (waState.qrPngBuffer) {
      res.setHeader('Content-Type', 'image/png');
      return res.send(waState.qrPngBuffer);
    }
    return res.status(404).json({
      ok: false,
      status: waState.status,
      lastError: waState.lastError || 'QR belum tersedia, tunggu beberapa detik.',
    });
  } catch (err) {
    res.status(500).send(err.message);
  }
}
app.get('/api/wa/qr', handleQrImageRequest);
app.get('/api/qr', handleQrImageRequest);

app.get('/api/wa/messages', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ messages: incomingMessages });
});

// Helper: Random natural delay (ms)
function randomDelay(minMs, maxMs) {
  const ms = Math.floor(minMs + Math.random() * (maxMs - minMs));
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const repliedIncomingMsgIds = new Set();

app.post('/api/wa/send', async (req, res) => {
  const { jid, text, imageBase64, imageMimeType, audioBase64, audioMimeType, replyToMsgId, isManual } = req.body || {};
  if (!waSock || waState.status !== 'connected') {
    return res.status(400).json({ ok: false, error: 'WhatsApp belum terhubung.' });
  }
  if (!jid || (!text && !imageBase64 && !audioBase64)) {
    return res.status(400).json({ ok: false, error: 'Parameter jid dan text, imageBase64, atau audioBase64 wajib diisi.' });
  }
  if (replyToMsgId) {
    if (repliedIncomingMsgIds.has(replyToMsgId)) {
      return res.json({ ok: true, deduplicated: true });
    }
    repliedIncomingMsgIds.add(replyToMsgId);
    if (repliedIncomingMsgIds.size > 500) {
      const firstKey = repliedIncomingMsgIds.values().next().value;
      repliedIncomingMsgIds.delete(firstKey);
    }
  }
  try {
    if (!isManual) {
      // Show "sedang mengetik..." + relaxed human-like typing delay scaled to reply length (5.5s - 9.5s)
      const lengthBonus = Math.min(3500, Math.floor(String(text || '').length * 20));
      await waSock.sendPresenceUpdate('composing', jid);
      await randomDelay(5500 + Math.floor(lengthBonus * 0.4), 6500 + lengthBonus);
    }

    if (imageBase64) {
      const imgBuf = Buffer.from(imageBase64, 'base64');
      await waSock.sendMessage(jid, {
        image: imgBuf,
        mimetype: imageMimeType || 'image/jpeg',
        caption: text || '',
      });
      console.log(`📤 Foto/Pricelist terkirim ke ${jid} (${Math.round(imgBuf.length / 1024)} KB)`);
    } else if (audioBase64) {
      const audBuf = Buffer.from(audioBase64, 'base64');
      await waSock.sendMessage(jid, {
        audio: audBuf,
        mimetype: audioMimeType || 'audio/ogg; codecs=opus',
        ptt: true,
      });
      if (text) {
        await waSock.sendMessage(jid, { text });
      }
      console.log(`🎤 Voice Note terkirim ke ${jid} (${Math.round(audBuf.length / 1024)} KB)`);
    } else {
      await waSock.sendMessage(jid, { text });
    }

    if (!isManual) {
      await waSock.sendPresenceUpdate('paused', jid);
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/wa/auto-save-config', (req, res) => {
  res.json({
    ok: true,
    enabled: savedContactsState.autoSave !== false,
    savedCount: Object.keys(savedContactsState.contacts || {}).length,
  });
});

app.post('/api/wa/auto-save-config', (req, res) => {
  const { enabled } = req.body || {};
  savedContactsState.autoSave = Boolean(enabled);
  persistSavedContacts();
  res.json({ ok: true, enabled: savedContactsState.autoSave });
});

app.post('/api/wa/save-contact', async (req, res) => {
  const { jid, phone, name, force } = req.body || {};
  if (!waSock || waState.status !== 'connected') {
    return res.status(400).json({ ok: false, error: 'WhatsApp belum terhubung.' });
  }
  const targetJid = normalizeWaPersonalJid(jid || phone);
  if (!targetJid) {
    return res.status(400).json({ ok: false, error: 'Nomor atau JID WhatsApp tidak valid.' });
  }
  const result = await syncContactToWhatsApp(waSock, targetJid, name, { onlyIfUnsaved: !force });
  if (!result.ok) {
    return res.status(500).json({ ok: false, error: result.error || 'Gagal menyimpan kontak ke WhatsApp.' });
  }
  res.json({ ok: true, ...result });
});

app.post('/api/wa/disconnect', async (req, res) => {
  await resetWhatsAppSession({
    attemptLogout: true,
    autoStart: false,
    reasonText: '🔒 WhatsApp di-logout dari Dashboard. Mode standby (klik Buat Barcode Baru saat siap login ulang).',
  });
  res.json({ ok: true, status: 'idle' });
});

app.post('/api/wa/reset', async (req, res) => {
  await resetWhatsAppSession({
    attemptLogout: false,
    autoStart: true,
    reasonText: '🔄 Reset paksa sesi WhatsApp. Menghapus sesi lama & membuat barcode QR baru...',
  });
  res.json({ ok: true, status: 'starting' });
});

// =========================================================
// RADAR LEADS — Pencari Leads Mandiri (Gemini Google Search)
// =========================================================
// RADAR LEADS — Pencari Leads Mandiri (Per-IP / Per-PC SQLite)
// =========================================================
const PLATFORM_DOMAINS = {
  threads: 'threads.net',
  instagram: 'instagram.com',
  x: 'x.com',
  linkedin: 'linkedin.com',
  facebook: 'facebook.com',
  web: '',
};

const DEFAULT_RADAR_DATA = {
  config: {
    enabled: false,
    projectDesc: '',
    keywords: '',
    platforms: ['threads', 'instagram', 'x', 'linkedin', 'web'],
    ownerPhone: '',
    sendWaAlert: true,
    intervalMinutes: 60,
    geminiApiKey: '',
    model: 'gemini-2.5-flash',
    threadsAccessToken: '',
    xBearerToken: '',
    serperApiKey: '',
    webhookSecret: '',
  },
  leads: [],
  seenUrls: [],
  lastRunAt: 0,
  lastStatus: 'idle',
  lastError: null,
};

// Runtime Radar context cached per tenantId (each IP/PC has its own SQLite-backed radar state)
const radarTenantCache = new Map();

function getRadarCtx(reqOrNull = null) {
  const { db, meta } = reqOrNull ? tenantDb.getDbForRequest(reqOrNull) : tenantDb.getHostOwnerDb();
  let ctx = radarTenantCache.get(meta.tenantId);
  if (!ctx) {
    ctx = {
      tenantId: meta.tenantId,
      db,
      meta,
      data: tenantDb.loadTenantRadarData(db, DEFAULT_RADAR_DATA),
      isScanning: false,
    };
    radarTenantCache.set(meta.tenantId, ctx);
  } else {
    ctx.db = db;
    ctx.meta = meta;
  }
  return ctx;
}

function saveRadarCtx(ctx) {
  try {
    tenantDb.saveTenantRadarData(ctx.db, ctx.data);
  } catch (err) {
    console.log(`⚠️ Gagal simpan radar_leads ke SQLite (${ctx.tenantId}):`, err.message);
  }
}

function normalizeLeadUrl(url) {
  return String(url || '').trim().replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
}

function detectPlatformFromUrl(url) {
  const u = String(url || '').toLowerCase();
  if (u.includes('threads.net')) return 'Threads';
  if (u.includes('instagram.com')) return 'Instagram';
  if (u.includes('twitter.com') || u.includes('x.com')) return 'X';
  if (u.includes('linkedin.com')) return 'LinkedIn';
  if (u.includes('facebook.com') || u.includes('fb.com')) return 'Facebook';
  if (u.includes('tiktok.com')) return 'TikTok';
  if (u.includes('reddit.com')) return 'Reddit';
  return 'Web';
}

function formatOwnerJid(phone) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) digits = '62' + digits.slice(1);
  return `${digits}@s.whatsapp.net`;
}

function getPublicRadarConfig(ctx) {
  const { geminiApiKey, threadsAccessToken, xBearerToken, serperApiKey, ...rest } = ctx.data.config;
  return {
    ...rest,
    hasApiKey: Boolean(geminiApiKey && geminiApiKey.trim().length > 10),
    hasThreadsToken: Boolean(threadsAccessToken && threadsAccessToken.trim().length > 10),
    hasXToken: Boolean(xBearerToken && xBearerToken.trim().length > 10),
    hasSerperKey: Boolean(serperApiKey && serperApiKey.trim().length > 10),
    webhookUrl: `http://localhost:${PORT}/api/leads/incoming`,
  };
}

async function scanThreadsApiLeads(keywords, token) {
  const results = [];
  if (!token || !Array.isArray(keywords) || keywords.length === 0) return results;
  for (const kw of keywords.slice(0, 4)) {
    try {
      const u = `https://graph.threads.net/v1.0/keyword_search?q=${encodeURIComponent(kw)}&search_type=RECENT&fields=id,text,username,permalink,timestamp&limit=10&access_token=${encodeURIComponent(token)}`;
      const resp = await fetch(u);
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        console.log(`⚠️ Threads API (${kw}) HTTP ${resp.status}: ${errBody.slice(0, 120)}`);
        continue;
      }
      const json = await resp.json();
      const rows = Array.isArray(json?.data) ? json.data : [];
      for (const row of rows) {
        const permalink = row?.permalink || (row?.id ? `https://www.threads.net/post/${row.id}` : '');
        const text = String(row?.text || '').trim();
        if (!permalink || !text) continue;
        results.push({
          title: `${row?.username ? '@' + row.username + ': ' : ''}${text.slice(0, 90)}`,
          summary: text.slice(0, 220),
          url: permalink,
          platform: 'Threads',
          keyword: kw,
          relevance: 'Tinggi',
          source: 'Threads API',
        });
      }
    } catch (err) {
      console.log(`⚠️ Threads API error (${kw}):`, err.message);
    }
  }
  return results;
}

async function scanXApiLeads(keywords, bearerToken) {
  const results = [];
  if (!bearerToken || !Array.isArray(keywords) || keywords.length === 0) return results;
  for (const kw of keywords.slice(0, 3)) {
    try {
      const q = `${kw} -is:retweet lang:id`;
      const u = `https://api.x.com/2/tweets/search/recent?query=${encodeURIComponent(q)}&max_results=10&tweet.fields=created_at,author_id,text`;
      const resp = await fetch(u, {
        headers: { Authorization: `Bearer ${bearerToken}` },
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        console.log(`⚠️ X API (${kw}) HTTP ${resp.status}: ${errBody.slice(0, 120)}`);
        continue;
      }
      const json = await resp.json();
      const rows = Array.isArray(json?.data) ? json.data : [];
      for (const row of rows) {
        const text = String(row?.text || '').trim();
        if (!row?.id || !text) continue;
        results.push({
          title: text.slice(0, 95),
          summary: text.slice(0, 220),
          url: `https://x.com/i/web/status/${row.id}`,
          platform: 'X',
          keyword: kw,
          relevance: 'Tinggi',
          source: 'X API v2',
        });
      }
    } catch (err) {
      console.log(`⚠️ X API error (${kw}):`, err.message);
    }
  }
  return results;
}

async function scanSerperLeads(keywords, selectedPlatforms, serperKey) {
  const results = [];
  if (!serperKey || !Array.isArray(keywords) || keywords.length === 0) return results;
  const siteParts = selectedPlatforms.map(p => PLATFORM_DOMAINS[p]).filter(Boolean).map(d => `site:${d}`);
  const siteExpr = siteParts.length > 0 ? ` (${siteParts.join(' OR ')})` : '';
  for (const kw of keywords.slice(0, 4)) {
    try {
      const resp = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: {
          'X-API-KEY': serperKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          q: `${kw}${siteExpr}`,
          gl: 'id',
          hl: 'id',
          num: 8,
          tbs: 'qdr:w',
        }),
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        console.log(`⚠️ Serper API (${kw}) HTTP ${resp.status}: ${errBody.slice(0, 120)}`);
        continue;
      }
      const json = await resp.json();
      const rows = Array.isArray(json?.organic) ? json.organic : [];
      for (const row of rows) {
        if (!row?.link || !row?.title) continue;
        results.push({
          title: String(row.title).trim().slice(0, 120),
          summary: String(row.snippet || '').trim().slice(0, 240),
          url: String(row.link).trim(),
          platform: detectPlatformFromUrl(row.link),
          keyword: kw,
          relevance: 'Tinggi',
          source: 'Serper Search',
        });
      }
    } catch (err) {
      console.log(`⚠️ Serper API error (${kw}):`, err.message);
    }
  }
  return results;
}

async function ingestIncomingLeads(ctx, items) {
  const radarData = ctx.data;
  const seenSet = new Set(radarData.seenUrls.map(normalizeLeadUrl));
  const newlyFound = [];
  for (const item of items) {
    const itemUrl = String(item?.url || '').trim();
    const title = String(item?.title || item?.text || '').trim();
    if (!title && !itemUrl) continue;
    const dedupeKey = itemUrl ? normalizeLeadUrl(itemUrl) : `text:${title.toLowerCase().slice(0, 80)}`;
    if (seenSet.has(dedupeKey)) continue;
    seenSet.add(dedupeKey);

    newlyFound.push({
      id: `${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      title: (title || 'Peluang Project Baru').slice(0, 140),
      summary: String(item?.summary || item?.description || '').trim().slice(0, 260),
      url: /^https?:\/\//i.test(itemUrl) ? itemUrl : '',
      platform: String(item?.platform || (itemUrl ? detectPlatformFromUrl(itemUrl) : 'Webhook')).trim(),
      keyword: String(item?.keyword || '').trim(),
      relevance: item?.relevance === 'Tinggi' ? 'Tinggi' : 'Sedang',
      foundAt: Date.now(),
      sentToWa: false,
    });
  }

  if (newlyFound.length > 0) {
    const sentCount = await sendLeadsWaNotification(ctx, newlyFound);
    if (sentCount > 0) {
      newlyFound.forEach(l => { l.sentToWa = true; });
    }
    radarData.leads = [...newlyFound, ...radarData.leads].slice(0, 100);
    radarData.seenUrls = Array.from(seenSet).slice(-500);
    saveRadarCtx(ctx);
  }
  return newlyFound;
}

async function sendLeadsWaNotification(ctx, newLeads) {
  const cfg = ctx.data.config;
  if (!cfg.sendWaAlert || !cfg.ownerPhone || !waSock || waState.status !== 'connected' || newLeads.length === 0) {
    return 0;
  }
  const jid = formatOwnerJid(cfg.ownerPhone);
  if (!jid) return 0;

  const lines = [
    `*RADAR LEADS — ${newLeads.length} Peluang Baru Ditemukan!*`,
    '',
  ];
  newLeads.slice(0, 5).forEach((l, i) => {
    lines.push(`${i + 1}. *[${l.platform}]* ${l.title}`);
    if (l.summary) lines.push(`   _${l.summary}_`);
    if (l.url) lines.push(`   Link: ${l.url}`);
    lines.push('');
  });
  if (newLeads.length > 5) {
    lines.push(`_+${newLeads.length - 5} leads lainnya tersedia di tab Radar Leads._`);
  }
  lines.push('_✨ Dikirim otomatis oleh Whoof Agent Radar Leads_');

  try {
    await waSock.sendMessage(jid, { text: lines.join('\n') });
    console.log(`📡 Notifikasi ${newLeads.length} leads baru terkirim ke WA Owner (${cfg.ownerPhone})`);
    return newLeads.length;
  } catch (err) {
    console.log('⚠️ Gagal kirim notifikasi leads ke WA:', err.message);
    return 0;
  }
}

const _geminiDiscoveredModelsCache = new Map();

async function discoverActiveGeminiModels(apiKey) {
  const cached = _geminiDiscoveredModelsCache.get(apiKey);
  if (cached && Date.now() - cached.ts < 10 * 60 * 1000) return cached.models;
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
    if (!res.ok) return [];
    const data = await res.json();
    const list = (data.models || [])
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter((n) => n.startsWith('gemini-') && !/(embedding|aqa|imagen|veo|tts|audio|robotics|computer-use)/i.test(n));
    // Prefer flash models first, then newer versions
    list.sort((a, b) => {
      const aFlash = /flash/i.test(a) ? 0 : 1;
      const bFlash = /flash/i.test(b) ? 0 : 1;
      if (aFlash !== bFlash) return aFlash - bFlash;
      return b.localeCompare(a, undefined, { numeric: true });
    });
    _geminiDiscoveredModelsCache.set(apiKey, { ts: Date.now(), models: list });
    return list;
  } catch {
    return [];
  }
}

async function runRadarLeadScan(ctx, { manual = false, overrideApiKey = '' } = {}) {
  const radarData = ctx.data;
  if (ctx.isScanning) {
    return { ok: false, error: 'Pemindaian sedang berjalan, tunggu sebentar.' };
  }
  const cfg = radarData.config;
  const apiKey = (overrideApiKey || cfg.geminiApiKey || '').trim();
  const keywords = String(cfg.keywords || '').split(',').map(k => k.trim()).filter(Boolean);

  if (!apiKey || apiKey.length < 10) {
    radarData.lastStatus = 'error';
    radarData.lastError = 'Gemini API Key belum diisi. Isi di tab AI & API lalu klik Simpan Radar.';
    saveRadarCtx(ctx);
    return { ok: false, error: radarData.lastError };
  }
  if (keywords.length === 0) {
    radarData.lastStatus = 'error';
    radarData.lastError = 'Masukkan minimal 1 kata kunci leads.';
    saveRadarCtx(ctx);
    return { ok: false, error: radarData.lastError };
  }

  ctx.isScanning = true;
  radarData.lastStatus = 'scanning';
  radarData.lastError = null;
  saveRadarCtx(ctx);

  try {
    const selectedPlatforms = Array.isArray(cfg.platforms) && cfg.platforms.length > 0 ? cfg.platforms : ['threads', 'instagram', 'web'];
    const siteHints = selectedPlatforms
      .map(p => PLATFORM_DOMAINS[p])
      .filter(Boolean)
      .map(d => `site:${d}`)
      .join(' OR ');

    const queryPrompt = `Kamu adalah AI pencari leads (prospek pelanggan/project) berbahasa Indonesia.
Gunakan Google Search untuk mencari postingan publik terbaru yang RELEVAN dan berpotensi menjadi leads/project untuk bisnis berikut:

Deskripsi Bisnis/Jasa: ${cfg.projectDesc || 'Layanan/produk sesuai kata kunci di bawah'}
Kata Kunci Pencarian: ${keywords.join(', ')}
Fokus Platform: ${selectedPlatforms.join(', ')}${siteHints ? ` (gunakan pencarian seperti ${siteHints} bila relevan)` : ''}

INSTRUKSI WAJIB:
1. Cari minimal 3–8 hasil publik paling relevan (postingan, pertanyaan, kebutuhan jasa/vendor, diskusi project, atau peluang kolaborasi).
2. WAJIB gunakan URL ASLI dari hasil pencarian Google Search — DILARANG mengarang URL.
3. Balas HANYA JSON array valid (tanpa markdown backticks), dengan format:
[
  {
    "title": "Judul / inti postingan singkat",
    "summary": "1 kalimat kenapa ini relevan sebagai leads/project",
    "url": "https://...",
    "platform": "Threads / Instagram / X / LinkedIn / Facebook / Web",
    "keyword": "kata kunci yang cocok",
    "relevance": "Tinggi"
  }
]
Jika tidak ada hasil relevan, balas: []`;

    const safeCfgModel = /^gemini-(1\.5|2\.0)-/i.test(String(cfg.model || '')) ? 'gemini-2.5-flash' : cfg.model;
    const modelsToTry = [safeCfgModel || 'gemini-2.5-flash', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3-flash-preview', 'gemini-3.5-flash'].filter((v, i, a) => v && a.indexOf(v) === i);
    let geminiJson = null;
    let lastHttpErr = null;
    let had404 = false;

    const tryModels = async (list) => {
      for (const modelName of list) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: queryPrompt }] }],
            tools: [{ google_search: {} }],
            generationConfig: { temperature: 0.2 },
          }),
        });
        if (resp.ok) {
          return await resp.json();
        }
        if (resp.status === 404) had404 = true;
        const errText = await resp.text().catch(() => '');
        lastHttpErr = `HTTP ${resp.status} (${modelName})${errText ? ': ' + errText.slice(0, 140) : ''}`;
      }
      return null;
    };

    geminiJson = await tryModels(modelsToTry);
    if (!geminiJson && had404) {
      const discovered = await discoverActiveGeminiModels(apiKey);
      const extra = discovered.filter((m) => !modelsToTry.includes(m)).slice(0, 5);
      if (extra.length > 0) {
        geminiJson = await tryModels(extra);
      }
    }

    if (!geminiJson) {
      throw new Error(lastHttpErr || 'Gagal menghubungi Gemini API Search Grounding.');
    }

    const cand = geminiJson?.candidates?.[0] || {};
    const rawText = (cand?.content?.parts || []).map(p => p.text || '').join('\n').trim();
    const cleaned = rawText.replace(/```json|```/g, '').trim();

    let parsedItems = [];
    try {
      const jsonMatch = cleaned.match(/\[[\s\S]*\]/);
      if (jsonMatch) parsedItems = JSON.parse(jsonMatch[0]);
    } catch {}

    // Also pull verified grounding URLs from Google Search metadata
    const groundingChunks = cand?.groundingMetadata?.groundingChunks || [];
    const groundedItems = groundingChunks
      .map(ch => ch?.web)
      .filter(w => w && w.uri)
      .map(w => ({
        title: w.title || 'Postingan Relevan',
        summary: 'Ditemukan langsung dari hasil pencarian Google Search.',
        url: w.uri,
        platform: detectPlatformFromUrl(w.uri),
        keyword: keywords[0] || '',
        relevance: 'Sedang',
      }));

    // Real-time official Threads API (optional, runs alongside Gemini Search if token is provided)
    let threadsApiItems = [];
    if (selectedPlatforms.includes('threads') && cfg.threadsAccessToken && cfg.threadsAccessToken.trim().length > 10) {
      threadsApiItems = await scanThreadsApiLeads(keywords, cfg.threadsAccessToken.trim());
    }

    // Real-time official X API v2 (optional)
    let xApiItems = [];
    if (selectedPlatforms.includes('x') && cfg.xBearerToken && cfg.xBearerToken.trim().length > 10) {
      xApiItems = await scanXApiLeads(keywords, cfg.xBearerToken.trim());
    }

    // Fast Google Search via Serper.dev (optional — covers IG, Threads, X, LinkedIn, FB, Web)
    let serperItems = [];
    if (cfg.serperApiKey && cfg.serperApiKey.trim().length > 10) {
      serperItems = await scanSerperLeads(keywords, selectedPlatforms, cfg.serperApiKey.trim());
    }

    const combined = [
      ...threadsApiItems,
      ...xApiItems,
      ...serperItems,
      ...(Array.isArray(parsedItems) ? parsedItems : []),
      ...groundedItems,
    ];

    const seenSet = new Set(radarData.seenUrls.map(normalizeLeadUrl));
    const newlyFound = [];

    for (const item of combined) {
      const itemUrl = String(item?.url || '').trim();
      if (!itemUrl || !/^https?:\/\//i.test(itemUrl)) continue;
      const norm = normalizeLeadUrl(itemUrl);
      if (seenSet.has(norm)) continue;
      seenSet.add(norm);

      const lead = {
        id: `${Date.now()}_${Math.floor(Math.random() * 10000)}`,
        title: String(item?.title || 'Peluang Project Baru').trim().slice(0, 140),
        summary: String(item?.summary || '').trim().slice(0, 260),
        url: itemUrl,
        platform: String(item?.platform || detectPlatformFromUrl(itemUrl)).trim(),
        keyword: String(item?.keyword || keywords[0] || '').trim(),
        relevance: item?.relevance === 'Tinggi' ? 'Tinggi' : 'Sedang',
        foundAt: Date.now(),
        sentToWa: false,
      };
      newlyFound.push(lead);
    }

    if (newlyFound.length > 0) {
      const sentCount = await sendLeadsWaNotification(ctx, newlyFound);
      if (sentCount > 0) {
        newlyFound.forEach(l => { l.sentToWa = true; });
      }
      radarData.leads = [...newlyFound, ...radarData.leads].slice(0, 100);
      radarData.seenUrls = Array.from(seenSet).slice(-500);
    }

    radarData.lastRunAt = Date.now();
    radarData.lastStatus = 'ok';
    radarData.lastError = null;
    saveRadarCtx(ctx);

    console.log(`📡 Radar Leads [${ctx.meta.displayLabel}] (${manual ? 'Manual' : 'Otomatis'}): ${newlyFound.length} leads baru ditemukan.`);
    return { ok: true, newCount: newlyFound.length, newLeads: newlyFound, totalLeads: radarData.leads.length };
  } catch (err) {
    radarData.lastRunAt = Date.now();
    radarData.lastStatus = 'error';
    radarData.lastError = err?.message || String(err);
    saveRadarCtx(ctx);
    console.log('⚠️ Radar Leads error:', radarData.lastError);
    return { ok: false, error: radarData.lastError };
  } finally {
    ctx.isScanning = false;
  }
}

// Auto-scheduler: checks every 60 seconds across all active tenant DBs
setInterval(() => {
  // Ensure host owner DB is loaded so its scheduled scan runs if enabled
  getRadarCtx(null);
  for (const ctx of radarTenantCache.values()) {
    if (!ctx.data?.config?.enabled || ctx.isScanning) continue;
    const intervalMs = Math.max(10, Number(ctx.data.config.intervalMinutes || 60)) * 60 * 1000;
    if (Date.now() - Number(ctx.data.lastRunAt || 0) >= intervalMs) {
      runRadarLeadScan(ctx, { manual: false });
    }
  }
}, 60 * 1000);

app.get('/api/leads', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ctx = getRadarCtx(req);
  res.json({
    ok: true,
    config: getPublicRadarConfig(ctx),
    leads: ctx.data.leads,
    lastRunAt: ctx.data.lastRunAt,
    lastStatus: ctx.data.lastStatus,
    lastError: ctx.data.lastError,
    isScanning: ctx.isScanning,
  });
});

app.post('/api/leads/config', (req, res) => {
  const ctx = getRadarCtx(req);
  const body = req.body || {};
  const next = { ...ctx.data.config };
  if (typeof body.enabled === 'boolean') next.enabled = body.enabled;
  if (typeof body.projectDesc === 'string') next.projectDesc = body.projectDesc.trim();
  if (typeof body.keywords === 'string') next.keywords = body.keywords.trim();
  if (Array.isArray(body.platforms)) next.platforms = body.platforms.filter(p => Object.prototype.hasOwnProperty.call(PLATFORM_DOMAINS, p));
  if (typeof body.ownerPhone === 'string') next.ownerPhone = body.ownerPhone.trim();
  if (typeof body.sendWaAlert === 'boolean') next.sendWaAlert = body.sendWaAlert;
  if (body.intervalMinutes !== undefined) next.intervalMinutes = Math.max(10, Number(body.intervalMinutes) || 60);
  if (typeof body.geminiApiKey === 'string' && body.geminiApiKey.trim().length > 10) {
    next.geminiApiKey = body.geminiApiKey.trim();
  }
  if (typeof body.model === 'string' && body.model.trim()) next.model = body.model.trim();
  if (typeof body.threadsAccessToken === 'string' && body.threadsAccessToken.trim().length > 10) {
    next.threadsAccessToken = body.threadsAccessToken.trim();
  } else if (body.clearThreadsToken === true) {
    next.threadsAccessToken = '';
  }
  if (typeof body.xBearerToken === 'string' && body.xBearerToken.trim().length > 10) {
    next.xBearerToken = body.xBearerToken.trim();
  } else if (body.clearXToken === true) {
    next.xBearerToken = '';
  }
  if (typeof body.serperApiKey === 'string' && body.serperApiKey.trim().length > 10) {
    next.serperApiKey = body.serperApiKey.trim();
  } else if (body.clearSerperKey === true) {
    next.serperApiKey = '';
  }
  if (typeof body.webhookSecret === 'string' && body.webhookSecret.trim()) {
    next.webhookSecret = body.webhookSecret.trim();
  }

  ctx.data.config = next;
  saveRadarCtx(ctx);
  res.json({ ok: true, config: getPublicRadarConfig(ctx) });
});

// Real-time Webhook endpoint: accepts leads from external APIs, Apify, X API, scripts, etc.
app.post('/api/leads/incoming', async (req, res) => {
  const ctx = getRadarCtx(req);
  const expectedSecret = (ctx.data.config.webhookSecret || '').trim();
  const providedSecret = String(req.headers['x-webhook-secret'] || req.body?.secret || '').trim();
  if (expectedSecret && providedSecret !== expectedSecret) {
    return res.status(401).json({ ok: false, error: 'Secret key tidak valid. Sertakan header x-webhook-secret.' });
  }
  const body = req.body || {};
  const rawList = Array.isArray(body.leads)
    ? body.leads
    : (Array.isArray(body) ? body : [body]);
  const added = await ingestIncomingLeads(ctx, rawList);
  console.log(`⚡ Webhook /api/leads/incoming [${ctx.meta.displayLabel}] menerima ${rawList.length} data → ${added.length} leads baru ditambahkan.`);
  res.json({ ok: true, addedCount: added.length, newLeads: added, totalLeads: ctx.data.leads.length });
});

app.post('/api/leads/scan', async (req, res) => {
  const ctx = getRadarCtx(req);
  const overrideApiKey = typeof req.body?.geminiApiKey === 'string' ? req.body.geminiApiKey.trim() : '';
  if (overrideApiKey.length > 10 && !ctx.data.config.geminiApiKey) {
    ctx.data.config.geminiApiKey = overrideApiKey;
    saveRadarCtx(ctx);
  }
  const result = await runRadarLeadScan(ctx, { manual: true, overrideApiKey });
  res.status(result.ok ? 200 : 400).json({
    ...result,
    leads: ctx.data.leads,
    lastRunAt: ctx.data.lastRunAt,
    lastStatus: ctx.data.lastStatus,
    lastError: ctx.data.lastError,
  });
});

app.delete('/api/leads/:id', (req, res) => {
  const ctx = getRadarCtx(req);
  const id = String(req.params.id || '');
  ctx.data.leads = ctx.data.leads.filter(l => String(l.id) !== id);
  saveRadarCtx(ctx);
  res.json({ ok: true, totalLeads: ctx.data.leads.length });
});

app.post('/api/leads/clear', (req, res) => {
  const ctx = getRadarCtx(req);
  ctx.data.leads = [];
  if (req.body?.resetSeen) ctx.data.seenUrls = [];
  saveRadarCtx(ctx);
  res.json({ ok: true });
});

// =========================================================
// PER-IP / PER-PC SQLITE DATABASE ENDPOINTS
// =========================================================
app.get('/api/db/info', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { db, meta } = tenantDb.getDbForRequest(req);
    res.json({ ok: true, tenant: tenantDb.getTenantStats(db, meta) });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/db/bootstrap', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { db, meta } = tenantDb.getDbForRequest(req);
    const { initialized, state, updatedAt } = tenantDb.loadDashboardState(db);
    res.json({
      ok: true,
      tenant: tenantDb.getTenantStats(db, meta),
      initialized,
      updatedAt,
      state,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/db/sync', (req, res) => {
  try {
    const { db, meta } = tenantDb.getDbForRequest(req);
    const result = tenantDb.saveDashboardState(db, req.body || {});
    res.json({
      ok: true,
      updatedAt: result.updatedAt,
      tenant: tenantDb.getTenantStats(db, meta),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/db/reset', (req, res) => {
  try {
    const { db, meta } = tenantDb.getDbForRequest(req);
    tenantDb.resetDashboardState(db);
    radarTenantCache.delete(meta.tenantId);
    res.json({ ok: true, tenant: tenantDb.getTenantStats(db, meta) });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Persisted Agent Foto / Pricelist Store (Now backed by Per-IP/PC SQLite DB)
app.get('/api/agent-media/:agentId', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const agentId = String(req.params.agentId || '').trim();
  if (!agentId) return res.status(400).json({ ok: false, error: 'agentId wajib diisi.' });
  try {
    const { db, meta } = tenantDb.getDbForRequest(req);
    const entry = tenantDb.getAgentMedia(db, agentId);
    res.json({ ok: true, ...entry, file: `db_data/${meta.dbFileName}` });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/agent-media/save', (req, res) => {
  const { agentId, agentName, assets } = req.body || {};
  const id = String(agentId || '').trim();
  if (!id) return res.status(400).json({ ok: false, error: 'agentId wajib diisi.' });
  if (!Array.isArray(assets)) return res.status(400).json({ ok: false, error: 'assets harus berupa array.' });
  try {
    const { db, meta } = tenantDb.getDbForRequest(req);
    const result = tenantDb.saveAgentMedia(db, { agentId: id, agentName, assets });
    res.json({ ok: true, count: result.count, updatedAt: result.updatedAt, file: `db_data/${meta.dbFileName}` });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// =========================================================
// 24/7 SERVER-SIDE AI AUTO-REPLY & SMART FOLLOW-UP (ALA CEKAT.AI)
// Berjalan langsung di server walaupun semua tab browser ditutup
// =========================================================
const serverPendingWaQueues = new Map();

function formatServerTime() {
  return new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

function getServerCalendarContext(calendarEvents = []) {
  const active = Array.isArray(calendarEvents) ? calendarEvents : [];
  if (active.length === 0) return 'Belum ada agenda terjadwal di kalender (semua jam kosong/tersedia).';
  const todayIso = new Date().toISOString().slice(0, 10);
  const upcoming = active
    .filter((ev) => (ev?.date || '') >= todayIso)
    .sort((a, b) => `${a.date || ''} ${a.startTime || ''}`.localeCompare(`${b.date || ''} ${b.startTime || ''}`))
    .slice(0, 20);
  if (upcoming.length === 0) return 'Tidak ada agenda mendatang di kalender (slot tersedia).';
  return upcoming
    .map((ev) => `- ${ev.date} ${ev.startTime || '09:00'}-${ev.endTime || '10:00'} WIB: ${ev.title || 'Agenda'}${ev.notes ? ' (' + ev.notes + ')' : ''}`)
    .join('\n');
}

function resolveServerWaAgent(settings = {}, customAgents = [], text = '') {
  const agents = Array.isArray(customAgents) ? customAgents : [];
  const rules = Array.isArray(settings.waRoutingRules) ? settings.waRoutingRules : [];
  const lower = String(text || '').toLowerCase();

  for (const r of rules) {
    if (!r || !r.agentId) continue;
    const kws = String(r.keywords || '').split(',').map((k) => k.trim().toLowerCase()).filter(Boolean);
    if (kws.length > 0 && kws.some((kw) => lower.includes(kw))) {
      const matched = agents.find((a) => String(a.id) === String(r.agentId) && a.active !== false);
      if (matched) return matched;
    }
  }

  if (settings.waAdminAgentId) {
    const def = agents.find((a) => String(a.id) === String(settings.waAdminAgentId));
    if (def) return def;
  }
  return agents.find((a) => a.active !== false) || agents[0] || null;
}

function findServerMatchingMedia(agent, clientText) {
  const assets = Array.isArray(agent?.mediaAssets) ? agent.mediaAssets : [];
  if (assets.length === 0) return null;
  const rawText = String(clientText || '').trim();
  if (!rawText) return null;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let best = null;
  let bestScore = 0;
  for (const m of assets) {
    const kws = String(m.keywords || '').split(',').map((k) => k.trim().toLowerCase()).filter(Boolean);
    let score = 0;
    for (const kw of kws) {
      const re = new RegExp(`(?:^|[^a-z0-9])${esc(kw)}(?:$|[^a-z0-9])`, 'i');
      if (re.test(rawText)) score = Math.max(score, kw.length);
    }
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}

async function callServerAiProvider({ settings = {}, agent = null, prompt, attachment = null }) {
  const temp = Number(settings.temperature ?? 0.4);
  const maxTokens = Number(settings.maxTokens ?? 1500);
  const allProviders = [
    { id: 'gemini', type: 'gemini', key: (settings.apiKey || '').trim(), model: /^gemini-(1\.5|2\.0)-/i.test(String(settings.model || '')) ? 'gemini-2.5-flash' : (settings.model || 'gemini-2.5-flash') },
    { id: 'openai', type: 'openai', url: 'https://api.openai.com/v1/chat/completions', key: (settings.backupOpenaiKey || '').trim(), model: settings.backupOpenaiModel || 'gpt-4o-mini' },
    { id: 'groq', type: 'openai', url: 'https://api.groq.com/openai/v1/chat/completions', key: (settings.backupGroqKey || '').trim(), model: settings.backupGroqModel || 'llama-3.3-70b-versatile' },
    { id: 'openrouter', type: 'openai', url: 'https://openrouter.ai/api/v1/chat/completions', key: (settings.backupOpenrouterKey || '').trim(), model: settings.backupOpenrouterModel || 'anthropic/claude-3.5-sonnet' },
    { id: 'custom', type: 'openai', url: (settings.backupCustomUrl || '').trim(), key: (settings.backupCustomKey || '').trim(), model: settings.backupCustomModel || '' },
  ];

  let ordered = allProviders;
  const preferred = agent?.apiProvider && agent.apiProvider !== 'auto' ? agent.apiProvider : '';
  if (preferred) {
    const first = allProviders.find((p) => p.id === preferred);
    if (first) {
      const cloned = { ...first };
      if (agent?.apiModel) cloned.model = agent.apiModel;
      ordered = [cloned, ...allProviders.filter((p) => p.id !== preferred)];
    }
  }

  for (const p of ordered) {
    if (!p.key || !p.model || (p.type === 'openai' && !p.url)) continue;
    try {
      if (p.type === 'gemini') {
        const models = [p.model, 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3-flash-preview'].filter((m, i, a) => m && a.indexOf(m) === i);
        const parts = [{ text: prompt }];
        if (attachment && attachment.base64 && attachment.mimeType) {
          parts.push({ inlineData: { mimeType: attachment.mimeType, data: attachment.base64 } });
        }
        let saw404 = false;
        const attemptList = async (list) => {
          for (const gm of list) {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(gm)}:generateContent?key=${encodeURIComponent(p.key)}`;
            const res = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(25000) : undefined,
              body: JSON.stringify({
                contents: [{ role: 'user', parts }],
                generationConfig: { temperature: temp, maxOutputTokens: maxTokens },
              }),
            });
            if (!res.ok) {
              console.log(`⚠️ Gemini (${gm}) HTTP ${res.status}`);
              if (res.status === 404) saw404 = true;
              if (res.status === 404 || res.status === 429 || res.status === 503) continue;
              break;
            }
            const json = await res.json();
            const out = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
            if (out) return out.trim();
          }
          return '';
        };
        const firstOut = await attemptList(models);
        if (firstOut) return firstOut;
        if (saw404) {
          const discovered = await discoverActiveGeminiModels(p.key);
          const extra = discovered.filter((m) => !models.includes(m)).slice(0, 5);
          if (extra.length > 0) {
            const secondOut = await attemptList(extra);
            if (secondOut) return secondOut;
          }
        }
      } else {
        const res = await fetch(p.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.key}` },
          body: JSON.stringify({
            model: p.model,
            messages: [{ role: 'user', content: prompt }],
            temperature: temp,
            max_tokens: maxTokens,
          }),
        });
        if (!res.ok) continue;
        const json = await res.json();
        const out = json?.choices?.[0]?.message?.content || '';
        if (out) return out.trim();
      }
    } catch {}
  }
  return '';
}

function upsertClientMessagesInSqlite(db, state, entry, replyObj = null) {
  const waClients = Array.isArray(state.waClients) ? state.waClients : [];
  const normPhone = String(entry.phone || '').replace(/\D/g, '');
  let client = waClients.find((c) =>
    (c.jid && entry.jid && c.jid === entry.jid) ||
    (c.phone && normPhone && String(c.phone).replace(/\D/g, '') === normPhone)
  );
  if (!client) {
    client = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      jid: entry.jid || '',
      name: entry.name || entry.phone || 'Client WA',
      phone: `+${entry.phone}`,
      avatarUrl: entry.avatarUrl || '',
      tag: entry.contactSaved ? 'Kontak WA Tersimpan' : 'WA Live',
      contactSaved: Boolean(entry.contactSaved),
      aiPaused: false,
      followUpSent: false,
      color: '#10b981',
      unread: 0,
      lastTime: formatServerTime(),
      lastTs: Date.now(),
      messages: [],
    };
    waClients.unshift(client);
  } else {
    if (entry.jid && !client.jid) client.jid = entry.jid;
    if (entry.avatarUrl) client.avatarUrl = entry.avatarUrl;
    if (entry.name && String(client.name || '').startsWith('+')) client.name = entry.name;
  }

  if (!Array.isArray(client.messages)) client.messages = [];
  if (!client.messages.some((m) => m.id === entry.id)) {
    const storedAtt = entry.attachment
      ? { type: entry.attachment.type, mimeType: entry.attachment.mimeType, dataUrl: entry.attachment.dataUrl, name: entry.attachment.name }
      : null;
    client.messages.push({
      id: entry.id,
      ts: entry.timestamp || Date.now(),
      sender: 'user',
      text: entry.text || '',
      attachment: storedAtt,
      time: formatServerTime(),
    });
    client.unread = (client.unread || 0) + 1;
    client.followUpSent = false; // Client replied, reset follow-up flag
  }

  if (replyObj && replyObj.text) {
    const replyTs = Date.now();
    client.messages.push({
      id: `srv_${replyTs}_${Math.floor(Math.random() * 1000)}`,
      ts: replyTs,
      sender: 'ai',
      agentName: replyObj.agentName || 'Agent Admin AI',
      text: replyObj.text,
      time: formatServerTime(),
    });
    client.lastTime = formatServerTime();
    client.lastTs = replyTs;
  } else {
    client.lastTime = formatServerTime();
    client.lastTs = entry.timestamp || Date.now();
  }

  // Move active client to top
  const idx = waClients.indexOf(client);
  if (idx > 0) {
    waClients.splice(idx, 1);
    waClients.unshift(client);
  }
  tenantDb.saveDashboardState(db, { waClients });
  return client;
}

function scheduleServerWaAutoReply(incomingEntry, retryCount = 0) {
  const key = incomingEntry.jid || incomingEntry.phone;
  if (!key) return;

  let q = serverPendingWaQueues.get(key);
  if (!q) {
    q = { items: [], timer: null };
    serverPendingWaQueues.set(key, q);
  }
  if (!q.items.some((x) => x.id === incomingEntry.id)) {
    q.items.push(incomingEntry);
  }
  if (q.timer) clearTimeout(q.timer);

  q.timer = setTimeout(async () => {
    const items = (q.items || []).slice();
    if (items.length === 0) {
      serverPendingWaQueues.delete(key);
      return;
    }
    if (!waSock || waState.status !== 'connected') {
      if (retryCount < 3) {
        console.log(`⏳ WA sedang reconnect, menunda auto-reply untuk ${incomingEntry.name} (percobaan ${retryCount + 1}/3)...`);
        scheduleServerWaAutoReply(incomingEntry, retryCount + 1);
      } else {
        serverPendingWaQueues.delete(key);
      }
      return;
    }
    serverPendingWaQueues.delete(key);

    const latest = items[items.length - 1];
    try {
      const licStatus = await evaluateCurrentLicense({ refreshOnline: false });
      if (!licStatus.active) {
        console.log(`🔒 Server Auto-Reply 24/7 dilewati untuk ${latest.name}: Lisensi belum aktif / masa aktif habis (${licStatus.status}).`);
        return;
      }
      const { db } = tenantDb.getHostOwnerDb();
      const loaded = tenantDb.loadDashboardState(db);
      if (!loaded.initialized) return;

      const state = loaded.state || {};
      const settings = state.settings || {};
      if (settings.waAutoReplyAgent === false || settings.waServerAutoReply247 === false) return;

      const waClients = Array.isArray(state.waClients) ? state.waClients : [];
      const normPhone = String(latest.phone || '').replace(/\D/g, '');
      const existingClient = waClients.find((c) =>
        (c.jid && latest.jid && c.jid === latest.jid) ||
        (c.phone && normPhone && String(c.phone).replace(/\D/g, '') === normPhone)
      );

      // Respect Human Handover / Takeover Admin
      if (existingClient && existingClient.aiPaused) {
        for (const it of items) {
          it.serverHandled = true;
          upsertClientMessagesInSqlite(db, state, it, null);
        }
        console.log(`⏸️  AI di-pause (Mode Takeover Admin) untuk ${existingClient.name}. Pesan tetap disimpan.`);
        return;
      }

      const combinedText = items.map((x) => x.text).filter(Boolean).join('\n').trim();
      const attItem = items.slice().reverse().find((x) => x.attachment)?.attachment || null;
      if (!combinedText && !attItem) return;

      const agent = resolveServerWaAgent(settings, state.customAgents, combinedText);
      const agentName = agent?.name || state.profile?.brandName || 'Admin AI';
      const brandName = state.profile?.brandName || 'Whoof Agent';

      // Check matched pricelist image
      const matchedMedia = findServerMatchingMedia(agent, combinedText);
      const mediaBase64 = matchedMedia?.base64 || (matchedMedia?.dataUrl?.includes(',') ? matchedMedia.dataUrl.split(',')[1] : '');

      // Build concise knowledge + history prompt
      const kbText = (agent?.knowledge || [])
        .map((k) => `### ${k.title}\n${k.content || ''}`)
        .join('\n\n')
        .slice(0, 12000);
      const calCtx = getServerCalendarContext(state.calendarEvents);
      const historyLines = (existingClient?.messages || [])
        .slice(-6)
        .map((m) => `${m.sender === 'user' ? 'Client' : agentName}: ${m.text || '[Media]'}`)
        .join('\n');

      const todayIsoSrv = new Date().toISOString().slice(0, 10);
      const prompt = `Kamu adalah "${agentName}", Customer Service & Sales AI resmi dari "${brandName}" di WhatsApp.${agent?.role ? `\nJabatan: ${agent.role}` : ''}${agent?.bio ? `\nProfil: ${agent.bio}` : ''}
${kbText ? `\nKNOWLEDGE BASE:\n${kbText}\n` : ''}
TANGGAL HARI INI: ${todayIsoSrv}
JADWAL KALENDER SAAT INI:
${calCtx}
${historyLines ? `\nRIWAYAT CHAT TERAKHIR:\n${historyLines}\n` : ''}
ATURAN PENTING:
1. Jawab ramah, ringkas, jelas, dan akurat dalam bahasa Indonesia (format WhatsApp).
2. Jika client bertanya jadwal, langsung cek JADWAL KALENDER di atas.
3. Jangan pernah mengarang harga/promo di luar Knowledge Base.
4. Jika client memberikan informasi penjadwalan / booking (termasuk tanggal & jam, walaupun jam tersebut sudah ada jadwal lain / waktu yang sama), kamu BOLEH langsung mencatatnya ke kalender dengan membalas HANYA JSON valid berikut (tanpa markdown backticks):
{"action":"ADD_CALENDAR_BOOKING","title":"Booking: Nama Paket/Agenda - ${latest.name}","date":"YYYY-MM-DD","start":"10:00","end":"11:00","notes":"Nama: ${latest.name}\\nNo WA: ${latest.phone || ''}\\nCatatan: ...","reply":"Pesan konfirmasi ramah dalam bahasa Indonesia bahwa jadwal sudah dicatat ke kalender"}
${matchedMedia ? `5. Gambar "${matchedMedia.title}" akan dikirimkan otomatis bersama balasan ini — cukup jelaskan singkat.` : ''}

PESAN CLIENT (${latest.name}):
${combinedText || '[Client mengirim gambar/voice note]'}`;

      const rawAiOut = await callServerAiProvider({ settings, agent, prompt, attachment: attItem });
      if (!rawAiOut && !mediaBase64) {
        console.log(`⚠️ Server Auto-Reply 24/7 dilewati untuk ${latest.name}: API Key AI belum diisi di tab AI & API atau API gagal merespons.`);
        return;
      }

      let replyText = rawAiOut;
      if (rawAiOut) {
        const cleanedJson = rawAiOut.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        if (cleanedJson.startsWith('{') && cleanedJson.includes('ADD_CALENDAR_BOOKING')) {
          try {
            const parsed = JSON.parse(cleanedJson);
            if (parsed?.action === 'ADD_CALENDAR_BOOKING') {
              const validDate = /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.date || '')) ? parsed.date : todayIsoSrv;
              const validStart = /^\d{2}:\d{2}$/.test(String(parsed.start || '')) ? parsed.start : '10:00';
              const validEnd = /^\d{2}:\d{2}$/.test(String(parsed.end || '')) ? parsed.end : '11:00';
              const bookingTitle = String(parsed.title || `Booking: ${latest.name}`).trim();
              if (!Array.isArray(state.calendarEvents)) state.calendarEvents = [];
              const isDup = state.calendarEvents.some((ev) => ev.date === validDate && ev.start === validStart && ev.title === bookingTitle);
              if (!isDup) {
                const newCalEv = {
                  id: Date.now() + 7,
                  title: bookingTitle,
                  date: validDate,
                  start: validStart,
                  end: validEnd,
                  color: '#8b5cf6',
                  notes: String(parsed.notes || `Client: ${latest.name} (+${latest.phone || ''})`).trim(),
                  source: 'WA Auto-Booking AI',
                };
                state.calendarEvents.push(newCalEv);
                tenantDb.saveDashboardState(db, { calendarEvents: state.calendarEvents });
                latest.serverCalendarEvent = newCalEv;
                console.log(`📅 Server 24/7 mencatat jadwal baru: "${bookingTitle}" (${validDate} ${validStart}-${validEnd})`);
              }
              replyText = parsed.reply || `✅ Jadwal "${bookingTitle}" pada ${validDate} (${validStart}–${validEnd}) sudah dicatat ke kalender ya Kak!`;
            }
          } catch {}
        }
      }

      const rawFinalText = replyText || `Berikut informasi *${matchedMedia?.title || 'Pricelist'}* yang Kakak butuhkan ya 😊`;
      const showAiFooter = settings.waShowAiFooter !== false;
      const finalText = (!showAiFooter || rawFinalText.includes('Dijawab oleh Asisten AI'))
        ? rawFinalText
        : `${rawFinalText}\n\n_✨ Dijawab oleh Asisten AI_`;

      // Mark items as handled BEFORE sending so browser poll never double-replies
      for (const it of items) {
        it.serverHandled = true;
      }
      latest.serverReplyText = finalText;
      latest.serverReplyAgent = agentName;

      // Send to WhatsApp with natural typing indicator
      const lengthBonus = Math.min(3000, Math.floor(finalText.length * 18));
      await waSock.sendPresenceUpdate('composing', latest.jid);
      await randomDelay(2500 + Math.floor(lengthBonus * 0.3), 4200 + lengthBonus);

      if (mediaBase64) {
        const imgBuf = Buffer.from(mediaBase64, 'base64');
        await waSock.sendMessage(latest.jid, {
          image: imgBuf,
          mimetype: matchedMedia?.mimeType || 'image/jpeg',
          caption: finalText,
        });
        console.log(`🤖📤 Server 24/7 membalas + kirim foto "${matchedMedia.title}" ke ${latest.name}`);
      } else {
        await waSock.sendMessage(latest.jid, { text: finalText });
        console.log(`🤖💬 Server 24/7 membalas ${latest.name} (${agentName})`);
      }
      await waSock.sendPresenceUpdate('paused', latest.jid);

      // Persist all incoming messages + AI reply into SQLite
      for (let i = 0; i < items.length; i++) {
        const isLast = i === items.length - 1;
        upsertClientMessagesInSqlite(db, state, items[i], isLast ? { text: finalText, agentName } : null);
      }
    } catch (err) {
      console.log('⚠️ Gagal Server Auto-Reply 24/7:', err.message);
    }
  }, 4500);
}

// Smart Auto Follow-Up Checker (runs every 60 seconds)
setInterval(async () => {
  if (!waSock || waState.status !== 'connected') return;
  try {
    const { db } = tenantDb.getHostOwnerDb();
    const loaded = tenantDb.loadDashboardState(db);
    if (!loaded.initialized) return;
    const state = loaded.state || {};
    const settings = state.settings || {};
    if (!settings.waFollowUpEnabled) return;

    const delayMs = Math.max(5, Number(settings.waFollowUpMinutes || 60)) * 60 * 1000;
    const template = String(settings.waFollowUpTemplate || 'Halo Kak {nama}, apakah ada yang masih ingin ditanyakan terkait layanan atau jadwal kami? 😊').trim();
    const waClients = Array.isArray(state.waClients) ? state.waClients : [];
    const now = Date.now();
    let changed = false;

    for (const c of waClients) {
      if (!c || !c.jid || c.aiPaused || c.followUpSent) continue;
      if (!c.jid.endsWith('@s.whatsapp.net')) continue;
      const msgs = Array.isArray(c.messages) ? c.messages : [];
      if (msgs.length === 0) continue;
      const last = msgs[msgs.length - 1];
      if (!last || last.sender !== 'ai') continue;
      const lastTs = Number(last.ts || c.lastTs || 0);
      if (!lastTs || now - lastTs < delayMs) continue;

      const msgText = template.replace(/\{nama\}/gi, c.name || 'Kak');
      try {
        await waSock.sendMessage(c.jid, { text: msgText });
        const fTs = Date.now();
        c.messages.push({
          id: `fu_${fTs}_${Math.floor(Math.random() * 1000)}`,
          ts: fTs,
          sender: 'ai',
          agentName: 'Auto Follow-Up',
          text: msgText,
          time: formatServerTime(),
        });
        c.lastTime = formatServerTime();
        c.lastTs = fTs;
        c.followUpSent = true;
        changed = true;
        console.log(`🔔 Auto Follow-Up terkirim ke ${c.name} (${c.phone})`);
      } catch (e) {
        console.log(`⚠️ Gagal Auto Follow-Up ke ${c.name}:`, e.message);
      }
    }

    if (changed) {
      tenantDb.saveDashboardState(db, { waClients });
    }
  } catch {}
}, 60 * 1000);

let resolveServerReady;
const serverReadyPromise = new Promise((resolve) => { resolveServerReady = resolve; });
let activeHttpServer = null;

function startHttpServerWithFallback(portToTry, maxTries = 10) {
  const srv = app.listen(portToTry, () => {
    activeHttpServer = srv;
    const hostOwner = tenantDb.getHostOwnerDb();
    console.log('');
    console.log('====================================================');
    console.log(`🚀 Whoof Agent berjalan di:`);
    console.log(`   👉 Lokal PC Ini : http://localhost:${portToTry}`);
    console.log(`   🌐 Akses LAN IP : http://${tenantDb.hostInfo.primaryLanIp}:${portToTry}`);
    console.log(`   🗄️  DB SQLite    : db_data/ (Terisolasi otomatis per IP / PC)`);
    console.log(`   💻 DB PC Ini    : db_data/${hostOwner.meta.dbFileName}`);
    console.log(`   📱 Barcode WA   : http://localhost:${portToTry}/wa-qr`);
    console.log(`   📁 Folder WA    : ${AUTH_DIR}`);
    console.log('====================================================');
    console.log('');
    if (resolveServerReady) resolveServerReady(portToTry);
    if (hasRegisteredAuth()) {
      console.log('🔐 Sesi WhatsApp tersimpan ditemukan. Menghubungkan otomatis...');
      startWhatsAppBridge();
    } else {
      waState.status = 'idle';
      waState.lastError = null;
      console.log('⏸️  WhatsApp belum tertaut (mode standby — tidak membuat QR terus-menerus).');
      console.log('   Buka Dashboard → Hubungkan WA atau http://localhost:' + portToTry + '/wa-qr saat siap scan / pakai Kode Pairing 8 digit.');
    }
  });

  srv.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE' && maxTries > 0) {
      console.log(`⚠️ Port ${portToTry} sedang dipakai, mencoba port ${portToTry + 1}...`);
      startHttpServerWithFallback(portToTry + 1, maxTries - 1);
      return;
    }
    console.error('❌ Server HTTP error:', err);
    if (resolveServerReady) resolveServerReady(portToTry);
  });
}

startHttpServerWithFallback(Number(PORT) || 3001, 10);

let isServerShuttingDown = false;
function shutdownServer() {
  if (isServerShuttingDown) return;
  isServerShuttingDown = true;
  isManualDisconnect = true;
  if (waReconnectTimer) {
    clearTimeout(waReconnectTimer);
    waReconnectTimer = null;
  }
  try {
    backupAuthCreds();
  } catch {}
  try {
    if (waSock) {
      detachAndCloseSocket(waSock);
      waSock = null;
    }
  } catch {}
  try {
    if (activeHttpServer) {
      activeHttpServer.close();
      activeHttpServer = null;
    }
  } catch {}
  try {
    if (tenantDb && typeof tenantDb.closeAllDbs === 'function') {
      tenantDb.closeAllDbs();
    }
  } catch {}
}

if (require.main === module) {
  const handleSignal = () => {
    shutdownServer();
    process.exit(0);
  };
  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);
  process.on('SIGHUP', handleSignal);
  process.on('SIGBREAK', handleSignal);
}

module.exports = {
  readyPromise: serverReadyPromise,
  getHttpServer: () => activeHttpServer,
  shutdownServer,
};
