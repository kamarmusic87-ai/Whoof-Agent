const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

/**
 * Per-IP / Per-PC Isolated SQLite Database Manager (node:sqlite)
 *
 * Guarantees:
 * 1. Every client IP accessing the server (e.g. 192.168.1.25, 10.0.0.8) gets its OWN
 *    dedicated SQLite database file (`db_data/ip_192_168_1_25.sqlite`).
 * 2. Localhost access on the host machine uses that machine's unique hardware/OS fingerprint
 *    (`db_data/pc_<hostname>_<fingerprint>.sqlite`).
 * 3. Only the original Owner PC (locked in `db_data/.owner_machine.json` on first run here)
 *    migrates legacy root JSON files (`agent_media_store.json`, `radar_leads.json`).
 *    Any other IP or any other PC that copies this project folder gets a 100% clean,
 *    independent SQLite database and NEVER inherits the owner's local files.
 */

function computeHostMachineInfo() {
  const hostname = String(os.hostname() || 'pc')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 28) || 'pc';

  const nets = os.networkInterfaces() || {};
  const macs = new Set();
  const localIps = new Set(['127.0.0.1', '::1', 'localhost']);
  let primaryLanIp = '127.0.0.1';

  for (const list of Object.values(nets)) {
    if (!Array.isArray(list)) continue;
    for (const iface of list) {
      if (!iface) continue;
      if (iface.address) {
        localIps.add(String(iface.address).toLowerCase());
        if (!iface.internal && iface.family === 'IPv4' && primaryLanIp === '127.0.0.1') {
          primaryLanIp = iface.address;
        }
      }
      if (!iface.internal && iface.mac && iface.mac !== '00:00:00:00:00:00') {
        macs.add(iface.mac.toLowerCase());
      }
    }
  }

  const rawIdentity = [
    os.hostname(),
    os.platform(),
    os.arch(),
    os.userInfo()?.username || '',
    Array.from(macs).sort().join(','),
  ].join('|');

  const hash = crypto.createHash('sha256').update(rawIdentity).digest('hex').slice(0, 10);
  const machineTenantId = `pc_${hostname}_${hash}`.toLowerCase();

  return {
    hostname,
    hash,
    primaryLanIp,
    localIps,
    machineTenantId,
  };
}

const HOST_INFO = computeHostMachineInfo();

function normalizeClientIp(rawIp) {
  let ip = String(rawIp || '').trim();
  if (!ip) return '127.0.0.1';
  if (ip.includes(',')) ip = ip.split(',')[0].trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1') ip = '127.0.0.1';
  // Strip IPv4:port if present (e.g. 192.168.1.5:54321)
  if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(ip)) {
    ip = ip.split(':')[0];
  }
  return ip.toLowerCase();
}

function extractRequestIp(req) {
  const forwarded = req?.headers?.['x-forwarded-for'];
  const raw = forwarded || req?.socket?.remoteAddress || req?.ip || '127.0.0.1';
  return normalizeClientIp(raw);
}

function sanitizeTenantId(id) {
  return String(id || 'default')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 80);
}

