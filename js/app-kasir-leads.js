    function toGcalDateTime(isoDate, hhmm) {
      return isoDate.replace(/-/g, '') + 'T' + hhmm.replace(/:/g, '') + '00';
    }

    function openEventInGoogleCalendar(id) {
      const ev = calendarEvents.find(e => e.id === id);
      if (!ev) return;
      const dates = `${toGcalDateTime(ev.date, ev.start)}/${toGcalDateTime(ev.date, ev.end)}`;
      const params = new URLSearchParams({
        action: 'TEMPLATE',
        text: ev.title,
        dates,
        details: ev.notes || '',
      });
      if (gcalSettings.email) params.set('add', gcalSettings.email);
      window.open(`https://calendar.google.com/calendar/render?${params.toString()}`, '_blank');
    }

    function openGoogleCalendarDay() {
      const [y, m, d] = calSelectedDate.split('-');
      window.open(`https://calendar.google.com/calendar/u/0/r/day/${y}/${Number(m)}/${Number(d)}`, '_blank');
    }

    function exportAllEventsICS() {
      if (calendarEvents.length === 0) {
        showToast('Belum ada jadwal untuk diexport.', 'info');
        return;
      }
      const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        `PRODID:-//${(profile.brandName || 'Whoof Agent').replace(/\s+/g, '')}//Kalender//ID`,
        'CALSCALE:GREGORIAN',
      ];
      calendarEvents.forEach(ev => {
        if (!ev || !ev.date) return;
        const startStr = toGcalDateTime(ev.date, ev.start || '09:00');
        const endStr = toGcalDateTime(ev.date, ev.end || '10:00');
        lines.push(
          'BEGIN:VEVENT',
          `UID:${ev.id || Date.now()}@whoof.agent`,
          `DTSTART:${startStr}`,
          `DTEND:${endStr}`,
          `SUMMARY:${String(ev.title || 'Agenda').replace(/\r?\n/g, ' ')}`,
          `DESCRIPTION:${String(ev.notes || '').replace(/\r?\n/g, ' ')}`,
          'END:VEVENT'
        );
      });
      lines.push('END:VCALENDAR');
      downloadTextFile(`jadwal_${new Date().toISOString().slice(0, 10)}.ics`, lines.join('\r\n'), 'text/calendar');
      showToast('File jadwal (.ICS) berhasil diunduh!', 'success');
    }

    async function updateEventOnGoogleCalendar(ev) {
      if (!gcalAccessToken || !ev || !ev.date || !ev.gcalId) return false;
      try {
        const body = {
          summary: ev.title || 'Booking Studio',
          description: ev.notes || '',
          start: { dateTime: `${ev.date}T${normalizeGcalTime(ev.start, '10:00')}`, timeZone: 'Asia/Jakarta' },
          end: { dateTime: `${ev.date}T${normalizeGcalTime(ev.end, '11:00')}`, timeZone: 'Asia/Jakarta' },
        };
        const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(ev.gcalId)}`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${gcalAccessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        });
        return res.ok;
      } catch {}
      return false;
    }

    function openGcalModal() {
      const ci = document.getElementById('gcal-client-id-input');
      if (ci) ci.value = gcalSettings.clientId || '';
      updateGcalOauthUI();
      const modal = document.getElementById('gcal-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      safeRefreshIcons();
    }

    function closeGcalModal() {
      animateCloseModal(document.getElementById('gcal-modal'));
    }

    function saveGcalSettings(e) {
      e.preventDefault();
      const ci = document.getElementById('gcal-client-id-input');
      if (ci) gcalSettings.clientId = ci.value.trim();
      saveCalendarState();
      renderCalendarSection();
      closeGcalModal();
      showToast('Pengaturan koneksi Google Calendar disimpan!', 'success');
    }

    // =========================================================
    // CUSTOM COLOR THEME & WALLPAPER AUTO-SYNC
    // =========================================================
    const THEME_PRESETS = [
      { id: 'mocha', name: 'Warm Mocha', bg: '#211a16', surface: '#26201d', sidebar: '#2e2723', accent: '#8b5cf6' },
      { id: 'ocean', name: 'Midnight Ocean', bg: '#0b1422', surface: '#101d30', sidebar: '#15263e', accent: '#0ea5e9' },
      { id: 'forest', name: 'Emerald Forest', bg: '#0c1c16', surface: '#12261e', sidebar: '#173227', accent: '#10b981' },
      { id: 'violet', name: 'Royal Violet', bg: '#161024', surface: '#1f1733', sidebar: '#281e42', accent: '#a855f7' },
      { id: 'rose', name: 'Rose Velvet', bg: '#221218', surface: '#2d1820', sidebar: '#3a202a', accent: '#f43f5e' },
      { id: 'obsidian', name: 'Obsidian Dark', bg: '#0d0d10', surface: '#17171c', sidebar: '#1f1f26', accent: '#94a3b8' },
    ];

    const DEFAULT_THEME = {
      presetId: 'mocha',
      bg: '#211a16',
      surface: '#26201d',
      sidebar: '#2e2723',
      accent: '#8b5cf6',
      opacity: 0.76,
      wallpaper: '',
    };

    let appTheme = { ...DEFAULT_THEME, ...(JSON.parse(localStorage.getItem('aarya_theme')) || {}) };

    function hexToRgbTuple(hex) {
      const c = String(hex || '#26201d').replace('#', '');
      const full = c.length === 3 ? c.split('').map(x => x + x).join('') : c.padEnd(6, '0').slice(0, 6);
      return [
        parseInt(full.slice(0, 2), 16) || 38,
        parseInt(full.slice(2, 4), 16) || 32,
        parseInt(full.slice(4, 6), 16) || 29,
      ];
    }

    function rgbToHex(r, g, b) {
      const clamp = n => Math.max(0, Math.min(255, Math.round(n)));
      return '#' + [clamp(r), clamp(g), clamp(b)].map(v => v.toString(16).padStart(2, '0')).join('');
    }

    function applyAppTheme() {
      const root = document.documentElement.style;
      const [sr, sg, sb] = hexToRgbTuple(appTheme.surface);
      const [br, bgG, bb] = hexToRgbTuple(appTheme.sidebar || appTheme.surface);
      const [ar, ag, ab] = hexToRgbTuple(appTheme.accent);

      root.setProperty('--theme-bg', appTheme.bg || '#211a16');
      root.setProperty('--theme-surface', `${sr}, ${sg}, ${sb}`);
      root.setProperty('--theme-surface-sidebar', `${br}, ${bgG}, ${bb}`);
      root.setProperty('--theme-accent', appTheme.accent || '#8b5cf6');
      root.setProperty('--theme-accent-rgb', `${ar}, ${ag}, ${ab}`);
      const opVal = Number(appTheme.opacity ?? 0.76);
      const blurPx = Math.round(Math.max(2, opVal * 26));
      root.setProperty('--theme-glass-opacity', String(opVal));
      root.setProperty('--theme-glass-blur', `${blurPx}px`);
      root.setProperty('--theme-glow-1', `rgba(${ar}, ${ag}, ${ab}, 0.34)`);
      root.setProperty('--theme-glow-2', `rgba(${Math.min(255, sr + 70)}, ${Math.min(255, sg + 60)}, ${Math.min(255, sb + 55)}, 0.28)`);
      root.setProperty('--theme-glow-3', `rgba(${ar}, ${ag}, ${ab}, 0.22)`);
      root.setProperty('--theme-glow-4', `rgba(${br}, ${bgG}, ${bb}, 0.38)`);

      if (appTheme.wallpaper && !appTheme.wallpaper.startsWith('__idb__:')) {
        document.body.style.backgroundImage = `linear-gradient(rgba(${sr}, ${sg}, ${sb}, 0.12), rgba(${sr}, ${sg}, ${sb}, 0.18)), url("${appTheme.wallpaper}")`;
        document.body.style.backgroundSize = 'cover';
        document.body.style.backgroundPosition = 'center';
        document.body.style.backgroundAttachment = 'fixed';
      } else if (!appTheme.wallpaper) {
        document.body.style.backgroundImage = '';
      }

      // Sync UI controls if rendered
      const sp = document.getElementById('theme-surface-picker');
      const sh = document.getElementById('theme-surface-hex');
      const ap = document.getElementById('theme-accent-picker');
      const ah = document.getElementById('theme-accent-hex');
      const op = document.getElementById('theme-opacity-slider');
      const ov = document.getElementById('theme-opacity-val');
      if (sp) sp.value = appTheme.surface;
      if (sh) sh.textContent = (appTheme.surface || '#26201D').toUpperCase();
      if (ap) ap.value = appTheme.accent;
      if (ah) ah.textContent = (appTheme.accent || '#8B5CF6').toUpperCase();
      if (op) op.value = appTheme.opacity ?? 0.76;
      if (ov) ov.textContent = `${Math.round((appTheme.opacity ?? 0.76) * 100)}%`;

      renderThemePresets();
    }

    function saveAppTheme(silent = false, skipRemoteDb = false) {
      try {
        const themeForStorage = { ...appTheme };
        if (themeForStorage.wallpaper && !themeForStorage.wallpaper.startsWith('__idb__:')) {
          idbSetMedia('theme_wallpaper', themeForStorage.wallpaper);
          themeForStorage.wallpaper = '__idb__:theme_wallpaper';
        } else if (!themeForStorage.wallpaper) {
          idbDeleteMedia('theme_wallpaper');
        }
        localStorage.setItem('aarya_theme', JSON.stringify(themeForStorage));
        if (!skipRemoteDb) scheduleSqliteSync();
        return true;
      } catch {
        if (!silent) {
          showToast('Penyimpanan lokal penuh. Coba muat ulang halaman.', 'error');
        }
        return false;
      }
    }

    function compressWallpaperDataUrl(dataUrl, maxDim = 1600, quality = 0.78) {
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const ratio = Math.min(maxDim / width, maxDim / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          let out = canvas.toDataURL('image/jpeg', quality);
          if (out.length > 750000) {
            out = canvas.toDataURL('image/jpeg', 0.6);
          }
          resolve(out);
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
      });
    }

    async function saveThemeManual() {
      if (appTheme.wallpaper && appTheme.wallpaper.length > 750000) {
        appTheme.wallpaper = await compressWallpaperDataUrl(appTheme.wallpaper, 1440, 0.75);
      }
      if (saveAppTheme(true)) {
        applyAppTheme();
        showToast('Tema & wallpaper berhasil disimpan! Tidak akan hilang saat reload.', 'success');
      } else {
        if (appTheme.wallpaper) {
          appTheme.wallpaper = await compressWallpaperDataUrl(appTheme.wallpaper, 1080, 0.58);
          if (saveAppTheme(false)) {
            applyAppTheme();
            showToast('Tema & wallpaper berhasil dikompres & disimpan!', 'success');
            return;
          }
        }
        showToast('Penyimpanan penuh. Coba hapus chat/log lama atau gunakan wallpaper lebih kecil.', 'error');
      }
    }

    function renderThemePresets() {
      const wrap = document.getElementById('theme-presets-grid');
      if (!wrap) return;
      wrap.innerHTML = THEME_PRESETS.map(p => {
        const active = appTheme.presetId === p.id;
        return `
          <button type="button" onclick="applyThemePreset('${p.id}')" class="p-2 rounded-xl border text-left transition ${active ? 'border-white/60 bg-white/15' : 'border-white/10 bg-white/5 hover:bg-white/10'}">
            <div class="flex items-center gap-1.5 mb-1">
              <span class="w-3 h-3 rounded-full border border-white/25" style="background:${p.surface};"></span>
              <span class="w-3 h-3 rounded-full border border-white/25" style="background:${p.accent};"></span>
            </div>
            <p class="text-[10px] font-medium text-white truncate">${p.name}</p>
          </button>
        `;
      }).join('');
    }

    function applyThemePreset(id) {
      const p = THEME_PRESETS.find(x => x.id === id);
      if (!p) return;
      appTheme.presetId = p.id;
      appTheme.bg = p.bg;
      appTheme.surface = p.surface;
      appTheme.sidebar = p.sidebar;
      appTheme.accent = p.accent;
      saveAppTheme();
      applyAppTheme();
      showToast(`Tema "${p.name}" diterapkan!`, 'success');
    }

    function setCustomThemeColors(surfaceHex, accentHex) {
      appTheme.presetId = 'custom';
      if (surfaceHex) {
        appTheme.surface = surfaceHex;
        const [r, g, b] = hexToRgbTuple(surfaceHex);
        appTheme.bg = rgbToHex(r * 0.72, g * 0.72, b * 0.72);
        appTheme.sidebar = rgbToHex(r * 1.12, g * 1.12, b * 1.12);
      }
      if (accentHex) appTheme.accent = accentHex;
      saveAppTheme();
      applyAppTheme();
    }

    function setThemeOpacity(val) {
      appTheme.opacity = Number(val);
      saveAppTheme();
      applyAppTheme();
    }

    function extractColorsFromImage(dataUrl) {
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const size = 48;
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, size, size);
          const pixels = ctx.getImageData(0, 0, size, size).data;

          let tr = 0, tg = 0, tb = 0, count = 0;
          let bestAccent = { sat: -1, r: 139, g: 92, b: 246 };

          for (let i = 0; i < pixels.length; i += 4) {
            const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
            tr += r; tg += g; tb += b; count++;
            const max = Math.max(r, g, b), min = Math.min(r, g, b);
            const lum = (max + min) / 2;
            const sat = max === 0 ? 0 : (max - min) / max;
            if (lum > 45 && lum < 225 && sat > bestAccent.sat) {
              bestAccent = { sat, r, g, b };
            }
          }

          const avgR = count ? tr / count : 38;
          const avgG = count ? tg / count : 32;
          const avgB = count ? tb / count : 29;
          // Darken dominant base color so glassmorphic dark UI stays readable
          const darkScale = 0.28;
          resolve({
            bg: rgbToHex(avgR * 0.2, avgG * 0.2, avgB * 0.2),
            surface: rgbToHex(avgR * darkScale + 14, avgG * darkScale + 12, avgB * darkScale + 14),
            sidebar: rgbToHex(avgR * (darkScale + 0.06) + 18, avgG * (darkScale + 0.06) + 16, avgB * (darkScale + 0.06) + 18),
            accent: rgbToHex(bestAccent.r, bestAccent.g, bestAccent.b),
          });
        };
        img.onerror = () => resolve(null);
        img.src = dataUrl;
      });
    }

    async function handleWallpaperUpload(e) {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        showToast('Pilih file gambar yang valid (JPG, PNG, WebP).', 'error');
        return;
      }
      if (file.size > 3 * 1024 * 1024) {
        showToast('Ukuran wallpaper maksimal 3MB agar tersimpan lancar di browser.', 'error');
        return;
      }
      const reader = new FileReader();
      reader.onload = async (evt) => {
        const rawDataUrl = String(evt.target.result || '');
        const dataUrl = await compressWallpaperDataUrl(rawDataUrl, 1600, 0.78);
        appTheme.wallpaper = dataUrl;
        const autoSync = document.getElementById('theme-auto-sync')?.checked !== false;
        if (autoSync) {
          const palette = await extractColorsFromImage(dataUrl);
          if (palette) {
            appTheme.presetId = 'wallpaper-sync';
            appTheme.bg = palette.bg;
            appTheme.surface = palette.surface;
            appTheme.sidebar = palette.sidebar;
            appTheme.accent = palette.accent;
          }
        }
        const saved = saveAppTheme(true);
        applyAppTheme();
        if (saved) {
          showToast(autoSync ? 'Wallpaper disimpan & warna UI otomatis disinkronkan!' : 'Wallpaper berhasil disimpan!', 'success');
        } else {
          appTheme.wallpaper = await compressWallpaperDataUrl(rawDataUrl, 1080, 0.58);
          const retrySaved = saveAppTheme(false);
          applyAppTheme();
          if (retrySaved) {
            showToast('Wallpaper dikompres & berhasil disimpan!', 'success');
          }
        }
      };
      reader.readAsDataURL(file);
      e.target.value = '';
    }

    function removeThemeWallpaper() {
      appTheme.wallpaper = '';
      saveAppTheme();
      applyAppTheme();
      showToast('Wallpaper dihapus.', 'info');
    }

    function resetThemeDefault() {
      appTheme = { ...DEFAULT_THEME };
      saveAppTheme();
      applyAppTheme();
      showToast('Tema & wallpaper dikembalikan ke default (Warm Mocha).', 'info');
    }

    function toggleWaAdvancedPanel() {
      const wrap = document.getElementById('wa-adv-wrap');
      const chev = document.getElementById('wa-adv-chevron');
      if (!wrap) return;
      const isOpen = wrap.classList.toggle('open');
      if (chev) chev.style.transform = isOpen ? 'rotate(180deg)' : 'rotate(0deg)';
    }

    function toggleSidebarExpand() {
      const aside = document.getElementById('app-sidebar');
      if (!aside) return;
      const expanded = aside.classList.toggle('sidebar-expanded');
      localStorage.setItem('aarya_sidebar_expanded', expanded ? '1' : '0');
    }

    function restoreSidebarState() {
      const aside = document.getElementById('app-sidebar');
      if (aside && localStorage.getItem('aarya_sidebar_expanded') === '1') {
        aside.classList.add('sidebar-expanded');
      }
    }

    function animateCloseModal(modal) {
      if (!modal || modal.classList.contains('hidden') || modal.classList.contains('modal-closing')) return;
      modal.classList.add('modal-closing');
      setTimeout(() => {
        modal.classList.remove('modal-closing', 'flex');
        modal.classList.add('hidden');
      }, 185);
    }

    // --- WA INCOMING MESSAGE NOTIFICATION BELL & POPUP ---
    let seenServerWaMsgIds = new Set();
    let seenServerWaReplyIds = new Set();

    function renderWaNotifBell() {
      const dot = document.getElementById('wa-notif-dot');
      const list = document.getElementById('wa-notif-list');
      const unreadClients = waClients.filter(c => (c.unread || 0) > 0);
      const totalUnread = unreadClients.reduce((s, c) => s + (c.unread || 0), 0);

      if (dot) {
        if (totalUnread > 0) {
          dot.textContent = totalUnread > 9 ? '9+' : String(totalUnread);
          dot.classList.remove('hidden');
        } else {
          dot.classList.add('hidden');
        }
      }

      if (list) {
        if (unreadClients.length === 0) {
          list.innerHTML = `<p class="text-[11px] text-stone-400 text-center py-4">Belum ada pesan WhatsApp baru.</p>`;
        } else {
          list.innerHTML = unreadClients.slice(0, 6).map(c => {
            const last = (c.messages || [])[c.messages.length - 1];
            const preview = last?.text || (last?.attachment ? `[${last.attachment.type}]` : 'Pesan baru');
            return `
              <button type="button" onclick="openWaClientFromNotif(${c.id})" class="w-full text-left p-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 transition flex items-start gap-2.5">
                <div class="w-8 h-8 rounded-full flex items-center justify-center font-bold text-[10px] text-stone-950 shrink-0" style="background:${c.color || '#10b981'};">${getProfileInitials(c.name, c.name)}</div>
                <div class="min-w-0 flex-1">
                  <div class="flex items-center justify-between gap-1">
                    <p class="text-[11px] font-semibold text-white truncate">${escapeHtml(c.name)}</p>
                    <span class="px-1.5 py-0.2 rounded-full bg-emerald-500 text-stone-950 font-bold text-[9px] shrink-0">${c.unread}</span>
                  </div>
                  <p class="text-[10px] text-stone-300 truncate mt-0.5">${escapeHtml(preview)}</p>
                </div>
              </button>
            `;
          }).join('');
        }
      }
    }

    function toggleWaNotifPopover() {
      const pop = document.getElementById('wa-notif-popover');
      if (!pop) return;
      renderWaNotifBell();
      pop.classList.toggle('hidden');
    }

    function openWaClientFromNotif(clientId) {
      const pop = document.getElementById('wa-notif-popover');
      if (pop) pop.classList.add('hidden');
      switchTab('chatwa');
      selectWaClient(clientId);
      renderWaNotifBell();
    }

    function markAllWaNotifRead() {
      waClients.forEach(c => { c.unread = 0; });
      saveState();
      renderWaClientList();
      renderWaNotifBell();
      const pop = document.getElementById('wa-notif-popover');
      if (pop) pop.classList.add('hidden');
    }

    function showWaIncomingPopup(name, phone, text, clientId) {
      const container = document.getElementById('toast-container');
      if (!container) return;
      const toast = document.createElement('button');
      toast.type = 'button';
      toast.className = 'pointer-events-auto text-left max-w-xs w-72 p-3 rounded-2xl bg-emerald-950/95 border border-emerald-400/45 backdrop-blur-xl shadow-2xl transition-all duration-300 hover:brightness-110 flex items-start gap-2.5';
      toast.onclick = () => {
        toast.remove();
        openWaClientFromNotif(clientId);
      };
      toast.innerHTML = `
        <div class="w-8 h-8 rounded-full bg-emerald-400 text-stone-950 font-bold text-[10px] flex items-center justify-center shrink-0">${escapeHtml(getProfileInitials(name, name))}</div>
        <div class="min-w-0 flex-1">
          <div class="flex items-center justify-between gap-1">
            <span class="text-[11px] font-semibold text-white truncate">${escapeHtml(name)}</span>
            <span class="text-[9px] text-emerald-300 shrink-0">WA Masuk</span>
          </div>
          <p class="text-[10px] text-emerald-100/90 line-clamp-2 mt-0.5">${escapeHtml(text || 'Pesan baru masuk')}</p>
        </div>
      `;
      container.appendChild(toast);
      setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(-8px)';
        setTimeout(() => toast.remove(), 300);
      }, 4500);
    }

    function cleanStaleStatusBroadcastClients() {
      const before = waClients.length;
      waClients = waClients.filter(c => c && c.jid !== 'status@broadcast' && String(c.phone || '').toLowerCase() !== '+status' && String(c.phone || '').toLowerCase() !== 'status');
      if (waClients.length !== before) {
        if (!waClients.some(c => c.id === selectedWaClientId)) {
          selectedWaClientId = waClients[0]?.id || null;
        }
        saveState();
      }
    }
    cleanStaleStatusBroadcastClients();

    function startLiveWaIncomingPoll() {
      const pollStartedAt = Date.now() - 120000; // Auto-reply fresh messages from last 2 mins onward
      setInterval(async () => {
        try {
          const base = getWaBridgeBaseUrl();
          const res = await fetch(`${base}/api/wa/messages`, { cache: 'no-store' });
          if (!res.ok) return;
          const data = await res.json();
          const msgs = Array.isArray(data.messages) ? data.messages : [];
          let changed = false;
          for (const m of msgs.slice().reverse()) {
            if (!m.id) continue;
            if (m.jid === 'status@broadcast' || String(m.phone || '').toLowerCase() === 'status' || (!m.text && !m.attachment)) {
              seenServerWaMsgIds.add(m.id);
              continue;
            }
            const alreadySeenIncoming = seenServerWaMsgIds.has(m.id);
            if (alreadySeenIncoming && (!m.serverHandled || !m.serverReplyText || seenServerWaReplyIds.has(m.id))) {
              continue;
            }
            seenServerWaMsgIds.add(m.id);
            let client = waClients.find(c =>
              (c.jid && m.jid && c.jid === m.jid) ||
              (c.phone && m.phone && c.phone.replace(/\D/g, '') === m.phone.replace(/\D/g, ''))
            );
            if (!client) {
              client = {
                id: Date.now() + Math.floor(Math.random() * 1000),
                jid: m.jid || '',
                name: m.name || m.phone || 'Client WA',
                phone: `+${m.phone}`,
                avatarUrl: m.avatarUrl || '',
                tag: m.contactSaved ? 'Kontak WA Tersimpan' : 'WA Live',
                contactSaved: Boolean(m.contactSaved),
                color: '#10b981',
                unread: 0,
                lastTime: getCurrentTime(),
                messages: [],
              };
              waClients.unshift(client);
            } else {
              if (m.jid && !client.jid) client.jid = m.jid;
              if (m.avatarUrl) client.avatarUrl = m.avatarUrl;
              if (m.name && client.name.startsWith('+')) client.name = m.name;
              if (m.contactSaved) {
                client.contactSaved = true;
                if (client.tag === 'WA Live') client.tag = 'Kontak WA Tersimpan';
              }
            }
            const alreadyInChat = client.messages.some(cm => cm.id === m.id);
            if (!alreadyInChat) {
              const storedAtt = m.attachment
                ? { type: m.attachment.type, mimeType: m.attachment.mimeType, dataUrl: m.attachment.dataUrl, name: m.attachment.name }
                : null;
              const msgTs = (typeof m.timestamp === 'number' && m.timestamp > 0) ? m.timestamp : Date.now();
              client.messages.push({ id: m.id, ts: msgTs, sender: 'user', text: m.text || '', attachment: storedAtt, time: getCurrentTime() });
              client.lastTime = getCurrentTime();
              client.unread = (client.unread || 0) + 1;
              moveWaClientToTop(client, msgTs);
              changed = true;
              const previewText = m.text || (m.attachment?.type === 'image' ? '📷 Foto / Gambar masuk' : m.attachment?.type === 'audio' ? '🎤 Voice Note masuk' : 'Pesan masuk');
              showWaIncomingPopup(client.name, client.phone, previewText, client.id);
              playWaNotificationSound();
            }

            // If server 24/7 handled this message, append its reply bubble to UI (even if incoming was seen in an earlier poll)
            if (m.serverHandled) {
              if (m.serverCalendarEvent && typeof calendarEvents !== 'undefined' && Array.isArray(calendarEvents)) {
                const ev = m.serverCalendarEvent;
                if (!calendarEvents.some(x => String(x.id) === String(ev.id))) {
                  calendarEvents.push(ev);
                  if (typeof saveCalendarState === 'function') saveCalendarState(true);
                  if (typeof renderCalendarSection === 'function') renderCalendarSection();
                }
              }
              if (m.serverReplyText && !seenServerWaReplyIds.has(m.id)) {
                seenServerWaReplyIds.add(m.id);
                const srvReplyId = `srv_ui_${m.id}`;
                if (!client.messages.some(cm => cm.id === srvReplyId)) {
                  const rTs = Date.now();
                  client.messages.push({
                    id: srvReplyId,
                    ts: rTs,
                    sender: 'ai',
                    agentName: m.serverReplyAgent || 'Agent Admin AI',
                    text: m.serverReplyText,
                    time: getCurrentTime(),
                  });
                  client.lastTime = getCurrentTime();
                  moveWaClientToTop(client, rTs);
                  changed = true;
                }
              }
            } else if (!alreadyInChat) {
              // Queue & debounce auto-reply per client only if server didn't handle it and AI is not paused
              const isFresh = !m.timestamp || m.timestamp >= pollStartedAt;
              if (isFresh && !client.aiPaused && settings.waAutoReplyAgent !== false && settings.waServerAutoReply247 === false && (m.text || m.attachment)) {
                scheduleWaAutoReplyForClient(client, m.text || '', m.attachment || null, m.id);
              }
            }
          }
          if (changed) {
            waClients.sort((a, b) => getWaClientLastTimestamp(b) - getWaClientLastTimestamp(a));
            saveState(false, true);
            renderWaClientList();
            renderWaNotifBell();
            if (currentTab === 'chatwa') renderWaChat();
          }
        } catch {}
      }, 3500);
    }

    const waPendingReplyQueues = new Map();

    function scheduleWaAutoReplyForClient(client, text, attachment = null, msgId = null) {
      if (!client) return;
      const key = String(client.id);
      let entry = waPendingReplyQueues.get(key);
      if (!entry) {
        entry = { client, items: [], timer: null };
        waPendingReplyQueues.set(key, entry);
      }
      entry.client = client;
      entry.items.push({ text: String(text || '').trim(), attachment, msgId });
      if (entry.timer) clearTimeout(entry.timer);

      // Wait 4.5s after the last bubble so multi-bubble questions are answered in 1 single efficient reply
      entry.timer = setTimeout(() => {
        waPendingReplyQueues.delete(key);
        const items = entry.items || [];
        if (items.length === 0) return;

        // Deduplicate identical lines while preserving order
        const seenLines = new Set();
        const mergedTexts = [];
        let latestAttachment = null;
        let latestMsgId = null;
        for (const it of items) {
          if (it.attachment) latestAttachment = it.attachment;
          if (it.msgId) latestMsgId = it.msgId;
          if (it.text) {
            const norm = it.text.toLowerCase().replace(/\s+/g, ' ').trim();
            if (!seenLines.has(norm)) {
              seenLines.add(norm);
              mergedTexts.push(it.text);
            }
          }
        }
        const combinedText = mergedTexts.join('\n');
        autoReplyToLiveWaClient(entry.client, combinedText, latestAttachment, latestMsgId);
      }, 4500);
    }

    async function autoReplyToLiveWaClient(client, incomingText, attachment = null, incomingMsgId = null) {
      const assignedAgent = resolveWaAgentForMessage(incomingText);
      // Do NOT auto-reply from a blank/unconfigured tab (no custom agent AND no API key)
      if (!hasAnyAiApiKey() && !assignedAgent) {
        console.warn('Auto-reply dilewati: tab ini belum memiliki Custom Agent atau API Key.');
        return;
      }
      const replyAgentName = assignedAgent ? assignedAgent.name : (getWaAdminAgent()?.name || profile.brandName || 'Admin AI');
      const autoCatatEl = document.getElementById('toggle-autocatat');
      const autoCatat = autoCatatEl ? autoCatatEl.checked : true;

      // Show "sedang menulis..." indicator inside the dashboard chat room
      const container = document.getElementById('wa-chat-messages');
      const typingId = 'live-typing-' + Date.now();
      if (container && currentTab === 'chatwa' && selectedWaClientId === client.id) {
        container.insertAdjacentHTML('beforeend', `
          <div id="${typingId}" class="flex justify-end">
            <div class="bg-emerald-600/30 border border-emerald-400/25 rounded-2xl rounded-br-sm px-3.5 py-2 flex items-center gap-2 text-[11px] text-emerald-200">
              <span>${escapeHtml(replyAgentName)} sedang menulis</span>
              <span class="flex items-center gap-1">
                <span class="w-1.5 h-1.5 rounded-full bg-emerald-300 typing-dot"></span>
                <span class="w-1.5 h-1.5 rounded-full bg-emerald-300 typing-dot"></span>
                <span class="w-1.5 h-1.5 rounded-full bg-emerald-300 typing-dot"></span>
              </span>
            </div>
          </div>
        `);
        container.scrollTop = container.scrollHeight;
      }

      // Short reading pause (debounce already waited 4.5s for burst bubbles)
      await new Promise(r => setTimeout(r, 1000 + Math.floor(Math.random() * 800)));

      let replyText = '';
      if (hasAnyAiApiKey()) {
        replyText = await callGeminiAccountingAI(incomingText, autoCatat, assignedAgent, attachment, client);
      } else {
        replyText = localAccountingParser(incomingText, autoCatat, assignedAgent, client, true);
      }

      const typingEl = document.getElementById(typingId);
      if (typingEl) typingEl.remove();

      if (!replyText) return;
      const mediaMatch = findMatchingAgentMedia(assignedAgent, incomingText);
      const replyTime = getCurrentTime();
      const replyTs = Date.now();
      client.messages.push({
        id: replyTs + 1,
        ts: replyTs,
        sender: 'ai',
        agentName: replyAgentName,
        text: replyText,
        attachment: mediaMatch ? { type: 'image', mimeType: mediaMatch.mimeType, dataUrl: mediaMatch.dataUrl, name: mediaMatch.title } : null,
        time: replyTime,
      });
      client.lastTime = replyTime;
      moveWaClientToTop(client, replyTs);
      saveState();
      renderWaClientList();
      if (currentTab === 'chatwa' && selectedWaClientId === client.id) renderWaChat();

      // Send reply (+ matched pricelist photo if any!) straight back to the real WhatsApp client
      if (client.jid) {
        try {
          const cleanWaBody = formatForWhatsApp(replyText);
          const showFooter = settings.waShowAiFooter !== false;
          const waText = (!showFooter || cleanWaBody.includes('Dijawab oleh Asisten AI'))
            ? cleanWaBody
            : `${cleanWaBody}\n\n_✨ Dijawab oleh Asisten AI_`;
          const payload = { jid: client.jid, text: waText, replyToMsgId: incomingMsgId || '' };
          if (mediaMatch && mediaMatch.base64) {
            payload.imageBase64 = mediaMatch.base64;
            payload.imageMimeType = mediaMatch.mimeType;
          }
          await fetch(`${getWaBridgeBaseUrl()}/api/wa/send`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
        } catch (err) {
          console.error('Gagal kirim balasan ke WA:', err);
        }
      }
    }

    // Close any modal when clicking outside (backdrop) or pressing Escape
    function setupModalDismissHandlers() {
      document.querySelectorAll('[id$="-modal"]').forEach(modal => {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) animateCloseModal(modal);
        });
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          document.querySelectorAll('[id$="-modal"]:not(.hidden)').forEach(modal => animateCloseModal(modal));
        }
      });
    }

    // =========================================================
    // KASIRKU — Kasir Ringan, Nota Digital, Kirim WA & Cetak
    // =========================================================
    const DEFAULT_KASIR_CATALOG = [
      { id: 1, name: 'Self Photo', price: 60000 },
      { id: 2, name: 'Self Box / Faceup', price: 75000 },
      { id: 3, name: 'Pas Foto', price: 50000 },
      { id: 4, name: 'Family Paket A', price: 250000 },
      { id: 5, name: 'Tambah Orang', price: 25000 },
      { id: 6, name: 'Cetak Tambahan 4R', price: 15000 },
    ];
    let kasirCatalog = JSON.parse(localStorage.getItem('aarya_kasir_catalog')) || JSON.parse(JSON.stringify(DEFAULT_KASIR_CATALOG));
    let kasirCategories = JSON.parse(localStorage.getItem('aarya_kasir_categories')) || [];
    let activeKasirCategoryFilter = '__all__';
    let kasirReceipts = JSON.parse(localStorage.getItem('aarya_kasir_receipts')) || [];
    let kasirCart = [];

    function saveKasirState(skipRemoteDb = false, immediate = false) {
      if (!skipRemoteDb) {
        lastLocalMutationAt = Date.now();
        dbHasPendingChanges = true;
      }
      try { localStorage.setItem('aarya_kasir_catalog', JSON.stringify(kasirCatalog)); } catch {}
      try { localStorage.setItem('aarya_kasir_categories', JSON.stringify(kasirCategories)); } catch {}
      try { localStorage.setItem('aarya_kasir_receipts', JSON.stringify(kasirReceipts)); } catch {}
      if (!skipRemoteDb) scheduleSqliteSync(immediate);
    }

    function toggleKasirCategoryManager() {
      const panel = document.getElementById('kasir-cat-manager');
      if (!panel) return;
      panel.classList.toggle('hidden');
      renderKasirCategoryUI();
      if (!panel.classList.contains('hidden')) {
        document.getElementById('kasir-new-category-input')?.focus();
      }
    }

    function addKasirCategory() {
      const input = document.getElementById('kasir-new-category-input');
      const name = (input?.value || '').trim();
      if (!name) return;
      if (kasirCategories.some(c => c.toLowerCase() === name.toLowerCase())) {
        showToast(`Kategori "${name}" sudah ada.`, 'info');
        return;
      }
      kasirCategories.push(name);
      saveKasirState();
      if (input) input.value = '';
      renderKasirCategoryUI();
      renderKasirCatalog();
      showToast(`Kategori "${name}" ditambahkan!`, 'success');
    }

    function renameKasirCategory(index) {
      const oldName = kasirCategories[index];
      if (!oldName) return;
      const next = (prompt('Ganti nama kategori:', oldName) || '').trim();
      if (!next || next === oldName) return;
      if (kasirCategories.some((c, i) => i !== index && c.toLowerCase() === next.toLowerCase())) {
        showToast(`Kategori "${next}" sudah ada.`, 'info');
        return;
      }
      kasirCategories[index] = next;
      kasirCatalog.forEach(item => {
        if ((item.category || '') === oldName) item.category = next;
      });
      if (activeKasirCategoryFilter === oldName) activeKasirCategoryFilter = next;
      saveKasirState();
      renderKasirCategoryUI();
      renderKasirCatalog();
      showToast(`Kategori diubah menjadi "${next}".`, 'success');
    }

    function deleteKasirCategoryByName(catName) {
      const idx = kasirCategories.findIndex(c => c === catName);
      if (idx !== -1) deleteKasirCategory(idx);
    }

    function deleteKasirCategory(index) {
      const name = kasirCategories[index];
      if (!name) return;
      const count = kasirCatalog.filter(it => (it.category || '') === name).length;
      if (!confirm(`Hapus kategori "${name}"?${count > 0 ? ` (${count} produk akan menjadi Tanpa Kategori.)` : ''}`)) return;
      kasirCategories.splice(index, 1);
      kasirCatalog.forEach(item => {
        if ((item.category || '') === name) item.category = '';
      });
      if (activeKasirCategoryFilter === name) activeKasirCategoryFilter = '__all__';
      saveKasirState();
      renderKasirCategoryUI();
      renderKasirCatalog();
      showToast(`Kategori "${name}" dihapus.`, 'info');
    }

    function setKasirCategoryFilter(cat) {
      activeKasirCategoryFilter = cat;
      renderKasirCategoryUI();
      renderKasirCatalog();
    }

    function renderKasirCategoryUI() {
      // Keep category selects synced (add form + edit form)
      const optionsHtml = `<option value="">Tanpa Kategori</option>` +
        kasirCategories.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
      const addSel = document.getElementById('kasir-cat-category');
      if (addSel) {
        const prev = addSel.value;
        addSel.innerHTML = optionsHtml;
        if (prev && kasirCategories.includes(prev)) addSel.value = prev;
        else if (activeKasirCategoryFilter !== '__all__' && activeKasirCategoryFilter !== '__none__' && kasirCategories.includes(activeKasirCategoryFilter)) {
          addSel.value = activeKasirCategoryFilter;
        }
      }
      const editSel = document.getElementById('kasir-edit-category');
      if (editSel) {
        const prev = editSel.value;
        editSel.innerHTML = optionsHtml;
        if (prev && kasirCategories.includes(prev)) editSel.value = prev;
      }

      // Manager chips
      const mgrList = document.getElementById('kasir-category-manager-list');
      if (mgrList) {
        if (kasirCategories.length === 0) {
          mgrList.innerHTML = `<span class="text-[11px] text-stone-400">Belum ada kategori custom. Tambahkan di atas sesuai jenis usaha Anda.</span>`;
        } else {
          mgrList.innerHTML = kasirCategories.map((c, idx) => {
            const count = kasirCatalog.filter(it => (it.category || '') === c).length;
            return `
              <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/5 border border-white/10 text-[11px] text-stone-200">
                <span>${escapeHtml(c)} <span class="text-stone-400">(${count})</span></span>
                <button type="button" onclick="renameKasirCategory(${idx})" class="text-stone-400 hover:text-sky-300" title="Ganti nama kategori">
                  <i data-lucide="pencil" class="w-3 h-3"></i>
                </button>
                <button type="button" onclick="deleteKasirCategory(${idx})" class="text-stone-400 hover:text-rose-300" title="Hapus kategori">
                  <i data-lucide="trash-2" class="w-3 h-3"></i>
                </button>
              </span>
            `;
          }).join('');
        }
      }

      // Filter tabs above grid
      const tabsEl = document.getElementById('kasirku-category-tabs');
      if (tabsEl) {
        const uncatCount = kasirCatalog.filter(it => !it.category || !kasirCategories.includes(it.category)).length;
        const tabCls = (active) => active
          ? 'px-3 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/25 text-emerald-200 border border-emerald-400/40 transition whitespace-nowrap'
          : 'px-3 py-1 rounded-full text-[11px] font-medium bg-white/5 text-stone-300 border border-white/10 hover:bg-white/10 transition whitespace-nowrap';

        let html = `<button type="button" onclick="setKasirCategoryFilter('__all__')" class="${tabCls(activeKasirCategoryFilter === '__all__')}">Semua (${kasirCatalog.length})</button>`;
        kasirCategories.forEach(c => {
          const cnt = kasirCatalog.filter(it => (it.category || '') === c).length;
          html += `<button type="button" onclick="setKasirCategoryFilter('${escapeHtml(c).replace(/'/g, '&#39;')}')" class="${tabCls(activeKasirCategoryFilter === c)}">${escapeHtml(c)} (${cnt})</button>`;
        });
        if (kasirCategories.length > 0 && uncatCount > 0) {
          html += `<button type="button" onclick="setKasirCategoryFilter('__none__')" class="${tabCls(activeKasirCategoryFilter === '__none__')}">Tanpa Kategori (${uncatCount})</button>`;
        }
        tabsEl.innerHTML = html;
      }

      safeRefreshIcons();
    }

    function openKasirCatalogEdit(id) {
      const item = kasirCatalog.find(c => c.id === id);
      if (!item) return;
      renderKasirCategoryUI();
      document.getElementById('kasir-edit-id').value = item.id;
      document.getElementById('kasir-edit-name').value = item.name;
      document.getElementById('kasir-edit-price').value = item.price;
      const editCostEl = document.getElementById('kasir-edit-cost');
      const editStockEl = document.getElementById('kasir-edit-stock');
      if (editCostEl) editCostEl.value = item.cost ? String(item.cost) : '';
      if (editStockEl) editStockEl.value = (item.stock !== undefined && item.stock !== null && item.stock !== '') ? String(item.stock) : '';
      const editSel = document.getElementById('kasir-edit-category');
      if (editSel) editSel.value = (item.category && kasirCategories.includes(item.category)) ? item.category : '';
      const form = document.getElementById('kasir-edit-form');
      if (form) form.classList.remove('hidden');
      document.getElementById('kasir-edit-name')?.focus();
    }

    function cancelKasirCatalogEdit() {
      document.getElementById('kasir-edit-form')?.classList.add('hidden');
      const idEl = document.getElementById('kasir-edit-id');
      if (idEl) idEl.value = '';
    }

    function saveKasirCatalogEdit(e) {
      e.preventDefault();
      const id = Number(document.getElementById('kasir-edit-id')?.value || 0);
      const name = (document.getElementById('kasir-edit-name')?.value || '').trim();
      const price = Number(document.getElementById('kasir-edit-price')?.value || 0);
      const costRaw = document.getElementById('kasir-edit-cost')?.value ?? '';
      const stockRaw = document.getElementById('kasir-edit-stock')?.value ?? '';
      const category = (document.getElementById('kasir-edit-category')?.value || '').trim();
      if (!id || !name || price <= 0) return;
      const item = kasirCatalog.find(c => c.id === id);
      if (!item) return;
      item.name = name;
      item.price = price;
      item.cost = costRaw !== '' ? Math.max(0, Number(costRaw)) : 0;
      item.stock = stockRaw !== '' ? Math.max(0, Math.floor(Number(stockRaw))) : null;
      item.category = category;
      saveKasirState(false, true);
      cancelKasirCatalogEdit();
      renderKasirCategoryUI();
      renderKasirCatalog();
      showToast(`Produk "${name}" berhasil diperbarui!`, 'success');
    }

    function switchKeuanganSubtab(sub = 'laporan') {
      switchTab(sub === 'kasirku' ? 'kasirku' : 'keuangan');
    }

    function generateKasirInvoiceNo() {
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const seq = String((kasirReceipts.length || 0) + 1).padStart(3, '0');
      return `INV-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${seq}`;
    }

    function renderKasirku() {
      const invEl = document.getElementById('kasirku-invoice-no');
      if (invEl) invEl.textContent = generateKasirInvoiceNo();
      renderKasirCategoryUI();
      renderKasirCatalog();
      renderKasirCart();
      renderKasirReceipts();
      renderKasirShiftSummary();
      const todayIso = new Date().toISOString().slice(0, 10);
      const todayTotal = kasirReceipts
        .filter(r => r.date === todayIso)
        .reduce((s, r) => s + (Number(r.paidAmount) || 0), 0);
      const sumEl = document.getElementById('kasirku-today-summary');
      if (sumEl) sumEl.textContent = `Kasirku hari ini: ${formatRupiah(todayTotal)}`;
    }

    let pendingKasirNewImage = '';
    let editingKasirImageItemId = null;

    function compressKasirImage(file) {
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = (evt) => {
          const img = new Image();
          img.onload = () => {
            const maxDim = 360;
            let w = img.width;
            let h = img.height;
            if (w > maxDim || h > maxDim) {
              if (w >= h) {
                h = Math.round((h * maxDim) / w);
                w = maxDim;
              } else {
                w = Math.round((w * maxDim) / h);
                h = maxDim;
              }
            }
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL('image/jpeg', 0.78));
          };
          img.onerror = () => resolve('');
          img.src = String(evt.target.result || '');
        };
        reader.onerror = () => resolve('');
        reader.readAsDataURL(file);
      });
    }

    async function handleKasirNewImageSelect(e) {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        showToast('Pilih file gambar (JPG, PNG, WebP).', 'error');
        return;
      }
      const dataUrl = await compressKasirImage(file);
      if (!dataUrl) {
        showToast('Gagal memproses gambar.', 'error');
        return;
      }
      pendingKasirNewImage = dataUrl;
      const wrap = document.getElementById('kasir-cat-img-preview-wrap');
      const prev = document.getElementById('kasir-cat-img-preview');
      const lbl = document.getElementById('kasir-cat-img-label');
      if (prev) prev.src = dataUrl;
      if (wrap) {
        wrap.classList.remove('hidden');
        wrap.classList.add('flex');
      }
      if (lbl) lbl.textContent = 'Ganti';
      e.target.value = '';
    }

    function clearKasirNewImage() {
      pendingKasirNewImage = '';
      const wrap = document.getElementById('kasir-cat-img-preview-wrap');
      const prev = document.getElementById('kasir-cat-img-preview');
      const lbl = document.getElementById('kasir-cat-img-label');
      if (prev) prev.src = '';
      if (wrap) {
        wrap.classList.add('hidden');
        wrap.classList.remove('flex');
      }
      if (lbl) lbl.textContent = 'Foto';
    }

    function pickKasirItemImage(id) {
      editingKasirImageItemId = id;
      const picker = document.getElementById('kasir-item-img-picker');
      if (picker) picker.click();
    }

    async function handleKasirExistingImageChange(e) {
      const file = e.target.files?.[0];
      const targetId = editingKasirImageItemId;
      e.target.value = '';
      editingKasirImageItemId = null;
      if (!file || !targetId) return;
      if (!file.type.startsWith('image/')) {
        showToast('Pilih file gambar (JPG, PNG, WebP).', 'error');
        return;
      }
      const dataUrl = await compressKasirImage(file);
      if (!dataUrl) return;
      const item = kasirCatalog.find(c => c.id === targetId);
      if (!item) return;
      item.image = dataUrl;
      saveKasirState();
      renderKasirCatalog();
      showToast(`Foto untuk "${item.name}" berhasil disimpan!`, 'success');
    }

    function renderKasirItemCard(item) {
      return `
        <div onclick="addKasirCartItem(${item.id})" class="group relative cursor-pointer p-2.5 rounded-2xl bg-white/[0.05] hover:bg-emerald-500/15 border border-white/10 hover:border-emerald-400/40 transition flex flex-col justify-between gap-2 overflow-hidden">
          <div class="absolute top-2 right-2 z-10 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition">
            <button type="button" onclick="event.stopPropagation(); openKasirCatalogEdit(${item.id})" title="Edit nama, harga &amp; kategori" class="w-6 h-6 rounded-full bg-black/65 hover:bg-black/85 text-stone-200 hover:text-sky-300 flex items-center justify-center border border-white/15">
              <i data-lucide="pencil" class="w-3 h-3"></i>
            </button>
            <button type="button" onclick="event.stopPropagation(); pickKasirItemImage(${item.id})" title="${item.image ? 'Ganti foto paket' : 'Tambah foto paket'}" class="w-6 h-6 rounded-full bg-black/65 hover:bg-black/85 text-stone-200 hover:text-emerald-300 flex items-center justify-center border border-white/15">
              <i data-lucide="camera" class="w-3 h-3"></i>
            </button>
            <button type="button" onclick="event.stopPropagation(); deleteKasirCatalogItem(${item.id})" title="Hapus paket" class="w-6 h-6 rounded-full bg-black/65 hover:bg-black/85 text-stone-200 hover:text-rose-300 flex items-center justify-center border border-white/15 text-xs leading-none">×</button>
          </div>
          ${item.image
            ? `<div class="w-full h-24 rounded-xl overflow-hidden bg-black/30 border border-white/10">
                 <img src="${item.image}" alt="${escapeHtml(item.name)}" class="w-full h-full object-cover group-hover:scale-105 transition duration-300" />
               </div>`
            : `<button type="button" onclick="event.stopPropagation(); pickKasirItemImage(${item.id})" title="Klik untuk tambah foto paket" class="w-full h-16 rounded-xl bg-black/25 hover:bg-black/40 border border-dashed border-white/15 flex items-center justify-center gap-1.5 text-[10px] text-stone-400 hover:text-emerald-300 transition">
                 <i data-lucide="image-plus" class="w-3.5 h-3.5"></i>
                 <span>Foto</span>
               </button>`
          }
          <div class="min-w-0 px-0.5">
            <p class="text-xs font-semibold text-white truncate">${escapeHtml(item.name)}</p>
            <div class="flex items-center justify-between gap-1 mt-0.5">
              <p class="text-xs font-bold text-emerald-300">${formatRupiah(item.price)}</p>
              ${(item.stock !== undefined && item.stock !== null && item.stock !== '')
                ? `<span class="px-1.5 py-0.5 rounded-full text-[9px] font-semibold ${Number(item.stock) <= 0 ? 'bg-rose-500/20 text-rose-300 border border-rose-400/30' : 'bg-white/10 text-stone-300'}">${Number(item.stock) <= 0 ? 'Habis' : `Stok ${item.stock}`}</span>`
                : ''}
            </div>
          </div>
        </div>
      `;
    }

    function renderKasirCatalog() {
      const container = document.getElementById('kasirku-catalog-grid');
      if (!container) return;

      if (kasirCatalog.length === 0) {
        container.innerHTML = `<p class="text-xs text-stone-400 text-center py-6">Belum ada produk. Tambahkan produk di bawah.</p>`;
        return;
      }

      const searchQ = (document.getElementById('kasir-search-input')?.value || '').trim().toLowerCase();
      const sourceList = searchQ
        ? kasirCatalog.filter(it => `${it.name || ''} ${it.category || ''}`.toLowerCase().includes(searchQ))
        : kasirCatalog;

      if (sourceList.length === 0) {
        container.innerHTML = `<p class="text-xs text-stone-400 text-center py-6">Produk "${escapeHtml(searchQ)}" tidak ditemukan.</p>`;
        return;
      }

      // Single category view (filtered)
      if (activeKasirCategoryFilter !== '__all__') {
        const filtered = sourceList.filter(item => {
          if (activeKasirCategoryFilter === '__none__') {
            return !item.category || !kasirCategories.includes(item.category);
          }
          return (item.category || '') === activeKasirCategoryFilter;
        });
        if (filtered.length === 0) {
          container.innerHTML = `<p class="text-xs text-stone-400 text-center py-6">Belum ada produk di kategori ini.</p>`;
          return;
        }
        container.innerHTML = `<div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">${filtered.map(renderKasirItemCard).join('')}</div>`;
        safeRefreshIcons();
        return;
      }

      // "Semua" view: group neatly by user categories when categories exist
      if (kasirCategories.length === 0) {
        container.innerHTML = `<div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">${sourceList.map(renderKasirItemCard).join('')}</div>`;
        safeRefreshIcons();
        return;
      }

      const groups = [];
      kasirCategories.forEach((cat, idx) => {
        const items = sourceList.filter(it => (it.category || '') === cat);
        if (items.length > 0) groups.push({ label: cat, items, catIndex: idx });
      });
      const uncategorized = sourceList.filter(it => !it.category || !kasirCategories.includes(it.category));
      if (uncategorized.length > 0) {
        groups.push({ label: 'Lainnya', items: uncategorized, catIndex: -1 });
      }

      container.innerHTML = groups.map(g => `
        <div class="space-y-2">
          <div class="flex items-center justify-between px-1">
            <h3 class="text-[11px] font-semibold text-stone-300 uppercase tracking-wider">${escapeHtml(g.label)}</h3>
            <div class="flex items-center gap-2">
              <span class="text-[10px] text-stone-500">${g.items.length} item</span>
              ${g.catIndex >= 0 ? `<button type="button" onclick="deleteKasirCategory(${g.catIndex})" class="text-stone-500 hover:text-rose-300 transition inline-flex items-center gap-1 text-[10px]" title="Hapus kategori ${escapeHtml(g.label)}"><i data-lucide="trash-2" class="w-3 h-3"></i></button>` : ''}
            </div>
          </div>
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            ${g.items.map(renderKasirItemCard).join('')}
          </div>
        </div>
      `).join('');
      safeRefreshIcons();
    }

    function addKasirCatalogItem(e) {
      e.preventDefault();
      const nameEl = document.getElementById('kasir-cat-name');
      const priceEl = document.getElementById('kasir-cat-price');
      const costEl = document.getElementById('kasir-cat-cost');
      const stockEl = document.getElementById('kasir-cat-stock');
      const catEl = document.getElementById('kasir-cat-category');
      const name = (nameEl?.value || '').trim();
      const price = Number(priceEl?.value || 0);
      const cost = costEl && costEl.value !== '' ? Math.max(0, Number(costEl.value)) : 0;
      const stock = stockEl && stockEl.value !== '' ? Math.max(0, Math.floor(Number(stockEl.value))) : null;
      const category = (catEl?.value || '').trim();
      if (!name || price <= 0) return;
      kasirCatalog.push({ id: Date.now(), name, price, cost, stock, category, image: pendingKasirNewImage || '' });
      saveKasirState(false, true);
      if (nameEl) nameEl.value = '';
      if (priceEl) priceEl.value = '';
      if (costEl) costEl.value = '';
      if (stockEl) stockEl.value = '';
      clearKasirNewImage();
      renderKasirCategoryUI();
      renderKasirCatalog();
      showToast(`Produk "${name}" ditambahkan ke Kasirku!`, 'success');
    }

    function deleteKasirCatalogItem(id) {
      kasirCatalog = kasirCatalog.filter(c => c.id !== id);
      saveKasirState(false, true);
      renderKasirCategoryUI();
      renderKasirCatalog();
    }

    function addKasirCartItem(catalogId) {
      const item = kasirCatalog.find(c => c.id === catalogId);
      if (!item) return;
      const hasStock = item.stock !== undefined && item.stock !== null && item.stock !== '';
      const existing = kasirCart.find(c => (c.catalogId && c.catalogId === item.id) || (c.name === item.name && c.price === item.price));
      if (hasStock) {
        const nextQty = (existing ? existing.qty : 0) + 1;
        if (Number(item.stock) <= 0) {
          showToast(`Stok "${item.name}" habis! Edit produk untuk menambah stok.`, 'error');
          return;
        }
        if (nextQty > Number(item.stock)) {
          showToast(`Stok "${item.name}" hanya tersisa ${item.stock}.`, 'info');
          return;
        }
      }
      if (existing) existing.qty += 1;
      else kasirCart.push({ id: Date.now() + Math.random(), catalogId: item.id, name: item.name, price: Number(item.price), cost: Number(item.cost || 0), qty: 1 });
      renderKasirCart();
    }

    function addKasirManualItem(e) {
      e.preventDefault();
      const nameEl = document.getElementById('kasir-man-name');
      const priceEl = document.getElementById('kasir-man-price');
      const name = (nameEl?.value || '').trim();
      const price = Number(priceEl?.value || 0);
      if (!name) return;
      kasirCart.push({ id: Date.now() + Math.random(), name, price, qty: 1 });
      if (nameEl) nameEl.value = '';
      if (priceEl) priceEl.value = '';
      renderKasirCart();
    }

    function changeKasirCartQty(idx, delta) {
      if (!kasirCart[idx]) return;
      kasirCart[idx].qty += delta;
      if (kasirCart[idx].qty <= 0) kasirCart.splice(idx, 1);
      renderKasirCart();
    }

    function clearKasirCart() {
      kasirCart = [];
      const d = document.getElementById('kasir-discount');
      const dp = document.getElementById('kasir-dp-amount');
      const cr = document.getElementById('kasir-cash-received');
      const n = document.getElementById('kasir-cust-name');
      const p = document.getElementById('kasir-cust-phone');
      if (d) d.value = '0';
      if (dp) dp.value = '0';
      if (cr) cr.value = '0';
      if (n) n.value = '';
      if (p) p.value = '';
      renderKasirCart();
    }

    function setKasirQuickCash(val) {
      const { total } = getKasirComputed();
      const cr = document.getElementById('kasir-cash-received');
      if (!cr) return;
      cr.value = val === 'exact' ? String(total) : String(Number(val || 0));
      renderKasirCart();
    }

    function getKasirComputed() {
      const subtotal = kasirCart.reduce((s, it) => s + (Number(it.price) * Number(it.qty)), 0);
      const costTotal = kasirCart.reduce((s, it) => s + (Number(it.cost || 0) * Number(it.qty)), 0);
      const discount = Math.max(0, Number(document.getElementById('kasir-discount')?.value || 0));
      const total = Math.max(0, subtotal - discount);
      const grossProfit = total - costTotal;
      const status = document.querySelector('input[name="kasir-status"]:checked')?.value || 'Lunas';
      const method = document.querySelector('input[name="kasir-method"]:checked')?.value || 'Cash';
      const dpInput = Math.max(0, Number(document.getElementById('kasir-dp-amount')?.value || 0));
      const paidAmount = status === 'Lunas' ? total : (status === 'DP' ? Math.min(dpInput, total) : 0);
      const remaining = Math.max(0, total - paidAmount);
      const cashReceived = Math.max(0, Number(document.getElementById('kasir-cash-received')?.value || 0));
      const changeAmount = (status === 'Lunas' && method === 'Cash' && cashReceived > 0)
        ? Math.max(0, cashReceived - total)
        : 0;
      return { subtotal, costTotal, grossProfit, discount, total, status, method, paidAmount, remaining, cashReceived, changeAmount };
    }

    function renderKasirCart() {
      const list = document.getElementById('kasirku-cart-list');
      if (!list) return;
      if (kasirCart.length === 0) {
        list.innerHTML = `<p class="text-[11px] text-stone-400 text-center py-6">Klik paket di kiri untuk mulai membuat nota Kasirku.</p>`;
      } else {
        list.innerHTML = kasirCart.map((it, idx) => `
          <div class="flex items-center justify-between gap-2 bg-white/[0.04] rounded-xl px-2.5 py-2 text-xs">
            <div class="min-w-0 flex-1">
              <p class="font-medium text-white truncate">${escapeHtml(it.name)}</p>
              <p class="text-[10px] text-stone-400">${formatRupiah(it.price)} × ${it.qty}</p>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button type="button" onclick="changeKasirCartQty(${idx}, -1)" class="w-6 h-6 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs">-</button>
              <span class="w-4 text-center text-[11px] text-white">${it.qty}</span>
              <button type="button" onclick="changeKasirCartQty(${idx}, 1)" class="w-6 h-6 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs">+</button>
              <span class="w-20 text-right font-semibold text-emerald-300 text-[11px]">${formatRupiah(it.price * it.qty)}</span>
            </div>
          </div>
        `).join('');
      }
      const { total, status, method, remaining, changeAmount } = getKasirComputed();
      const totalEl = document.getElementById('kasirku-total');
      const dpWrap = document.getElementById('kasir-dp-wrap');
      const remEl = document.getElementById('kasirku-remaining');
      const cashWrap = document.getElementById('kasir-cash-wrap');
      const changeEl = document.getElementById('kasir-cash-change');
      if (totalEl) totalEl.textContent = formatRupiah(total);
      if (dpWrap) dpWrap.classList.toggle('hidden', status !== 'DP');
      if (remEl) remEl.textContent = formatRupiah(remaining);
      if (cashWrap) cashWrap.classList.toggle('hidden', !(status === 'Lunas' && method === 'Cash'));
      if (changeEl) changeEl.textContent = formatRupiah(changeAmount);
    }

    function buildKasirReceiptObject() {
      const { subtotal, costTotal, grossProfit, discount, total, status, method, paidAmount, remaining, cashReceived, changeAmount } = getKasirComputed();
      return {
        id: Date.now(),
        invoiceNo: generateKasirInvoiceNo(),
        date: new Date().toISOString().slice(0, 10),
        time: getCurrentTime(),
        customerName: (document.getElementById('kasir-cust-name')?.value || '').trim() || 'Pelanggan',
        customerPhone: (document.getElementById('kasir-cust-phone')?.value || '').trim(),
        items: kasirCart.map(it => ({ ...it })),
        subtotal,
        costTotal,
        grossProfit,
        discount,
        total,
        status,
        method,
        paidAmount,
        remaining,
        cashReceived,
        changeAmount,
      };
    }

    function createKasirReceiptFromClosing(parsed, bookingTitle, validDate, bookingNotes, activeClient, autoCatat = true) {
      try {
        if (!Array.isArray(kasirReceipts)) kasirReceipts = [];
        const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
        let items = rawItems
          .map((it, idx) => {
            const name = String(it?.name || '').trim();
            const qty = Math.max(1, Number(it?.qty || 1));
            let price = Number(it?.price || 0);
            if ((!price || price <= 0) && name && Array.isArray(kasirCatalog)) {
              const matched = kasirCatalog.find(p => p.name.toLowerCase() === name.toLowerCase() || name.toLowerCase().includes(p.name.toLowerCase()));
              if (matched) price = Number(matched.price || 0);
            }
            if (!name || price <= 0) return null;
            return { id: Date.now() + idx + Math.random(), name, price, qty };
          })
          .filter(Boolean);

        // Fallback: try matching from catalog using booking title/notes, or use parsed.amount
        if (items.length === 0) {
          const fallbackAmt = Number(parsed?.amount || 0);
          let fallbackName = String(bookingTitle || 'Paket Closing WA').replace(/^Booking:\s*/i, '').trim();
          const pkgMatch = String(bookingNotes || '').match(/Paket\s*:\s*(.+)/i);
          if (pkgMatch && pkgMatch[1]) fallbackName = pkgMatch[1].trim();
          let matchedPrice = fallbackAmt;
          if ((!matchedPrice || matchedPrice <= 0) && Array.isArray(kasirCatalog)) {
            const hay = `${fallbackName} ${bookingTitle || ''}`.toLowerCase();
            const matched = kasirCatalog.find(p => hay.includes(p.name.toLowerCase()));
            if (matched) {
              fallbackName = matched.name;
              matchedPrice = Number(matched.price || 0);
            }
          }
          if (matchedPrice > 0) {
            items = [{ id: Date.now() + Math.random(), name: fallbackName || 'Paket Closing WA', price: matchedPrice, qty: 1 }];
          }
        }

        if (items.length === 0) return null;

        const subtotal = items.reduce((s, it) => s + Number(it.price) * Number(it.qty), 0);
        const total = subtotal;
        if (total <= 0) return null;

        const rawStatus = String(parsed?.status || '').trim().toLowerCase();
        let paidAmount = Math.max(0, Number(parsed?.paidAmount || 0));
        if (paidAmount > total) paidAmount = total;
        if (rawStatus === 'lunas' && paidAmount === 0) paidAmount = total;

        let status = 'Belum Lunas';
        if (paidAmount >= total) {
          status = 'Lunas';
          paidAmount = total;
        } else if (paidAmount > 0) {
          status = 'DP';
        }
        const remaining = Math.max(0, total - paidAmount);

        const nameMatch = String(bookingNotes || '').match(/Nama\s*:\s*(.+)/i);
        const waMatch = String(bookingNotes || '').match(/No\s*WA\s*:\s*(.+)/i);
        const customerName = (activeClient?.name || nameMatch?.[1] || 'Pelanggan WA').trim();
        const customerPhone = (activeClient?.phone || waMatch?.[1] || '').trim();

        const isDup = kasirReceipts.some(r =>
          r.date === validDate &&
          r.customerName === customerName &&
          Number(r.total) === total &&
          r.source === 'WA Closing AI'
        );
        if (isDup) return null;

        const receipt = {
          id: Date.now() + 5,
          invoiceNo: generateKasirInvoiceNo(),
          date: validDate || new Date().toISOString().slice(0, 10),
          time: getCurrentTime(),
          customerName,
          customerPhone,
          items,
          subtotal,
          discount: 0,
          total,
          status,
          method: 'Transfer',
          paidAmount,
          remaining,
          source: 'WA Closing AI',
        };
        kasirReceipts.unshift(receipt);

        // Only record paid amount to transactions (avoid double-counting when user later clicks "Lunasi")
        if (autoCatat && paidAmount > 0) {
          transactions.push({
            id: Date.now() + 6,
            date: receipt.date,
            desc: `${status === 'DP' ? 'DP ' : ''}Closing WA ${receipt.invoiceNo} — ${customerName}`,
            category: 'Penjualan',
            type: 'pemasukan',
            amount: paidAmount,
            source: 'WA Closing AI',
          });
          saveState(false, true);
          if (typeof renderProfileFinanceSummary === 'function') renderProfileFinanceSummary();
        }

        saveKasirState(false, true);
        if (typeof renderKasirku === 'function') renderKasirku();
        return receipt;
      } catch (err) {
        console.error('Gagal membuat nota Kasirku otomatis:', err);
        return null;
      }
    }

    function saveKasirReceipt() {
      if (kasirCart.length === 0) {
        showToast('Masukkan minimal 1 item ke nota Kasirku.', 'error');
        return;
      }
      const receipt = buildKasirReceiptObject();
      // Deduct catalog stock when item has finite stock
      receipt.items.forEach(it => {
        const catItem = kasirCatalog.find(c => (it.catalogId && c.id === it.catalogId) || (c.name === it.name && Number(c.price) === Number(it.price)));
        if (catItem && catItem.stock !== undefined && catItem.stock !== null && catItem.stock !== '') {
          catItem.stock = Math.max(0, Number(catItem.stock) - Number(it.qty || 1));
        }
      });
      kasirReceipts.unshift(receipt);
      if (receipt.paidAmount > 0) {
        const descPrefix = receipt.status === 'DP' ? `DP Nota ${receipt.invoiceNo}` : `Nota ${receipt.invoiceNo}`;
        transactions.push({
          id: Date.now() + 3,
          date: receipt.date,
          desc: `${descPrefix} — ${receipt.customerName} (${receipt.method})`,
          category: 'Penjualan',
          type: 'pemasukan',
          amount: Number(receipt.paidAmount),
          source: 'Kasirku',
        });
      }
      saveKasirState(false, true);
      saveState(false, true);
      clearKasirCart();
      renderAll();
      renderKasirku();
      showToast(`✅ Nota ${receipt.invoiceNo} tersimpan (${receipt.status}) & tercatat ke Keuangan!`, 'success');
    }

    function renderKasirShiftSummary() {
      const todayIso = new Date().toISOString().slice(0, 10);
      const todayReceipts = (kasirReceipts || []).filter(r => r.date === todayIso);
      const omzet = todayReceipts.reduce((s, r) => s + (Number(r.paidAmount) || 0), 0);
      const profit = todayReceipts.reduce((s, r) => {
        if (typeof r.grossProfit === 'number') return s + r.grossProfit;
        const cost = (r.items || []).reduce((cs, it) => cs + (Number(it.cost || 0) * Number(it.qty || 1)), 0);
        return s + ((Number(r.total) || 0) - cost);
      }, 0);
      const cashTot = todayReceipts.filter(r => r.method === 'Cash').reduce((s, r) => s + (Number(r.paidAmount) || 0), 0);
      const qrisTot = todayReceipts.filter(r => r.method === 'QRIS').reduce((s, r) => s + (Number(r.paidAmount) || 0), 0);
      const tfTot = todayReceipts.filter(r => r.method === 'Transfer').reduce((s, r) => s + (Number(r.paidAmount) || 0), 0);

      const elOmzet = document.getElementById('kasir-kpi-omzet');
      const elCount = document.getElementById('kasir-kpi-count');
      const elProfit = document.getElementById('kasir-kpi-profit');
      const elMeth = document.getElementById('kasir-kpi-methods');
      if (elOmzet) elOmzet.textContent = formatRupiah(omzet);
      if (elCount) elCount.textContent = `${todayReceipts.length} nota`;
      if (elProfit) elProfit.textContent = formatRupiah(profit);
      if (elMeth) elMeth.textContent = `${formatShortRupiah(cashTot)} / ${formatShortRupiah(qrisTot)} / ${formatShortRupiah(tfTot)}`;
    }

    function toggleKasirExpenseBox() {
      const box = document.getElementById('kasir-expense-box');
      if (!box) return;
      box.classList.toggle('hidden');
      if (!box.classList.contains('hidden')) {
        document.getElementById('kasir-exp-desc')?.focus();
      }
    }

    function addKasirExpense(e) {
      e.preventDefault();
      const descEl = document.getElementById('kasir-exp-desc');
      const catEl = document.getElementById('kasir-exp-cat');
      const amtEl = document.getElementById('kasir-exp-amount');
      const desc = (descEl?.value || '').trim();
      const category = catEl?.value || 'Operasional';
      const amount = Number(amtEl?.value || 0);
      if (!desc || amount <= 0) return;

      transactions.push({
        id: Date.now() + 2,
        date: new Date().toISOString().slice(0, 10),
        desc: `[Kasir] ${desc}`,
        category,
        type: 'pengeluaran',
        amount,
        source: 'Kasirku',
      });
      saveState(false, true);
      renderAll();
      renderKasirShiftSummary();
      if (descEl) descEl.value = '';
      if (amtEl) amtEl.value = '';
      document.getElementById('kasir-expense-box')?.classList.add('hidden');
      showToast(`Kas keluar ${formatRupiah(amount)} tercatat ke Keuangan!`, 'info');
    }

    function settleKasirReceipt(id) {
      const r = kasirReceipts.find(x => x.id === id);
      if (!r || r.remaining <= 0) return;
      const payNow = Number(r.remaining);
      r.paidAmount = Number(r.total);
      r.remaining = 0;
      r.status = 'Lunas';
      transactions.push({
        id: Date.now() + 4,
        date: new Date().toISOString().slice(0, 10),
        desc: `Pelunasan ${r.invoiceNo} — ${r.customerName}`,
        category: 'Penjualan',
        type: 'pemasukan',
        amount: payNow,
        source: 'Kasirku',
      });
      saveKasirState(false, true);
      saveState(false, true);
      renderAll();
      renderKasirku();
      showToast(`Nota ${r.invoiceNo} dilunasi (${formatRupiah(payNow)})!`, 'success');
    }

    function deleteKasirReceipt(id) {
      if (!confirm('Hapus nota ini dari riwayat Kasirku?')) return;
      kasirReceipts = kasirReceipts.filter(x => x.id !== id);
      saveKasirState(false, true);
      renderKasirku();
    }

    function formatKasirWaMessage(r) {
      const brand = profile.brandName || 'Whoof Agent';
      const lines = [
        `*NOTA PEMBAYARAN — ${brand.toUpperCase()}*`,
        `No: ${r.invoiceNo}`,
        `Tanggal: ${r.date} ${r.time || ''}`,
        `Pelanggan: ${r.customerName}`,
        `------------------------`,
        ...r.items.map(it => `• ${it.name} (${it.qty}x) — ${formatRupiah(it.price * it.qty)}`),
        `------------------------`,
      ];
      if (r.discount > 0) lines.push(`Diskon: -${formatRupiah(r.discount)}`);
      lines.push(`*Total: ${formatRupiah(r.total)}*`);
      lines.push(`Status: *${r.status}* (${r.method})`);
      if (r.status === 'DP') {
        lines.push(`Dibayar (DP): ${formatRupiah(r.paidAmount)}`);
        lines.push(`Sisa Tagihan: ${formatRupiah(r.remaining)}`);
      }
      lines.push('', `Terima kasih telah mempercayakan layanan kami! 🙏`);
      return lines.join('\n');
    }

    function openWaForReceipt(r) {
      const digits = String(r.customerPhone || '').replace(/\D/g, '');
      const waPhone = digits.startsWith('0') ? '62' + digits.slice(1) : digits;
      const text = encodeURIComponent(formatKasirWaMessage(r));
      const url = waPhone ? `https://wa.me/${waPhone}?text=${text}` : `https://wa.me/?text=${text}`;
      window.open(url, '_blank', 'noopener');
    }

    function sendActiveKasirToWa() {
      if (kasirCart.length === 0) {
        showToast('Isi nota terlebih dahulu sebelum mengirim ke WA.', 'error');
        return;
      }
      openWaForReceipt(buildKasirReceiptObject());
    }

    function sendSavedKasirToWa(id) {
      const r = kasirReceipts.find(x => x.id === id);
      if (r) openWaForReceipt(r);
    }

    let kasirReceiptConfig = (() => {
      try {
        return JSON.parse(localStorage.getItem('whoof_kasir_receipt_cfg_v1')) || {};
      } catch {
        return {};
      }
    })();

    function toggleKasirReceiptSettings() {
      const panel = document.getElementById('kasir-receipt-settings-panel');
      if (!panel) return;
      panel.classList.toggle('hidden');
      renderKasirReceiptConfigUI();
    }

    function renderKasirReceiptConfigUI() {
      const prev = document.getElementById('kasir-rcp-logo-preview');
      const nameEl = document.getElementById('kasir-rcp-store-name');
      const subEl = document.getElementById('kasir-rcp-subtitle');
      const footEl = document.getElementById('kasir-rcp-footer');
      if (nameEl && document.activeElement !== nameEl) nameEl.value = kasirReceiptConfig.storeName || '';
      if (subEl && document.activeElement !== subEl) subEl.value = kasirReceiptConfig.subtitle || '';
      if (footEl && document.activeElement !== footEl) footEl.value = kasirReceiptConfig.footer || '';
      if (prev) {
        if (kasirReceiptConfig.logo) {
          prev.innerHTML = `<img src="${kasirReceiptConfig.logo}" alt="Logo Struk" class="w-full h-full object-contain bg-white p-1" />`;
        } else {
          prev.textContent = 'Logo';
        }
      }
      safeRefreshIcons();
    }

    function saveKasirReceiptConfig() {
      kasirReceiptConfig.storeName = (document.getElementById('kasir-rcp-store-name')?.value || '').trim();
      kasirReceiptConfig.subtitle = (document.getElementById('kasir-rcp-subtitle')?.value || '').trim();
      kasirReceiptConfig.footer = (document.getElementById('kasir-rcp-footer')?.value || '').trim();
      try { localStorage.setItem('whoof_kasir_receipt_cfg_v1', JSON.stringify(kasirReceiptConfig)); } catch {}
      scheduleSqliteSync();
    }

    async function handleKasirReceiptLogoUpload(e) {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        showToast('Pilih file gambar (PNG, JPG, WebP).', 'error');
        return;
      }
      const dataUrl = await compressKasirImage(file);
      if (!dataUrl) {
        showToast('Gagal memproses logo struk.', 'error');
        return;
      }
      kasirReceiptConfig.logo = dataUrl;
      saveKasirReceiptConfig();
      renderKasirReceiptConfigUI();
      showToast('Logo struk berhasil diperbarui!', 'success');
    }

    function useBrandLogoForReceipt() {
      const brandLogo = profile.photoUrl || 'logo.png';
      kasirReceiptConfig.logo = brandLogo;
      saveKasirReceiptConfig();
      renderKasirReceiptConfigUI();
      showToast('Logo profil diterapkan ke struk!', 'success');
    }

    function removeKasirReceiptLogo() {
      kasirReceiptConfig.logo = '';
      saveKasirReceiptConfig();
      renderKasirReceiptConfigUI();
      showToast('Logo struk dihapus.', 'info');
    }

    function printReceiptWindow(r) {
      const brand = (kasirReceiptConfig.storeName || '').trim() || profile.brandName || 'Whoof Agent';
      const subtitle = (kasirReceiptConfig.subtitle || '').trim();
      const footer = (kasirReceiptConfig.footer || '').trim() || 'Terima kasih! 🙏';
      const logoSrc = (kasirReceiptConfig.logo || '').trim();
      const logoHtml = logoSrc
        ? `<div style="text-align:center;margin-bottom:8px"><img src="${logoSrc}" alt="Logo" style="max-height:64px;max-width:160px;object-fit:contain;display:inline-block" /></div>`
        : '';
      const subHtml = subtitle
        ? `<p style="text-align:center;font-size:11px;color:#444;margin-bottom:6px">${escapeHtml(subtitle)}</p>`
        : '';
      const rows = r.items.map(it => `<tr><td>${escapeHtml(it.name)} x${it.qty}</td><td style="text-align:right">${formatRupiah(it.price * it.qty)}</td></tr>`).join('');
      const w = window.open('', '_blank', 'width=380,height=600');
      if (!w) {
        showToast('Popup diblokir browser. Izinkan popup untuk cetak struk.', 'error');
        return;
      }
      w.document.write(`<!DOCTYPE html><html><head><title>${escapeHtml(r.invoiceNo)}</title><style>body{font-family:monospace;padding:18px;font-size:12px;color:#111}h2{margin:0 0 4px;text-align:center}p{margin:2px 0}table{width:100%;border-collapse:collapse;margin:10px 0}td{padding:4px 0;border-bottom:1px dashed #ccc}.tot{font-weight:bold;font-size:14px;border-top:2px solid #111;padding-top:6px;margin-top:6px;display:flex;justify-content:space-between}</style></head><body>${logoHtml}<h2>${escapeHtml(brand)}</h2>${subHtml}<p style="text-align:center">${escapeHtml(r.invoiceNo)} • ${escapeHtml(r.date)} ${escapeHtml(r.time || '')}</p><hr/><p>Pelanggan: <b>${escapeHtml(r.customerName)}</b></p><p>Status: <b>${escapeHtml(r.status)}</b> (${escapeHtml(r.method)})</p><table>${rows}</table>${r.discount > 0 ? `<p>Diskon: -${formatRupiah(r.discount)}</p>` : ''}<div class="tot"><span>TOTAL</span><span>${formatRupiah(r.total)}</span></div>${r.status === 'DP' ? `<p>DP: ${formatRupiah(r.paidAmount)} | Sisa: ${formatRupiah(r.remaining)}</p>` : ''}<p style="text-align:center;margin-top:18px">${escapeHtml(footer)}</p><script>window.print();<\/script></body></html>`);
      w.document.close();
    }

    function printActiveKasirReceipt() {
      if (kasirCart.length === 0) {
        showToast('Isi nota terlebih dahulu sebelum cetak struk.', 'error');
        return;
      }
      printReceiptWindow(buildKasirReceiptObject());
    }

    function printSavedKasirReceipt(id) {
      const r = kasirReceipts.find(x => x.id === id);
      if (r) printReceiptWindow(r);
    }

    let activeKasirPaymentFilter = 'all';

    function setKasirPaymentFilter(mode = 'all') {
      activeKasirPaymentFilter = mode;
      document.querySelectorAll('#kasirku-pay-filter-tabs [data-pay-filter]').forEach((btn) => {
        const isAct = btn.dataset.payFilter === mode;
        btn.className = isAct
          ? 'px-3 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/25 text-emerald-200 border border-emerald-400/40 transition'
          : 'px-3 py-1 rounded-full text-[11px] font-medium bg-white/5 text-stone-300 border border-white/10 hover:bg-white/10 transition';
      });
      renderKasirReceipts();
    }

    function renderKasirReceipts() {
      const list = document.getElementById('kasirku-receipts-list');
      const countEl = document.getElementById('kasirku-receipt-count');
      const totEl = document.getElementById('kasirku-receipt-filtered-total');
      const filtered = kasirReceipts.filter((r) => {
        const m = String(r?.method || 'Cash').toLowerCase();
        if (activeKasirPaymentFilter === 'tunai') return m === 'cash' || m === 'tunai';
        if (activeKasirPaymentFilter === 'nontunai') return m === 'qris' || m === 'transfer' || m === 'non-tunai';
        return true;
      });
      const sumPaid = filtered.reduce((s, r) => s + (Number(r.paidAmount) || 0), 0);
      if (countEl) countEl.textContent = `${filtered.length} nota`;
      if (totEl) totEl.textContent = filtered.length > 0 ? formatRupiah(sumPaid) : '';
      if (!list) return;
      if (filtered.length === 0) {
        const emptyLabel = activeKasirPaymentFilter === 'tunai'
          ? 'Belum ada nota pembayaran Tunai (Cash).'
          : activeKasirPaymentFilter === 'nontunai'
            ? 'Belum ada nota pembayaran Non-Tunai (QRIS / Transfer).'
            : 'Belum ada nota Kasirku tersimpan.';
        list.innerHTML = `<p class="text-xs text-stone-400 text-center py-6">${emptyLabel}</p>`;
        return;
      }
      list.innerHTML = filtered.map(r => {
        const badgeCls = r.status === 'Lunas'
          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30'
          : r.status === 'DP'
            ? 'bg-amber-500/20 text-amber-300 border-amber-400/30'
            : 'bg-rose-500/20 text-rose-300 border-rose-400/30';
        return `
          <div class="p-3 rounded-2xl bg-white/[0.04] border border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-mono text-[11px] text-stone-300">${escapeHtml(r.invoiceNo)}</span>
                <span class="px-2 py-0.5 rounded-full border text-[10px] font-semibold ${badgeCls}">${escapeHtml(r.status)}</span>
                <span class="text-[10px] text-stone-400">${escapeHtml(r.method)}</span>
              </div>
              <p class="font-semibold text-white truncate mt-0.5">${escapeHtml(r.customerName)} — <span class="text-emerald-300">${formatRupiah(r.total)}</span></p>
              ${r.remaining > 0 ? `<p class="text-[10px] text-amber-300">Sisa tagihan: ${formatRupiah(r.remaining)}</p>` : ''}
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              ${r.remaining > 0 ? `<button type="button" onclick="settleKasirReceipt(${r.id})" class="px-2.5 py-1 rounded-full bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-[10px] font-semibold text-emerald-200 transition">Lunasi</button>` : ''}
              <button type="button" onclick="sendSavedKasirToWa(${r.id})" class="px-2.5 py-1 rounded-full glass-pill text-[10px] text-emerald-300 hover:bg-emerald-500/20 transition">WA</button>
              <button type="button" onclick="printSavedKasirReceipt(${r.id})" class="px-2.5 py-1 rounded-full glass-pill text-[10px] text-stone-200 hover:bg-white/15 transition">Cetak</button>
              <button type="button" onclick="deleteKasirReceipt(${r.id})" class="w-6 h-6 rounded-full glass-pill text-stone-400 hover:text-rose-300 transition flex items-center justify-center">×</button>
            </div>
          </div>
        `;
      }).join('');
    }

    // =========================================================
    // RADAR LEADS — Frontend Terhubung ke Server Lokal
    // =========================================================
    let seenRadarLeadIds = new Set();
    let radarPollInitialized = false;
    let latestRadarLeadsCache = [];

    function getRadarOwnerAgent() {
      if (!settings.radarAgentId) return null;
      return customAgents.find(a => String(a.id) === String(settings.radarAgentId)) || null;
    }

    function setRadarOwnerAgent(agentId) {
      settings.radarAgentId = agentId || '';
      saveState();
      renderOverviewAgentHub();
      const ag = getRadarOwnerAgent();
      if (ag) {
        showToast(`Radar Leads ditugaskan ke agent "${ag.name}"!`, 'success');
      } else {
        showToast('Penugasan agent Radar Leads dilepas.', 'info');
      }
    }

    function renderRadarAgentSelect() {
      const sel = document.getElementById('radar-agent-select');
      if (!sel) return;
      const cur = String(settings.radarAgentId || '');
      if (customAgents.length === 0) {
        sel.innerHTML = `<option value="">Belum ada agent — buat di tab Custom Agent</option>`;
        return;
      }
      sel.innerHTML = `<option value="">— Pilih agent pemegang Radar Leads —</option>` +
        customAgents.map(a => `<option value="${a.id}" ${String(a.id) === cur ? 'selected' : ''}>${escapeHtml(a.name)} (${escapeHtml(a.role || a.category || 'Agent')})</option>`).join('');
    }

    function pushNewLeadsToAgentChat(newLeads) {
      const agent = getRadarOwnerAgent();
      if (!agent || !Array.isArray(newLeads) || newLeads.length === 0) return 0;

      let pushedSet = new Set();
      try {
        pushedSet = new Set(JSON.parse(localStorage.getItem('whoof_radar_chat_pushed_v1') || '[]'));
      } catch {}

      const fresh = newLeads.filter(l => l && l.id && !pushedSet.has(l.id));
      if (fresh.length === 0) return 0;

      const key = String(agent.id);
      ensureAgentChatSeed(agent);
      const lines = [`📡 **Radar Leads — ${fresh.length} Peluang Baru Ditemukan!**`, ''];
      fresh.slice(0, 6).forEach((l, i) => {
        lines.push(`${i + 1}. **[${l.platform || 'Web'} • ${l.relevance || 'Sedang'}]** ${l.title}`);
        if (l.summary) lines.push(`   ${l.summary}`);
        if (l.url) lines.push(`   ${l.url}`);
        lines.push('');
      });
      if (fresh.length > 6) {
        lines.push(`+${fresh.length - 6} leads lainnya tersedia di tab **Radar Leads**.`);
      }
      lines.push('Balas di sini kalau mau saya pilihkan yang paling potensial atau buatkan draf pesan pendekatan (DM/WA)!');

      agentChats[key].push({
        id: Date.now() + Math.floor(Math.random() * 1000),
        ts: Date.now(),
        sender: 'agent',
        text: lines.join('\n'),
        time: getCurrentTime(),
      });
      if (agentChats[key].length > 50) agentChats[key] = agentChats[key].slice(-50);

      fresh.forEach(l => pushedSet.add(l.id));
      try {
        localStorage.setItem('whoof_radar_chat_pushed_v1', JSON.stringify(Array.from(pushedSet).slice(-500)));
      } catch {}

      saveState();
      if (currentTab === 'overview' && String(selectedOverviewAgentId) === key) {
        renderOverviewAgentMessages(agent);
      } else {
        renderOverviewAgentHub();
      }
      return fresh.length;
    }

    function updateRadarStatusPill(status, isScanning, enabled, lastError) {
      const pill = document.getElementById('radar-status-pill');
      const info = document.getElementById('radar-last-info');
      const scanBtn = document.getElementById('radar-scan-btn');
      if (scanBtn) scanBtn.disabled = Boolean(isScanning);
      if (pill) {
        if (isScanning) {
          pill.className = 'px-3 py-1 rounded-full bg-sky-500/20 border border-sky-400/35 text-[11px] font-semibold text-sky-200';
          pill.textContent = 'Memindai...';
        } else if (lastError && status === 'error') {
          pill.className = 'px-3 py-1 rounded-full bg-rose-500/20 border border-rose-400/35 text-[11px] font-semibold text-rose-200';
          pill.textContent = 'Perlu Cek';
        } else if (enabled) {
          pill.className = 'px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-[11px] font-semibold text-emerald-200';
          pill.textContent = '● Radar Aktif';
        } else {
          pill.className = 'px-3 py-1 rounded-full bg-white/5 border border-white/10 text-[11px] font-medium text-stone-300';
          pill.textContent = 'Nonaktif';
        }
      }
      if (info && lastError && status === 'error') {
        info.className = 'text-[10px] text-rose-300';
        info.textContent = lastError;
      }
    }

    function renderRadarLeadsList(leads) {
      const list = document.getElementById('radar-leads-list');
      const countEl = document.getElementById('radar-leads-count');
      const arr = Array.isArray(leads) ? leads : [];
      if (countEl) countEl.textContent = `${arr.length} leads tersimpan`;
      if (!list) return;

      if (arr.length === 0) {
        list.innerHTML = `<p class="text-xs text-stone-400 text-center py-8">Belum ada leads. Isi kata kunci di samping lalu klik <strong>Cek Leads Sekarang</strong>.</p>`;
        return;
      }

      list.innerHTML = arr.map(l => {
        const dt = l.foundAt ? new Date(l.foundAt).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
        const relCls = l.relevance === 'Tinggi'
          ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30'
          : 'bg-white/10 text-stone-300 border-white/15';
        return `
          <div class="p-3.5 rounded-2xl bg-white/[0.04] border border-white/10 hover:border-amber-400/30 transition space-y-1.5">
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/30 text-[9px] font-bold uppercase text-amber-200">${escapeHtml(l.platform || 'Web')}</span>
                <span class="px-2 py-0.5 rounded-md border text-[9px] font-medium ${relCls}">${escapeHtml(l.relevance || 'Sedang')}</span>
                ${l.sentToWa ? `<span class="px-2 py-0.5 rounded-md bg-emerald-500/15 text-[9px] text-emerald-300">Terkirim ke WA</span>` : ''}
                ${dt ? `<span class="text-[10px] text-stone-500">${escapeHtml(dt)}</span>` : ''}
              </div>
              <button type="button" onclick="deleteRadarLead('${escapeHtml(l.id)}')" class="text-stone-500 hover:text-rose-300 shrink-0" title="Hapus lead">
                <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
              </button>
            </div>
            <p class="text-xs font-semibold text-white leading-snug">${escapeHtml(l.title)}</p>
            ${l.summary ? `<p class="text-[11px] text-stone-300 leading-relaxed">${escapeHtml(l.summary)}</p>` : ''}
            <div class="flex items-center justify-between gap-2 pt-1">
              <span class="text-[10px] text-stone-500 truncate">${l.keyword ? `Keyword: ${escapeHtml(l.keyword)}` : ''}</span>
              ${l.url ? `<a href="${escapeHtml(l.url)}" target="_blank" rel="noopener" class="text-[11px] font-semibold text-amber-300 hover:underline whitespace-nowrap">Buka Postingan ↗</a>` : ''}
            </div>
          </div>
        `;
      }).join('');
      safeRefreshIcons();
    }

    async function loadRadarLeads(fillForm = false) {
      try {
        const base = getWaBridgeBaseUrl();
        const res = await fetch(`${base}/api/leads`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        const cfg = data.config || {};
        const leads = Array.isArray(data.leads) ? data.leads : [];
        latestRadarLeadsCache = leads;

        if (fillForm) {
          renderRadarAgentSelect();
          const en = document.getElementById('radar-enabled');
          const desc = document.getElementById('radar-project-desc');
          const kw = document.getElementById('radar-keywords');
          const ph = document.getElementById('radar-owner-phone');
          const iv = document.getElementById('radar-interval');
          const sw = document.getElementById('radar-send-wa');
          if (en) en.checked = Boolean(cfg.enabled);
          if (desc) desc.value = cfg.projectDesc || '';
          if (kw) kw.value = cfg.keywords || '';
          if (ph) ph.value = cfg.ownerPhone || '';
          if (iv) iv.value = String(cfg.intervalMinutes || 60);
          if (sw) sw.checked = cfg.sendWaAlert !== false;
          const thStat = document.getElementById('radar-threads-status');
          if (thStat) {
            thStat.textContent = cfg.hasThreadsToken ? '● Tersimpan' : 'Opsional';
            thStat.className = cfg.hasThreadsToken ? 'text-[9px] text-emerald-300 font-semibold' : 'text-[9px] text-stone-400';
          }
          const xStat = document.getElementById('radar-x-status');
          if (xStat) {
            xStat.textContent = cfg.hasXToken ? '● Tersimpan' : 'Opsional';
            xStat.className = cfg.hasXToken ? 'text-[9px] text-emerald-300 font-semibold' : 'text-[9px] text-stone-400';
          }
          const srStat = document.getElementById('radar-serper-status');
          if (srStat) {
            srStat.textContent = cfg.hasSerperKey ? '● Tersimpan' : 'Opsional';
            srStat.className = cfg.hasSerperKey ? 'text-[9px] text-emerald-300 font-semibold' : 'text-[9px] text-stone-400';
          }
          const whUrl = document.getElementById('radar-webhook-url');
          if (whUrl) whUrl.value = cfg.webhookUrl || `${getWaBridgeBaseUrl()}/api/leads/incoming`;
          const whSec = document.getElementById('radar-webhook-secret');
          if (whSec) whSec.value = cfg.webhookSecret || '';
          const platSet = new Set(Array.isArray(cfg.platforms) ? cfg.platforms : ['threads', 'instagram', 'x', 'linkedin', 'web']);
          document.querySelectorAll('.radar-platform-cb').forEach(cb => {
            cb.checked = platSet.has(cb.value);
          });
        }

        const info = document.getElementById('radar-last-info');
        if (info && !(data.lastStatus === 'error' && data.lastError)) {
          info.className = 'text-[10px] text-stone-400';
          info.textContent = data.lastRunAt
            ? `Pindai terakhir: ${new Date(data.lastRunAt).toLocaleString('id-ID')}`
            : 'Belum pernah dipindai.';
        }

        updateRadarStatusPill(data.lastStatus, data.isScanning, cfg.enabled, data.lastError);
        renderRadarLeadsList(leads);

        // Notify in-dashboard & push into assigned agent's chat when new leads arrive
        if (radarPollInitialized) {
          const freshLeads = leads.filter(l => !seenRadarLeadIds.has(l.id));
          if (freshLeads.length > 0) {
            const pushedCount = pushNewLeadsToAgentChat(freshLeads);
            const ag = getRadarOwnerAgent();
            showToast(
              pushedCount > 0 && ag
                ? `📡 ${freshLeads.length} leads baru masuk ke obrolan "${ag.name}"!`
                : `📡 Radar Leads menemukan ${freshLeads.length} peluang baru! Cek tab Radar Leads.`,
              'success'
            );
          }
        } else if (leads.length > 0 && getRadarOwnerAgent()) {
          // On first load, push any un-pushed leads silently into the assigned agent chat
          pushNewLeadsToAgentChat(leads.slice(0, 5));
        }
        seenRadarLeadIds = new Set(leads.map(l => l.id));
        radarPollInitialized = true;
      } catch {}
    }

    function toggleRadarAdvancedPanel() {
      const wrap = document.getElementById('radar-adv-wrap');
      const chev = document.getElementById('radar-adv-chevron');
      if (!wrap) return;
      const isOpen = wrap.classList.toggle('open');
      if (chev) chev.style.transform = isOpen ? 'rotate(180deg)' : 'rotate(0deg)';
    }

    function copyRadarField(elId, msg) {
      const el = document.getElementById(elId);
      if (!el || !el.value) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(el.value).then(() => showToast(msg, 'success')).catch(() => {
          el.select();
          document.execCommand('copy');
          showToast(msg, 'success');
        });
      } else {
        el.select();
        document.execCommand('copy');
        showToast(msg, 'success');
      }
    }

    async function saveRadarConfig(e) {
      e.preventDefault();
      const base = getWaBridgeBaseUrl();
      const platforms = Array.from(document.querySelectorAll('.radar-platform-cb:checked')).map(cb => cb.value);
      const threadsToken = (document.getElementById('radar-threads-token')?.value || '').trim();
      const xToken = (document.getElementById('radar-x-token')?.value || '').trim();
      const serperKey = (document.getElementById('radar-serper-key')?.value || '').trim();
      const payload = {
        enabled: Boolean(document.getElementById('radar-enabled')?.checked),
        projectDesc: (document.getElementById('radar-project-desc')?.value || '').trim(),
        keywords: (document.getElementById('radar-keywords')?.value || '').trim(),
        ownerPhone: (document.getElementById('radar-owner-phone')?.value || '').trim(),
        intervalMinutes: Number(document.getElementById('radar-interval')?.value || 60),
        sendWaAlert: Boolean(document.getElementById('radar-send-wa')?.checked),
        platforms,
        geminiApiKey: (settings.apiKey || '').trim(),
        model: getEffectiveGeminiModel(),
      };
      if (threadsToken.length > 10) payload.threadsAccessToken = threadsToken;
      if (xToken.length > 10) payload.xBearerToken = xToken;
      if (serperKey.length > 10) payload.serperApiKey = serperKey;
      try {
        const res = await fetch(`${base}/api/leads/config`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Gagal menyimpan');
        const tokInput = document.getElementById('radar-threads-token');
        if (tokInput && threadsToken.length > 10) tokInput.value = '';
        const xInput = document.getElementById('radar-x-token');
        if (xInput && xToken.length > 10) xInput.value = '';
        const srInput = document.getElementById('radar-serper-key');
        if (srInput && serperKey.length > 10) srInput.value = '';
        showToast(payload.enabled ? '✅ Radar Leads diaktifkan & disimpan!' : 'Pengaturan Radar Leads disimpan.', 'success');
        loadRadarLeads(true);
      } catch (err) {
        showToast('Gagal menyimpan ke server lokal. Pastikan JALANKAN_DASHBOARD.bat aktif.', 'error');
      }
    }

    async function scanRadarLeadsNow() {
      const base = getWaBridgeBaseUrl();
      const platforms = Array.from(document.querySelectorAll('.radar-platform-cb:checked')).map(cb => cb.value);
      const cfgPayload = {
        enabled: Boolean(document.getElementById('radar-enabled')?.checked),
        projectDesc: (document.getElementById('radar-project-desc')?.value || '').trim(),
        keywords: (document.getElementById('radar-keywords')?.value || '').trim(),
        ownerPhone: (document.getElementById('radar-owner-phone')?.value || '').trim(),
        intervalMinutes: Number(document.getElementById('radar-interval')?.value || 60),
        sendWaAlert: Boolean(document.getElementById('radar-send-wa')?.checked),
        platforms,
        geminiApiKey: (settings.apiKey || '').trim(),
        model: getEffectiveGeminiModel(),
      };
      updateRadarStatusPill('scanning', true, cfgPayload.enabled, null);
      showToast('📡 Memindai leads publik... (5–15 detik)', 'info');
      try {
        await fetch(`${base}/api/leads/config`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(cfgPayload),
        });
        const res = await fetch(`${base}/api/leads/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ geminiApiKey: cfgPayload.geminiApiKey }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          updateRadarStatusPill('error', false, cfgPayload.enabled, data.error || 'Gagal memindai.');
          showToast(data.error || 'Gagal memindai leads.', 'error');
          return;
        }
        latestRadarLeadsCache = data.leads || [];
        seenRadarLeadIds = new Set(latestRadarLeadsCache.map(l => l.id));
        renderRadarLeadsList(latestRadarLeadsCache);
        if (Array.isArray(data.newLeads) && data.newLeads.length > 0) {
          pushNewLeadsToAgentChat(data.newLeads);
        }
        updateRadarStatusPill('ok', false, cfgPayload.enabled, null);
        const info = document.getElementById('radar-last-info');
        if (info) {
          info.className = 'text-[10px] text-stone-400';
          info.textContent = `Pindai terakhir: ${new Date().toLocaleString('id-ID')}`;
        }
        showToast(data.newCount > 0 ? `✅ Ditemukan ${data.newCount} leads baru!` : 'Pemindaian selesai. Belum ada leads baru.', data.newCount > 0 ? 'success' : 'info');
      } catch {
        updateRadarStatusPill('error', false, cfgPayload.enabled, 'Server lokal tidak merespons.');
        showToast('Server lokal belum aktif. Jalankan JALANKAN_DASHBOARD.bat terlebih dahulu.', 'error');
      }
    }

    async function deleteRadarLead(id) {
      try {
        const base = getWaBridgeBaseUrl();
        await fetch(`${base}/api/leads/${encodeURIComponent(id)}`, { method: 'DELETE' });
        loadRadarLeads(false);
      } catch {}
    }

    async function clearRadarLeads() {
      if (!confirm('Hapus semua daftar leads yang tersimpan?')) return;
      try {
        const base = getWaBridgeBaseUrl();
        await fetch(`${base}/api/leads/clear`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ resetSeen: false }),
        });
        seenRadarLeadIds = new Set();
        loadRadarLeads(false);
        showToast('Daftar leads dibersihkan.', 'info');
      } catch {}
    }

    function startRadarLeadPoll() {
      loadRadarLeads(false);
      setInterval(() => loadRadarLeads(false), 30000);
    }

    // --- INIT ---
    window.addEventListener('DOMContentLoaded', () => {
      purgeLegacyDemoData();
      cleanupLegacyKnowledgeFields();
      setupModalDismissHandlers();
      setTimeout(() => { startLiveWaIncomingPoll(); startRadarLeadPoll(); }, 800);
      // One-time reset of legacy demo transactions if user requested clean slate
      if (localStorage.getItem('aarya_tx_reset_v1') !== '1') {
        transactions = [];
        localStorage.setItem('aarya_transactions', JSON.stringify([]));
        localStorage.setItem('aarya_tx_reset_v1', '1');
      }
      // Auto-link local WhatsApp Bridge QR endpoint (also fixes old /api/qr typo)
      if (!settings.waQrEndpoint || /\/api\/qr\/?$/.test(settings.waQrEndpoint)) {
        settings.waQrEndpoint = location.protocol.startsWith('http')
          ? `${location.origin}/api/wa/qr`
          : 'http://localhost:3001/api/wa/qr';
      }
      // Automatically unregister any legacy Service Worker so localhost never gets stuck on stale cache
      if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
        navigator.serviceWorker.getRegistrations().then(regs => {
          regs.forEach(reg => reg.unregister().catch(() => {}));
        }).catch(() => {});
      }
      document.getElementById('tx-date').value = new Date().toISOString().slice(0, 10);
      applyAppTheme();
      restoreSidebarState();
      initDefaultBuilderFields();
      selectAgentCustomColor('#8b5cf6');
      renderAll();
      renderKasirku();
      syncWaBridgeStatusOnBoot();
      checkAppLicenseGate(1);
      setInterval(() => checkAppLicenseGate(1), 30 * 60 * 1000);
      setTimeout(() => checkHeaderUpdateIndicator(false), 2500);
      setInterval(() => checkHeaderUpdateIndicator(false), 2 * 60 * 60 * 1000);
    });
