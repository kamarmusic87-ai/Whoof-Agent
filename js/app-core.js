    // Safe, debounced Lucide icon refresher (never blocks reload or throws if CDN is slow/offline)
    let _iconRafId = null;
    window.safeRefreshIcons = function safeRefreshIcons() {
      if (_iconRafId) return;
      _iconRafId = requestAnimationFrame(() => {
        _iconRafId = null;
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          try { window.lucide.createIcons(); } catch {}
        }
      });
    };
    window.addEventListener('load', () => window.safeRefreshIcons());

    // --- DEFAULT DEMO DATA ---
    const DEFAULT_TRANSACTIONS = [];

    const DEFAULT_CHAT = [];

    const DEFAULT_SETTINGS = {
      apiKey: '',
      model: 'gemini-3.5-flash-lite',
      persona: 'Kamu adalah Whoof Agent, asisten AI bisnis profesional berbahasa Indonesia yang ramah, ringkas, dan akurat.',
      waProvider: 'Fonnte',
      waWebhook: 'https://api.akuntan-ai.id/webhook/whatsapp',
      waToken: '',
      waAdmin: '+62 812-9000-2026',
      waAdminAgentId: '',
      waAutoReplyAgent: true,
      waServerAutoReply247: true,
      waShowAiFooter: true,
      financeAgentId: '',
      waNotifSoundEnabled: true,
      waNotifSoundPreset: 'chime',
      waNotifCustomSound: '',
      waNotifCustomSoundName: '',
      waFollowUpEnabled: false,
      waFollowUpMinutes: 60,
      waFollowUpTemplate: 'Halo Kak {nama}, apakah ada yang masih ingin ditanyakan terkait layanan atau jadwal kami? 😊',
      waAutoSaveContacts: true,
      waRoutingRules: [],
      waConnected: false,
      waQrEndpoint: '',
      modelCustom: '',
      temperature: 0.4,
      maxTokens: 2048,
      cavemanMode: 'full',
      backupFailover: true,
      backupOpenaiKey: '',
      backupOpenaiModel: 'gpt-4o-mini',
      backupGroqKey: '',
      backupGroqModel: 'llama-3.3-70b-versatile',
      backupOpenrouterKey: '',
      backupOpenrouterModel: 'anthropic/claude-3.5-sonnet',
      backupCustomUrl: '',
      backupCustomKey: '',
      backupCustomModel: '',
    };

    // Aplikasi dimulai TANPA agent bawaan — setiap user membuat agent & import knowledge sendiri
    const DEFAULT_CUSTOM_AGENTS = [];

    const DEFAULT_WA_CLIENTS = [];

    const DEFAULT_PROFILE = {
      brandName: 'Whoof Agent',
      ownerName: 'Owner',
      handle: '@whoof.agent',
      photoUrl: '',
    };

    // --- STATE ---
    let transactions = JSON.parse(localStorage.getItem('aarya_transactions')) || [...DEFAULT_TRANSACTIONS];
    let waMessages = JSON.parse(localStorage.getItem('aarya_wa_messages')) || [...DEFAULT_CHAT];
    let settings = { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem('aarya_settings')) || {}) };
    if (/^gemini-(1\.5|2\.0)-/i.test(String(settings.model || ''))) {
      settings.model = 'gemini-2.5-flash';
    }
    let profile = { ...DEFAULT_PROFILE, ...(JSON.parse(localStorage.getItem('aarya_profile')) || {}) };
    if (!profile.photoUrl) {
      profile.photoUrl = 'logo.png';
    }
    if (!profile.brandName || /aarya akuntan ai/i.test(profile.brandName)) {
      profile.brandName = 'Whoof Agent';
      try { localStorage.setItem('aarya_profile', JSON.stringify(profile)); } catch {}
    }
    if (profile.handle === '@akuntan.ai') {
      profile.handle = '@whoof.agent';
      try { localStorage.setItem('aarya_profile', JSON.stringify(profile)); } catch {}
    }
    let pendingProfilePhoto = '';
    let customAgents = JSON.parse(localStorage.getItem('aarya_custom_agents')) || JSON.parse(JSON.stringify(DEFAULT_CUSTOM_AGENTS));
    let agentLogs = JSON.parse(localStorage.getItem('aarya_agent_logs')) || [];
    let pendingWaAttachment = null; // { type: 'image'|'audio', mimeType, dataUrl, base64, name }
    let waMediaRecorder = null;
    let waAudioChunks = [];
    let waRecordTimer = null;
    let waRecordSeconds = 0;

    let waClients = JSON.parse(localStorage.getItem('aarya_wa_clients')) || JSON.parse(JSON.stringify(DEFAULT_WA_CLIENTS));
    let selectedWaClientId = waClients[0]?.id || null;
    let currentWaClientFilter = 'all';
    let agentChats = JSON.parse(localStorage.getItem('aarya_agent_chats')) || {};
    let selectedOverviewAgentId = null;
    let builderFields = [];
    let currentTab = 'overview';
    let currentTxFilter = 'all';
    let currentAgentFilter = 'all';
    let activeRunnerAgentId = null;
    let activeKnowledgeAgentId = null;
    let lastRunnerOutput = '';
    let pendingAgentPhoto = '';
    let selectedAgentColor = '#8b5cf6';
    let globalSearchQuery = '';
    let heroSlideIndex = 0;

    // --- FORMATTERS ---
    function formatRupiah(num) {
      return 'Rp ' + Number(num || 0).toLocaleString('id-ID');
    }

    function formatShortRupiah(num) {
      const abs = Math.abs(num);
      const sign = num < 0 ? '-' : '';
      if (abs >= 1e9) return `${sign}Rp ${(abs / 1e9).toFixed(1).replace('.', ',')} M`;
      if (abs >= 1e6) return `${sign}Rp ${(abs / 1e6).toFixed(1).replace('.', ',')} Jt`;
      if (abs >= 1e3) return `${sign}Rp ${(abs / 1e3).toFixed(0)} Rb`;
      return `${sign}Rp ${abs}`;
    }

    function getCurrentTime() {
      const now = new Date();
      return now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    }

    // --- INDEXEDDB LARGE MEDIA STORE (Wallpaper, WA Attachments, Agent Media) ---
    const IDB_MEDIA_DB = 'whoof_media_db';
    const IDB_MEDIA_STORE = 'blobs';
    let _idbPromise = null;

    function openMediaIdb() {
      if (_idbPromise) return _idbPromise;
      _idbPromise = new Promise((resolve, reject) => {
        if (!window.indexedDB) return reject(new Error('IndexedDB tidak tersedia'));
        const req = indexedDB.open(IDB_MEDIA_DB, 1);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(IDB_MEDIA_STORE)) {
            db.createObjectStore(IDB_MEDIA_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      return _idbPromise;
    }

    async function idbSetMedia(key, value) {
      try {
        const db = await openMediaIdb();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(IDB_MEDIA_STORE, 'readwrite');
          tx.objectStore(IDB_MEDIA_STORE).put(value, key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        return true;
      } catch {
        return false;
      }
    }

    async function idbGetMedia(key) {
      try {
        const db = await openMediaIdb();
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(IDB_MEDIA_STORE, 'readonly');
          const req = tx.objectStore(IDB_MEDIA_STORE).get(key);
          req.onsuccess = () => resolve(req.result ?? null);
          req.onerror = () => reject(req.error);
        });
      } catch {
        return null;
      }
    }

    async function idbDeleteMedia(key) {
      try {
        const db = await openMediaIdb();
        await new Promise((resolve) => {
          const tx = db.transaction(IDB_MEDIA_STORE, 'readwrite');
          tx.objectStore(IDB_MEDIA_STORE).delete(key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      } catch {}
    }

    function buildLightweightWaClientsForStorage(clients) {
      if (!Array.isArray(clients)) return [];
      return clients.map(c => {
        if (!c || !Array.isArray(c.messages)) return c;
        let changed = false;
        const nextMsgs = c.messages.map(m => {
          if (!m?.attachment?.dataUrl || m.attachment.dataUrl.startsWith('__idb__:')) return m;
          if (m.attachment.dataUrl.length > 4000) {
            const key = `wa_att_${c.id}_${m.id}`;
            idbSetMedia(key, m.attachment.dataUrl);
            changed = true;
            return { ...m, attachment: { ...m.attachment, dataUrl: `__idb__:${key}` } };
          }
          return m;
        });
        return changed ? { ...c, messages: nextMsgs } : c;
      });
    }

    function buildLightweightAgentsForStorage(agents) {
      if (!Array.isArray(agents)) return [];
      return agents.map(ag => {
        if (!ag || !Array.isArray(ag.mediaAssets) || ag.mediaAssets.length === 0) return ag;
        let changed = false;
        const nextAssets = ag.mediaAssets.map(asset => {
          if (!asset) return asset;
          const hasLargeDataUrl = asset.dataUrl && !asset.dataUrl.startsWith('__idb__:') && asset.dataUrl.length > 4000;
          const hasLargeBase64 = asset.base64 && !asset.base64.startsWith('__idb__:') && asset.base64.length > 4000;
          if (!hasLargeDataUrl && !hasLargeBase64) return asset;
          const key = `agent_media_${ag.id}_${asset.id}`;
          idbSetMedia(key, { dataUrl: asset.dataUrl || '', base64: asset.base64 || '' });
          changed = true;
          return {
            ...asset,
            dataUrl: asset.dataUrl ? `__idb__:${key}` : '',
            base64: asset.base64 ? `__idb__:${key}` : '',
          };
        });
        return changed ? { ...ag, mediaAssets: nextAssets } : ag;
      });
    }

    let dbHasPendingChanges = false;
    let lastLocalMutationAt = 0;

    function saveState(skipRemoteDb = false, immediate = false) {
      if (!skipRemoteDb) {
        lastLocalMutationAt = Date.now();
        dbHasPendingChanges = true;
      }
      const entries = [
        ['aarya_custom_agents', buildLightweightAgentsForStorage(customAgents)],
        ['aarya_profile', profile],
        ['aarya_settings', settings],
        ['aarya_transactions', transactions],
        ['aarya_agent_logs', agentLogs],
        ['aarya_agent_chats', agentChats],
        ['aarya_wa_messages', waMessages],
        ['aarya_wa_clients', buildLightweightWaClientsForStorage(waClients)],
      ];
      let quotaWarned = false;
      for (const [k, v] of entries) {
        try {
          localStorage.setItem(k, JSON.stringify(v));
        } catch (err) {
          console.error('Gagal simpan ' + k, err);
          if (!quotaWarned && (k === 'aarya_custom_agents' || k === 'aarya_settings' || k === 'aarya_profile')) {
            quotaWarned = true;
            showToast('Penyimpanan browser penuh! Data utama tetap disinkronkan ke database SQLite server.', 'info');
          }
        }
      }
      if (!skipRemoteDb) {
        scheduleSqliteSync(immediate);
      }
    }

    async function hydrateLargeMediaFromIndexedDB() {
      let waChanged = false;
      let migratedLegacy = false;

      if (Array.isArray(waClients)) {
        for (const c of waClients) {
          if (!Array.isArray(c?.messages)) continue;
          for (const m of c.messages) {
            const url = m?.attachment?.dataUrl;
            if (!url) continue;
            if (url.startsWith('__idb__:')) {
              const key = url.slice('__idb__:'.length);
              const val = await idbGetMedia(key);
              if (val) {
                m.attachment.dataUrl = val;
                waChanged = true;
              }
            } else if (url.length > 4000) {
              migratedLegacy = true;
            }
          }
        }
      }

      if (Array.isArray(customAgents)) {
        for (const ag of customAgents) {
          if (!Array.isArray(ag?.mediaAssets)) continue;
          for (const asset of ag.mediaAssets) {
            const ref = asset?.dataUrl?.startsWith('__idb__:')
              ? asset.dataUrl.slice('__idb__:'.length)
              : (asset?.base64?.startsWith('__idb__:') ? asset.base64.slice('__idb__:'.length) : '');
            if (ref) {
              const val = await idbGetMedia(ref);
              if (val && typeof val === 'object') {
                if (val.dataUrl) asset.dataUrl = val.dataUrl;
                if (val.base64) asset.base64 = val.base64;
              }
            } else if ((asset?.dataUrl?.length || 0) > 4000 || (asset?.base64?.length || 0) > 4000) {
              migratedLegacy = true;
            }
          }
        }
      }

      if (appTheme?.wallpaper) {
        if (appTheme.wallpaper.startsWith('__idb__:')) {
          const wp = await idbGetMedia(appTheme.wallpaper.slice('__idb__:'.length));
          if (wp) {
            appTheme.wallpaper = wp;
            applyAppTheme();
          }
        } else if (appTheme.wallpaper.length > 4000) {
          saveAppTheme(true);
        }
      }

      // Automatically migrate any old large localStorage items to IndexedDB on first load
      if (migratedLegacy) {
        saveState();
      }
      if (waChanged && currentTab === 'chatwa') {
        renderWaChat();
      }
    }

    // --- PER-IP / PER-PC SQLITE DATABASE SYNC ---
    let activeTenantInfo = null;
    let dbBootstrapReady = false;
    let dbSyncTimer = null;

    function buildFullSqliteSyncPayload() {
      return {
        profile,
        settings,
        customAgents,
        transactions,
        agentLogs,
        agentChats,
        waMessages,
        waClients,
        calendarEvents: typeof calendarEvents !== 'undefined' ? calendarEvents : [],
        gcalSettings: typeof gcalSettings !== 'undefined' ? gcalSettings : { email: '', embedUrl: '' },
        appTheme: typeof appTheme !== 'undefined' ? appTheme : {},
        kasirCatalog: typeof kasirCatalog !== 'undefined' ? kasirCatalog : [],
        kasirCategories: typeof kasirCategories !== 'undefined' ? kasirCategories : [],
        kasirReceipts: typeof kasirReceipts !== 'undefined' ? kasirReceipts : [],
        kasirReceiptConfig: typeof kasirReceiptConfig !== 'undefined' ? kasirReceiptConfig : {},
      };
    }

    function updateTenantDbUiIndicators() {
      const dbBadge = document.getElementById('acct-db-status');
      const wsEl = document.getElementById('acct-db-workspace');
      const footerEl = document.getElementById('acct-db-footer-note');
      const mediaStatusEl = document.getElementById('kb-media-sync-status');

      if (!activeTenantInfo) {
        if (dbBadge) {
          dbBadge.className = 'px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/30 text-[10px] font-semibold text-amber-300';
          dbBadge.textContent = 'Browser Lokal (Offline)';
        }
        if (wsEl) wsEl.textContent = 'Server belum aktif';
        return;
      }

      const kbSize = ((activeTenantInfo.fileSizeBytes || 0) / 1024).toFixed(1);
      if (dbBadge) {
        dbBadge.className = 'px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-[10px] font-semibold text-emerald-300';
        dbBadge.textContent = `SQLite • ${kbSize} KB`;
      }
      if (wsEl) {
        wsEl.textContent = activeTenantInfo.displayLabel || activeTenantInfo.clientIp || activeTenantInfo.tenantId;
        wsEl.title = `${activeTenantInfo.dbFile} (${activeTenantInfo.tenantId})`;
      }
      if (footerEl) {
        footerEl.textContent = `Database terisolasi aktif: ${activeTenantInfo.dbFile} (${activeTenantInfo.displayLabel})`;
      }
      if (mediaStatusEl && activeTenantInfo.dbFile) {
        mediaStatusEl.textContent = `Tersimpan otomatis di SQLite khusus IP/PC ini → ${activeTenantInfo.dbFile}`;
      }
    }

    let dbSyncInFlight = false;
    let dbSyncQueued = false;

    async function syncToSqliteNow() {
      if (!dbBootstrapReady) {
        dbHasPendingChanges = true;
        return false;
      }
      if (dbSyncInFlight) {
        dbSyncQueued = true;
        return true;
      }
      dbSyncInFlight = true;
      try {
        const base = getWaBridgeBaseUrl();
        const bodyJson = JSON.stringify(buildFullSqliteSyncPayload());
        dbHasPendingChanges = false;
        const res = await fetch(`${base}/api/db/sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: bodyJson,
        });
        if (!res.ok) {
          dbHasPendingChanges = true;
          return false;
        }
        const data = await res.json();
        if (data?.ok && data.tenant) {
          activeTenantInfo = data.tenant;
          updateTenantDbUiIndicators();
          return true;
        }
      } catch {
        dbHasPendingChanges = true;
      } finally {
        dbSyncInFlight = false;
        if (dbSyncQueued) {
          dbSyncQueued = false;
          setTimeout(() => { syncToSqliteNow(); }, 50);
        }
      }
      return false;
    }

    function flushSqliteSyncOnUnload() {
      if (!dbBootstrapReady) return;
      if (!dbHasPendingChanges && !dbSyncTimer) return;
      if (dbSyncTimer) {
        clearTimeout(dbSyncTimer);
        dbSyncTimer = null;
      }
      try {
        const base = getWaBridgeBaseUrl();
        const url = `${base}/api/db/sync`;
        const bodyJson = JSON.stringify(buildFullSqliteSyncPayload());
        dbHasPendingChanges = false;
        if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
          const blob = new Blob([bodyJson], { type: 'application/json' });
          if (navigator.sendBeacon(url, blob)) return;
        }
        fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: bodyJson,
          keepalive: true,
        }).catch(() => {});
      } catch {}
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', flushSqliteSyncOnUnload);
      window.addEventListener('beforeunload', flushSqliteSyncOnUnload);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flushSqliteSyncOnUnload();
      });
    }

    function scheduleSqliteSync(immediate = false) {
      if (!dbBootstrapReady) {
        dbHasPendingChanges = true;
        return;
      }
      if (dbSyncTimer) {
        clearTimeout(dbSyncTimer);
        dbSyncTimer = null;
      }
      if (immediate) {
        syncToSqliteNow();
        return;
      }
      dbSyncTimer = setTimeout(() => {
        dbSyncTimer = null;
        syncToSqliteNow();
      }, 450);
    }

    function applyHydratedSqliteState(s) {
      if (!s || typeof s !== 'object') return;
      if (s.profile && typeof s.profile === 'object') {
        profile = { ...DEFAULT_PROFILE, ...s.profile };
      }
      if (s.settings && typeof s.settings === 'object') {
        settings = { ...DEFAULT_SETTINGS, ...s.settings };
        if (/^gemini-(1\.5|2\.0)-/i.test(String(settings.model || ''))) {
          settings.model = 'gemini-2.5-flash';
        }
      }
      if (Array.isArray(s.customAgents)) customAgents = s.customAgents;
      if (Array.isArray(s.transactions)) transactions = s.transactions;
      if (Array.isArray(s.agentLogs)) agentLogs = s.agentLogs;
      if (s.agentChats && typeof s.agentChats === 'object') agentChats = s.agentChats;
      if (Array.isArray(s.waMessages)) waMessages = s.waMessages;
      if (Array.isArray(s.waClients)) {
        waClients = s.waClients;
        selectedWaClientId = waClients[0]?.id || null;
      }
      if (typeof calendarEvents !== 'undefined' && Array.isArray(s.calendarEvents)) {
        calendarEvents = s.calendarEvents;
      }
      if (typeof gcalSettings !== 'undefined' && s.gcalSettings && typeof s.gcalSettings === 'object') {
        gcalSettings = { ...gcalSettings, ...s.gcalSettings };
      }
      if (typeof appTheme !== 'undefined' && s.appTheme && typeof s.appTheme === 'object') {
        appTheme = { ...DEFAULT_THEME, ...s.appTheme };
      }
      if (typeof kasirCatalog !== 'undefined' && Array.isArray(s.kasirCatalog)) {
        kasirCatalog = s.kasirCatalog;
      }
      if (typeof kasirCategories !== 'undefined' && Array.isArray(s.kasirCategories)) {
        kasirCategories = s.kasirCategories;
      }
      if (typeof kasirReceipts !== 'undefined' && Array.isArray(s.kasirReceipts)) {
        kasirReceipts = s.kasirReceipts;
      }
      if (typeof kasirReceiptConfig !== 'undefined' && s.kasirReceiptConfig && typeof s.kasirReceiptConfig === 'object') {
        kasirReceiptConfig = { ...kasirReceiptConfig, ...s.kasirReceiptConfig };
      }
    }

    function applyCleanFreshTenantWorkspace() {
      profile = { ...DEFAULT_PROFILE, brandName: 'Whoof Agent', ownerName: 'User Baru', handle: '@whoof.agent' };
      settings = {
        ...JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),
        apiKey: '',
        openaiApiKey: '',
        groqApiKey: '',
        openrouterApiKey: '',
        customApiKey: '',
        waConnected: false,
      };
      transactions = [];
      customAgents = [];
      agentLogs = [];
      agentChats = {};
      waMessages = [];
      waClients = [];
      selectedWaClientId = null;
      if (typeof calendarEvents !== 'undefined') calendarEvents = [];
      if (typeof gcalSettings !== 'undefined') gcalSettings = { email: '', embedUrl: '' };
      if (typeof appTheme !== 'undefined') appTheme = { ...DEFAULT_THEME };
      if (typeof kasirCatalog !== 'undefined') kasirCatalog = JSON.parse(JSON.stringify(DEFAULT_KASIR_CATALOG));
      if (typeof kasirCategories !== 'undefined') kasirCategories = [];
      if (typeof kasirReceipts !== 'undefined') kasirReceipts = [];
    }

    async function bootstrapFromSqliteDb(attempt = 1) {
      const bootStartedAt = Date.now();
      if (attempt === 1) await hydrateLargeMediaFromIndexedDB();
      try {
        const base = getWaBridgeBaseUrl();
        const res = await fetch(`${base}/api/db/bootstrap`, { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (!data?.ok || !data.tenant) throw new Error('Invalid DB bootstrap payload');

        activeTenantInfo = data.tenant;
        const currentTenantId = String(data.tenant.tenantId || '');
        const lastLocalTenantId = localStorage.getItem('whoof_db_tenant_id') || '';

        if (data.initialized && data.state) {
          if (lastLocalMutationAt > bootStartedAt) {
            // User already edited data in memory before bootstrap finished; preserve & sync to SQLite
            localStorage.setItem('whoof_db_tenant_id', currentTenantId);
            localStorage.setItem('aarya_tx_reset_v1', '1');
            dbBootstrapReady = true;
            await syncToSqliteNow();
          } else {
            // Load isolated state for this specific IP / PC from SQLite
            applyHydratedSqliteState(data.state);
            localStorage.setItem('whoof_db_tenant_id', currentTenantId);
            localStorage.setItem('aarya_tx_reset_v1', '1');
            saveState(true);
            saveCalendarState(true);
            saveAppTheme(true, true);
            saveKasirState(true);
            dbBootstrapReady = true;
          }
        } else if (data.tenant.isOwnerTenant && (!lastLocalTenantId || lastLocalTenantId === currentTenantId)) {
          // Owner's original PC first-time migration: preserve owner's existing local data into owner's SQLite DB
          localStorage.setItem('whoof_db_tenant_id', currentTenantId);
          dbBootstrapReady = true;
          await syncToSqliteNow();
        } else {
          // Different IP or different PC: start 100% clean & isolated (never copy owner's local data!)
          applyCleanFreshTenantWorkspace();
          localStorage.setItem('whoof_db_tenant_id', currentTenantId);
          saveState(true);
          saveCalendarState(true);
          saveAppTheme(true, true);
          saveKasirState(true);
          dbBootstrapReady = true;
          await syncToSqliteNow();
        }

        applyAppTheme();
        renderAll();
        if (typeof renderKasirku === 'function') renderKasirku();
        updateTenantDbUiIndicators();
      } catch {
        if (attempt < 5 && location.protocol.startsWith('http')) {
          setTimeout(() => bootstrapFromSqliteDb(attempt + 1), 1200);
          return;
        }
        // Offline / file:// fallback: keep browser state working seamlessly
        dbBootstrapReady = false;
        updateTenantDbUiIndicators();
      }
    }
    setTimeout(() => { bootstrapFromSqliteDb(1); }, 60);

    // --- TOAST NOTIFICATION (Never use alert) ---
    function showToast(message, type = 'success') {
      const container = document.getElementById('toast-container');
      if (!container) return;
      container.querySelectorAll('[data-toast-item="1"]').forEach(el => el.remove());
      const toast = document.createElement('div');
      toast.setAttribute('data-toast-item', '1');
      const colors = {
        success: 'bg-emerald-950/90 border-emerald-400/40 text-emerald-100',
        error: 'bg-rose-950/90 border-rose-400/40 text-rose-100',
        info: 'bg-stone-900/90 border-white/20 text-stone-100',
      };
      toast.className = `pointer-events-auto px-4 py-3 rounded-2xl border backdrop-blur-xl shadow-2xl text-xs font-medium flex items-center gap-2 transition-all duration-300 ${colors[type] || colors.info}`;
      toast.innerHTML = `<span>${message}</span>`;
      container.appendChild(toast);
      setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(-8px)';
        setTimeout(() => toast.remove(), 300);
      }, 3200);
    }

    // --- NAVIGATION ---
    function switchTab(tabId) {
      if (tabId !== 'profile' && typeof activeLicenseState !== 'undefined' && activeLicenseState !== null && !activeLicenseState.active) {
        showToast('🔒 Masukkan Email & Kode Lisensi Anda di Profil → Lisensi & Masa Aktif untuk membuka fitur aplikasi.', 'error');
        if (currentTab !== 'profile') {
          switchTab('profile');
        }
        const acc = document.getElementById('profile-license-accordion');
        const chev = document.getElementById('profile-license-chevron');
        if (acc && !acc.classList.contains('open')) acc.classList.add('open');
        if (chev) chev.classList.add('rotate-180');
        return;
      }
      if (tabId === 'leads' && typeof activeLicenseState !== 'undefined' && activeLicenseState?.active && typeof getActivePlanLimits === 'function') {
        const lim = getActivePlanLimits();
        if (!lim.radarLeads) {
          showToast(`🔒 Fitur Radar Leads tersedia mulai paket PRO / AGENCY (paket Anda: ${activeLicenseState.plan}).`, 'error');
          return;
        }
      }
      currentTab = tabId;
      document.querySelectorAll('.tab-panel').forEach(el => el.classList.add('hidden'));
      const target = document.getElementById(`tab-${tabId}`);
      if (target) target.classList.remove('hidden');

      // Update Top Tabs
      document.querySelectorAll('.top-tab').forEach(btn => {
        if (btn.dataset.tab === tabId) {
          btn.classList.add('glass-pill-active', 'text-white');
          btn.classList.remove('glass-pill', 'text-stone-300');
        } else {
          btn.classList.remove('glass-pill-active', 'text-white');
          btn.classList.add('glass-pill', 'text-stone-300');
        }
      });

      // Update Sidebar Icons
      document.querySelectorAll('[data-nav]').forEach(btn => {
        if (btn.dataset.nav === tabId) {
          btn.classList.add('bg-white/15', 'text-white');
          btn.classList.remove('text-white/90');
        } else {
          btn.classList.remove('bg-white/15', 'text-white');
          btn.classList.add('text-white/90');
        }
      });

      if (tabId === 'chatwa') {
        scrollChatToBottom();
      }
      if (tabId === 'overview') {
        const el = document.getElementById('ov-agent-chat-messages');
        if (el) el.scrollTop = el.scrollHeight;
      }
      if (tabId === 'profile') {
        renderProfilePage();
      }
      if (tabId === 'kasirku') {
        renderKasirku();
      }
      if (tabId === 'leads') {
        loadRadarLeads(true);
      }
    }

    // --- CALCULATIONS & RENDERING ---
    function getFinancialSummary() {
      const income = transactions.filter(t => t.type === 'pemasukan').reduce((s, t) => s + Number(t.amount), 0);
      const expense = transactions.filter(t => t.type === 'pengeluaran').reduce((s, t) => s + Number(t.amount), 0);
      const profit = income - expense;
      const margin = income > 0 ? ((profit / income) * 100).toFixed(1) : '0.0';
      return { income, expense, profit, margin };
    }

    function renderAll() {
      const { income, expense, profit, margin } = getFinancialSummary();

      // KPIs
      document.getElementById('kpi-income').textContent = formatShortRupiah(income);
      document.getElementById('kpi-expense').textContent = formatShortRupiah(expense);
      document.getElementById('kpi-profit').textContent = formatShortRupiah(profit);
      document.getElementById('kpi-margin').textContent = `${margin}%`;
      document.getElementById('kpi-wa-count').textContent = 25 + waMessages.filter(m => m.sender === 'user').length;

      // Reports
      document.getElementById('rep-income').textContent = formatRupiah(income);
      document.getElementById('rep-expense').textContent = formatRupiah(expense);
      document.getElementById('rep-profit').textContent = formatRupiah(profit);
      document.getElementById('rep-tax').textContent = formatRupiah(Math.round(income * 0.005));

      renderCategoryBars(expense);
      renderHeroSlide();
      renderTransactionTable();
      renderWaChat();
      renderOverviewWaActivity();
      renderApiStatusUI();
      renderProfileUI();
      renderCustomAgentsSection();
      renderOverviewAgentHub();
      renderWaAdminAgentUI();
      renderWaConnectionStatus();
      renderWaClientList();
      renderWaNotifBell();
      renderCalendarSection();
      renderProfilePage();
      if (typeof renderFinanceAgentPanel === 'function') renderFinanceAgentPanel();
      safeRefreshIcons();
    }

    // --- HERO SLIDER ---
    function renderHeroSlide() {
      const { income, expense, profit, margin } = getFinancialSummary();
      const slides = [
        {
          tag1: 'Arus Kas',
          tag2: 'AI Forecast',
          title: 'Arus Kas & Proyeksi Laba Bersih',
          desc: `Laba bersih tercatat ${formatShortRupiah(profit)} dengan margin ${margin}%. AI memproyeksikan pertumbuhan kas +12% pada kuartal mendatang.`,
          line: 'M10 140 C60 120, 100 128, 150 95 C200 65, 250 78, 300 50 C340 30, 380 22, 410 12',
          area: 'M10 140 C60 120, 100 128, 150 95 C200 65, 250 78, 300 50 C340 30, 380 22, 410 12 L410 155 L10 155 Z',
        },
        {
          tag1: 'Efisiensi',
          tag2: 'Rasio Beban',
          title: 'Kontrol Pengeluaran Operasional',
          desc: `Total pengeluaran saat ini ${formatShortRupiah(expense)} (${income > 0 ? ((expense / income) * 100).toFixed(1) : 0}% dari omzet). Pos Bahan Baku & Gaji masih dalam batas sehat.`,
          line: 'M10 45 C70 55, 130 70, 190 82 C250 95, 310 90, 410 118',
          area: 'M10 45 C70 55, 130 70, 190 82 C250 95, 310 90, 410 118 L410 155 L10 155 Z',
        },
        {
          tag1: 'Kepatuhan',
          tag2: 'Estimasi Pajak',
          title: 'Estimasi PPh Final UMKM 0.5%',
          desc: `Berdasarkan omzet bruto ${formatShortRupiah(income)}, estimasi PPh Final masa ini adalah ${formatRupiah(Math.round(income * 0.005))}. Siapkan dana sebelum tanggal 15.`,
          line: 'M10 125 C80 110, 140 90, 210 85 C280 80, 340 55, 410 40',
          area: 'M10 125 C80 110, 140 90, 210 85 C280 80, 340 55, 410 40 L410 155 L10 155 Z',
        },
      ];

      const s = slides[heroSlideIndex];
      document.getElementById('hero-tag-1').textContent = s.tag1;
      document.getElementById('hero-tag-2').textContent = s.tag2;
      document.getElementById('hero-title').textContent = s.title;
      document.getElementById('hero-desc').textContent = s.desc;
      document.getElementById('hero-line-path').setAttribute('d', s.line);
      document.getElementById('hero-area-path').setAttribute('d', s.area);
      document.getElementById('hero-slide-indicator').textContent = `${heroSlideIndex + 1} / ${slides.length}`;
    }

    function changeHeroSlide(dir) {
      heroSlideIndex = (heroSlideIndex + dir + 3) % 3;
      renderHeroSlide();
    }

    // --- OVERVIEW WA ACTIVITY ---
    function renderOverviewWaActivity() {
      const container = document.getElementById('overview-wa-activity');
      const recent = waMessages.slice(-3).reverse();
      container.innerHTML = recent.map(m => `
        <div onclick="switchTab('chatwa')" class="flex items-center justify-between gap-2.5 p-2.5 rounded-2xl bg-white/5 hover:bg-white/10 transition cursor-pointer">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-8 h-8 rounded-full ${m.sender === 'ai' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'} flex items-center justify-center shrink-0 text-xs font-bold">
              ${m.sender === 'ai' ? 'AI' : 'WA'}
            </div>
            <div class="min-w-0">
              <p class="text-xs font-medium text-white truncate">${m.text.replace(/\n/g, ' ')}</p>
              <p class="text-[10px] text-stone-400">${m.sender === 'ai' ? 'Balasan ' + escapeHtml(profile.brandName) : 'Pesan Masuk WA'} • ${m.time}</p>
            </div>
          </div>
          <i data-lucide="chevron-right" class="w-3.5 h-3.5 text-stone-400 shrink-0"></i>
        </div>
      `).join('');
    }

    // --- TRANSACTIONS TABLE ---
    function setTxFilter(filter) {
      currentTxFilter = filter;
      document.querySelectorAll('.tx-filter-btn').forEach(btn => {
        if (btn.dataset.txfilter === filter) {
          btn.classList.add('glass-pill-active', 'text-white');
          btn.classList.remove('glass-pill', 'text-stone-300');
        } else {
          btn.classList.remove('glass-pill-active', 'text-white');
          btn.classList.add('glass-pill', 'text-stone-300');
        }
      });
      renderTransactionTable();
    }

    function handleGlobalSearch(q) {
      globalSearchQuery = q.toLowerCase().trim();
      renderTransactionTable();
      renderCustomAgentCards();
    }

    function renderTransactionTable() {
      const tbody = document.getElementById('tx-table-body');
      const filtered = transactions.filter(t => {
        const matchType = currentTxFilter === 'all' || t.type === currentTxFilter;
        const matchSearch = !globalSearchQuery ||
          t.desc.toLowerCase().includes(globalSearchQuery) ||
          t.category.toLowerCase().includes(globalSearchQuery) ||
          t.source.toLowerCase().includes(globalSearchQuery);
        return matchType && matchSearch;
      });

      if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-stone-400">Belum ada transaksi yang sesuai filter.</td></tr>`;
        return;
      }

      tbody.innerHTML = filtered.slice().reverse().map(t => `
        <tr class="hover:bg-white/5 transition">
          <td class="py-3 px-3 text-stone-300 whitespace-nowrap">${t.date}</td>
          <td class="py-3 px-3 font-medium text-white">${t.desc}</td>
          <td class="py-3 px-3"><span class="px-2.5 py-0.5 rounded-full bg-white/10 text-stone-200 text-[10px]">${t.category}</span></td>
          <td class="py-3 px-3">
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-medium ${t.source === 'WA Bot AI' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-stone-500/20 text-stone-300'}">
              ${t.source}
            </span>
          </td>
          <td class="py-3 px-3 text-right font-semibold whitespace-nowrap ${t.type === 'pemasukan' ? 'text-emerald-400' : 'text-rose-400'}">
            ${t.type === 'pemasukan' ? '+' : '-'} ${formatRupiah(t.amount)}
          </td>
          <td class="py-3 px-3 text-center">
            <button onclick="deleteTransaction(${t.id})" class="text-stone-400 hover:text-rose-400 transition p-1" title="Hapus">
              <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
            </button>
          </td>
        </tr>
      `).join('');
      safeRefreshIcons();
    }

    function addManualTransaction(e) {
      e.preventDefault();
      const type = document.querySelector('input[name="tx-type"]:checked').value;
      const category = document.getElementById('tx-category').value;
      const amount = Number(document.getElementById('tx-amount').value);
      const desc = document.getElementById('tx-desc').value.trim();
      const date = document.getElementById('tx-date').value;

      if (!amount || !desc) return;

      transactions.push({
        id: Date.now(),
        date,
        desc,
        category,
        type,
        amount,
        source: 'Manual',
      });

      saveState(false, true);
      renderAll();
      document.getElementById('tx-amount').value = '';
      document.getElementById('tx-desc').value = '';
      showToast(`Transaksi ${type} ${formatRupiah(amount)} berhasil ditambahkan!`, 'success');
    }

    function resetKeuanganData() {
      transactions = [];
      saveState(false, true);
      renderAll();
      showToast('Semua data Keuangan & Laporan telah direset ke Rp 0.', 'info');
    }

    function deleteTransaction(id) {
      transactions = transactions.filter(t => t.id !== id);
      saveState(false, true);
      renderAll();
      showToast('Transaksi dihapus dari buku kas.', 'info');
    }

    // --- REPORT CATEGORY BARS ---
    function renderCategoryBars(totalExpense) {
      const container = document.getElementById('rep-category-bars');
      const map = {};
      transactions.filter(t => t.type === 'pengeluaran').forEach(t => {
        map[t.category] = (map[t.category] || 0) + Number(t.amount);
      });
      const entries = Object.entries(map).sort((a, b) => b[1] - a[1]);

      if (entries.length === 0) {
        container.innerHTML = `<p class="text-xs text-stone-400">Belum ada data pengeluaran.</p>`;
        return;
      }

      container.innerHTML = entries.map(([cat, val]) => {
        const pct = totalExpense > 0 ? Math.round((val / totalExpense) * 100) : 0;
        return `
          <div>
            <div class="flex justify-between text-xs mb-1">
              <span class="text-stone-200 font-medium">${cat}</span>
              <span class="text-stone-300">${formatRupiah(val)} (${pct}%)</span>
            </div>
            <div class="w-full h-2 bg-white/10 rounded-full overflow-hidden">
              <div class="h-full bg-gradient-to-r from-rose-400 to-amber-300 rounded-full" style="width: ${pct}%"></div>
            </div>
          </div>
        `;
      }).join('');
    }

    // --- EXPORT CSV ---
    function exportCSV() {
      const headers = ['Tanggal', 'Deskripsi', 'Kategori', 'Tipe', 'Nominal', 'Sumber'];
      const rows = transactions.map(t => [
        t.date,
        `"${t.desc.replace(/"/g, '""')}"`,
        t.category,
        t.type,
        t.amount,
        t.source,
      ]);
      const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const brandSlug = (profile.brandName || 'Aarya_AI').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      a.download = `Laporan_Keuangan_${brandSlug}_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('File CSV laporan keuangan berhasil diunduh!', 'success');
    }

    // --- WHATSAPP CLIENT INBOX & GEMINI AI INTEGRATION ---
    function getActiveWaClient() {
      if (!selectedWaClientId && waClients.length > 0) selectedWaClientId = waClients[0].id;
      return waClients.find(c => c.id === selectedWaClientId) || null;
    }

    function setWaClientFilter(filter) {
      currentWaClientFilter = filter;
      document.querySelectorAll('.wa-filter-btn').forEach(btn => {
        if (btn.dataset.wafilter === filter) {
          btn.classList.add('glass-pill-active', 'text-white');
          btn.classList.remove('glass-pill', 'text-stone-300');
        } else {
          btn.classList.remove('glass-pill-active', 'text-white');
          btn.classList.add('glass-pill', 'text-stone-300');
        }
      });
      renderWaClientList();
    }

    function selectWaClient(clientId) {
      selectedWaClientId = clientId;
      const client = waClients.find(c => c.id === clientId);
      if (client) client.unread = 0;
      saveState();
      renderWaClientList();
      renderWaChat();
      const input = document.getElementById('wa-chat-input');
      if (input) input.focus();
    }

    function addDemoWaClientPrompt() {
      const names = ['Rina Kusuma', 'Dedi Pratama', 'Hendra Saputra', 'Maya Sari', 'Fajar Nugroho'];
      const name = names[Math.floor(Math.random() * names.length)];
      const rand = Math.floor(1000 + Math.random() * 9000);
      const colors = ['#10b981', '#0ea5e9', '#8b5cf6', '#f59e0b', '#f43f5e', '#14b8a6'];
      const nowTs = Date.now();
      const newClient = {
        id: nowTs,
        name,
        phone: `+62 812-${rand}-${Math.floor(1000 + Math.random() * 9000)}`,
        tag: 'Client Baru',
        color: colors[Math.floor(Math.random() * colors.length)],
        unread: 1,
        lastTime: getCurrentTime(),
        lastTs: nowTs,
        messages: [
          { id: nowTs, ts: nowTs, sender: 'user', text: `Halo, saya ${name}. Bisa bantu info layanan & catatan pembayaran?`, time: getCurrentTime() },
        ],
      };
      waClients.unshift(newClient);
      selectedWaClientId = newClient.id;
      saveState();
      renderWaClientList();
      renderWaChat();
      showWaIncomingPopup(newClient.name, newClient.phone, newClient.messages[0].text, newClient.id);
      renderWaNotifBell();
    }

    function getWaClientLastTimestamp(c) {
      if (!c) return 0;
      let latest = (typeof c.lastTs === 'number' && c.lastTs > 0) ? c.lastTs : 0;
      const msgs = Array.isArray(c.messages) ? c.messages : [];
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i];
        const ts = (typeof m?.ts === 'number' && m.ts > 0)
          ? m.ts
          : ((typeof m?.id === 'number' && m.id > 1e12) ? m.id : 0);
        if (ts > latest) latest = ts;
      }
      if (!latest && typeof c.id === 'number' && c.id > 1e12) latest = c.id;
      return latest;
    }

    function moveWaClientToTop(client, ts = Date.now()) {
      if (!client) return;
      client.lastTs = Math.max(client.lastTs || 0, ts || Date.now());
      const idx = waClients.findIndex(c => c.id === client.id);
      if (idx > 0) {
        waClients.splice(idx, 1);
        waClients.unshift(client);
      } else if (idx === -1) {
        waClients.unshift(client);
      }
    }

    function sortWaClientsByLatest(list) {
      return list.slice().sort((a, b) => getWaClientLastTimestamp(b) - getWaClientLastTimestamp(a));
    }

    function renderWaClientList() {
      const listEl = document.getElementById('wa-client-list');
      const subEl = document.getElementById('wa-inbox-subtitle');
      if (!listEl) return;

      const query = (document.getElementById('wa-client-search')?.value || '').toLowerCase().trim();
      const filtered = sortWaClientsByLatest(waClients.filter(c => {
        const matchFilter = currentWaClientFilter === 'all' || (currentWaClientFilter === 'unread' && (c.unread || 0) > 0);
        const matchQuery = !query || c.name.toLowerCase().includes(query) || c.phone.toLowerCase().includes(query) || (c.tag || '').toLowerCase().includes(query);
        return matchFilter && matchQuery;
      }));

      const unreadTotal = waClients.reduce((s, c) => s + (c.unread || 0), 0);
      if (subEl) subEl.textContent = `${waClients.length} client${unreadTotal > 0 ? ' • ' + unreadTotal + ' belum dibaca' : ''}`;
      const sidebarWaDot = document.getElementById('sidebar-wa-unread-dot');
      if (sidebarWaDot) sidebarWaDot.classList.toggle('hidden', unreadTotal === 0);

      if (filtered.length === 0) {
        listEl.innerHTML = `<p class="text-xs text-stone-400 text-center py-8">Tidak ada chat client yang sesuai.</p>`;
        return;
      }

      listEl.innerHTML = filtered.map(c => {
        const isSelected = c.id === selectedWaClientId;
        const lastMsg = (c.messages || [])[c.messages.length - 1];
        const preview = lastMsg ? lastMsg.text.replace(/\n/g, ' ') : 'Belum ada pesan';
        const initials = getProfileInitials(c.name, c.name);
        const color = c.color || '#10b981';
        return `
          <div onclick="selectWaClient(${c.id})" class="group relative w-full text-left p-2.5 rounded-2xl border transition flex items-center gap-2.5 cursor-pointer ${
            isSelected
              ? 'bg-emerald-500/15 border-emerald-400/45 shadow-md'
              : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08] hover:border-white/20'
          }">
            <div class="w-10 h-10 aspect-square rounded-full flex items-center justify-center font-bold text-xs text-stone-950 shrink-0 overflow-hidden p-0" style="background-color:${color};">
              ${c.avatarUrl ? `<img src="${escapeHtml(c.avatarUrl)}" alt="${escapeHtml(c.name)}" class="w-full h-full object-cover object-center block rounded-[inherit]" onerror="this.remove(); this.parentElement.textContent='${initials}';" />` : initials}
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between gap-1">
                <p class="text-xs font-semibold text-white truncate">${escapeHtml(c.name)}</p>
                <span class="text-[9px] text-stone-400 shrink-0">${escapeHtml(c.lastTime || lastMsg?.time || '')}</span>
              </div>
              <div class="flex items-center gap-1.5 min-w-0">
                <p class="text-[10px] text-stone-400 truncate">${escapeHtml(c.phone)}</p>
                ${c.aiPaused ? `<span class="px-1.5 py-[1px] rounded-full bg-amber-500/20 border border-amber-400/35 text-[8px] font-semibold text-amber-300 shrink-0">Takeover</span>` : ''}
              </div>
              <div class="flex items-center justify-between gap-1 mt-0.5">
                <p class="text-[10px] text-stone-300 truncate">${escapeHtml(preview)}</p>
                <div class="flex items-center gap-1 shrink-0">
                  ${(c.unread || 0) > 0 ? `<span class="px-1.5 py-0.5 rounded-full bg-emerald-500 text-stone-950 font-bold text-[9px]">${c.unread}</span>` : ''}
                  <button type="button" onclick="event.stopPropagation(); deleteWaClient(${c.id});" title="Hapus chat client" class="w-6 h-6 rounded-full flex items-center justify-center text-stone-400 hover:text-rose-300 hover:bg-rose-500/20 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 transition">
                    <i data-lucide="trash-2" class="w-3 h-3"></i>
                  </button>
                </div>
              </div>
            </div>
          </div>
        `;
      }).join('');
      safeRefreshIcons();
    }

    function renderWaChat() {
      const container = document.getElementById('wa-chat-messages');
      if (!container) return;

      const client = getActiveWaClient();
      const avatarEl = document.getElementById('wa-active-client-avatar');
      const nameEl = document.getElementById('wa-active-client-name');
      const phoneEl = document.getElementById('wa-active-client-phone');
      const tagEl = document.getElementById('wa-active-client-tag');

      if (!client) {
        container.innerHTML = `<div class="h-full flex items-center justify-center text-xs text-stone-400">Pilih client di kolom kiri untuk melihat percakapan.</div>`;
        return;
      }

      if (avatarEl) {
        avatarEl.style.background = client.color || '#10b981';
        avatarEl.style.padding = '0';
        const initials = getProfileInitials(client.name, client.name);
        avatarEl.innerHTML = client.avatarUrl
          ? `<img src="${escapeHtml(client.avatarUrl)}" alt="${escapeHtml(client.name)}" class="w-full h-full object-cover object-center block rounded-[inherit]" onerror="this.remove(); this.parentElement.textContent='${initials}';" />`
          : initials;
      }
      if (nameEl) nameEl.textContent = client.name;
      if (phoneEl) phoneEl.textContent = `${client.phone} • ${client.aiPaused ? 'Mode Takeover Admin (AI Dijeda)' : 'Chat WhatsApp Masuk'}`;
      if (tagEl) tagEl.textContent = client.tag || 'Client';

      const takeoverBtn = document.getElementById('wa-takeover-btn');
      if (takeoverBtn) {
        if (client.aiPaused) {
          takeoverBtn.className = 'px-2.5 py-1.5 rounded-full bg-amber-500/25 border border-amber-400/45 text-[11px] font-semibold text-amber-200 hover:brightness-110 transition inline-flex items-center gap-1.5';
          takeoverBtn.innerHTML = '<i data-lucide="user-check" class="w-3.5 h-3.5"></i> <span>Takeover Admin</span>';
          takeoverBtn.title = 'AI sedang dijeda untuk client ini. Klik untuk aktifkan AI lagi.';
        } else {
          takeoverBtn.className = 'px-2.5 py-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-[11px] font-semibold text-emerald-200 hover:brightness-110 transition inline-flex items-center gap-1.5';
          takeoverBtn.innerHTML = '<i data-lucide="bot" class="w-3.5 h-3.5"></i> <span>AI Aktif</span>';
          takeoverBtn.title = 'Klik untuk jeda AI dan ambil alih chat sebagai Admin manusia.';
        }
      }
      const chatInputEl = document.getElementById('wa-chat-input');
      if (chatInputEl) {
        chatInputEl.placeholder = client.jid
          ? `Balas manual ke WhatsApp ${client.name} (teks, foto, atau voice note)...`
          : 'Tulis pesan simulasi untuk menguji respon AI...';
      }

      const msgs = client.messages || [];
      container.innerHTML = msgs.map(m => {
        const isClient = m.sender === 'user';
        return `
          <div class="flex ${isClient ? 'justify-start' : 'justify-end'}">
            <div class="w-fit max-w-[78%] rounded-2xl px-3.5 py-2 text-xs sm:text-sm leading-snug shadow-md ${
              isClient
                ? 'bg-white/10 text-stone-100 rounded-bl-sm border border-white/10'
                : 'bg-emerald-600/80 text-white rounded-br-sm border border-emerald-400/30'
            }">
              <p class="text-[9px] font-semibold uppercase tracking-wider mb-0.5 ${isClient ? 'text-stone-300' : 'text-emerald-100/90 text-right'}">${isClient ? escapeHtml(client.name) : escapeHtml(m.agentName || (getWaAdminAgent()?.name) || 'Agent Admin AI')}</p>
              ${m.attachment && m.attachment.type === 'image' ? `<div class="mb-1.5"><img src="${m.attachment.dataUrl}" alt="${escapeHtml(m.attachment.name || 'Gambar WA')}" class="max-h-56 max-w-full rounded-xl border border-white/10 object-cover cursor-pointer" onclick="window.open('${m.attachment.dataUrl}','_blank')" /></div>` : ''}
              ${m.attachment && m.attachment.type === 'audio' ? `<div class="mb-1.5 flex flex-col gap-1"><span class="text-[10px] text-sky-200 flex items-center gap-1"><i data-lucide="audio-lines" class="w-3 h-3"></i> Voice Note${m.attachment.name ? ' • ' + escapeHtml(m.attachment.name) : ''}</span><audio controls src="${m.attachment.dataUrl}" class="h-8 max-w-[260px] w-full"></audio></div>` : ''}
              ${m.text ? `<div class="whitespace-pre-line break-words">${linkifyEscapedText(escapeHtml(m.text))}</div>` : ''}
              <div class="flex items-center justify-between gap-3 mt-1 text-[10px] leading-none ${isClient ? 'text-stone-400' : 'text-emerald-100/80'}">${!isClient ? (m.sender === 'admin' ? '<span class="text-[9px] text-amber-200/85 italic">👤 Dibalas Manual oleh Admin</span>' : '<span class="text-[9px] text-emerald-100/70 italic">✨ Dijawab oleh Asisten AI</span>') : '<span></span>'}<span class="flex items-center gap-1 shrink-0">${escapeHtml(m.time)}${!isClient ? ' <span class="text-sky-300 font-bold">✓✓</span>' : ''}</span></div>
            </div>
          </div>
        `;
      }).join('');
      scrollChatToBottom();
    }

    function scrollChatToBottom() {
      const el = document.getElementById('wa-chat-messages');
      if (el) el.scrollTop = el.scrollHeight;
    }

    function sendQuickWA(text) {
      document.getElementById('wa-chat-input').value = text;
      handleWaSubmit(new Event('submit'));
    }

    function deleteWaClient(clientId) {
      const target = waClients.find(c => c.id === clientId);
      if (!target) return;
      if (!confirm(`Hapus chat "${target.name}" dari daftar?`)) return;
      waClients = waClients.filter(c => c.id !== clientId);
      if (selectedWaClientId === clientId) {
        selectedWaClientId = waClients[0]?.id || null;
      }
      saveState();
      renderWaClientList();
      renderWaChat();
      if (typeof renderWaNotifications === 'function') renderWaNotifications();
      showToast(`Chat "${target.name}" dihapus.`, 'info');
    }

    function clearWaChat() {
      const client = getActiveWaClient();
      if (!client) return;
      client.messages = [];
      client.unread = 0;
      saveState();
      renderWaClientList();
      renderWaChat();
      showToast(`Riwayat chat "${client.name}" dibersihkan.`, 'info');
    }

    // --- WA MULTIMODAL ATTACHMENTS (IMAGE & VOICE NOTE) ---
    function showWaAttachmentPreview() {
      const wrap = document.getElementById('wa-attachment-preview');
      const content = document.getElementById('wa-attachment-content');
      if (!wrap || !content) return;
      if (!pendingWaAttachment) {
        wrap.classList.add('hidden');
        content.innerHTML = '';
        return;
      }
      wrap.classList.remove('hidden');
      if (pendingWaAttachment.type === 'image') {
        content.innerHTML = `
          <img src="${pendingWaAttachment.dataUrl}" alt="Preview" class="w-12 h-12 rounded-xl object-cover border border-white/15 shrink-0" />
          <div class="min-w-0">
            <p class="text-xs font-medium text-white truncate">${escapeHtml(pendingWaAttachment.name || 'Gambar terlampir')}</p>
            <p class="text-[10px] text-emerald-300">Siap dibaca AI (struk, invoice, foto)</p>
          </div>
        `;
      } else {
        content.innerHTML = `
          <audio controls src="${pendingWaAttachment.dataUrl}" class="h-8 max-w-[240px] shrink-0"></audio>
          <div class="min-w-0">
            <p class="text-xs font-medium text-white truncate">${escapeHtml(pendingWaAttachment.name || 'Voice Note')}</p>
            <p class="text-[10px] text-sky-300">Siap ditranskripsi & dibaca AI</p>
          </div>
        `;
      }
      safeRefreshIcons();
    }

    function clearWaAttachment() {
      pendingWaAttachment = null;
      const imgIn = document.getElementById('wa-image-input');
      const audIn = document.getElementById('wa-audio-input');
      if (imgIn) imgIn.value = '';
      if (audIn) audIn.value = '';
      showWaAttachmentPreview();
    }

    function handleWaImageSelect(e) {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        showToast('Pilih file gambar yang valid (JPG/PNG/WebP).', 'error');
        return;
      }
      if (file.size > 4 * 1024 * 1024) {
        showToast('Ukuran gambar maksimal 4MB.', 'error');
        return;
      }
      const reader = new FileReader();
      reader.onload = function(evt) {
        const dataUrl = String(evt.target.result || '');
        const base64 = dataUrl.split(',')[1] || '';
        pendingWaAttachment = {
          type: 'image',
          mimeType: file.type || 'image/jpeg',
          dataUrl,
          base64,
          name: file.name,
        };
        showWaAttachmentPreview();
      };
      reader.readAsDataURL(file);
    }

    function handleWaAudioSelect(e) {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith('audio/')) {
        showToast('Pilih file audio / voice note yang valid.', 'error');
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        showToast('Ukuran file audio maksimal 5MB.', 'error');
        return;
      }
      const reader = new FileReader();
      reader.onload = function(evt) {
        const dataUrl = String(evt.target.result || '');
        const base64 = dataUrl.split(',')[1] || '';
        pendingWaAttachment = {
          type: 'audio',
          mimeType: file.type || 'audio/mpeg',
          dataUrl,
          base64,
          name: file.name,
        };
        showWaAttachmentPreview();
      };
      reader.readAsDataURL(file);
    }

    async function toggleWaVoiceRecording() {
      const btn = document.getElementById('wa-mic-btn');
      if (waMediaRecorder && waMediaRecorder.state === 'recording') {
        waMediaRecorder.stop();
        return;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showToast('Browser tidak mendukung rekam mikrofon langsung. Gunakan tombol upload audio.', 'error');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/ogg';
        waMediaRecorder = new MediaRecorder(stream, { mimeType });
        waAudioChunks = [];
        waRecordSeconds = 0;

        waMediaRecorder.ondataavailable = (evt) => {
          if (evt.data && evt.data.size > 0) waAudioChunks.push(evt.data);
        };
        waMediaRecorder.onstop = () => {
          clearInterval(waRecordTimer);
          stream.getTracks().forEach(t => t.stop());
          if (btn) {
            btn.className = 'w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 border border-white/10 text-stone-200 hover:text-rose-300 flex items-center justify-center transition shrink-0';
            btn.innerHTML = '<i data-lucide="mic" class="w-4 h-4"></i>';
            safeRefreshIcons();
          }
          const blob = new Blob(waAudioChunks, { type: mimeType });
          const reader = new FileReader();
          reader.onload = (evt) => {
            const dataUrl = String(evt.target.result || '');
            const base64 = dataUrl.split(',')[1] || '';
            pendingWaAttachment = {
              type: 'audio',
              mimeType,
              dataUrl,
              base64,
              name: `VN_${waRecordSeconds}s.${mimeType.includes('ogg') ? 'ogg' : 'webm'}`,
            };
            showWaAttachmentPreview();
          };
          reader.readAsDataURL(blob);
        };

        waMediaRecorder.start();
        if (btn) {
          btn.className = 'w-9 h-9 rounded-full bg-rose-500 text-white animate-pulse flex items-center justify-center transition shrink-0 shadow-lg';
          btn.innerHTML = '<i data-lucide="square" class="w-3.5 h-3.5 fill-current"></i>';
          safeRefreshIcons();
        }
        waRecordTimer = setInterval(() => {
          waRecordSeconds++;
          if (waRecordSeconds >= 60 && waMediaRecorder && waMediaRecorder.state === 'recording') {
            waMediaRecorder.stop();
          }
        }, 1000);
        showToast('Merekam Voice Note... klik ikon stop untuk selesai.', 'info');
      } catch (err) {
        showToast('Izin mikrofon ditolak atau tidak tersedia.', 'error');
      }
    }

    async function handleWaSubmit(e) {
      e.preventDefault();
      const input = document.getElementById('wa-chat-input');
      const text = input.value.trim();
      const attachment = pendingWaAttachment;
      const client = getActiveWaClient();
      if ((!text && !attachment) || !client) return;

      input.value = '';
      clearWaAttachment();
      // Real WhatsApp client (has JID): send directly to client's WhatsApp as manual Admin reply
      if (client.jid) {
        const nowTime = getCurrentTime();
        const msgTs = Date.now();
        const storedAttachment = attachment
          ? { type: attachment.type, mimeType: attachment.mimeType, dataUrl: attachment.dataUrl, name: attachment.name }
          : null;
        client.messages.push({
          id: msgTs,
          ts: msgTs,
          sender: 'admin',
          agentName: `${profile.ownerName || 'Admin'} (Manual)`,
          text,
          attachment: storedAttachment,
          time: nowTime,
        });
        client.lastTime = nowTime;
        moveWaClientToTop(client, msgTs);
        saveState();
        renderWaClientList();
        renderWaChat();

        try {
          const res = await fetch(`${getWaBridgeBaseUrl()}/api/wa/send`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jid: client.jid,
              text: text || '',
              imageBase64: attachment?.type === 'image' ? (attachment.base64 || '') : '',
              imageMimeType: attachment?.mimeType || 'image/jpeg',
              audioBase64: attachment?.type === 'audio' ? (attachment.base64 || '') : '',
              audioMimeType: attachment?.mimeType || 'audio/ogg',
              isManual: true,
            }),
          });
          const d = await res.json().catch(() => ({}));
          if (!res.ok || !d.ok) throw new Error(d.error || 'Gagal kirim WA');
          showToast(`Balasan manual terkirim ke ${client.name}!`, 'success');
        } catch (err) {
          showToast(`Gagal kirim ke WA: ${err.message}`, 'error');
        }
        return;
      }

      if (!Array.isArray(client.messages)) client.messages = [];
      const nowTime = getCurrentTime();
      const storedAttachment = attachment
        ? { type: attachment.type, mimeType: attachment.mimeType, dataUrl: attachment.dataUrl, name: attachment.name }
        : null;

      const msgTs = Date.now();
      client.messages.push({
        id: msgTs,
        ts: msgTs,
        sender: 'user',
        text,
        attachment: storedAttachment,
        time: nowTime,
      });
      client.lastTime = nowTime;
      moveWaClientToTop(client, msgTs);
      const summaryLabel = text || (attachment?.type === 'image' ? '📷 [Gambar]' : '🎤 [Voice Note]');
      waMessages.push({ id: Date.now(), sender: 'user', text: `[${client.name}] ${summaryLabel}`, time: nowTime });
      saveState();
      renderWaClientList();
      renderWaChat();

      // Show typing indicator
      const container = document.getElementById('wa-chat-messages');
      const typingId = 'typing-' + Date.now();
      container.insertAdjacentHTML('beforeend', `
        <div id="${typingId}" class="flex justify-end">
          <div class="bg-emerald-600/30 border border-emerald-400/20 rounded-2xl rounded-br-sm px-4 py-3 flex items-center gap-1.5">
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-300 typing-dot"></span>
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-300 typing-dot"></span>
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-300 typing-dot"></span>
          </div>
        </div>
      `);
      scrollChatToBottom();

      let replyText = '';
      const autoCatatEl = document.getElementById('toggle-autocatat');
      const autoCatat = autoCatatEl ? autoCatatEl.checked : true;

      const assignedAgent = resolveWaAgentForMessage(text);
      const replyAgentName = assignedAgent ? assignedAgent.name : ((getWaAdminAgent()?.name) || profile.brandName || 'Admin AI');

      if (settings.waAutoReplyAgent !== false) {
        if (hasAnyAiApiKey()) {
          replyText = await callGeminiAccountingAI(text, autoCatat, assignedAgent, attachment);
        } else {
          await new Promise(r => setTimeout(r, 550));
          if (attachment && attachment.type === 'image') {
            replyText = `📷 Gambar **"${attachment.name}"** sudah diterima oleh **${replyAgentName}**.\n\nAktifkan **Gemini API Key** di tab **AI & API** agar saya dapat membaca isi struk, invoice, nominal, dan mencatat transaksi secara otomatis dari foto!`;
          } else if (attachment && attachment.type === 'audio') {
            replyText = `🎤 Voice Note **"${attachment.name}"** sudah diterima oleh **${replyAgentName}**.\n\nAktifkan **Gemini API Key** di tab **AI & API** agar saya dapat mentranskripsi dan memahami isi pesan suara client secara otomatis!`;
          } else {
            replyText = localAccountingParser(text, autoCatat, assignedAgent, client);
          }
        }
      }

      const typingEl = document.getElementById(typingId);
      if (typingEl) typingEl.remove();

      if (settings.waAutoReplyAgent !== false && replyText) {
        const replyTime = getCurrentTime();
        const replyTs = Date.now();
        client.messages.push({ id: replyTs + 1, ts: replyTs, sender: 'ai', agentName: replyAgentName, text: replyText, time: replyTime });
        client.lastTime = replyTime;
        moveWaClientToTop(client, replyTs);
        waMessages.push({ id: Date.now() + 1, sender: 'ai', text: `[${replyAgentName}] ${replyText}`, time: replyTime });
        saveState(false, true);
        await streamBubbleTypewriter(container, replyAgentName, replyText, replyTime, 'wa');
      } else {
        saveState(false, true);
      }
      renderAll();
    }

    // --- REAL GEMINI API CALL ---
    async function callGeminiAccountingAI(userMessage, autoCatat, assignedAgent = null, attachment = null, targetClient = null) {
      const { income, expense, profit, margin } = getFinancialSummary();
      const contextSummary = `Data Keuangan Internal (HANYA untuk pertanyaan owner/keuangan):
- Pemasukan: ${formatRupiah(income)}
- Pengeluaran: ${formatRupiah(expense)}
- Laba Bersih: ${formatRupiah(profit)}
- Margin Laba: ${margin}%`;

      const resolvedAgent = assignedAgent || resolveWaAgentForMessage(userMessage);
      // Always pull the latest agent object from customAgents so fresh knowledge is guaranteed
      const adminAgent = resolvedAgent
        ? (customAgents.find(a => String(a.id) === String(resolvedAgent.id)) || resolvedAgent)
        : null;
      const kbAndCalendarCtx = getAgentKnowledgeText(adminAgent);
      const adminIdentity = adminAgent
        ? `MODE LAWAN BICARA: EKSTERNAL — CLIENT / PELANGGAN WHATSAPP (BUKAN OWNER!)
Kamu sedang melayani PELANGGAN/CLIENT melalui WhatsApp resmi "${profile.brandName}".
- Nama kamu: "${adminAgent.name}"
- Jabatan / Kategori: ${adminAgent.role || adminAgent.category || 'Admin WhatsApp'}
ATURAN PELAYANAN CLIENT:
1. Bersikap ramah, sopan, membantu, dan jawab LENGKAP & AKURAT berdasarkan KNOWLEDGE BASE AGENT terbaru di bawah.
2. JANGAN pernah menyebut dirimu "Aarya" atau nama lain selain "${adminAgent.name}"!
3. JANGAN membeberkan data keuangan internal (omzet/pengeluaran/laba) ke client!
4. Untuk pertanyaan jadwal/booking/tanggal/jam: WAJIB langsung periksa bagian JADWAL KALENDER di bawah. Jika slot waktu yang diminta client TIDAK bertabrakan dengan agenda yang tercatat, langsung katakan slot TERSEDIA dan bantu proses booking sesuai SOP. Jika bertabrakan, sebutkan jam yang bentrok dan tawarkan jam alternatif. JANGAN menjawab "sebentar saya cekkan dulu"!
5. Jawab selalu utuh (jangan terpotong seperti hanya "Halo Kak").
${getAgentProfileContext(adminAgent, false)}`
        : settings.persona;
      const activeClient = targetClient || getActiveWaClient();
      const kbCutoff = Number(adminAgent?.kbUpdatedAt || 0);
      const filteredWaMsgs = activeClient && Array.isArray(activeClient.messages)
        ? activeClient.messages.filter(m => {
            if (!kbCutoff) return true;
            const msgTs = Number(m.ts || (Number(m.id) > 1000000000000 ? m.id : 0));
            // Drop stale AI replies generated from older knowledge so the agent never repeats old data
            if (m.sender === 'ai' && msgTs < kbCutoff) return false;
            return true;
          })
        : [];
      const nowMs = Date.now();
      const hasRecentAiReply = filteredWaMsgs.some(m => {
        if (m.sender !== 'ai') return false;
        const msgTs = Number(m.ts || (Number(m.id) > 1000000000000 ? m.id : 0));
        return msgTs > 0 && (nowMs - msgTs) < (30 * 60 * 1000);
      });
      const greetingRule = hasRecentAiReply
        ? `- NAMA CLIENT: "${activeClient ? activeClient.name : 'Kak'}". Karena percakapan baru saja berlangsung (lanjutan), DILARANG memulai jawaban dengan "Halo", "Hai", "Selamat pagi/siang/sore/malam", atau "Halo Kak ...". Langsung masuk ke inti jawaban secara natural (jangan menyebut nama client lain).`
        : `- NAMA CLIENT YANG SEDANG CHAT SEKARANG: "${activeClient ? activeClient.name : 'Kak'}". Sapa dengan nama tersebut (JANGAN pernah menyebut nama client lain yang ada di jadwal/catatan/riwayat)!`;
      const waHistoryLines = filteredWaMsgs
        .slice(-16)
        .map(m => `${m.sender === 'user' ? activeClient.name : (m.agentName || (adminAgent ? adminAgent.name : 'Admin AI'))}: ${m.text || (m.attachment ? '[' + m.attachment.type + ']' : '')}`)
        .join('\n');
      const waHistoryCtx = waHistoryLines
        ? `\n\nClient Saat Ini: ${activeClient.name} (${activeClient.phone})\nINSTRUKSI MEMORI: Ingat konteks percakapan client ini. NAMUN jika ada harga, paket, SOP, promo, atau aturan di riwayat chat lama yang berbeda dengan KNOWLEDGE BASE AGENT terbaru di atas, WAJIB ABAIKAN info lama di riwayat chat dan gunakan 100% data dari KNOWLEDGE BASE AGENT terbaru!\nRiwayat Obrolan Client:\n${waHistoryLines}`
        : '';
      const kasirCatalogCtx = (Array.isArray(kasirCatalog) && kasirCatalog.length > 0)
        ? `\n\nKATALOG PRODUK/PAKET KASIRKU (gunakan nama & harga ini untuk field items saat closing):\n${kasirCatalog.map(p => `- ${p.name}${p.category ? ` [${p.category}]` : ''}: Rp ${Number(p.price || 0).toLocaleString('id-ID')}`).join('\n')}`
        : '';
      const companyCtx = adminAgent
        ? `\n\nIdentitas Agent & Bisnis:\n- Nama Agent Kamu (WAJIB dipakai): ${adminAgent.name}${profile.brandName && profile.brandName !== 'Whoof Agent' ? `\n- Nama Brand / Usaha: ${profile.brandName}` : ''}`
        : `\n\nIdentitas Perusahaan:\n- Nama Brand / Perusahaan: ${profile.brandName}\n- Nama Owner: ${profile.ownerName}\n${contextSummary}`;
      const systemPrompt = `${adminIdentity}

${kbAndCalendarCtx}${kasirCatalogCtx}${companyCtx}${waHistoryCtx}

ATURAN PENTING FORMAT OUTPUT:
1) Jika client SUDAH mengisi format booking / deal closing jadwal atau paket (ada nama, tanggal & jam sesi, dan/atau paket/layanan yang dipilih), balas HANYA JSON valid (tanpa markdown backticks):
{"action":"ADD_CALENDAR_BOOKING","title":"Booking: Nama Paket - Nama Client","date":"YYYY-MM-DD","start":"10:00","end":"11:00","notes":"Nama: ...\nNo WA: ...\nPaket: ...\nAdditional: ...\nJumlah Orang: ...\nCatatan: ...","amount":250000,"paidAmount":0,"status":"Belum Lunas","items":[{"name":"Nama Paket","price":250000,"qty":1}],"reply":"Pesan konfirmasi ramah dalam bahasa Indonesia bahwa jadwal & format booking sudah dicatat ke kalender dan kasir"}
(WAJIB isi "items" sesuai paket/add-on yang dipilih client dari Katalog Kasirku atau Knowledge Base beserta harga & qty! Isi "paidAmount" > 0 dan "status":"DP" atau "Lunas" hanya jika client benar-benar sudah konfirmasi transfer/bayar. Gunakan baris baru \n di antara setiap field pada notes, JANGAN digabung dengan koma dalam 1 baris!)

2) Jika user meminta mencatat transaksi keuangan baru (pemasukan/pengeluaran) dan Auto-Catat=${autoCatat}, balas HANYA JSON valid (tanpa markdown backticks):
{"action":"ADD_TRANSACTION","type":"pemasukan atau pengeluaran","category":"Penjualan/Operasional/Gaji/Pajak/Bahan Baku/Lainnya","amount":100000,"desc":"Deskripsi singkat","reply":"Pesan balasan ramah dalam bahasa Indonesia untuk user"}

3) Untuk SEMUA pesan lainnya (pertanyaan produk/layanan, harga, cek jadwal kosong, sapaan, dll), balas HANYA JSON valid:
{"action":"REPLY","reply":"Jawaban ramah, langsung tepat sasaran (on-point) sesuai pertanyaan user dan Knowledge Base & Kalender, dalam bahasa Indonesia"}

ATURAN FINAL WAJIB:
- NAMA KAMU ADALAH "${adminAgent ? adminAgent.name : (profile.brandName || 'Admin')}". Jangan pernah memperkenalkan diri dengan nama lain (seperti "Whoof Agent" atau "Aarya").
${greetingRule}
- FOKUS JAWABAN: Jawab LANGSUNG inti pertanyaan terbaru client secara akurat, ringkas, efisien, dan on-point berdasarkan KNOWLEDGE BASE AGENT & JADWAL KALENDER REAL-TIME di atas. Jangan menjawab melebar, jangan mengulang sapaan, dan jangan menyalin seluruh isi KB jika tidak ditanyakan.
- JIKA CLIENT MENGIRIM BEBERAPA BUBBLE CHAT SEKALIGUS (ATAU PERTANYAAN IDENTIK/BERULANG): gabungkan konteksnya dan balas HANYA 1 kali secara efisien ke inti pertanyaan yang paling relevan — jangan mengulang jawaban yang sama.
- Jika client menanyakan "jadwal kosong", "besok", "hari ini", atau tanggal/jam tertentu: WAJIB langsung sebutkan hasil dari bagian JADWAL KALENDER REAL-TIME di atas (daftar jam yang terisi, atau nyatakan tanggal tersebut masih KOSONG/TERSEDIA).
- DILARANG keras menjawab "sebentar saya cekkan dulu" atau "saya cek dulu slotnya di kalender" meskipun ada kalimat contoh seperti itu di Knowledge Base lama!`;

      try {
        let aiRes;
        if (attachment && attachment.base64 && settings.apiKey && settings.apiKey.trim().length > 10) {
          const model = (assignedAgent?.apiProvider === 'gemini' && assignedAgent?.apiModel)
            ? assignedAgent.apiModel
            : getEffectiveGeminiModel();
          const mediaInstruction = attachment.type === 'image'
            ? 'Analisis gambar terlampir (baca struk, invoice, nominal, tanggal, vendor, atau isi foto).'
            : 'Transkripsikan dan pahami isi voice note / pesan suara terlampir.';
          const parts = [
            { text: `${systemPrompt}\n\n${mediaInstruction}\nPesan WA Teks: "${userMessage || '(tanpa teks tambahan)'}"` },
            { inlineData: { mimeType: attachment.mimeType, data: attachment.base64 } },
          ];
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(settings.apiKey)}`;
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts }],
              generationConfig: { temperature: Number(settings.temperature ?? 0.4), maxOutputTokens: Number(settings.maxTokens || 2048) },
            }),
          });
          if (!res.ok) {
          let errMsg = `HTTP ${res.status}`;
          try {
            const errJson = await res.json();
            if (errJson?.error?.message) errMsg = `HTTP ${res.status}: ${errJson.error.message}`;
          } catch {}
          throw new Error(errMsg);
        }
          const data = await res.json();
          aiRes = { text: data?.candidates?.[0]?.content?.parts?.[0]?.text || '', provider: `Gemini (${model})` };
        } else {
          aiRes = await callAiWithFallback(`${systemPrompt}\n\nPesan WA User: "${userMessage}"`, adminAgent);
        }
        const raw = aiRes.text || '';
        const parsed = extractAiActionPayload(raw);

        if (parsed && typeof parsed === 'object') {
          if (parsed.action === 'ADD_CALENDAR_BOOKING') {
            const validDate = /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.date || '').trim())
              ? String(parsed.date).trim()
              : new Date().toISOString().slice(0, 10);
            const validStart = /^\d{2}:\d{2}$/.test(String(parsed.start || '').trim())
              ? String(parsed.start).trim()
              : '10:00';
            let validEnd = /^\d{2}:\d{2}$/.test(String(parsed.end || '').trim())
              ? String(parsed.end).trim()
              : '';
            if (!validEnd) {
              const [sh, sm] = validStart.split(':').map(Number);
              validEnd = `${String((sh + 1) % 24).padStart(2, '0')}:${String(sm || 0).padStart(2, '0')}`;
            }
            const bookingTitle = String(parsed.title || `Booking - ${activeClient ? activeClient.name : 'Client'}`).trim();
            const bookingNotes = formatBookingNotesMultiline(parsed.notes || userMessage || '');
            if (!Array.isArray(calendarEvents)) calendarEvents = [];
            const isDup = calendarEvents.some(ev => ev.date === validDate && ev.start === validStart && ev.title === bookingTitle);
            if (!isDup) {
              const newBookingEv = {
                id: Date.now(),
                title: bookingTitle,
                date: validDate,
                start: validStart,
                end: validEnd,
                color: '#10b981',
                notes: bookingNotes,
              };
              calendarEvents.push(newBookingEv);
              if (typeof saveCalendarState === 'function') saveCalendarState();
              if (typeof pushEventToGoogleCalendar === 'function') pushEventToGoogleCalendar(newBookingEv);
              if (typeof renderCalendar === 'function') renderCalendar();
              if (typeof renderProfileMiniCalendar === 'function') renderProfileMiniCalendar();

              // Auto-create Kasirku receipt from closing booking & package nominal
              const kasirRes = createKasirReceiptFromClosing(parsed, bookingTitle, validDate, bookingNotes, activeClient, autoCatat);
              if (kasirRes) {
                showToast(`📅 Booking & Nota Kasirku ${kasirRes.invoiceNo} (${formatRupiah(kasirRes.total)} • ${kasirRes.status}) otomatis dibuat!`, 'success');
              } else {
                showToast(`📅 Booking "${bookingTitle}" otomatis dicatat ke Kalender (${validDate} ${validStart}–${validEnd})!`, 'success');
              }
              if (activeClient?.jid && settings.waAutoSaveContacts !== false) {
                const nameMatch = String(bookingNotes || '').match(/Nama(?:\s+Lengkap)?\s*:\s*([^\n]+)/i);
                const realName = (nameMatch && nameMatch[1] ? nameMatch[1].trim() : '') || activeClient.name;
                if (realName && !/^\+?\d+$/.test(realName)) {
                  saveWaClientContactToPhone(activeClient.jid, activeClient.phone, realName, true);
                }
              }
            }
          } else if (parsed.action === 'ADD_TRANSACTION' && autoCatat && parsed.amount > 0) {
            transactions.push({
              id: Date.now(),
              date: new Date().toISOString().slice(0, 10),
              desc: parsed.desc || userMessage,
              category: parsed.category || 'Lainnya',
              type: parsed.type === 'pemasukan' ? 'pemasukan' : 'pengeluaran',
              amount: Number(parsed.amount),
              source: 'WA Bot AI',
            });
            showToast(`${aiRes.provider} mencatat ${parsed.type} ${formatRupiah(parsed.amount)}!`, 'success');
          }
          const finalReply = (parsed.reply && String(parsed.reply).trim()) || stripRawActionJson(raw);
          return stripRepeatedGreeting(finalReply, hasRecentAiReply);
        }
        return stripRepeatedGreeting(stripRawActionJson(raw) || 'Maaf, saya belum bisa memproses pesan tersebut.', hasRecentAiReply);
      } catch (err) {
        console.error(err);
        return stripRepeatedGreeting(localAccountingParser(userMessage, autoCatat, adminAgent, activeClient), hasRecentAiReply);
      }
    }

    function stripRepeatedGreeting(text, shouldStrip) {
      let s = String(text || '').trim();
      if (!shouldStrip || !s) return s;
      // Strip repeated opening greetings like "Halo Kak Zona 😊 ", "Hai Kak! ", "Selamat pagi Kak, "
      const greetingRe = /^(?:(?:halo|hallo|hai|hi|selamat\s+(?:pagi|siang|sore|malam))(?:\s+(?:kak|kakak|mas|mbak|bapak|ibu|pak|bu|bro|sis|gan)(?:\s+[^\n,!?.😊🙏✨👍🏻😄😁]+){0,3})?(?:\s*[😊🙏✨👍🏻😄😁👋!.,:-]*)\s*)/i;
      const stripped = s.replace(greetingRe, '').trim();
      if (stripped.length >= 10) {
        return stripped.charAt(0).toUpperCase() + stripped.slice(1);
      }
      return s;
    }

    function extractAiActionPayload(raw) {
      const cleaned = String(raw || '').replace(/```json|```/gi, '').trim();
      if (!cleaned) return null;
      const tryParse = (str) => {
        try { return JSON.parse(str); } catch { return null; }
      };
      let obj = tryParse(cleaned);
      if (obj) return obj;

      const firstBrace = cleaned.indexOf('{');
      const lastBrace = cleaned.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        const slice = cleaned.slice(firstBrace, lastBrace + 1);
        obj = tryParse(slice);
        if (obj) return obj;
        // Try escaping raw newlines inside JSON strings
        const normalized = slice.replace(/\r?\n/g, '\\n');
        obj = tryParse(normalized);
        if (obj) return obj;
      }

      // Handle truncated JSON like {"action":"REPLY","reply":"Bisa kak...
      const replyMatch = cleaned.match(/"reply"\s*:\s*"([\s\S]*?)(?:"\s*(?:,|\})|$)/);
      if (replyMatch && replyMatch[1]) {
        const extracted = replyMatch[1]
          .replace(/\\n/g, '\n')
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, '\\')
          .trim();
        if (extracted) return { action: 'REPLY', reply: extracted };
      }
      return null;
    }

    function stripRawActionJson(raw) {
      let s = String(raw || '').replace(/```json|```/gi, '').trim();
      if (s.startsWith('{') && /"action"\s*:/.test(s)) {
        const m = s.match(/"reply"\s*:\s*"([\s\S]*?)(?:"\s*(?:,|\})|$)/);
        if (m && m[1]) {
          return m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
        }
        return 'Maaf Kak, pesan sedang diproses. Bisa diulangi pertanyaannya sebentar?';
      }
      return s;
    }

    function formatBookingNotesMultiline(raw) {
      let s = String(raw || '').replace(/\r\n/g, '\n').trim();
      if (!s) return '';
      // If AI/user gave comma-separated "Key: Value, Key2: Value2", stack each field on its own line
      s = s.replace(/,\s*(?=(?:Nama|Nama Lengkap|No\.?\s*WA|Nomor\s*WhatsApp|WA|HP|Paket|Paket yang Dipilih|Tambahan|Additional|Tanggal|Tanggal\s*&\s*Jam|Jam|Durasi|Jumlah Orang|Catatan|Catatan Khusus|Background|BG|Total|DP|Harga)\s*:)/gi, '\n');
      // Clean leading bullet/asterisk markdown if any
      s = s.replace(/^[ \t]*[*•-][ \t]+/gm, '');
      return s.trim();
    }

    // --- SMART LOCAL ACCOUNTING & KB PARSER (FALLBACK) ---
    function localAccountingParser(text, autoCatat, assignedAgent = null, targetClient = null, isLiveWaClient = false) {
      const lower = String(text || '').toLowerCase();
      const { income, expense, profit, margin } = getFinancialSummary();

      if (!isLiveWaClient) {
        // Detect transaction recording intent (owner/internal test mode only)
        const isExpense = /(pengeluaran|beli|bayar|biaya|keluar|belanja)/.test(lower);
        const isIncome = /(pemasukan|terima|jual|penjualan|proyek|masuk|omzet|bayaran)/.test(lower);

      // Extract amount (supports 450.000, 450rb, 7.5jt, 7,5 juta, 250000)
      const amountMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*(jt|juta|rb|ribu|k)?/i);
      if ((isExpense || isIncome) && amountMatch) {
        let numStr = amountMatch[1];
        const unit = (amountMatch[2] || '').toLowerCase();
        let amount = 0;

        if (unit === 'jt' || unit === 'juta') {
          amount = Math.round(parseFloat(numStr.replace(',', '.')) * 1000000);
        } else if (unit === 'rb' || unit === 'ribu' || unit === 'k') {
          amount = Math.round(parseFloat(numStr.replace(',', '.')) * 1000);
        } else {
          // Handle Indonesian thousand separator like 450.000 or 7.500.000
          const cleaned = numStr.replace(/\./g, '').replace(',', '.');
          amount = Math.round(parseFloat(cleaned));
        }

        if (amount > 0 && autoCatat) {
          const type = isIncome && !isExpense ? 'pemasukan' : 'pengeluaran';
          let category = type === 'pemasukan' ? 'Penjualan' : 'Operasional';
          if (lower.includes('gaji')) category = 'Gaji';
          else if (lower.includes('pajak')) category = 'Pajak';
          else if (lower.includes('bahan')) category = 'Bahan Baku';

          const cleanDesc = text
            .replace(/catat\s+(pengeluaran|pemasukan)?/i, '')
            .replace(/rp\.?\s*[\d.,]+\s*(jt|juta|rb|ribu|k)?/i, '')
            .trim() || (type === 'pemasukan' ? 'Pemasukan via WA' : 'Pengeluaran via WA');

          transactions.push({
            id: Date.now(),
            date: new Date().toISOString().slice(0, 10),
            desc: cleanDesc.charAt(0).toUpperCase() + cleanDesc.slice(1),
            category,
            type,
            amount,
            source: 'WA Bot AI',
          });

          showToast(`WA Bot mencatat ${type} ${formatRupiah(amount)}!`, 'success');
          return `✅ Transaksi berhasil dicatat otomatis ke Buku Kas!\n• Tipe: ${type === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'}\n• Kategori: ${category}\n• Nominal: ${formatRupiah(amount)}\n• Deskripsi: ${cleanDesc}\n\nKPI Dashboard Overview telah diperbarui.`;
        }
      }

      // Summary / Profit query
      if (/(laba|untung|saldo|total|laporan|pengeluaran|pemasukan|berapa)/.test(lower)) {
        return `📊 Ringkasan Keuangan Real-Time:\n• Pemasukan: ${formatRupiah(income)}\n• Pengeluaran: ${formatRupiah(expense)}\n• Laba Bersih: ${formatRupiah(profit)}\n• Margin Laba: ${margin}%\n• Estimasi PPh Final (0.5%): ${formatRupiah(Math.round(income * 0.005))}`;
      }

        // Advice query
        if (/(saran|hemat|tips|analisis|strategi)/.test(lower)) {
          return `💡 Saran AI Akuntan:\n1. Margin laba Anda saat ini ${margin}% (${Number(margin) >= 30 ? 'Sangat Sehat' : 'Perlu Optimasi'}).\n2. Sisihkan minimal 15% dari laba bersih (${formatRupiah(Math.round(Math.max(0, profit) * 0.15))}) untuk dana cadangan & pajak.\n3. Masukkan Gemini API Key di menu "🔑 API Key" agar saya bisa memberikan analisis bisnis yang lebih mendalam!`;
        }
      }

      const adminAgent = assignedAgent || getWaAdminAgent();
      const adminLabel = adminAgent ? `${adminAgent.name}` : (profile.brandName && profile.brandName !== 'Whoof Agent' ? profile.brandName : 'Admin');
      const clientName = targetClient?.name && !String(targetClient.name).startsWith('+') ? ` Kak ${targetClient.name}` : ' Kak';

      // If agent has Knowledge Base, answer from relevant KB lines instead of showing accounting template!
      const kbItems = Array.isArray(adminAgent?.knowledge) ? adminAgent.knowledge : [];
      if (kbItems.length > 0) {
        const stopWords = new Set(['yang', 'dan', 'atau', 'untuk', 'dari', 'dengan', 'ini', 'itu', 'ada', 'bisa', 'kak', 'halo', 'hai', 'selamat', 'pagi', 'siang', 'sore', 'malam', 'mau', 'tanya', 'dong', 'nya', 'apa', 'berapa', 'kapan', 'dimana', 'bagaimana']);
        const keywords = lower.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 3 && !stopWords.has(w));
        let bestLines = [];
        for (const item of kbItems) {
          const lines = String(item.content || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
          for (let i = 0; i < lines.length; i++) {
            const lineLower = lines[i].toLowerCase();
            const score = keywords.reduce((acc, kw) => acc + (lineLower.includes(kw) ? 1 : 0), 0);
            if (score > 0) {
              const snippet = lines.slice(i, Math.min(lines.length, i + 4)).join('\n');
              bestLines.push({ score, snippet });
            }
          }
        }
        bestLines.sort((a, b) => b.score - a.score);
        if (bestLines.length > 0) {
          return `Halo${clientName}! Saya **${adminLabel}**.\n\nBerikut informasi terkait pertanyaan Kakak:\n${bestLines[0].snippet}\n\nAda lagi yang ingin ditanyakan atau dibantu booking? 😊`;
        }
        return `Halo${clientName}! Saya **${adminLabel}**${adminAgent?.role ? ` (${adminAgent.role})` : ''}. Ada yang bisa saya bantu terkait layanan, harga paket, atau cek jadwal hari ini? 😊`;
      }

      if (adminAgent || isLiveWaClient) {
        return `Halo${clientName}! Saya **${adminLabel}**${adminAgent?.role ? ` (${adminAgent.role})` : ''}. Ada yang bisa saya bantu hari ini? 😊`;
      }

      return `Halo! Saya **${adminLabel}** (Agent Admin WA). Coba ketik:\n• "Catat pengeluaran beli ATK Rp 450.000"\n• "Catat pemasukan proyek desain Rp 7.500.000"\n• "Berapa total laba bersih bulan ini?"`;
    }

    // --- API KEY & SETTINGS MANAGEMENT ---
    function openApiModal() {
      document.getElementById('modal-api-key').value = settings.apiKey;
      document.getElementById('modal-api-model').value = settings.model;
      document.getElementById('modal-test-result').classList.add('hidden');
      const modal = document.getElementById('api-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    function closeApiModal() {
      animateCloseModal(document.getElementById('api-modal'));
    }

    function togglePassword(id) {
      const el = document.getElementById(id);
      el.type = el.type === 'password' ? 'text' : 'password';
    }

    function renderApiStatusUI() {
      const hasKey = settings.apiKey && settings.apiKey.trim().length > 10;
      const dot = document.getElementById('topbar-api-dot');
      const chatStatus = document.getElementById('chat-ai-engine-status');

      if (hasKey) {
        if (dot) dot.className = 'w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]';
        if (chatStatus) {
          chatStatus.className = 'text-[11px] text-emerald-400';
          chatStatus.textContent = `● Online • Didukung Gemini AI (${settings.model})`;
        }
      } else {
        if (dot) dot.className = 'w-2 h-2 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]';
        if (chatStatus) {
          chatStatus.className = 'text-[11px] text-amber-300';
          chatStatus.textContent = 'Mode Demo Lokal • Isi Gemini API Key untuk AI penuh';
        }
      }

      // Sync Settings Tab inputs
      document.getElementById('settings-api-key').value = settings.apiKey;
      const modelSel = document.getElementById('settings-api-model');
      if (modelSel) {
        const exists = Array.from(modelSel.options).some(o => o.value === settings.model);
        if (exists) {
          modelSel.value = settings.model;
        } else if (settings.model) {
          modelSel.value = 'custom';
        }
        handleGeminiModelSelectChange(modelSel.value);
      }
      const modelCustomEl = document.getElementById('settings-api-model-custom');
      if (modelCustomEl) modelCustomEl.value = settings.modelCustom || '';
      const tempEl = document.getElementById('settings-temperature');
      if (tempEl) {
        tempEl.value = settings.temperature ?? 0.4;
        const tv = document.getElementById('settings-temp-val');
        if (tv) tv.textContent = tempEl.value;
      }
      const maxTokEl = document.getElementById('settings-max-tokens');
      if (maxTokEl) maxTokEl.value = settings.maxTokens || 2048;
      const caveEl = document.getElementById('settings-caveman-mode');
      if (caveEl) caveEl.value = settings.cavemanMode || 'full';

      const bf = document.getElementById('backup-enable-failover');
      if (bf) bf.checked = settings.backupFailover !== false;
      const boKey = document.getElementById('backup-openai-key');
      if (boKey) boKey.value = settings.backupOpenaiKey || '';
      const boMod = document.getElementById('backup-openai-model');
      if (boMod) boMod.value = settings.backupOpenaiModel || 'gpt-4o-mini';
      const bgKey = document.getElementById('backup-groq-key');
      if (bgKey) bgKey.value = settings.backupGroqKey || '';
      const bgMod = document.getElementById('backup-groq-model');
      if (bgMod) bgMod.value = settings.backupGroqModel || 'llama-3.3-70b-versatile';
      const brKey = document.getElementById('backup-openrouter-key');
      if (brKey) brKey.value = settings.backupOpenrouterKey || '';
      const brMod = document.getElementById('backup-openrouter-model');
      if (brMod) brMod.value = settings.backupOpenrouterModel || 'anthropic/claude-3.5-sonnet';
      const bcUrl = document.getElementById('backup-custom-url');
      if (bcUrl) bcUrl.value = settings.backupCustomUrl || '';
      const bcKey = document.getElementById('backup-custom-key');
      if (bcKey) bcKey.value = settings.backupCustomKey || '';
      const bcMod = document.getElementById('backup-custom-model');
      if (bcMod) bcMod.value = settings.backupCustomModel || '';

      document.getElementById('wa-provider').value = settings.waProvider;
      document.getElementById('wa-webhook').value = settings.waWebhook;
      document.getElementById('wa-token').value = settings.waToken;
      document.getElementById('wa-admin').value = settings.waAdmin;
      document.getElementById('wa-bot-number-display').textContent = settings.waAdmin || '+62 812-9000-2026';
    }

    async function saveAndTestApi(source) {
      const keyInput = document.getElementById(`${source}-api-key`).value.trim();
      const modelInput = document.getElementById(`${source}-api-model`).value;
      const resultBox = document.getElementById(`${source}-test-result`);
      const btn = document.getElementById(`${source}-test-btn`);

      if (source === 'settings') {
        const customModelVal = (document.getElementById('settings-api-model-custom')?.value || '').trim();
        settings.modelCustom = customModelVal;
        settings.temperature = Number(document.getElementById('settings-temperature')?.value ?? 0.4);
        settings.maxTokens = Number(document.getElementById('settings-max-tokens')?.value || 2048);
      }

      settings.apiKey = keyInput;
      settings.model = (source === 'settings' && modelInput === 'custom' && settings.modelCustom)
        ? settings.modelCustom
        : modelInput;
      saveState();
      renderApiStatusUI();

      if (!keyInput) {
        resultBox.className = 'text-xs rounded-2xl p-3 border bg-amber-500/10 border-amber-400/30 text-amber-200';
        resultBox.textContent = 'API Key dikosongkan. Sistem berjalan dalam Mode Demo Lokal.';
        resultBox.classList.remove('hidden');
        showToast('Disimpan (Mode Demo Lokal aktif).', 'info');
        return;
      }

      btn.disabled = true;
      const origText = btn.innerHTML;
      btn.textContent = 'Menguji koneksi...';

      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelInput}:generateContent?key=${encodeURIComponent(keyInput)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: 'Balas singkat: OK Terhubung.' }] }],
          }),
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData?.error?.message || `HTTP ${res.status}`);
        }

        resultBox.className = 'text-xs rounded-2xl p-3 border bg-emerald-500/15 border-emerald-400/40 text-emerald-200';
        resultBox.textContent = `✅ Berhasil terhubung ke Google Gemini (${modelInput})! AI Akuntan & WA Bot siap digunakan.`;
        resultBox.classList.remove('hidden');
        showToast('Koneksi Gemini API berhasil!', 'success');
      } catch (err) {
        resultBox.className = 'text-xs rounded-2xl p-3 border bg-rose-500/15 border-rose-400/40 text-rose-200';
        resultBox.textContent = `❌ Gagal terhubung: ${err.message}. Periksa kembali API Key Anda.`;
        resultBox.classList.remove('hidden');
        showToast('Uji koneksi Gemini API gagal.', 'error');
      } finally {
        btn.disabled = false;
        btn.innerHTML = origText;
      }
    }

    function saveWaSettings() {
      settings.waProvider = document.getElementById('wa-provider').value;
      settings.waWebhook = document.getElementById('wa-webhook').value.trim();
      settings.waToken = document.getElementById('wa-token').value.trim();
      settings.waAdmin = document.getElementById('wa-admin').value.trim();
      saveState();
      renderApiStatusUI();
      showToast('Konfigurasi WhatsApp Gateway berhasil disimpan!', 'success');
    }

    function copyWebhookPayload() {
      const payload = JSON.stringify({
        provider: settings.waProvider,
        sender: settings.waAdmin,
        message: 'Catat pengeluaran beli ATK kantor Rp 450.000',
        timestamp: new Date().toISOString(),
      }, null, 2);

      const ta = document.createElement('textarea');
      ta.value = payload;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showToast('Contoh payload Webhook WA berhasil disalin!', 'success');
    }

    function resetDemoData() {
      const modal = document.getElementById('reset-confirm-modal');
      if (!modal) return;
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      safeRefreshIcons();
    }

    function closeResetConfirmModal() {
      animateCloseModal(document.getElementById('reset-confirm-modal'));
    }

    async function confirmExecuteResetDemoData() {
      closeResetConfirmModal();
      try {
        await fetch(`${getWaBridgeBaseUrl()}/api/db/reset`, { method: 'POST' });
      } catch {}
      transactions = [];
      waMessages = [...DEFAULT_CHAT];
      waClients = JSON.parse(JSON.stringify(DEFAULT_WA_CLIENTS));
      selectedWaClientId = waClients[0]?.id || null;
      customAgents = JSON.parse(JSON.stringify(DEFAULT_CUSTOM_AGENTS));
      agentLogs = [];
      agentChats = {};
      selectedOverviewAgentId = null;
      settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
      profile = { ...DEFAULT_PROFILE };
      appTheme = { ...DEFAULT_THEME };
      calendarEvents = JSON.parse(JSON.stringify(DEFAULT_CALENDAR_EVENTS));
      gcalSettings = { email: '', embedUrl: '' };

      localStorage.removeItem('aarya_sidebar_expanded');
      saveState();
      saveAppTheme();
      saveCalendarState();
      applyAppTheme();
      const aside = document.getElementById('app-sidebar');
      if (aside) aside.classList.remove('sidebar-expanded');
      renderAll();
      showToast('Seluruh pengaturan & database IP/PC ini berhasil direset!', 'info');
    }

    // =========================================================
    // CUSTOM AI AGENT STUDIO (BUILDER, CRUD, RUNNER & LOGS)
    // =========================================================
    const AGENT_COLOR_SWATCHES = [
      { name: 'Violet', hex: '#8b5cf6' },
      { name: 'Indigo', hex: '#6366f1' },
      { name: 'Sky', hex: '#0ea5e9' },
      { name: 'Cyan', hex: '#06b6d4' },
      { name: 'Teal', hex: '#14b8a6' },
      { name: 'Emerald', hex: '#10b981' },
      { name: 'Lime', hex: '#84cc16' },
      { name: 'Amber', hex: '#f59e0b' },
      { name: 'Orange', hex: '#f97316' },
      { name: 'Rose', hex: '#f43f5e' },
      { name: 'Fuchsia', hex: '#d946ef' },
      { name: 'Silver', hex: '#94a3b8' },
    ];

    const LEGACY_THEME_HEX = {
      violet: '#8b5cf6',
      emerald: '#10b981',
      amber: '#f59e0b',
      sky: '#0ea5e9',
      rose: '#f43f5e',
    };

    function hexToRgba(hex, alpha) {
      const clean = String(hex || '#8b5cf6').replace('#', '');
      const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
      const r = parseInt(full.slice(0, 2), 16) || 139;
      const g = parseInt(full.slice(2, 4), 16) || 92;
      const b = parseInt(full.slice(4, 6), 16) || 246;
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }

    function getAgentColor(agent) {
      if (agent?.accentColor && /^#[0-9a-fA-F]{3,6}$/.test(agent.accentColor)) return agent.accentColor;
      return LEGACY_THEME_HEX[agent?.theme] || '#8b5cf6';
    }

    function applyAgentAvatar(el, agent) {
      if (!el) return;
      const color = getAgentColor(agent);
      el.style.backgroundColor = hexToRgba(color, 0.2);
      el.style.borderColor = hexToRgba(color, 0.45);
      el.style.color = color;
      el.style.padding = '0';
      el.style.overflow = 'hidden';
      if (agent?.photoUrl) {
        el.innerHTML = `<img src="${escapeHtml(agent.photoUrl)}" alt="${escapeHtml(agent.name || 'Agent')}" class="w-full h-full object-cover object-center block rounded-[inherit]" onerror="this.remove(); this.parentElement.innerHTML='<i data-lucide=\\'bot\\' class=\\'w-3.5 h-3.5\\'></i>'; if(window.lucide) safeRefreshIcons();" />`;
      } else {
        el.innerHTML = `<i data-lucide="bot" class="w-3.5 h-3.5"></i>`;
      }
    }

    function renderAgentAvatarMarkup(agent, sizeClass = 'w-9 h-9 rounded-xl') {
      const color = getAgentColor(agent);
      const style = `background-color:${hexToRgba(color, 0.2)};border-color:${hexToRgba(color, 0.45)};color:${color};`;
      const inner = agent?.photoUrl
        ? `<img src="${escapeHtml(agent.photoUrl)}" alt="${escapeHtml(agent.name || 'Agent')}" class="w-full h-full object-cover object-center block rounded-[inherit]" />`
        : `<i data-lucide="bot" class="w-4 h-4"></i>`;
      return `<div class="${sizeClass} aspect-square border flex items-center justify-center shrink-0 overflow-hidden p-0" style="${style}">${inner}</div>`;
    }

    function renderColorSwatches() {
      const wrap = document.getElementById('ca-color-swatches');
      if (!wrap) return;
      wrap.innerHTML = AGENT_COLOR_SWATCHES.map(sw => {
        const active = selectedAgentColor.toLowerCase() === sw.hex.toLowerCase();
        return `
          <button type="button" onclick="selectAgentCustomColor('${sw.hex}')" title="${sw.name} (${sw.hex})"
            class="w-7 h-7 rounded-full transition transform hover:scale-110 shrink-0 ${active ? 'ring-2 ring-white ring-offset-2 ring-offset-stone-900 scale-110' : 'border border-white/20'}"
            style="background-color:${sw.hex}"></button>
        `;
      }).join('');
    }