function createTenantDbManager({ baseDir }) {
  const dbDir = path.join(baseDir, 'db_data');
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }

  // Lock owner machine identity once on the original owner PC.
  // If this folder is copied to another PC, HOST_INFO.machineTenantId will NOT match
  // ownerMachineId, so the other PC will never load the owner's local JSON or SQLite files!
  const ownerLockFile = path.join(dbDir, '.owner_machine.json');
  let ownerMachineId = HOST_INFO.machineTenantId;
  try {
    if (fs.existsSync(ownerLockFile)) {
      const parsed = JSON.parse(fs.readFileSync(ownerLockFile, 'utf8'));
      if (parsed && parsed.ownerMachineId) {
        ownerMachineId = String(parsed.ownerMachineId);
      }
    } else {
      fs.writeFileSync(
        ownerLockFile,
        JSON.stringify(
          {
            ownerMachineId: HOST_INFO.machineTenantId,
            hostname: HOST_INFO.hostname,
            lockedAt: new Date().toISOString(),
          },
          null,
          2
        ),
        'utf8'
      );
    }
  } catch (err) {
    console.log('⚠️ Gagal membaca/menulis .owner_machine.json:', err.message);
  }

  const dbCache = new Map();

  function resolveTenantFromRequest(req) {
    const clientIp = extractRequestIp(req);
    const isLocalHostRequest = HOST_INFO.localIps.has(clientIp);

    // Optional explicit workspace override header only if isolated testing is needed,
    // otherwise strictly bound to the computer's IP / Machine identity.
    const tenantId = isLocalHostRequest
      ? HOST_INFO.machineTenantId
      : sanitizeTenantId(`ip_${clientIp}`);

    const isOwnerTenant = isLocalHostRequest && HOST_INFO.machineTenantId === ownerMachineId;
    const displayLabel = isLocalHostRequest
      ? `${HOST_INFO.hostname} (${HOST_INFO.primaryLanIp})`
      : `PC IP ${clientIp}`;

    return {
      tenantId,
      clientIp: isLocalHostRequest ? HOST_INFO.primaryLanIp : clientIp,
      rawIp: clientIp,
      isLocalHostRequest,
      isOwnerTenant,
      displayLabel,
      dbFileName: `${tenantId}.sqlite`,
      dbFilePath: path.join(dbDir, `${tenantId}.sqlite`),
    };
  }

  function initSchema(db, tenantMeta) {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS tenant_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS kv_state (
        key TEXT PRIMARY KEY,
        json_value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS transactions (
        id TEXT PRIMARY KEY,
        tx_date TEXT,
        tx_time TEXT,
        type TEXT,
        category TEXT,
        description TEXT,
        amount REAL DEFAULT 0,
        source TEXT,
        raw_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS custom_agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT,
        role TEXT,
        active INTEGER DEFAULT 1,
        api_provider TEXT,
        api_model TEXT,
        raw_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_media (
        id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        agent_name TEXT,
        title TEXT,
        keywords TEXT,
        mime_type TEXT,
        data_url TEXT,
        base64 TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (agent_id, id)
      );

      CREATE TABLE IF NOT EXISTS radar_leads (
        id TEXT PRIMARY KEY,
        platform TEXT,
        title TEXT,
        summary TEXT,
        url TEXT,
        keyword TEXT,
        relevance TEXT,
        found_at INTEGER,
        sent_to_wa INTEGER DEFAULT 0,
        raw_json TEXT NOT NULL
      );
    `);

    const now = Date.now();
    const upsertMeta = db.prepare(`
      INSERT INTO tenant_meta (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);
    upsertMeta.run('tenant_id', tenantMeta.tenantId, now);
    upsertMeta.run('client_ip', tenantMeta.clientIp, now);
    upsertMeta.run('display_label', tenantMeta.displayLabel, now);
  }

  function migrateOwnerLegacyFilesOnce(db, tenantMeta) {
    if (!tenantMeta.isOwnerTenant) return;

    const checkStmt = db.prepare(`SELECT value FROM tenant_meta WHERE key = 'legacy_json_migrated'`);
    const already = checkStmt.get();
    if (already && already.value === '1') return;

    const now = Date.now();

    // 1. Migrate owner's agent_media_store.json -> agent_media SQLite table
    try {
      const legacyMediaPath = path.join(baseDir, 'agent_media_store.json');
      if (fs.existsSync(legacyMediaPath)) {
        const parsed = JSON.parse(fs.readFileSync(legacyMediaPath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          const insertMedia = db.prepare(`
            INSERT OR REPLACE INTO agent_media
            (id, agent_id, agent_name, title, keywords, mime_type, data_url, base64, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          db.exec('BEGIN');
          try {
            for (const [agentId, entry] of Object.entries(parsed)) {
              const assets = Array.isArray(entry?.assets) ? entry.assets : [];
              for (const m of assets) {
                if (!m) continue;
                insertMedia.run(
                  String(m.id ?? Date.now()),
                  String(agentId),
                  String(entry?.agentName || ''),
                  String(m.title || ''),
                  String(m.keywords || ''),
                  String(m.mimeType || 'image/jpeg'),
                  String(m.dataUrl || ''),
                  String(m.base64 || ''),
                  Number(entry?.updatedAt || now)
                );
              }
            }
            db.exec('COMMIT');
          } catch (e) {
            db.exec('ROLLBACK');
            throw e;
          }
        }
      }
    } catch (err) {
      console.log('⚠️ Migrasi awal agent_media_store.json dilewati:', err.message);
    }

    // 2. Migrate owner's radar_leads.json -> kv_state + radar_leads SQLite table
    try {
      const legacyLeadsPath = path.join(baseDir, 'radar_leads.json');
      if (fs.existsSync(legacyLeadsPath)) {
        const parsed = JSON.parse(fs.readFileSync(legacyLeadsPath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          saveTenantRadarDataInternal(db, parsed);
        }
      }
    } catch (err) {
      console.log('⚠️ Migrasi awal radar_leads.json dilewati:', err.message);
    }

    db.prepare(`
      INSERT INTO tenant_meta (key, value, updated_at)
      VALUES ('legacy_json_migrated', '1', ?)
      ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = excluded.updated_at
    `).run(now);
  }

  function getDbForTenant(tenantMeta) {
    let entry = dbCache.get(tenantMeta.tenantId);
    if (entry) return entry.db;

    const db = new DatabaseSync(tenantMeta.dbFilePath);
    initSchema(db, tenantMeta);
    migrateOwnerLegacyFilesOnce(db, tenantMeta);
    dbCache.set(tenantMeta.tenantId, { db, meta: tenantMeta });
    console.log(`🗄️  SQLite siap untuk [${tenantMeta.displayLabel}] → db_data/${tenantMeta.dbFileName}`);
    return db;
  }

  function getDbForRequest(req) {
    const meta = resolveTenantFromRequest(req);
    const db = getDbForTenant(meta);
    return { db, meta };
  }

  function getHostOwnerDb() {
    const meta = {
      tenantId: HOST_INFO.machineTenantId,
      clientIp: HOST_INFO.primaryLanIp,
      rawIp: '127.0.0.1',
      isLocalHostRequest: true,
      isOwnerTenant: HOST_INFO.machineTenantId === ownerMachineId,
      displayLabel: `${HOST_INFO.hostname} (${HOST_INFO.primaryLanIp})`,
      dbFileName: `${HOST_INFO.machineTenantId}.sqlite`,
      dbFilePath: path.join(dbDir, `${HOST_INFO.machineTenantId}.sqlite`),
    };
    const db = getDbForTenant(meta);
    return { db, meta };
  }

  // --- DASHBOARD STATE OPERATIONS ---
  const ALLOWED_STATE_KEYS = [
    'profile',
    'settings',
    'customAgents',
    'transactions',
    'agentLogs',
    'agentChats',
    'waMessages',
    'waClients',
    'calendarEvents',
    'gcalSettings',
    'appTheme',
    'kasirCatalog',
    'kasirCategories',
    'kasirReceipts',
    'kasirReceiptConfig',
  ];

  function isDashboardInitialized(db) {
    const row = db.prepare(`SELECT value FROM tenant_meta WHERE key = 'dashboard_initialized'`).get();
    return Boolean(row && row.value === '1');
  }

  function loadDashboardState(db) {
    const initialized = isDashboardInitialized(db);
    if (!initialized) {
      return { initialized: false, state: {}, updatedAt: null };
    }

    const rows = db.prepare(`SELECT key, json_value, updated_at FROM kv_state`).all();
    const state = {};
    let latestUpdatedAt = 0;
    for (const r of rows) {
      if (!ALLOWED_STATE_KEYS.includes(r.key)) continue;
      try {
        state[r.key] = JSON.parse(r.json_value);
        if (r.updated_at > latestUpdatedAt) latestUpdatedAt = r.updated_at;
      } catch {}
    }

    // Hydrate mediaAssets into customAgents from relational `agent_media` table if present
    if (Array.isArray(state.customAgents)) {
      const mediaStmt = db.prepare(`
        SELECT id, title, keywords, mime_type, data_url, base64
        FROM agent_media
        WHERE agent_id = ?
        ORDER BY updated_at DESC, rowid ASC
      `);
      state.customAgents = state.customAgents.map((ag) => {
        if (!ag) return ag;
        const dbAssets = mediaStmt.all(String(ag.id)).map((m) => ({
          id: /^\d+$/.test(String(m.id)) ? Number(m.id) : m.id,
          title: m.title || '',
          keywords: m.keywords || '',
          mimeType: m.mime_type || 'image/jpeg',
          dataUrl: m.data_url || '',
          base64: m.base64 || '',
        }));
        if (dbAssets.length > 0 && (!Array.isArray(ag.mediaAssets) || ag.mediaAssets.length === 0)) {
          return { ...ag, mediaAssets: dbAssets };
        }
        // Fill in any stripped `__idb__:` placeholders from SQLite agent_media
        if (dbAssets.length > 0 && Array.isArray(ag.mediaAssets)) {
          const byId = new Map(dbAssets.map((x) => [String(x.id), x]));
          const merged = ag.mediaAssets.map((item) => {
            const match = byId.get(String(item?.id));
            if (!match) return item;
            return {
              ...item,
              title: item.title || match.title,
              keywords: item.keywords || match.keywords,
              dataUrl: (!item.dataUrl || String(item.dataUrl).startsWith('__idb__:')) ? match.dataUrl : item.dataUrl,
              base64: (!item.base64 || String(item.base64).startsWith('__idb__:')) ? match.base64 : item.base64,
            };
          });
          return { ...ag, mediaAssets: merged };
        }
        return ag;
      });
    }

    return { initialized: true, state, updatedAt: latestUpdatedAt || Date.now() };
  }

  function saveDashboardState(db, payload = {}) {
    const now = Date.now();
    const upsertKv = db.prepare(`
      INSERT INTO kv_state (key, json_value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET json_value = excluded.json_value, updated_at = excluded.updated_at
    `);
    const upsertMeta = db.prepare(`
      INSERT INTO tenant_meta (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);

    db.exec('BEGIN');
    try {
      for (const key of ALLOWED_STATE_KEYS) {
        if (payload[key] !== undefined) {
          upsertKv.run(key, JSON.stringify(payload[key]), now);
        }
      }

      // Sync normalized relational `transactions` table
      if (Array.isArray(payload.transactions)) {
        db.prepare(`DELETE FROM transactions`).run();
        const insTx = db.prepare(`
          INSERT OR REPLACE INTO transactions
          (id, tx_date, tx_time, type, category, description, amount, source, raw_json, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const tx of payload.transactions) {
          if (!tx) continue;
          insTx.run(
            String(tx.id ?? `${now}_${Math.random()}`),
            String(tx.date || ''),
            String(tx.time || ''),
            String(tx.type || ''),
            String(tx.category || ''),
            String(tx.desc || tx.description || ''),
            Number(tx.amount || 0),
            String(tx.source || ''),
            JSON.stringify(tx),
            now
          );
        }
      }

      // Sync normalized relational `custom_agents` + `agent_media` tables
      if (Array.isArray(payload.customAgents)) {
        db.prepare(`DELETE FROM custom_agents`).run();
        const insAg = db.prepare(`
          INSERT OR REPLACE INTO custom_agents
          (id, name, category, role, active, api_provider, api_model, raw_json, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const delAgentMedia = db.prepare(`DELETE FROM agent_media WHERE agent_id = ?`);
        const insMedia = db.prepare(`
          INSERT OR REPLACE INTO agent_media
          (id, agent_id, agent_name, title, keywords, mime_type, data_url, base64, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const ag of payload.customAgents) {
          if (!ag) continue;
          const agId = String(ag.id ?? Date.now());
          insAg.run(
            agId,
            String(ag.name || 'Agent'),
            String(ag.category || ''),
            String(ag.role || ''),
            ag.active === false ? 0 : 1,
            String(ag.apiProvider || 'auto'),
            String(ag.apiModel || ''),
            JSON.stringify(ag),
            now
          );

          if (Array.isArray(ag.mediaAssets)) {
            const hasRealMediaData = ag.mediaAssets.every(
              (m) => !String(m?.dataUrl || '').startsWith('__idb__:')
            );
            if (hasRealMediaData) {
              delAgentMedia.run(agId);
              for (const m of ag.mediaAssets) {
                if (!m) continue;
                insMedia.run(
                  String(m.id ?? Date.now()),
                  agId,
                  String(ag.name || ''),
                  String(m.title || ''),
                  String(m.keywords || ''),
                  String(m.mimeType || 'image/jpeg'),
                  String(m.dataUrl || ''),
                  String(m.base64 || ''),
                  now
                );
              }
            }
          }
        }
      }

      upsertMeta.run('dashboard_initialized', '1', now);
      upsertMeta.run('last_sync_at', String(now), now);
      db.exec('COMMIT');
      return { ok: true, updatedAt: now };
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  function resetDashboardState(db) {
    db.exec('BEGIN');
    try {
      db.prepare(`DELETE FROM kv_state`).run();
      db.prepare(`DELETE FROM transactions`).run();
      db.prepare(`DELETE FROM custom_agents`).run();
      db.prepare(`DELETE FROM agent_media`).run();
      db.prepare(`DELETE FROM radar_leads`).run();
      db.prepare(`DELETE FROM tenant_meta WHERE key IN ('dashboard_initialized', 'last_sync_at')`).run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // --- AGENT MEDIA OPERATIONS (PER-TENANT SQLITE) ---
  function getAgentMedia(db, agentId) {
    const id = String(agentId || '').trim();
    const rows = db.prepare(`
      SELECT id, agent_name, title, keywords, mime_type, data_url, base64, updated_at
      FROM agent_media
      WHERE agent_id = ?
      ORDER BY updated_at DESC, rowid ASC
    `).all(id);

    let agentName = '';
    let updatedAt = null;
    const assets = rows.map((r) => {
      if (!agentName && r.agent_name) agentName = r.agent_name;
      if (!updatedAt || r.updated_at > updatedAt) updatedAt = r.updated_at;
      return {
        id: /^\d+$/.test(String(r.id)) ? Number(r.id) : r.id,
        title: r.title || '',
        keywords: r.keywords || '',
        mimeType: r.mime_type || 'image/jpeg',
        dataUrl: r.data_url || '',
        base64: r.base64 || '',
      };
    });

    return { agentId: id, agentName, assets, updatedAt };
  }

  function saveAgentMedia(db, { agentId, agentName, assets }) {
    const id = String(agentId || '').trim();
    const now = Date.now();
    // Preserve any existing real image blobs so a `__idb__:` placeholder never overwrites them
    const existingRows = db.prepare(`SELECT id, mime_type, data_url, base64 FROM agent_media WHERE agent_id = ?`).all(id);
    const existingMap = new Map(existingRows.map((r) => [String(r.id), r]));

    const del = db.prepare(`DELETE FROM agent_media WHERE agent_id = ?`);
    const ins = db.prepare(`
      INSERT OR REPLACE INTO agent_media
      (id, agent_id, agent_name, title, keywords, mime_type, data_url, base64, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    db.exec('BEGIN');
    try {
      del.run(id);
      for (const m of assets || []) {
        if (!m) continue;
        const mId = String(m.id ?? Date.now());
        const prev = existingMap.get(mId);
        const rawDataUrl = String(m.dataUrl || '');
        const rawBase64 = String(m.base64 || '');
        const finalDataUrl = (!rawDataUrl || rawDataUrl.startsWith('__idb__:'))
          ? (prev?.data_url || '')
          : rawDataUrl;
        const finalBase64 = (!rawBase64 || rawBase64.startsWith('__idb__:'))
          ? (prev?.base64 || '')
          : rawBase64;
        ins.run(
          mId,
          id,
          String(agentName || ''),
          String(m.title || ''),
          String(m.keywords || ''),
          String(m.mimeType || prev?.mime_type || 'image/jpeg'),
          finalDataUrl,
          finalBase64,
          now
        );
      }
      db.exec('COMMIT');
      return { count: (assets || []).length, updatedAt: now };
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // --- RADAR LEADS OPERATIONS (PER-TENANT SQLITE) ---
  function loadTenantRadarData(db, defaultRadarData) {
    const cfgRow = db.prepare(`SELECT json_value FROM kv_state WHERE key = 'radar_state_meta'`).get();
    let meta = {};
    if (cfgRow) {
      try { meta = JSON.parse(cfgRow.json_value); } catch {}
    }

    const leadRows = db.prepare(`SELECT raw_json FROM radar_leads ORDER BY found_at DESC`).all();
    const leads = [];
    for (const r of leadRows) {
      try { leads.push(JSON.parse(r.raw_json)); } catch {}
    }

    const base = JSON.parse(JSON.stringify(defaultRadarData));
    const merged = {
      ...base,
      ...meta,
      config: { ...base.config, ...(meta.config || {}) },
      leads: leads.length > 0 ? leads : (Array.isArray(meta.leads) ? meta.leads : []),
      seenUrls: Array.isArray(meta.seenUrls) ? meta.seenUrls : [],
    };

    if (!merged.config.webhookSecret) {
      merged.config.webhookSecret = 'whoof_' + crypto.randomBytes(10).toString('hex');
      saveTenantRadarDataInternal(db, merged);
    }
    return merged;
  }

  function saveTenantRadarDataInternal(db, radarObj) {
    const now = Date.now();
    const metaToStore = {
      config: radarObj.config || {},
      seenUrls: Array.isArray(radarObj.seenUrls) ? radarObj.seenUrls : [],
      lastRunAt: radarObj.lastRunAt || 0,
      lastStatus: radarObj.lastStatus || 'idle',
      lastError: radarObj.lastError || null,
    };

    const upsertKv = db.prepare(`
      INSERT INTO kv_state (key, json_value, updated_at)
      VALUES ('radar_state_meta', ?, ?)
      ON CONFLICT(key) DO UPDATE SET json_value = excluded.json_value, updated_at = excluded.updated_at
    `);
    const insLead = db.prepare(`
      INSERT OR REPLACE INTO radar_leads
      (id, platform, title, summary, url, keyword, relevance, found_at, sent_to_wa, raw_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    db.exec('BEGIN');
    try {
      upsertKv.run(JSON.stringify(metaToStore), now);
      db.prepare(`DELETE FROM radar_leads`).run();
      for (const l of Array.isArray(radarObj.leads) ? radarObj.leads : []) {
        if (!l) continue;
        insLead.run(
          String(l.id ?? `${now}_${Math.random()}`),
          String(l.platform || 'Web'),
          String(l.title || ''),
          String(l.summary || ''),
          String(l.url || ''),
          String(l.keyword || ''),
          String(l.relevance || 'Sedang'),
          Number(l.foundAt || now),
          l.sentToWa ? 1 : 0,
          JSON.stringify(l)
        );
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  function getTenantStats(db, meta) {
    const txCount = db.prepare(`SELECT COUNT(*) AS c FROM transactions`).get()?.c || 0;
    const agentCount = db.prepare(`SELECT COUNT(*) AS c FROM custom_agents`).get()?.c || 0;
    const mediaCount = db.prepare(`SELECT COUNT(*) AS c FROM agent_media`).get()?.c || 0;
    const leadsCount = db.prepare(`SELECT COUNT(*) AS c FROM radar_leads`).get()?.c || 0;
    const lastSyncRow = db.prepare(`SELECT value FROM tenant_meta WHERE key = 'last_sync_at'`).get();
    let fileSizeBytes = 0;
    try {
      if (fs.existsSync(meta.dbFilePath)) {
        fileSizeBytes = fs.statSync(meta.dbFilePath).size;
      }
    } catch {}

    return {
      engine: 'SQLite (node:sqlite WAL)',
      tenantId: meta.tenantId,
      clientIp: meta.clientIp,
      displayLabel: meta.displayLabel,
      isOwnerTenant: meta.isOwnerTenant,
      dbFile: `db_data/${meta.dbFileName}`,
      fileSizeBytes,
      initialized: isDashboardInitialized(db),
      lastSyncAt: lastSyncRow ? Number(lastSyncRow.value) : null,
      counts: {
        transactions: txCount,
        agents: agentCount,
        media: mediaCount,
        leads: leadsCount,
      },
    };
  }

  function listLoadedTenants() {
    return Array.from(dbCache.values());
  }

  function closeAllDbs() {
    for (const [key, entry] of dbCache.entries()) {
      try {
        if (entry?.db) {
          try {
            entry.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
          } catch {}
          entry.db.close();
        }
      } catch {}
      dbCache.delete(key);
    }
  }

  return {
    dbDir,
    hostInfo: HOST_INFO,
    ownerMachineId,
    resolveTenantFromRequest,
    getDbForRequest,
    getHostOwnerDb,
    loadDashboardState,
    saveDashboardState,
    resetDashboardState,
    getAgentMedia,
    saveAgentMedia,
    loadTenantRadarData,
    saveTenantRadarData: saveTenantRadarDataInternal,
    getTenantStats,
    listLoadedTenants,
    closeAllDbs,
  };
}

module.exports = {
  createTenantDbManager,
  extractRequestIp,
  normalizeClientIp,
};
