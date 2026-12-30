    function deleteAgentMedia(mediaId) {
      const agent = customAgents.find(a => a.id === activeKnowledgeAgentId);
      if (!agent) return;
      if (editingAgentMediaId !== null && String(editingAgentMediaId) === String(mediaId)) {
        editingAgentMediaId = null;
      }
      agent.mediaAssets = (agent.mediaAssets || []).filter(m => String(m.id) !== String(mediaId));
      saveState(false, true);
      renderAgentMediaList();
      if (isAgentMediaAutoSyncEnabled()) saveAgentMediaToServer(true);
      showToast('Foto pricelist dihapus.', 'info');
    }

    function startEditAgentMedia(mediaId) {
      editingAgentMediaId = mediaId;
      renderAgentMediaList();
      const titleInput = document.getElementById(`kb-media-edit-title-${mediaId}`);
      if (titleInput) {
        titleInput.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        titleInput.focus();
        titleInput.select();
      }
    }

    function cancelEditAgentMedia() {
      editingAgentMediaId = null;
      renderAgentMediaList();
    }

    function handleAgentMediaEditKeydown(e, mediaId) {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveEditAgentMedia(mediaId);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cancelEditAgentMedia();
      }
    }

    function saveEditAgentMedia(mediaId) {
      const agent = customAgents.find(a => a.id === activeKnowledgeAgentId);
      if (!agent) return;
      const item = (agent.mediaAssets || []).find(x => String(x.id) === String(mediaId));
      if (!item) return;

      const titleInput = document.getElementById(`kb-media-edit-title-${mediaId}`);
      const kwInput = document.getElementById(`kb-media-edit-keywords-${mediaId}`);
      const nextTitle = (titleInput?.value || '').trim();
      const nextKeywords = (kwInput?.value || '').trim();

      if (!nextTitle) {
        showToast('Judul foto tidak boleh kosong.', 'error');
        titleInput?.focus();
        return;
      }
      if (!nextKeywords) {
        showToast('Kata kunci tidak boleh kosong.', 'error');
        kwInput?.focus();
        return;
      }

      item.title = nextTitle;
      item.keywords = nextKeywords;
      editingAgentMediaId = null;
      saveState(false, true);
      renderAgentMediaList();
      if (isAgentMediaAutoSyncEnabled()) saveAgentMediaToServer(true);
      showToast(`Judul & kata kunci "${nextTitle}" berhasil diperbarui!`, 'success');
    }

    function isAgentMediaAutoSyncEnabled() {
      const saved = localStorage.getItem('whoof_agent_media_autosync');
      return saved === null ? true : saved === '1';
    }

    function toggleAgentMediaAutoSync(checked) {
      localStorage.setItem('whoof_agent_media_autosync', checked ? '1' : '0');
      if (checked) saveAgentMediaToServer(true);
    }

    function resolveAgentMediaPreviewSrc(m) {
      if (!m) return '';
      const d = String(m.dataUrl || '');
      if (d && !d.startsWith('__idb__:')) return d;
      const b = String(m.base64 || '');
      if (b && !b.startsWith('__idb__:')) {
        return `data:${m.mimeType || 'image/jpeg'};base64,${b}`;
      }
      return '';
    }

    async function saveAgentMediaToServer(silent = false) {
      const agent = customAgents.find(a => a.id === activeKnowledgeAgentId);
      if (!agent) return;
      const statusEl = document.getElementById('kb-media-sync-status');
      const base = getWaBridgeBaseUrl();
      try {
        const resolvedAssets = await Promise.all((agent.mediaAssets || []).map(async (m) => {
          if (!m) return m;
          let dataUrl = String(m.dataUrl || '');
          let base64 = String(m.base64 || '');
          const refKey = dataUrl.startsWith('__idb__:')
            ? dataUrl.slice('__idb__:'.length)
            : (base64.startsWith('__idb__:') ? base64.slice('__idb__:'.length) : '');
          if (refKey) {
            const val = await idbGetMedia(refKey);
            if (val && typeof val === 'object') {
              dataUrl = val.dataUrl || '';
              base64 = val.base64 || '';
              m.dataUrl = dataUrl;
              m.base64 = base64;
            } else {
              dataUrl = '';
              base64 = '';
            }
          }
          if (!dataUrl && base64) {
            dataUrl = `data:${m.mimeType || 'image/jpeg'};base64,${base64}`;
          }
          return { ...m, dataUrl, base64 };
        }));

        const res = await fetch(`${base}/api/agent-media/save`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            agentId: agent.id,
            agentName: agent.name,
            assets: resolvedAssets,
          }),
        });
        const text = await res.text();
        let data = null;
        try { data = JSON.parse(text); } catch {}
        if (!res.ok || !data?.ok) {
          if (res.status === 404 || text.trim().startsWith('<')) {
            throw new Error('Server belum di-restart. Tutup lalu jalankan ulang JALANKAN_DASHBOARD.bat.');
          }
          throw new Error(data?.error || `HTTP ${res.status}`);
        }
        const timeStr = new Date(data.updatedAt || Date.now()).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
        if (statusEl) {
          statusEl.textContent = `Tersimpan di SQLite (${data.count} foto • ${timeStr}) → ${data.file || 'db_data/*.sqlite'}`;
        }
        if (!silent) showToast(`Berhasil menyimpan ${data.count} foto ke database SQLite!`, 'success');
      } catch (err) {
        if (statusEl && !silent) statusEl.textContent = 'Server lokal tidak aktif; foto tetap tersimpan di browser.';
        if (!silent) showToast(`Gagal menyimpan ke server lokal: ${err.message}`, 'error');
      }
    }

    async function loadAgentMediaFromServer() {
      const agent = customAgents.find(a => a.id === activeKnowledgeAgentId);
      if (!agent) return;
      const statusEl = document.getElementById('kb-media-sync-status');
      const base = getWaBridgeBaseUrl();
      try {
        const res = await fetch(`${base}/api/agent-media/${encodeURIComponent(agent.id)}`, { cache: 'no-store' });
        const text = await res.text();
        let data = null;
        try { data = JSON.parse(text); } catch {}
        if (!res.ok || !data?.ok) {
          if (res.status === 404 || text.trim().startsWith('<')) {
            throw new Error('Server belum di-restart. Tutup lalu jalankan ulang JALANKAN_DASHBOARD.bat.');
          }
          throw new Error(data?.error || `HTTP ${res.status}`);
        }
        const incoming = Array.isArray(data.assets) ? data.assets : [];
        if (incoming.length === 0) {
          showToast('Belum ada data foto tersimpan di server untuk agent ini.', 'info');
          return;
        }
        agent.mediaAssets = incoming.map(m => {
          const src = resolveAgentMediaPreviewSrc(m);
          return src ? { ...m, dataUrl: src, base64: m.base64 || src.split(',')[1] || '' } : m;
        });
        editingAgentMediaId = null;
        saveState();
        renderAgentMediaList();
        if (statusEl) {
          statusEl.textContent = `Dimuat dari server lokal (${incoming.length} foto).`;
        }
        showToast(`Berhasil memuat ${incoming.length} foto dari server lokal!`, 'success');
      } catch (err) {
        showToast(`Gagal memuat dari server lokal: ${err.message}`, 'error');
      }
    }

    function downloadAgentMedia(mediaId) {
      const agent = customAgents.find(a => a.id === activeKnowledgeAgentId);
      const m = (agent?.mediaAssets || []).find(x => String(x.id) === String(mediaId));
      if (!m || !m.dataUrl) return;
      const ext = (m.mimeType || '').includes('png') ? 'png' : ((m.mimeType || '').includes('webp') ? 'webp' : 'jpg');
      const a = document.createElement('a');
      a.href = m.dataUrl;
      a.download = `${String(m.title || 'foto-pricelist').replace(/[^a-z0-9\-_]+/gi, '_')}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }

    function renderAgentMediaList() {
      const agent = customAgents.find(a => a.id === activeKnowledgeAgentId);
      const list = document.getElementById('kb-media-list');
      const autoSyncEl = document.getElementById('kb-media-autosync');
      if (autoSyncEl) autoSyncEl.checked = isAgentMediaAutoSyncEnabled();
      if (!agent || !list) return;
      const assets = agent.mediaAssets || [];
      if (assets.length === 0) {
        editingAgentMediaId = null;
        list.innerHTML = `<p class="col-span-full text-[11px] text-stone-400 text-center py-3">Belum ada foto pricelist/brosur. Upload gambar di atas agar agent bisa mengirimnya otomatis ke WhatsApp client.</p>`;
        return;
      }
      list.innerHTML = assets.map(m => {
        const isEditing = editingAgentMediaId !== null && String(editingAgentMediaId) === String(m.id);
        const safeId = escapeHtml(String(m.id));
        const previewSrc = resolveAgentMediaPreviewSrc(m);
        const thumbMarkup = previewSrc
          ? `<img src="${previewSrc}" alt="${escapeHtml(m.title)}" class="w-12 h-12 rounded-lg object-cover border border-white/15 shrink-0" />`
          : `<div class="w-12 h-12 rounded-lg bg-white/10 border border-white/15 flex items-center justify-center text-stone-400 shrink-0" title="Gambar tidak tersedia"><i data-lucide="image-off" class="w-4 h-4"></i></div>`;
        if (isEditing) {
          return `
            <div class="p-3 rounded-xl bg-white/[0.07] border border-amber-400/40 space-y-2.5">
              <div class="flex items-center gap-2.5">
                ${thumbMarkup}
                <div class="min-w-0 flex-1">
                  <p class="text-[11px] font-semibold text-amber-300 flex items-center gap-1">
                    <i data-lucide="pencil" class="w-3 h-3"></i> Edit Judul &amp; Kata Kunci
                  </p>
                  <p class="text-[10px] text-stone-400 truncate">Tekan Enter untuk simpan atau Esc untuk batal</p>
                </div>
              </div>
              <div class="space-y-1.5">
                <div>
                  <label for="kb-media-edit-title-${safeId}" class="block text-[10px] font-medium text-stone-300 mb-1">Judul</label>
                  <input id="kb-media-edit-title-${safeId}" type="text" value="${escapeHtml(m.title)}" onkeydown="handleAgentMediaEditKeydown(event, '${safeId}')" placeholder="Masukkan judul foto" class="w-full min-w-0 bg-black/45 border border-white/15 rounded-xl px-2.5 py-1.5 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400/60" />
                </div>
                <div>
                  <label for="kb-media-edit-keywords-${safeId}" class="block text-[10px] font-medium text-stone-300 mb-1">Kata Kunci (pisahkan dengan koma)</label>
                  <input id="kb-media-edit-keywords-${safeId}" type="text" value="${escapeHtml(m.keywords)}" onkeydown="handleAgentMediaEditKeydown(event, '${safeId}')" placeholder="Contoh: pricelist, harga, paket, brosur" class="w-full min-w-0 bg-black/45 border border-white/15 rounded-xl px-2.5 py-1.5 text-xs text-emerald-200 placeholder-stone-500 focus:outline-none focus:border-emerald-400/60" />
                </div>
              </div>
              <div class="flex items-center justify-end gap-1.5 pt-0.5">
                <button type="button" onclick="cancelEditAgentMedia()" class="px-3 py-1 rounded-full glass-pill hover:bg-white/15 text-[11px] font-medium text-stone-300 transition inline-flex items-center gap-1">
                  <i data-lucide="x" class="w-3 h-3"></i> Batal
                </button>
                <button type="button" onclick="saveEditAgentMedia('${safeId}')" class="px-3 py-1 rounded-full bg-emerald-500 hover:bg-emerald-400 text-stone-950 font-semibold text-[11px] transition inline-flex items-center gap-1 shadow">
                  <i data-lucide="check" class="w-3 h-3"></i> Simpan
                </button>
              </div>
            </div>
          `;
        }
        return `
          <div class="flex items-center gap-2.5 p-2.5 rounded-xl bg-white/5 border border-white/10">
            ${thumbMarkup}
            <div class="min-w-0 flex-1">
              <p class="text-xs font-semibold text-white truncate">${escapeHtml(m.title)}</p>
              <p class="text-[10px] text-emerald-300/90 truncate">Kata kunci: ${escapeHtml(m.keywords)}</p>
            </div>
            <button type="button" onclick="startEditAgentMedia('${safeId}')" class="w-7 h-7 rounded-full glass-pill hover:bg-amber-500/20 flex items-center justify-center text-stone-400 hover:text-amber-300 shrink-0" title="Edit Judul & Kata Kunci">
              <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
            </button>
            <button type="button" onclick="downloadAgentMedia('${safeId}')" class="w-7 h-7 rounded-full glass-pill hover:bg-sky-500/20 flex items-center justify-center text-stone-400 hover:text-sky-300 shrink-0" title="Unduh Foto">
              <i data-lucide="download" class="w-3.5 h-3.5"></i>
            </button>
            <button type="button" onclick="deleteAgentMedia('${safeId}')" class="w-7 h-7 rounded-full glass-pill hover:bg-rose-500/20 flex items-center justify-center text-stone-400 hover:text-rose-300 shrink-0" title="Hapus">
              <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
            </button>
          </div>
        `;
      }).join('');
      safeRefreshIcons();
    }

    function findMatchingAgentMedia(agent, clientText) {
      const assets = agent?.mediaAssets || [];
      if (assets.length === 0) return null;
      const rawText = String(clientText || '').trim();
      if (!rawText) return null;
      const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      let bestMatch = null;
      let bestScore = 0;
      for (const m of assets) {
        const kws = String(m.keywords || '').split(',').map(k => k.trim().toLowerCase()).filter(Boolean);
        let score = 0;
        for (const kw of kws) {
          const re = new RegExp(`(?:^|[^a-z0-9])${esc(kw)}(?:$|[^a-z0-9])`, 'i');
          if (re.test(rawText)) {
            score = Math.max(score, kw.length);
          }
        }
        if (score > bestScore) {
          bestScore = score;
          bestMatch = m;
        }
      }
      return bestMatch;
    }

    function renderAgentKnowledgeList() {
      const agent = customAgents.find(a => a.id === activeKnowledgeAgentId);
      const list = document.getElementById('kb-items-list');
      const badge = document.getElementById('kb-summary-badge');
      if (!agent || !list) return;

      const items = agent.knowledge || [];
      const totalChars = items.reduce((s, it) => s + (it.content || '').length, 0);
      if (badge) badge.textContent = `${items.length} dokumen • ${totalChars.toLocaleString('id-ID')} karakter`;

      if (items.length === 0) {
        list.innerHTML = `<div class="p-6 text-center rounded-2xl bg-white/[0.03] border border-dashed border-white/15 text-xs text-stone-400">Belum ada knowledge untuk agent ini. Upload file <strong>.TXT / .MD</strong> atau tambahkan secara manual di atas.</div>`;
        return;
      }

      list.innerHTML = items.map(it => {
        const fmt = (it.format || 'md').toLowerCase();
        const badgeClass = fmt === 'md'
          ? 'bg-sky-500/20 text-sky-200 border-sky-400/30'
          : 'bg-amber-500/20 text-amber-200 border-amber-400/30';
        const isExpanded = it._expanded !== false;
        return `
          <div class="p-3.5 rounded-2xl bg-white/5 border border-white/10 space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2 min-w-0">
                <span class="px-2 py-0.5 rounded-md border text-[9px] font-bold uppercase ${badgeClass}">.${escapeHtml(fmt)}</span>
                <p class="text-xs font-semibold text-white truncate">${escapeHtml(it.title)}</p>
              </div>
              <div class="flex items-center gap-1.5 shrink-0 flex-wrap">
                <button type="button" onclick="toggleKnowledgeExpand(${it.id})" class="px-2.5 py-1 rounded-full glass-pill text-[10px] text-sky-200 hover:bg-sky-500/20 inline-flex items-center gap-1" title="${isExpanded ? 'Ciutkan' : 'Lihat isi lengkap'}">
                  <i data-lucide="${isExpanded ? 'chevron-up' : 'eye'}" class="w-3 h-3"></i> ${isExpanded ? 'Tutup' : 'Lihat'}
                </button>
                <button type="button" onclick="exportSingleKnowledge(${it.id})" class="px-2.5 py-1 rounded-full glass-pill text-[10px] text-stone-200 hover:bg-white/15 inline-flex items-center gap-1" title="Download file">
                  <i data-lucide="download" class="w-3 h-3"></i> Export
                </button>
                <button type="button" onclick="editKnowledgeItem(${it.id})" class="w-7 h-7 rounded-full glass-pill hover:bg-white/15 flex items-center justify-center text-stone-300 hover:text-white" title="Edit judul & format">
                  <i data-lucide="pencil" class="w-3 h-3"></i>
                </button>
                <button type="button" onclick="deleteKnowledgeItem(${it.id})" class="w-7 h-7 rounded-full glass-pill hover:bg-rose-500/20 flex items-center justify-center text-stone-300 hover:text-rose-300" title="Hapus">
                  <i data-lucide="trash-2" class="w-3 h-3"></i>
                </button>
              </div>
            </div>
            ${isExpanded ? `
              <textarea id="kb-inline-editor-${it.id}" rows="9" class="w-full bg-black/35 border border-white/10 rounded-xl p-3 text-[11px] sm:text-xs text-stone-100 font-mono leading-relaxed overflow-y-auto resize-y focus:outline-none focus:border-sky-400/60" oninput="markKnowledgeDirty(${it.id})">${escapeHtml(it.content)}</textarea>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <p id="kb-inline-meta-${it.id}" class="text-[10px] text-stone-400">${(it.content || '').length.toLocaleString('id-ID')} karakter • Diperbarui ${escapeHtml(it.updatedAt || '-')}</p>
                <button type="button" id="kb-inline-save-${it.id}" onclick="saveInlineKnowledgeUpdate(${it.id})" class="px-3.5 py-1.5 rounded-full bg-sky-500 hover:bg-sky-400 text-stone-950 font-semibold text-[11px] transition inline-flex items-center gap-1.5 shadow">
                  <i data-lucide="save" class="w-3 h-3"></i> Simpan Pembaruan
                </button>
              </div>
            ` : `
              <p class="text-[10px] text-stone-400">${(it.content || '').length.toLocaleString('id-ID')} karakter • Diperbarui ${escapeHtml(it.updatedAt || '-')}</p>
            `}
          </div>
        `;
      }).join('');
      safeRefreshIcons();
    }

    function toggleKnowledgeExpand(itemId) {
      const agent = customAgents.find(a => a.id === activeKnowledgeAgentId);
      if (!agent) return;
      const item = (agent.knowledge || []).find(it => it.id === itemId);
      if (!item) return;
      item._expanded = item._expanded === false;
      renderAgentKnowledgeList();
      renderAgentMediaList();
    }

    function markKnowledgeDirty(itemId) {
      const editor = document.getElementById(`kb-inline-editor-${itemId}`);
      const meta = document.getElementById(`kb-inline-meta-${itemId}`);
      if (editor && meta) {
        meta.textContent = `${editor.value.length.toLocaleString('id-ID')} karakter • Belum disimpan`;
        meta.className = 'text-[10px] text-amber-300 font-medium';
      }
    }

    function saveInlineKnowledgeUpdate(itemId) {
      const agent = customAgents.find(a => a.id === activeKnowledgeAgentId);
      if (!agent) return;
      const item = (agent.knowledge || []).find(it => it.id === itemId);
      const editor = document.getElementById(`kb-inline-editor-${itemId}`);
      if (!item || !editor) return;

      const updatedContent = editor.value;
      if (!updatedContent.trim()) {
        showToast('Isi knowledge tidak boleh kosong.', 'error');
        return;
      }

      item.content = updatedContent;
      item.updatedAt = `${new Date().toLocaleDateString('id-ID')} ${getCurrentTime()}`;
      markAgentKnowledgeUpdated(agent, true);
      saveState();
      renderAgentKnowledgeList();
      renderAgentMediaList();
      renderCustomAgentsSection();
      renderOverviewAgentHub();
      showToast(`Pembaruan "${item.title}" disimpan & memori agent disegarkan!`, 'success');
    }

    function setKbSavedBadge(state) {
      const badge = document.getElementById('kb-saved-badge');
      if (!badge) return;
      if (state === 'saved') {
        badge.className = 'px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-[10px] font-semibold text-emerald-300 inline-flex items-center gap-1';
        badge.innerHTML = '<i data-lucide="check-circle-2" class="w-3 h-3"></i> Tersimpan';
      } else if (state === 'dirty') {
        badge.className = 'px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/35 text-[10px] font-semibold text-amber-300 inline-flex items-center gap-1';
        badge.innerHTML = '<i data-lucide="circle-dot" class="w-3 h-3"></i> Belum disimpan';
      } else {
        badge.className = 'hidden';
      }
      safeRefreshIcons();
    }

    function markKbTopFormDirty() {
      const hasText = document.getElementById('kb-title')?.value.trim() || document.getElementById('kb-content')?.value.trim();
      setKbSavedBadge(hasText ? 'dirty' : 'hidden');
    }

    function saveManualKnowledge(e) {
      e.preventDefault();
      const agent = customAgents.find(a => a.id === activeKnowledgeAgentId);
      if (!agent) return;
      if (!Array.isArray(agent.knowledge)) agent.knowledge = [];

      const editId = document.getElementById('kb-edit-id').value;
      const title = document.getElementById('kb-title').value.trim();
      const format = document.getElementById('kb-format').value === 'txt' ? 'txt' : 'md';
      const content = document.getElementById('kb-content').value.trim();
      if (!title || !content) return;

      const updatedAt = `${new Date().toLocaleDateString('id-ID')} ${getCurrentTime()}`;
      let targetId = editId;

      if (editId) {
        const idx = agent.knowledge.findIndex(it => String(it.id) === String(editId));
        if (idx !== -1) {
          agent.knowledge[idx] = { ...agent.knowledge[idx], title, format, content, updatedAt };
        }
      } else {
        // Auto-overwrite if same title exists
        const sameIdx = agent.knowledge.findIndex(it => String(it.title || '').trim().toLowerCase() === title.toLowerCase());
        if (sameIdx !== -1) {
          agent.knowledge[sameIdx] = { ...agent.knowledge[sameIdx], title, format, content, updatedAt };
          targetId = agent.knowledge[sameIdx].id;
        } else {
          const newItem = { id: Date.now(), title, format, content, updatedAt, _expanded: true };
          agent.knowledge.unshift(newItem);
          targetId = newItem.id;
        }
      }

      document.getElementById('kb-edit-id').value = targetId;
      markAgentKnowledgeUpdated(agent, true);
      saveState();
      setKbSavedBadge('saved');
      renderAgentKnowledgeList();
      renderAgentMediaList();
      renderCustomAgentsSection();
      renderOverviewAgentHub();
      showToast(`✅ "${title}" tersimpan & memori agent langsung pakai data terbaru!`, 'success');
    }

    function editKnowledgeItem(itemId) {
      const agent = customAgents.find(a => a.id === activeKnowledgeAgentId);
      if (!agent) return;
      const item = (agent.knowledge || []).find(it => it.id === itemId);
      if (!item) return;

      document.getElementById('kb-edit-id').value = item.id;
      document.getElementById('kb-title').value = item.title;
      document.getElementById('kb-format').value = item.format === 'txt' ? 'txt' : 'md';
      document.getElementById('kb-content').value = item.content;
      document.getElementById('kb-form-title').textContent = 'Edit Dokumen Knowledge';
      document.getElementById('kb-submit-btn').innerHTML = '<i data-lucide="check" class="w-3.5 h-3.5"></i> Simpan Perubahan';
      document.getElementById('kb-cancel-edit').classList.remove('hidden');
      safeRefreshIcons();
    }

    function deleteKnowledgeItem(itemId) {
      const agent = customAgents.find(a => a.id === activeKnowledgeAgentId);
      if (!agent) return;
      agent.knowledge = (agent.knowledge || []).filter(it => it.id !== itemId);
      markAgentKnowledgeUpdated(agent, true);
      if (agent.knowledge.length === 0) {
        resetKnowledgeForm();
        setKbSavedBadge('hidden');
      }
      saveState();
      renderAgentKnowledgeList();
      renderAgentMediaList();
      renderCustomAgentsSection();
      renderOverviewAgentHub();
      showToast('Dokumen knowledge dihapus & memori agent disegarkan.', 'info');
    }

    function handleKnowledgeFileUpload(e) {
      const agent = customAgents.find(a => a.id === activeKnowledgeAgentId);
      const files = Array.from(e.target.files || []);
      if (!agent || files.length === 0) return;
      if (!Array.isArray(agent.knowledge)) agent.knowledge = [];

      const replaceOld = Boolean(document.getElementById('kb-import-replace')?.checked);
      const validFiles = files.filter(file => {
        const lower = file.name.toLowerCase();
        if (!lower.endsWith('.txt') && !lower.endsWith('.md')) {
          showToast(`"${file.name}" dilewati (hanya mendukung .TXT atau .MD).`, 'error');
          return false;
        }
        return true;
      });
      if (validFiles.length === 0) {
        e.target.value = '';
        return;
      }

      if (replaceOld) {
        // Clear all previous knowledge documents so old HTML knowledge never sticks around
        agent.knowledge = [];
      }

      let added = 0;
      let updated = 0;
      validFiles.forEach((file, idx) => {
        const lower = file.name.toLowerCase();
        const reader = new FileReader();
        reader.onload = function(evt) {
          const content = String(evt.target.result || '').trim();
          const format = lower.endsWith('.txt') ? 'txt' : 'md';
          const title = file.name.replace(/\.(txt|md)$/i, '').trim();
          const updatedAt = `${new Date().toLocaleDateString('id-ID')} ${getCurrentTime()}`;

          // Auto-overwrite if a document with the same title already exists
          const existingIdx = agent.knowledge.findIndex(
            it => String(it.title || '').trim().toLowerCase() === title.toLowerCase()
          );
          if (existingIdx !== -1) {
            agent.knowledge[existingIdx] = {
              ...agent.knowledge[existingIdx],
              title,
              format,
              content,
              updatedAt,
              _expanded: true,
            };
            updated++;
          } else {
            agent.knowledge.unshift({
              id: Date.now() + idx,
              title,
              format,
              content,
              updatedAt,
              _expanded: true,
            });
            added++;
          }

          // Mirror the latest imported file right into the top editor box & mark saved
          const idEl = document.getElementById('kb-edit-id');
          const titleEl = document.getElementById('kb-title');
          const fmtEl = document.getElementById('kb-format');
          const contentEl = document.getElementById('kb-content');
          const savedItem = existingIdx !== -1 ? agent.knowledge[existingIdx] : agent.knowledge[0];
          if (idEl && savedItem) idEl.value = savedItem.id;
          if (titleEl) titleEl.value = title;
          if (fmtEl) fmtEl.value = format;
          if (contentEl) contentEl.value = content;
          setKbSavedBadge('saved');

          markAgentKnowledgeUpdated(agent, true);
          saveState();
          renderAgentKnowledgeList();
          renderAgentMediaList();
          renderCustomAgentsSection();
          renderOverviewAgentHub();

          if (added + updated === validFiles.length) {
            const parts = [];
            if (replaceOld) {
              parts.push(`${added + updated} dokumen baru (knowledge lama ditimpa & memori disegarkan)`);
            } else {
              if (added) parts.push(`${added} baru`);
              if (updated) parts.push(`${updated} diperbarui (ditimpa rapi)`);
            }
            showToast(`Knowledge berhasil diimport: ${parts.join(', ')}!`, 'success');
          }
        };
        reader.readAsText(file, 'UTF-8');
      });
      e.target.value = '';
    }

    function downloadTextFile(filename, content, mime) {
      const blob = new Blob([content], { type: `${mime};charset=utf-8;` });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    }

    function exportSingleKnowledge(itemId) {
      const agent = customAgents.find(a => a.id === activeKnowledgeAgentId);
      if (!agent) return;
      const item = (agent.knowledge || []).find(it => it.id === itemId);
      if (!item) return;

      const fmt = item.format === 'txt' ? 'txt' : 'md';
      const safeName = slugifyKey(item.title || 'knowledge');
      const mime = fmt === 'md' ? 'text/markdown' : 'text/plain';
      downloadTextFile(`${safeName}.${fmt}`, item.content || '', mime);
      showToast(`Export "${safeName}.${fmt}" berhasil!`, 'success');
    }

    function exportAllAgentKnowledge(format) {
      const agent = customAgents.find(a => a.id === activeKnowledgeAgentId);
      if (!agent) return;
      const items = agent.knowledge || [];
      if (items.length === 0) {
        showToast('Belum ada dokumen knowledge untuk diexport.', 'info');
        return;
      }

      const fmt = format === 'txt' ? 'txt' : 'md';
      const safeAgent = slugifyKey(agent.name || 'agent');
      const content = fmt === 'md'
        ? `# Knowledge Base — ${agent.name}\n\n` + items.map(it => `## ${it.title}\n\n${it.content}`).join('\n\n---\n\n')
        : `KNOWLEDGE BASE - ${agent.name.toUpperCase()}\n\n` + items.map(it => `=== ${it.title} ===\n${it.content}`).join('\n\n----------------------------------------\n\n');

      const mime = fmt === 'md' ? 'text/markdown' : 'text/plain';
      downloadTextFile(`knowledge_${safeAgent}.${fmt}`, content, mime);
      showToast(`Seluruh knowledge (${items.length} dok) berhasil diexport ke .${fmt.toUpperCase()}!`, 'success');
    }

    // =========================================================
    // WHATSAPP AGENT ADMIN & QR BARCODE PAIRING
    // =========================================================
    function getWaAdminAgent() {
      if (settings.waAdminAgentId) {
        const found = customAgents.find(a => String(a.id) === String(settings.waAdminAgentId));
        if (found) return found;
      }
      if (Array.isArray(customAgents) && customAgents.length > 0) {
        return customAgents.find(a => a.active !== false) || customAgents[0];
      }
      return null;
    }

    function setWaAdminAgent(agentId) {
      settings.waAdminAgentId = agentId || '';
      saveState();
      renderWaAdminAgentUI();
      const agent = getWaAdminAgent();
      if (agent) {
        showToast(`Agent Admin WA terhubung ke "${agent.name}"!`, 'success');
      } else {
        showToast('Agent Admin WA kembali ke default.', 'info');
      }
    }

    function resolveWaAgentForMessage() {
      const mainAgent = getWaAdminAgent();
      if (mainAgent && mainAgent.active !== false) return mainAgent;
      const rules = Array.isArray(settings.waRoutingRules) ? settings.waRoutingRules : [];
      for (const r of rules) {
        const ag = customAgents.find(a => String(a.id) === String(r.agentId) && a.active !== false);
        if (ag) return ag;
      }
      return mainAgent;
    }

    function toggleWaAutoReplyAgent(enabled) {
      settings.waAutoReplyAgent = Boolean(enabled);
      saveState();
      showToast(enabled ? 'Auto-jawab chat client diaktifkan.' : 'Auto-jawab chat client dijeda (mode manual).', 'info');
    }

    function toggleWaServerAutoReply247(enabled) {
      settings.waServerAutoReply247 = Boolean(enabled);
      saveState();
      scheduleSqliteSync(true);
      showToast(
        enabled
          ? 'Auto-Reply 24/7 Server aktif! AI tetap membalas walau browser ditutup.'
          : 'Auto-Reply 24/7 Server dimatikan (AI hanya membalas saat browser terbuka).',
        'info'
      );
    }

    function toggleWaAiFooter(enabled) {
      settings.waShowAiFooter = Boolean(enabled);
      saveState();
      scheduleSqliteSync(true);
      showToast(
        enabled
          ? 'Label "Dijawab oleh Asisten AI" diaktifkan pada balasan WA.'
          : 'Label "Dijawab oleh Asisten AI" disembunyikan (balasan WA tampil polos seperti admin).',
        'info'
      );
    }

    let _waNotifAudioCtx = null;
    function playWaNotificationSound(forceTest = false) {
      if (!forceTest && settings.waNotifSoundEnabled === false) return;
      const preset = settings.waNotifSoundPreset || 'chime';
      if (preset === 'custom' && settings.waNotifCustomSound) {
        try {
          const audio = new Audio(settings.waNotifCustomSound);
          audio.volume = 0.85;
          audio.play().catch(() => {});
          return;
        } catch {}
      }
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!_waNotifAudioCtx) _waNotifAudioCtx = new AudioCtx();
        if (_waNotifAudioCtx.state === 'suspended') _waNotifAudioCtx.resume().catch(() => {});
        const ctx = _waNotifAudioCtx;
        const now = ctx.currentTime;
        const playTone = (freq, startOffset, dur, type = 'sine', vol = 0.16) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = type;
          osc.frequency.setValueAtTime(freq, now + startOffset);
          gain.gain.setValueAtTime(0.0001, now + startOffset);
          gain.gain.exponentialRampToValueAtTime(vol, now + startOffset + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + dur);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + startOffset);
          osc.stop(now + startOffset + dur + 0.02);
        };
        if (preset === 'pop') {
          playTone(580, 0, 0.09, 'sine', 0.18);
          playTone(880, 0.07, 0.12, 'sine', 0.16);
        } else if (preset === 'bell') {
          playTone(1046.5, 0, 0.35, 'triangle', 0.18);
          playTone(1567.98, 0.08, 0.4, 'sine', 0.12);
        } else if (preset === 'ding') {
          playTone(1318.5, 0, 0.28, 'sine', 0.2);
        } else {
          // Default: chime
          playTone(659.25, 0, 0.16, 'sine', 0.15);
          playTone(880, 0.11, 0.24, 'sine', 0.16);
        }
      } catch {}
    }

    function testWaNotificationSound() {
      playWaNotificationSound(true);
    }

    function saveWaNotifSoundConfig() {
      const enEl = document.getElementById('wa-toggle-notif-sound');
      const preEl = document.getElementById('wa-notif-sound-preset');
      if (enEl) settings.waNotifSoundEnabled = Boolean(enEl.checked);
      if (preEl) {
        if (preEl.value === 'custom' && !settings.waNotifCustomSound) {
          showToast('Silakan klik "Upload Audio" untuk memilih suara kustom Anda.', 'info');
        }
        settings.waNotifSoundPreset = preEl.value;
      }
      saveState();
      scheduleSqliteSync(true);
      renderWaNotifSoundUI();
    }

    function handleWaNotifSoundUpload(e) {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (!file.type.startsWith('audio/')) {
        showToast('Pilih file audio (MP3, WAV, OGG, M4A).', 'error');
        return;
      }
      if (file.size > 600 * 1024) {
        showToast('Ukuran audio notifikasi maksimal 600 KB agar ringan & cepat.', 'error');
        return;
      }
      const reader = new FileReader();
      reader.onload = (evt) => {
        settings.waNotifCustomSound = String(evt.target.result || '');
        settings.waNotifCustomSoundName = file.name;
        settings.waNotifSoundPreset = 'custom';
        settings.waNotifSoundEnabled = true;
        saveState();
        scheduleSqliteSync(true);
        renderWaNotifSoundUI();
        playWaNotificationSound(true);
        showToast(`Suara notifikasi "${file.name}" disimpan!`, 'success');
      };
      reader.readAsDataURL(file);
    }

    function clearWaNotifCustomSound() {
      settings.waNotifCustomSound = '';
      settings.waNotifCustomSoundName = '';
      if (settings.waNotifSoundPreset === 'custom') settings.waNotifSoundPreset = 'chime';
      saveState();
      scheduleSqliteSync(true);
      renderWaNotifSoundUI();
      showToast('Suara notifikasi kustom dihapus.', 'info');
    }

    function renderWaNotifSoundUI() {
      const enEl = document.getElementById('wa-toggle-notif-sound');
      const preEl = document.getElementById('wa-notif-sound-preset');
      const barEl = document.getElementById('wa-notif-custom-bar');
      const nameEl = document.getElementById('wa-notif-custom-name');
      if (enEl) enEl.checked = settings.waNotifSoundEnabled !== false;
      if (preEl) preEl.value = settings.waNotifSoundPreset || 'chime';
      if (barEl && nameEl) {
        if (settings.waNotifCustomSound) {
          barEl.classList.remove('hidden');
          barEl.classList.add('flex');
          nameEl.textContent = `Audio kustom aktif: ${settings.waNotifCustomSoundName || 'audio_kustom'}`;
        } else {
          barEl.classList.add('hidden');
          barEl.classList.remove('flex');
        }
      }
    }

    // --- CUSTOM AGENT REKAP KEUANGAN (TAB KEUANGAN) ---
    let lastFinanceAgentOutput = '';

    function getFinanceAgent() {
      if (settings.financeAgentId) {
        const found = customAgents.find(a => String(a.id) === String(settings.financeAgentId));
        if (found) return found;
      }
      const byCategory = customAgents.find(a => /keuangan|akuntan|pajak|finance|rekap/i.test(`${a.category || ''} ${a.name || ''} ${a.role || ''}`));
      return byCategory || null;
    }

    function setFinanceAgent(agentId) {
      settings.financeAgentId = agentId || '';
      saveState();
      renderFinanceAgentPanel();
      const ag = getFinanceAgent();
      if (ag) showToast(`Agent Rekap Keuangan terhubung ke "${ag.name}"!`, 'success');
    }

    function createPresetFinanceAgent() {
      const existing = customAgents.find(a => /rekap keuangan/i.test(a.name || ''));
      if (existing) {
        settings.financeAgentId = String(existing.id);
        saveState();
        renderAll();
        showToast(`Agent "${existing.name}" sudah tersedia dan langsung dipilih!`, 'info');
        return;
      }
      const newAgent = {
        id: Date.now(),
        name: 'Agent Rekap Keuangan',
        category: 'Keuangan',
        theme: 'amber',
        accentColor: '#f59e0b',
        photoUrl: '',
        role: 'Akuntan & Analis Rekap Keuangan',
        tone: 'Rapi, teliti, berbasis angka buku kas',
        bio: 'Ahli merekap pemasukan, pengeluaran, laba bersih, estimasi PPh Final UMKM 0.5%, dan membuat ringkasan laporan keuangan siap kirim.',
        apiProvider: 'auto',
        apiModel: '',
        knowledge: [
          {
            id: Date.now() + 1,
            title: 'SOP Rekap Keuangan',
            format: 'md',
            content: '# SOP Rekap Keuangan\n- Selalu rinci Total Pemasukan, Total Pengeluaran, Laba Bersih, dan Margin (%).\n- Hitung estimasi PPh Final UMKM 0.5% dari omzet bruto.\n- Tampilkan daftar transaksi terbaru dan pos pengeluaran terbesar secara ringkas.',
            updatedAt: new Date().toLocaleDateString('id-ID'),
            _expanded: true,
          },
        ],
        desc: 'Custom AI Agent khusus rekap buku kas & analisa laba rugi.',
        active: true,
        fields: [],
        prompt: 'Kamu adalah Agent Rekap Keuangan (Akuntan & Analis Rekap Keuangan). Rekap data transaksi buku kas dengan akurat, rapi, dan jelas.',
      };
      customAgents.unshift(newAgent);
      settings.financeAgentId = String(newAgent.id);
      saveState();
      renderAll();
      showToast('Agent "Agent Rekap Keuangan" berhasil dibuat & siap dipakai! Bisa diedit kapan saja di tab Custom Agent.', 'success');
    }

    function renderFinanceAgentPanel() {
      const sel = document.getElementById('fin-agent-select');
      const avatarEl = document.getElementById('fin-agent-avatar');
      const subEl = document.getElementById('fin-agent-subtitle');
      if (!sel) return;

      const activeAg = getFinanceAgent();
      const selectedId = activeAg ? String(activeAg.id) : '';
      const opts = [`<option value="">-- Default (AI Akuntan Umum) --</option>`]
        .concat(customAgents.map(a => `<option value="${a.id}" ${String(a.id) === selectedId ? 'selected' : ''}>${escapeHtml(a.name)} (${escapeHtml(a.category || 'Universal')})</option>`));
      sel.innerHTML = opts.join('');

      if (activeAg) {
        if (avatarEl) applyAgentAvatar(avatarEl, activeAg);
        if (subEl) subEl.textContent = `${activeAg.name} • ${activeAg.role || activeAg.category || 'Keuangan'} (${(activeAg.knowledge || []).length} KB)`;
      } else {
        if (avatarEl) {
          avatarEl.className = 'w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-400/30 flex items-center justify-center text-amber-300 shrink-0 overflow-hidden font-bold text-xs';
          avatarEl.innerHTML = '<i data-lucide="calculator" class="w-5 h-5"></i>';
        }
        if (subEl) subEl.textContent = 'Pilih agent atau klik "Buat Agent Rekap" untuk membuat Custom Agent khusus keuangan.';
      }
      safeRefreshIcons();
    }

    function buildFinanceRecapContext(agent) {
      const { income, expense, profit, margin } = getFinancialSummary();
      const todayIso = new Date().toISOString().slice(0, 10);
      const monthPrefix = todayIso.slice(0, 7);
      const todayTx = transactions.filter(t => t.date === todayIso);
      const monthTx = transactions.filter(t => String(t.date || '').startsWith(monthPrefix));

      const catTotals = {};
      transactions.filter(t => t.type === 'pengeluaran').forEach(t => {
        const k = t.category || 'Lainnya';
        catTotals[k] = (catTotals[k] || 0) + Number(t.amount || 0);
      });
      const catLines = Object.entries(catTotals)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `- ${k}: ${formatRupiah(v)}`)
        .join('\n') || '- Belum ada pengeluaran';

      const recentLines = transactions.slice(0, 25)
        .map(t => `- [${t.date}] (${t.type === 'pemasukan' ? '+' : '-'}${formatRupiah(t.amount)}) ${t.category}: ${t.desc} [${t.source || 'Manual'}]`)
        .join('\n') || '- Belum ada transaksi tercatat';

      const kb = agent && Array.isArray(agent.knowledge) && agent.knowledge.length > 0
        ? `\nKNOWLEDGE BASE AGENT:\n${agent.knowledge.map(k => `## ${k.title}\n${k.content || ''}`).join('\n\n').slice(0, 4000)}\n`
        : '';

      return `Kamu adalah "${agent?.name || 'Agent Rekap Keuangan'}" (${agent?.role || 'Akuntan & Analis Keuangan'}) milik "${profile.brandName || 'Whoof Agent'}".${agent?.bio ? `\nProfil: ${agent.bio}` : ''}${kb}
DATA BUKU KAS REAL-TIME (${todayIso}):
- Total Pemasukan Keseluruhan: ${formatRupiah(income)}
- Total Pengeluaran Keseluruhan: ${formatRupiah(expense)}
- Laba Bersih: ${formatRupiah(profit)} (Margin ${margin}%)
- Estimasi PPh Final UMKM (0.5%): ${formatRupiah(Math.round(income * 0.005))}
- Jumlah Transaksi Hari Ini (${todayIso}): ${todayTx.length} transaksi
- Jumlah Transaksi Bulan Ini (${monthPrefix}): ${monthTx.length} transaksi

DISTRIBUSI PENGELUARAN PER KATEGORI:
${catLines}

25 TRANSAKSI TERAKHIR:
${recentLines}

Jawab permintaan rekap owner secara terstruktur, akurat berbasis angka di atas, dan mudah dibaca.`;
    }

    function runFinanceAgentQuick(promptText) {
      const inp = document.getElementById('fin-agent-input');
      if (inp) inp.value = promptText;
      handleFinanceAgentSubmit(new Event('submit'));
    }

    async function handleFinanceAgentSubmit(e) {
      e.preventDefault();
      const inp = document.getElementById('fin-agent-input');
      const btn = document.getElementById('fin-agent-submit-btn');
      const wrap = document.getElementById('fin-agent-output-wrap');
      const titleEl = document.getElementById('fin-agent-output-title');
      const outEl = document.getElementById('fin-agent-output-text');
      const query = (inp?.value || '').trim();
      if (!query) {
        showToast('Tulis permintaan rekap terlebih dahulu.', 'info');
        inp?.focus();
        return;
      }

      const agent = getFinanceAgent();
      const agentLabel = agent ? agent.name : 'Agent Rekap Keuangan';
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i data-lucide="loader-2" class="w-3.5 h-3.5 animate-spin"></i> Memproses...';
        safeRefreshIcons();
      }
      if (wrap) wrap.classList.remove('hidden');
      if (titleEl) titleEl.textContent = `Hasil Rekap — ${agentLabel}`;
      if (outEl) outEl.textContent = '⏳ Sedang menghitung & menyusun rekap buku kas...';

      let result = '';
      if (hasAnyAiApiKey()) {
        try {
          const fullPrompt = `${buildFinanceRecapContext(agent)}\n\nPERMINTAAN OWNER:\n${query}`;
          const res = await callAiProviderWithFailover(fullPrompt, agent, 0.3);
          result = res.text || '';
        } catch (err) {
          result = `⚠️ API AI gagal (${err.message}). Berikut rekap lokal otomatis:\n\n${localAccountingParser('ringkasan laporan keuangan', false, agent)}`;
        }
      } else {
        result = localAccountingParser('ringkasan laporan keuangan', false, agent);
      }

      lastFinanceAgentOutput = result;
      if (outEl) outEl.textContent = result;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="sparkles" class="w-3.5 h-3.5"></i> Proses Rekap';
        safeRefreshIcons();
      }
    }

    async function copyFinanceAgentOutput() {
      if (!lastFinanceAgentOutput) return;
      try {
        await navigator.clipboard.writeText(lastFinanceAgentOutput);
        showToast('Hasil rekap keuangan disalin ke clipboard!', 'success');
      } catch {
        showToast('Gagal menyalin teks.', 'error');
      }
    }

    function exportFinanceAgentOutput() {
      if (!lastFinanceAgentOutput) return;
      downloadTextFile(`rekap_keuangan_${new Date().toISOString().slice(0, 10)}.txt`, lastFinanceAgentOutput);
      showToast('File rekap_keuangan.txt diunduh!', 'success');
    }

    function saveWaFollowUpConfig() {
      const enEl = document.getElementById('wa-toggle-followup');
      const minEl = document.getElementById('wa-followup-minutes');
      const tplEl = document.getElementById('wa-followup-template');
      settings.waFollowUpEnabled = Boolean(enEl?.checked);
      settings.waFollowUpMinutes = Math.max(5, Number(minEl?.value || 60));
      settings.waFollowUpTemplate = (tplEl?.value || '').trim() || 'Halo Kak {nama}, apakah ada yang masih ingin ditanyakan terkait layanan atau jadwal kami? 😊';
      saveState();
      scheduleSqliteSync(true);
    }

    function toggleActiveWaClientAiPause() {
      const client = getActiveWaClient();
      if (!client) return;
      client.aiPaused = !client.aiPaused;
      saveState();
      scheduleSqliteSync(true);
      renderWaClientList();
      renderWaChat();
      showToast(
        client.aiPaused
          ? `AI dijeda untuk "${client.name}" (Mode Takeover Admin aktif).`
          : `AI diaktifkan kembali untuk "${client.name}"!`,
        client.aiPaused ? 'info' : 'success'
      );
    }

    async function toggleWaAutoSaveContacts(enabled) {
      settings.waAutoSaveContacts = Boolean(enabled);
      saveState();
      try {
        await fetch(`${getWaBridgeBaseUrl()}/api/wa/auto-save-config`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: settings.waAutoSaveContacts }),
        });
      } catch {}
      showToast(
        enabled
          ? 'Auto-simpan kontak WA baru diaktifkan & sinkron dengan aplikasi WhatsApp.'
          : 'Auto-simpan kontak WA baru dinonaktifkan.',
        'info'
      );
    }

    async function saveWaClientContactToPhone(jid, phone, name, force = false) {
      try {
        const res = await fetch(`${getWaBridgeBaseUrl()}/api/wa/save-contact`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jid, phone, name, force }),
        });
        if (!res.ok) return null;
        return await res.json();
      } catch {
        return null;
      }
    }

    function addWaRoutingRule() {
      const agentSel = document.getElementById('wa-route-agent');
      const agentId = agentSel?.value || '';
      if (!agentId) {
        showToast('Pilih agent terlebih dahulu.', 'error');
        return;
      }
      if (!Array.isArray(settings.waRoutingRules)) settings.waRoutingRules = [];
      if (settings.waRoutingRules.some(r => String(r.agentId) === String(agentId))) {
        showToast('Agent tersebut sudah ada di daftar tambahan.', 'info');
        return;
      }
      settings.waRoutingRules.push({ id: Date.now(), agentId });
      saveState();
      renderWaRoutingRules();
      showToast('Agent tambahan WhatsApp berhasil ditambahkan!', 'success');
    }

    function deleteWaRoutingRule(ruleId) {
      settings.waRoutingRules = (settings.waRoutingRules || []).filter(r => r.id !== ruleId);
      saveState();
      renderWaRoutingRules();
      showToast('Agent tambahan dihapus.', 'info');
    }

    function renderWaRoutingRules() {
      const list = document.getElementById('wa-routing-rules-list');
      if (!list) return;
      const rules = (Array.isArray(settings.waRoutingRules) ? settings.waRoutingRules : [])
        .filter(r => customAgents.some(a => String(a.id) === String(r.agentId)));
      if (rules.length === 0) {
        list.innerHTML = `<p class="text-[10px] text-stone-400">Tidak ada agent tambahan. Hanya Agent Utama yang menangani chat.</p>`;
        return;
      }
      list.innerHTML = rules.map(r => {
        const ag = customAgents.find(a => String(a.id) === String(r.agentId));
        const agColor = getAgentColor(ag);
        return `
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/5 border border-white/10 text-[11px] text-white">
            <span class="w-2 h-2 rounded-full shrink-0" style="background-color:${agColor};"></span>
            <span>${escapeHtml(ag.name)}</span>
            <button type="button" onclick="deleteWaRoutingRule(${r.id})" class="text-stone-400 hover:text-rose-400 ml-0.5" title="Hapus">
              <i data-lucide="x" class="w-3 h-3"></i>
            </button>
          </span>
        `;
      }).join('');
      safeRefreshIcons();
    }

    function renderWaAdminAgentUI() {
      const sel = document.getElementById('wa-admin-agent-select');
      if (customAgents.length > 0 && !customAgents.some(a => String(a.id) === String(settings.waAdminAgentId))) {
        settings.waAdminAgentId = String(customAgents[0].id);
      }

      if (sel) {
        const current = settings.waAdminAgentId ? String(settings.waAdminAgentId) : '';
        if (customAgents.length === 0) {
          sel.innerHTML = `<option value="">Belum ada agent — buat di tab Custom Agent</option>`;
        } else {
          sel.innerHTML = customAgents.map(a => `<option value="${a.id}" ${String(a.id) === current ? 'selected' : ''}>${escapeHtml(a.name)} — ${escapeHtml(a.role || a.category || 'Universal')}</option>`).join('');
        }
      }

      const routeSel = document.getElementById('wa-route-agent');
      if (routeSel) {
        if (customAgents.length === 0) {
          routeSel.innerHTML = `<option value="">Belum ada agent</option>`;
        } else {
          routeSel.innerHTML = customAgents.map(a => `<option value="${a.id}">${escapeHtml(a.name)}</option>`).join('');
        }
      }

      const autoToggle = document.getElementById('wa-toggle-autoreply-agent');
      if (autoToggle) autoToggle.checked = settings.waAutoReplyAgent !== false;
      const srvToggle = document.getElementById('wa-toggle-server-247');
      if (srvToggle) srvToggle.checked = settings.waServerAutoReply247 !== false;
      const footerToggle = document.getElementById('wa-toggle-ai-footer');
      if (footerToggle) footerToggle.checked = settings.waShowAiFooter !== false;
      renderWaNotifSoundUI();
      const fuToggle = document.getElementById('wa-toggle-followup');
      if (fuToggle) fuToggle.checked = Boolean(settings.waFollowUpEnabled);
      const fuMin = document.getElementById('wa-followup-minutes');
      if (fuMin) fuMin.value = String(settings.waFollowUpMinutes || 60);
      const fuTpl = document.getElementById('wa-followup-template');
      if (fuTpl && document.activeElement !== fuTpl) fuTpl.value = settings.waFollowUpTemplate || 'Halo Kak {nama}, apakah ada yang masih ingin ditanyakan terkait layanan atau jadwal kami? 😊';
      const autoSaveToggle = document.getElementById('wa-toggle-autosave-contacts');
      if (autoSaveToggle) autoSaveToggle.checked = settings.waAutoSaveContacts !== false;

      const adminAgent = getWaAdminAgent();
      const avatarEl = document.getElementById('chat-admin-agent-avatar');
      const chatTitle = document.getElementById('chat-brand-title');
      if (adminAgent) {
        if (avatarEl) applyAgentAvatar(avatarEl, adminAgent);
        if (chatTitle) chatTitle.textContent = `${adminAgent.name} — WA Admin`;
      } else {
        if (avatarEl) {
          avatarEl.style.backgroundColor = '';
          avatarEl.style.borderColor = '';
          avatarEl.style.color = '';
          avatarEl.textContent = 'AI';
        }
        if (chatTitle) chatTitle.textContent = `${profile.brandName || 'Aarya Akuntan AI'} (WA Bot)`;
      }

      // Live Preview Card in AI & API tab
      const prevAvatar = document.getElementById('wa-assigned-agent-avatar');
      const prevName = document.getElementById('wa-assigned-agent-name');
      const prevMeta = document.getElementById('wa-assigned-agent-meta');
      const prevModel = document.getElementById('wa-assigned-agent-model');
      if (adminAgent) {
        if (prevAvatar) applyAgentAvatar(prevAvatar, adminAgent);
        if (prevName) prevName.textContent = adminAgent.name;
        if (prevMeta) prevMeta.textContent = `${adminAgent.role || adminAgent.category || 'Universal'} • Menangani chat client masuk`;
        if (prevModel) prevModel.textContent = getAgentModelLabel(adminAgent);
      } else {
        if (prevAvatar) {
          prevAvatar.style.backgroundColor = '';
          prevAvatar.style.borderColor = '';
          prevAvatar.style.color = '';
          prevAvatar.textContent = 'AI';
        }
        if (prevName) prevName.textContent = `Default (${profile.brandName || 'Aarya Akuntan AI'})`;
        if (prevMeta) prevMeta.textContent = 'Menangani semua pesan client masuk (fallback)';
        if (prevModel) prevModel.textContent = getAgentModelLabel(null);
      }

      renderWaRoutingRules();
    }

    function renderWaConnectionStatus() {
      const gwStatus = document.getElementById('wa-gateway-status');
      const qrBadge = document.getElementById('wa-qr-status-badge');

      if (settings.waConnected) {
        if (gwStatus) {
          gwStatus.className = 'text-[11px] text-emerald-400';
          gwStatus.textContent = '● Terhubung • WA Business Aktif';
        }
        if (qrBadge) {
          qrBadge.className = 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-400/30';
          qrBadge.textContent = '● Terhubung ke HP';
        }
      } else {
        if (gwStatus) {
          gwStatus.className = 'text-[11px] text-amber-300';
          gwStatus.textContent = '● Menunggu Scan Barcode WA';
        }
        if (qrBadge) {
          qrBadge.className = 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-400/30';
          qrBadge.textContent = 'Menunggu Scan';
        }
      }
    }

    let waQrPollTimer = null;
    let waQrLastStatus = '';
    let waQrLastId = 0;
    let waQrSawQrThisOpen = false;
    let waQrAutoStartedThisOpen = false;
    let waAuthMode = 'qr';

    function switchWaAuthMode(mode) {
      waAuthMode = mode === 'pairing' ? 'pairing' : 'qr';
      const qrTab = document.getElementById('wa-auth-tab-qr');
      const pairTab = document.getElementById('wa-auth-tab-pairing');
      const qrPane = document.getElementById('wa-auth-pane-qr');
      const pairPane = document.getElementById('wa-auth-pane-pairing');
      if (qrTab) qrTab.className = waAuthMode === 'qr'
        ? 'py-1.5 px-2.5 rounded-xl bg-white/15 text-white transition inline-flex items-center justify-center gap-1.5'
        : 'py-1.5 px-2.5 rounded-xl text-stone-400 hover:text-white transition inline-flex items-center justify-center gap-1.5';
      if (pairTab) pairTab.className = waAuthMode === 'pairing'
        ? 'py-1.5 px-2.5 rounded-xl bg-white/15 text-white transition inline-flex items-center justify-center gap-1.5'
        : 'py-1.5 px-2.5 rounded-xl text-stone-400 hover:text-white transition inline-flex items-center justify-center gap-1.5';
      if (qrPane) qrPane.classList.toggle('hidden', waAuthMode !== 'qr');
      if (pairPane) pairPane.classList.toggle('hidden', waAuthMode !== 'pairing');
      if (waAuthMode === 'pairing') {
        document.getElementById('wa-pairing-phone')?.focus();
      }
      safeRefreshIcons();
    }

    async function requestWaPairingCode() {
      const phoneInput = document.getElementById('wa-pairing-phone');
      const btn = document.getElementById('wa-pairing-req-btn');
      const box = document.getElementById('wa-pairing-code-box');
      const codeEl = document.getElementById('wa-pairing-code-value');
      const statusEl = document.getElementById('wa-pairing-status');
      const phone = (phoneInput?.value || '').trim();
      if (!phone) {
        showToast('Masukkan nomor WhatsApp Business terlebih dahulu (mis. 081234567890).', 'error');
        phoneInput?.focus();
        return;
      }
      const base = getWaBridgeBaseUrl();
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Meminta...';
      }
      if (box) box.classList.add('hidden');
      if (statusEl) statusEl.textContent = 'Menghubungi WhatsApp untuk membuat kode pairing 8 digit...';
      waQrSawQrThisOpen = true;
      waQrAutoStartedThisOpen = true;
      try {
        const res = await fetch(`${base}/api/wa/pairing-code`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          if (res.status === 404) {
            throw new Error('Server belum di-restart. Tutup lalu jalankan ulang JALANKAN_DASHBOARD.bat.');
          }
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        if (codeEl) codeEl.textContent = data.code;
        if (box) box.classList.remove('hidden');
        if (statusEl) {
          statusEl.innerHTML = `✅ Kode siap untuk <strong>+${escapeHtml(data.phone)}</strong>. Segera masukkan di HP Anda.`;
        }
        showToast(`Kode Pairing WA: ${data.code}`, 'success');
      } catch (err) {
        if (statusEl) statusEl.textContent = `❌ ${err.message}`;
        showToast(`Gagal meminta kode pairing: ${err.message}`, 'error');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = '<i data-lucide="key-round" class="w-3.5 h-3.5"></i> Minta Kode';
          safeRefreshIcons();
        }
      }
    }

    async function copyWaPairingCode() {
      const code = (document.getElementById('wa-pairing-code-value')?.textContent || '').trim();
      if (!code || code.includes('---')) return;
      try {
        await navigator.clipboard.writeText(code.replace(/-/g, ''));
        showToast('Kode pairing 8 digit disalin ke clipboard!', 'success');
      } catch {
        showToast(`Kode pairing Anda: ${code}`, 'info');
      }
    }

    function getWaBridgeBaseUrl() {
      // Otomatis: pakai server yang sedang melayani dashboard, atau server lokal default
      if (location.protocol.startsWith('http')) {
        return location.origin;
      }
      return 'http://localhost:3001';
    }

    function stopWaQrPolling() {
      if (waQrPollTimer) {
        clearInterval(waQrPollTimer);
        waQrPollTimer = null;
      }
    }

    function applyWaQrPayload(data) {
      const img = document.getElementById('wa-qr-image');
      const caption = document.getElementById('wa-qr-caption');
      const attemptPill = document.getElementById('wa-qr-attempt-pill');
      const inlineRestart = document.getElementById('wa-qr-inline-restart');
      const qrBadge = document.getElementById('wa-qr-status-badge');
      const directLink = document.getElementById('wa-qr-direct-link');
      const pairBox = document.getElementById('wa-pairing-code-box');
      const pairCodeEl = document.getElementById('wa-pairing-code-value');
      const base = getWaBridgeBaseUrl();
      if (directLink) directLink.href = `${base}/wa-qr`;

      const status = data?.status || 'starting';
      const adminAgent = getWaAdminAgent();

      if (status === 'connected') {
        settings.waConnected = true;
        saveState();
        renderWaConnectionStatus();
        const phoneNum = data?.user?.id ? String(data.user.id).split(':')[0] : 'Aktif';
        if (img) img.classList.add('hidden');
        if (attemptPill) attemptPill.classList.add('hidden');
        if (inlineRestart) inlineRestart.classList.add('hidden');
        if (pairBox) pairBox.classList.add('hidden');
        if (caption) {
          caption.innerHTML = `✅ WhatsApp Business terhubung (<strong>${escapeHtml(phoneNum)}</strong>).<br><span class="text-stone-500">Klik <strong>Buat Barcode Baru</strong> jika ingin ganti akun / scan ulang.</span>`;
        }
        if (waQrSawQrThisOpen) {
          waQrSawQrThisOpen = false;
          stopWaQrPolling();
          showToast('✅ WhatsApp Business berhasil terhubung ke HP!', 'success');
          closeWaQrModal();
        }
        waQrLastStatus = 'connected';
        return;
      }

      if (settings.waConnected) {
        settings.waConnected = false;
        saveState();
        renderWaConnectionStatus();
      }

      if (status === 'pairing' && data?.pairingCode) {
        waQrSawQrThisOpen = true;
        waQrLastStatus = 'pairing';
        if (pairCodeEl) pairCodeEl.textContent = data.pairingCode;
        if (pairBox) pairBox.classList.remove('hidden');
        if (img) img.classList.add('hidden');
        if (attemptPill) attemptPill.classList.add('hidden');
        if (inlineRestart) inlineRestart.classList.remove('hidden');
        if (qrBadge) {
          qrBadge.className = 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-400/30';
          qrBadge.textContent = '🔑 Menunggu Input Kode 8 Digit';
        }
        if (caption) {
          caption.innerHTML = `Mode <strong>Kode Pairing 8 Digit</strong> aktif (<strong>${escapeHtml(data.pairingCode)}</strong>).<br><span class="text-stone-500">Buka tab Kode Pairing atau klik tombol di bawah untuk ganti ke QR.</span>`;
        }
        return;
      }

      if (status === 'qr' && data?.qrDataUrl) {
        waQrSawQrThisOpen = true;
        waQrLastStatus = 'qr';
        const att = data.qrAttempt || 1;
        const max = data.qrMaxAttempts || 6;
        if (img) {
          if (data.qrId !== waQrLastId || !img.src || img.classList.contains('hidden')) {
            waQrLastId = data.qrId || Date.now();
            img.src = data.qrDataUrl;
          }
          img.classList.remove('hidden');
        }
        if (attemptPill) {
          attemptPill.textContent = `QR ke-${att} dari ${max} • berlaku ±20 dtk`;
          attemptPill.classList.remove('hidden');
        }
        if (inlineRestart) inlineRestart.classList.add('hidden');
        if (qrBadge) {
          qrBadge.className = 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-400/30';
          qrBadge.textContent = `Siap Discan (QR ${att}/${max})`;
        }
        if (caption) {
          caption.textContent = `Barcode live siap discan (${adminAgent ? adminAgent.name : profile.brandName})`;
        }
        return;
      }

      if (status === 'idle') {
        if (!waQrAutoStartedThisOpen && waAuthMode === 'qr') {
          waQrAutoStartedThisOpen = true;
          fetch(`${base}/api/wa/start`, { method: 'POST' }).catch(() => {});
          if (img) img.classList.add('hidden');
          if (attemptPill) attemptPill.classList.add('hidden');
          if (inlineRestart) inlineRestart.classList.add('hidden');
          if (caption) caption.textContent = 'Meminta barcode segar dari server WhatsApp (3–6 detik)...';
          return;
        }
        waQrLastStatus = 'idle';
        if (img) img.classList.add('hidden');
        if (attemptPill) attemptPill.classList.add('hidden');
        if (inlineRestart) inlineRestart.classList.remove('hidden');
        if (qrBadge) {
          qrBadge.className = 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-white/10 text-stone-300 border border-white/15';
          qrBadge.textContent = '⏸️ Standby';
        }
        if (caption) {
          caption.textContent = data?.lastError || 'Server standby (tidak looping QR). Klik tombol di bawah saat kamera HP sudah siap.';
        }
        return;
      }

      if (status === 'qr_expired') {
        waQrLastStatus = 'qr_expired';
        if (img) img.classList.add('hidden');
        if (attemptPill) attemptPill.classList.add('hidden');
        if (inlineRestart) inlineRestart.classList.remove('hidden');
        if (qrBadge) {
          qrBadge.className = 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/20 text-rose-300 border border-rose-400/30';
          qrBadge.textContent = '⏸️ Barcode Kedaluwarsa';
        }
        if (caption) {
          caption.textContent = data?.lastError || 'Barcode kedaluwarsa & auto-refresh dihentikan. Klik tombol di bawah saat HP siap scan, atau pakai Kode Pairing 8 Digit.';
        }
        return;
      }

      waQrLastStatus = status;
      if (img) img.classList.add('hidden');
      if (attemptPill) attemptPill.classList.add('hidden');
      if (inlineRestart) inlineRestart.classList.add('hidden');
      if (caption) {
        caption.textContent = data?.lastError || 'Menunggu barcode resmi dari server WhatsApp... (tunggu 3–8 detik)';
      }
    }

    async function fetchWaQrBridgeState(showOfflineMsg = true) {
      const base = getWaBridgeBaseUrl();
      const directLink = document.getElementById('wa-qr-direct-link');
      if (directLink) directLink.href = `${base}/wa-qr`;
      try {
        const res = await fetch(`${base}/api/wa/qr-data`, { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          applyWaQrPayload(data);
          return true;
        }
        // Fallback for older server without /api/wa/qr-data
        const stRes = await fetch(`${base}/api/wa/status`, { cache: 'no-store' });
        if (!stRes.ok) throw new Error('HTTP ' + stRes.status);
        const st = await stRes.json();
        if (st.status === 'qr') {
          st.qrDataUrl = `${base}/api/wa/qr?raw=1&t=${Date.now()}`;
          st.qrId = st.qrId || Date.now();
        }
        applyWaQrPayload(st);
        return true;
      } catch {
        if (showOfflineMsg) {
          const img = document.getElementById('wa-qr-image');
          const caption = document.getElementById('wa-qr-caption');
          if (img) img.classList.add('hidden');
          if (caption) {
            caption.innerHTML = 'Server bridge belum aktif.<br><span class="text-stone-500">Jalankan <strong>JALANKAN_DASHBOARD.bat</strong> lalu klik <strong>Refresh</strong>.</span>';
          }
        }
        return false;
      }
    }

    function openWaQrModal() {
      const base = getWaBridgeBaseUrl();
      const directLink = document.getElementById('wa-qr-direct-link');
      if (directLink) directLink.href = `${base}/wa-qr`;
      waQrLastStatus = '';
      waQrLastId = 0;
      waQrSawQrThisOpen = false;
      waQrAutoStartedThisOpen = false;
      renderWaConnectionStatus();
      const modal = document.getElementById('wa-qr-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');

      const checkBridgeStatus = async () => {
        if (modal.classList.contains('hidden')) {
          stopWaQrPolling();
          return;
        }
        await fetchWaQrBridgeState(true);
      };

      stopWaQrPolling();
      checkBridgeStatus();
      waQrPollTimer = setInterval(checkBridgeStatus, 1800);
      safeRefreshIcons();
    }

    function closeWaQrModal() {
      stopWaQrPolling();
      animateCloseModal(document.getElementById('wa-qr-modal'));
    }

    async function refreshWaQr(silent = false) {
      const caption = document.getElementById('wa-qr-caption');
      if (!silent && caption) caption.textContent = 'Memuat barcode live dari server WhatsApp...';
      waQrLastId = 0;
      await fetchWaQrBridgeState(true);
    }

    async function forceNewWaQr() {
      const btn = document.getElementById('wa-force-new-qr-btn');
      const img = document.getElementById('wa-qr-image');
      const caption = document.getElementById('wa-qr-caption');
      const base = getWaBridgeBaseUrl();
      if (btn) btn.disabled = true;
      if (img) img.classList.add('hidden');
      if (caption) caption.textContent = 'Mereset sesi WA lama & membuat barcode QR baru...';
      waQrLastId = 0;
      waQrLastStatus = '';
      waQrSawQrThisOpen = false;
      waQrAutoStartedThisOpen = true;
      switchWaAuthMode('qr');
      settings.waConnected = false;
      saveState();
      renderWaConnectionStatus();

      try {
        let res = await fetch(`${base}/api/wa/reset`, { method: 'POST' });
        if (!res.ok) {
          res = await fetch(`${base}/api/wa/disconnect`, { method: 'POST' });
        }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        showToast('Sesi WA direset! Menunggu barcode QR baru (3–6 detik)...', 'info');
        setTimeout(() => fetchWaQrBridgeState(true), 1200);
      } catch {
        showToast('Server bridge belum merespons. Pastikan JALANKAN_DASHBOARD.bat aktif.', 'error');
        if (caption) {
          caption.innerHTML = 'Server bridge belum aktif.<br><span class="text-stone-500">Jalankan <strong>JALANKAN_DASHBOARD.bat</strong> lalu klik <strong>Buat Barcode Baru</strong>.</span>';
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    async function syncWaBridgeStatusOnBoot() {
      try {
        const base = getWaBridgeBaseUrl();
        const res = await fetch(`${base}/api/wa/status`, { cache: 'no-store' });
        if (!res.ok) return;
        const st = await res.json();
        const isConn = st.status === 'connected';
        if (settings.waConnected !== isConn) {
          settings.waConnected = isConn;
          saveState();
          renderWaConnectionStatus();
        }
        fetch(`${base}/api/wa/auto-save-config`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: settings.waAutoSaveContacts !== false }),
        }).catch(() => {});
      } catch {}
    }

    function markWaConnected() {
      settings.waConnected = true;
      saveState();
      renderWaConnectionStatus();
      showToast('WhatsApp Business ditandai terhubung dengan Agent Admin!', 'success');
      closeWaQrModal();
    }

    async function disconnectWaDevice() {
      if (!confirm('Logout perangkat WhatsApp Business ini? Barcode QR baru akan dibuat otomatis untuk login ulang.')) return;
      const base = getWaBridgeBaseUrl();
      settings.waConnected = false;
      saveState();
      renderWaConnectionStatus();
      showToast('Logout WhatsApp... Membuat barcode QR baru...', 'info');
      try {
        const res = await fetch(`${base}/api/wa/disconnect`, { method: 'POST' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        openWaQrModal();
      } catch {
        showToast('Sesi lokal diputus. Pastikan server JALANKAN_DASHBOARD.bat aktif untuk membuat barcode baru.', 'warning');
      }
    }

    function getEffectiveGeminiModel() {
      const customVal = (settings.modelCustom || '').trim();
      if (settings.model === 'custom' && customVal) return customVal;
      return settings.model || 'gemini-3.5-flash-lite';
    }

    function handleGeminiModelSelectChange(val) {
      const customInput = document.getElementById('settings-api-model-custom');
      if (!customInput) return;
      if (val === 'custom') {
        customInput.classList.remove('hidden');
        customInput.focus();
      } else {
        customInput.classList.add('hidden');
      }
    }

    async function fetchGeminiModelsFromApi() {
      const key = (document.getElementById('settings-api-key')?.value || settings.apiKey || '').trim();
      if (!key) {
        showToast('Masukkan Gemini API Key terlebih dahulu untuk memuat daftar model.', 'error');
        return;
      }
      const btn = document.getElementById('fetch-models-btn');
      const orig = btn ? btn.innerHTML : '';
      if (btn) btn.textContent = 'Memuat model...';

      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`);
        if (!res.ok) {
          let errMsg = `HTTP ${res.status}`;
          try {
            const errJson = await res.json();
            if (errJson?.error?.message) errMsg = `HTTP ${res.status}: ${errJson.error.message}`;
          } catch {}
          throw new Error(errMsg);
        }
        const data = await res.json();
        const models = (data.models || [])
          .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
          .map(m => String(m.name || '').replace(/^models\//, ''))
          .filter(Boolean);

        if (models.length === 0) throw new Error('Tidak ada model generateContent ditemukan.');

        const sel = document.getElementById('settings-api-model');
        const current = getEffectiveGeminiModel();
        sel.innerHTML = models.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('') +
          `<option value="custom">Input Model Kustom / Manual...</option>`;
        if (models.includes(current)) sel.value = current;
        handleGeminiModelSelectChange(sel.value);
        showToast(`Berhasil memuat ${models.length} model Gemini dari API!`, 'success');
      } catch (err) {
        showToast(`Gagal memuat daftar model: ${err.message}`, 'error');
      } finally {
        if (btn) btn.innerHTML = orig;
        safeRefreshIcons();
      }
    }

    function toggleProfileThemeCard() {
      const wrap = document.getElementById('profile-theme-accordion');
      if (wrap) wrap.classList.toggle('open');
    }

    function toggleBackupApiPanel() {
      const wrap = document.getElementById('backup-api-accordion');
      const chev = document.getElementById('backup-api-chevron');
      if (!wrap) return;
      const isOpen = wrap.classList.toggle('open');
      if (chev) chev.classList.toggle('rotate-180', isOpen);
    }

    function saveBackupApiSettings() {
      settings.backupFailover = document.getElementById('backup-enable-failover').checked;
      settings.backupOpenaiKey = document.getElementById('backup-openai-key').value.trim();
      settings.backupOpenaiModel = document.getElementById('backup-openai-model').value.trim() || 'gpt-4o-mini';
      settings.backupGroqKey = document.getElementById('backup-groq-key').value.trim();
      settings.backupGroqModel = document.getElementById('backup-groq-model').value.trim() || 'llama-3.3-70b-versatile';
      settings.backupOpenrouterKey = document.getElementById('backup-openrouter-key').value.trim();
      settings.backupOpenrouterModel = document.getElementById('backup-openrouter-model').value.trim() || 'anthropic/claude-3.5-sonnet';
      settings.backupCustomUrl = document.getElementById('backup-custom-url').value.trim();
      settings.backupCustomKey = document.getElementById('backup-custom-key').value.trim();
      settings.backupCustomModel = document.getElementById('backup-custom-model').value.trim();
      saveState();
      showToast('Konfigurasi Backup API AI berhasil disimpan!', 'success');
    }

    async function callOpenAiCompatible(baseUrl, apiKey, model, promptText, temperature, maxTokens) {
      const cleanBase = baseUrl.replace(/\/+$/, '');
      const url = cleanBase.endsWith('/chat/completions') ? cleanBase : `${cleanBase}/chat/completions`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: promptText }],
          temperature,
          max_tokens: maxTokens,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return data?.choices?.[0]?.message?.content || '';
    }

    function getAgentModelLabel(agent) {
      const prov = agent?.apiProvider || 'auto';
      const ov = (agent?.apiModel || '').trim();
      if (prov === 'gemini') return `Gemini (${ov || getEffectiveGeminiModel()})`;
      if (prov === 'openai') return `OpenAI (${ov || settings.backupOpenaiModel || 'gpt-4o-mini'})`;
      if (prov === 'groq') return `Groq (${ov || settings.backupGroqModel || 'llama-3.3-70b-versatile'})`;
      if (prov === 'openrouter') return `OpenRouter (${ov || settings.backupOpenrouterModel || 'anthropic/claude-3.5-sonnet'})`;
      if (prov === 'custom') return `Custom (${ov || settings.backupCustomModel || 'custom'})`;
      if (settings.apiKey && settings.apiKey.trim().length > 10) return `Gemini (${getEffectiveGeminiModel()})`;
      if (settings.backupOpenaiKey) return `OpenAI (${settings.backupOpenaiModel || 'gpt-4o-mini'})`;
      if (settings.backupGroqKey) return `Groq (${settings.backupGroqModel || 'llama-3.3-70b-versatile'})`;
      if (settings.backupOpenrouterKey) return `OpenRouter (${settings.backupOpenrouterModel || 'anthropic/claude-3.5-sonnet'})`;
      if (settings.backupCustomUrl && settings.backupCustomKey && settings.backupCustomModel) return `Custom (${settings.backupCustomModel})`;
      return 'Demo Lokal';
    }

    function getCavemanInstruction() {
      const mode = settings.cavemanMode || 'full';
      if (mode === 'full') {
        return '\n\nATURAN SKILL CAVEMAN (HEMAT TOKEN): Jawab padat, langsung ke inti, tanpa basa-basi berlebih. Tetap pastikan seluruh informasi penting dari Knowledge Base & hasil cek Kalender tertulis lengkap dan utuh (jangan hanya membalas sapaan).';
      }
      if (mode === 'lite') {
        return '\n\nATURAN RINGKAS: Balas singkat, jelas, sopan, dan langsung ke inti tanpa bertele-tele atau pengulangan.';
      }
      return '';
    }

    async function callAiWithFallback(promptText, agent = null) {
      const temperature = Number(settings.temperature ?? 0.4);
      const mode = settings.cavemanMode || 'full';
      const maxTokens = mode === 'full' ? Math.max(Number(settings.maxTokens || 2048), 2048) : Number(settings.maxTokens || 2048);
      const finalPrompt = promptText + getCavemanInstruction();
      const errors = [];
      const preferred = agent?.apiProvider || 'auto';
      const overrideModel = (agent?.apiModel || '').trim();

      const allProviders = [
        { id: 'gemini', name: 'Gemini', type: 'gemini', key: settings.apiKey, model: (preferred === 'gemini' && overrideModel) ? overrideModel : getEffectiveGeminiModel() },
        { id: 'openai', name: 'OpenAI', type: 'openai', url: 'https://api.openai.com/v1', key: settings.backupOpenaiKey, model: (preferred === 'openai' && overrideModel) ? overrideModel : (settings.backupOpenaiModel || 'gpt-4o-mini') },
        { id: 'groq', name: 'Groq', type: 'openai', url: 'https://api.groq.com/openai/v1', key: settings.backupGroqKey, model: (preferred === 'groq' && overrideModel) ? overrideModel : (settings.backupGroqModel || 'llama-3.3-70b-versatile') },
        { id: 'openrouter', name: 'OpenRouter', type: 'openai', url: 'https://openrouter.ai/api/v1', key: settings.backupOpenrouterKey, model: (preferred === 'openrouter' && overrideModel) ? overrideModel : (settings.backupOpenrouterModel || 'anthropic/claude-3.5-sonnet') },
        { id: 'custom', name: 'Custom', type: 'openai', url: settings.backupCustomUrl, key: settings.backupCustomKey, model: (preferred === 'custom' && overrideModel) ? overrideModel : settings.backupCustomModel },
      ];

      // Build ordered list: preferred provider first, then backups if failover enabled
      let ordered = [];
      if (preferred !== 'auto') {
        const first = allProviders.find(p => p.id === preferred);
        if (first) ordered.push(first);
        if (settings.backupFailover !== false) {
          ordered.push(...allProviders.filter(p => p.id !== preferred));
        }
      } else {
        ordered = settings.backupFailover !== false ? allProviders : [allProviders[0]];
      }

      for (const p of ordered) {
        if (!p.key || !p.model || (p.type === 'openai' && !p.url)) continue;
        try {
          if (p.type === 'gemini') {
            const safeModel = /^gemini-(1\.5|2\.0)-/i.test(String(p.model || '')) ? 'gemini-2.5-flash' : p.model;
            const candidateModels = [safeModel, 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3-flash-preview']
              .filter((m, idx, arr) => m && arr.indexOf(m) === idx);
            let lastGemErr = null;
            let saw404 = false;
            const tryGeminiList = async (list) => {
              for (const gm of list) {
                try {
                  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(gm)}:generateContent?key=${encodeURIComponent(p.key)}`;
                  const res = await fetch(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      contents: [{ role: 'user', parts: [{ text: finalPrompt }] }],
                      generationConfig: { temperature, maxOutputTokens: maxTokens },
                    }),
                  });
                  if (!res.ok) {
                    if (res.status === 404) saw404 = true;
                    lastGemErr = new Error(`HTTP ${res.status} (${gm})`);
                    if (res.status === 503 || res.status === 429 || res.status === 404) continue;
                    throw lastGemErr;
                  }
                  const data = await res.json();
                  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
                  if (text) return { text, provider: `Gemini (${gm})` };
                } catch (eGem) {
                  lastGemErr = eGem;
                }
              }
              return null;
            };
            const res1 = await tryGeminiList(candidateModels);
            if (res1) return res1;
            if (saw404) {
              try {
                const mRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(p.key)}`);
                if (mRes.ok) {
                  const mData = await mRes.json();
                  const liveModels = (mData.models || [])
                    .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
                    .map(m => String(m.name || '').replace(/^models\//, ''))
                    .filter(n => n.startsWith('gemini-') && !/(embedding|aqa|imagen|veo|tts|audio|robotics|computer-use)/i.test(n) && !candidateModels.includes(n))
                    .sort((a, b) => (/flash/i.test(a) ? 0 : 1) - (/flash/i.test(b) ? 0 : 1) || b.localeCompare(a, undefined, { numeric: true }))
                    .slice(0, 5);
                  if (liveModels.length > 0) {
                    const res2 = await tryGeminiList(liveModels);
                    if (res2) return res2;
                  }
                }
              } catch {}
            }
            if (lastGemErr) throw lastGemErr;
          } else {
            const text = await callOpenAiCompatible(p.url, p.key, p.model, finalPrompt, temperature, maxTokens);
            if (text) return { text, provider: `${p.name} (${p.model})` };
          }
        } catch (err) {
          errors.push(`${p.name}: ${err.message}`);
        }
      }

      throw new Error(errors.length ? errors.join(' | ') : 'Tidak ada API key aktif');
    }

    function hasAnyAiApiKey() {
      return Boolean(
        (settings.apiKey && settings.apiKey.trim().length > 10) ||
        (settings.backupFailover !== false && (
          settings.backupOpenaiKey ||
          settings.backupGroqKey ||
          settings.backupOpenrouterKey ||
          (settings.backupCustomUrl && settings.backupCustomKey && settings.backupCustomModel)
        ))
      );
    }

    // =========================================================
    // KALENDER & JADWAL (DURASI PER MENIT + GOOGLE CALENDAR)
    // =========================================================
    const TODAY_ISO = new Date().toISOString().slice(0, 10);
    const DEFAULT_CALENDAR_EVENTS = [];

    let calendarEvents = JSON.parse(localStorage.getItem('aarya_calendar_events')) || JSON.parse(JSON.stringify(DEFAULT_CALENDAR_EVENTS));
    let gcalSettings = JSON.parse(localStorage.getItem('aarya_gcal_settings')) || { email: '', embedUrl: '' };
    let calSelectedDate = TODAY_ISO;
    let calViewYear = new Date().getFullYear();
    let calViewMonth = new Date().getMonth();

    function saveCalendarState(skipRemoteDb = false, immediate = false) {
      if (!skipRemoteDb && typeof lastLocalMutationAt !== 'undefined') {
        lastLocalMutationAt = Date.now();
        dbHasPendingChanges = true;
      }
      try { localStorage.setItem('aarya_calendar_events', JSON.stringify(calendarEvents)); } catch {}
      try { localStorage.setItem('aarya_gcal_settings', JSON.stringify(gcalSettings)); } catch {}
      if (!skipRemoteDb) scheduleSqliteSync(immediate);
    }

    function calcMinutesBetween(start, end) {
      if (!start || !end) return 0;
      const [sh, sm] = start.split(':').map(Number);
      const [eh, em] = end.split(':').map(Number);
      const diff = (eh * 60 + em) - (sh * 60 + sm);
      return diff > 0 ? diff : 0;
    }

    function formatMinutes(mins) {
      if (!mins || mins <= 0) return '0 mnt';
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      if (h > 0 && m > 0) return `${h} j ${m} m (${mins} mnt)`;
      if (h > 0) return `${h} jam (${mins} mnt)`;
      return `${m} mnt`;
    }

    function formatMinutesShort(mins) {
      if (!mins || mins <= 0) return '0 mnt';
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      if (h > 0 && m > 0) return `${h}j ${m}m`;
      if (h > 0) return `${h} jam`;
      return `${m} mnt`;
    }

    function formatIndoDate(isoDate) {
      if (!isoDate) return '-';
      const [y, m, d] = isoDate.split('-').map(Number);
      const dt = new Date(y, m - 1, d);
      return dt.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    }

    function updateCalColorLabel(hex) {
      const lbl = document.getElementById('cal-color-hex');
      if (lbl) lbl.textContent = String(hex || '#0ea5e9').toUpperCase();
    }

    function openNativeTimePicker(id) {
      const el = document.getElementById(id);
      if (!el) return;
      if (typeof el.showPicker === 'function') {
        try {
          el.showPicker();
          return;
        } catch {}
      }
      el.focus();
      el.click();
    }

    function updateCalDurationPreview() {
      const start = document.getElementById('cal-start')?.value || '';
      const end = document.getElementById('cal-end')?.value || '';
      const el = document.getElementById('cal-duration-preview');
      if (!el) return;
      const mins = calcMinutesBetween(start, end);
      if (mins <= 0) {
        el.textContent = 'Jam invalid';
        el.className = 'w-full bg-rose-500/15 border border-rose-400/30 rounded-xl px-3 py-2 text-xs font-semibold text-rose-300 text-center';
      } else {
        el.textContent = formatMinutesShort(mins);
        el.className = 'w-full bg-emerald-500/15 border border-emerald-400/30 rounded-xl px-3 py-2 text-xs font-semibold text-emerald-300 text-center';
      }
    }

    function renderCalendarSection() {
      const grid = document.getElementById('cal-grid-days');
      if (!grid) return;

      const dayEvents = calendarEvents
        .filter(ev => ev.date === calSelectedDate)
        .sort((a, b) => (a.start || '').localeCompare(b.start || ''));
      const totalMins = dayEvents.reduce((s, ev) => s + calcMinutesBetween(ev.start, ev.end), 0);

      // KPIs
      document.getElementById('cal-kpi-total').textContent = calendarEvents.length;
      document.getElementById('cal-kpi-duration').textContent = formatMinutesShort(totalMins);
      document.getElementById('cal-kpi-today-count').textContent = dayEvents.length;
      document.getElementById('cal-kpi-gcal').textContent = gcalSettings.email ? gcalSettings.email : 'Siap Sinkron';
      document.getElementById('gcal-header-status').textContent = gcalSettings.email ? `Google: ${gcalSettings.email}` : 'Hubungkan Google Calendar';
      if (typeof updateGcalOauthUI === 'function') updateGcalOauthUI();

      // Embed Google Calendar preview if URL provided
      const embedWrap = document.getElementById('gcal-embed-wrap');
      const embedFrame = document.getElementById('gcal-embed-iframe');
      if (embedWrap && embedFrame) {
        if (gcalSettings.embedUrl) {
          embedWrap.classList.remove('hidden');
          if (embedFrame.src !== gcalSettings.embedUrl) embedFrame.src = gcalSettings.embedUrl;
        } else {
          embedWrap.classList.add('hidden');
        }
      }

      // Month label
      const monthDt = new Date(calViewYear, calViewMonth, 1);
      document.getElementById('cal-month-label').textContent = monthDt.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });

      const firstDay = monthDt.getDay();
      const daysInMonth = new Date(calViewYear, calViewMonth + 1, 0).getDate();
      let cells = '';

      for (let i = 0; i < firstDay; i++) {
        cells += `<div class="h-12 sm:h-14 rounded-xl bg-white/[0.02]"></div>`;
      }

      for (let day = 1; day <= daysInMonth; day++) {
        const mm = String(calViewMonth + 1).padStart(2, '0');
        const dd = String(day).padStart(2, '0');
        const iso = `${calViewYear}-${mm}-${dd}`;
        const dayOfWeek = new Date(calViewYear, calViewMonth, day).getDay();
        const evs = calendarEvents.filter(ev => ev.date === iso);
        const dayMins = evs.reduce((s, ev) => s + calcMinutesBetween(ev.start, ev.end), 0);
        const isToday = iso === new Date().toISOString().slice(0, 10);
        const isSelected = iso === calSelectedDate;
        const isSunday = dayOfWeek === 0;

        cells += `
          <button type="button" onclick="selectCalendarDate('${iso}')" class="h-12 sm:h-14 rounded-xl p-1.5 border transition flex flex-col justify-between items-center relative ${
            isSelected
              ? 'bg-sky-500/25 border-sky-400 text-white shadow-md'
              : isToday
              ? 'bg-white/10 border-emerald-400/50 text-emerald-200'
              : isSunday
              ? 'bg-white/[0.04] border-white/10 text-rose-300 hover:bg-white/[0.09]'
              : 'bg-white/[0.04] border-white/10 text-stone-200 hover:bg-white/[0.09]'
          }">
            <span class="text-xs font-semibold leading-none">${day}</span>
            <div class="flex flex-col items-center gap-0.5 w-full">
              ${evs.length > 0 ? `<div class="flex items-center justify-center gap-0.5">${evs.slice(0, 3).map(e => `<span class="w-1.5 h-1.5 rounded-full" style="background-color:${e.color || '#0ea5e9'};"></span>`).join('')}</div>` : ''}
              ${dayMins > 0 ? `<span class="text-[8px] text-stone-300 leading-none truncate max-w-full">${formatMinutesShort(dayMins)}</span>` : ''}
            </div>
          </button>
        `;
      }
      grid.innerHTML = cells;

      // Sync date input if not editing
      const dateInput = document.getElementById('cal-date');
      if (dateInput && !document.getElementById('cal-edit-id').value) {
        dateInput.value = calSelectedDate;
      }

      // Render Google Calendar-style Day Timeline
      document.getElementById('cal-selected-date-label').textContent = formatIndoDate(calSelectedDate);
      document.getElementById('cal-selected-duration-label').textContent = `Total durasi: ${formatMinutes(totalMins)} • ${dayEvents.length} jadwal`;

      const [sy, sm, sd] = calSelectedDate.split('-').map(Number);
      const selDt = new Date(sy, sm - 1, sd);
      const dayShortEl = document.getElementById('cal-day-short');
      const dayNumEl = document.getElementById('cal-day-number');
      const pillEl = document.getElementById('cal-timeline-summary-pill');
      if (dayShortEl) dayShortEl.textContent = selDt.toLocaleDateString('id-ID', { weekday: 'short' }).toUpperCase().replace('.', '');
      if (dayNumEl) dayNumEl.textContent = String(sd);
      if (pillEl) {
        pillEl.innerHTML = `<i data-lucide="check-circle-2" class="w-3.5 h-3.5 text-sky-300"></i><span>${dayEvents.length} jadwal • ${formatMinutesShort(totalMins)}</span>`;
      }

      renderDayTimeline(dayEvents);
      updateCalDurationPreview();
      safeRefreshIcons();
    }

    function formatHourAmPm(hour) {
      return `${String(hour).padStart(2, '0')}:00`;
    }

    function quickFillTimelineHour(hour) {
      const hh = String(hour).padStart(2, '0');
      const nextH = String(Math.min(23, hour + 1)).padStart(2, '0');
      resetCalendarForm();
      document.getElementById('cal-start').value = `${hh}:00`;
      document.getElementById('cal-end').value = `${nextH}:00`;
      document.getElementById('cal-date').value = calSelectedDate;
      updateCalDurationPreview();
      document.getElementById('cal-title').focus();
      showToast(`Slot jam ${hh}:00 dipilih. Isi judul lalu simpan jadwal.`, 'info');
    }

    function renderDayTimeline(dayEvents) {
      const canvas = document.getElementById('cal-timeline-canvas');
      if (!canvas) return;

      const startHour = 0;   // 12 AM (full 24 hours so early-morning events like 02:00 sit at exact hour)
      const endHour = 23;    // 11 PM
      const pxPerHour = 64;
      const totalHours = endHour - startHour + 1;
      canvas.style.height = `${totalHours * pxPerHour}px`;

      let html = '';

      // Hour lines & clickable slots
      for (let h = startHour; h <= endHour; h++) {
        const top = (h - startHour) * pxPerHour;
        html += `
          <div class="absolute left-0 right-0 flex items-start group" style="top:${top}px; height:${pxPerHour}px;">
            <span class="text-[10px] font-medium text-stone-400 w-10 text-right pr-2.5 -mt-1.5 shrink-0 select-none">${formatHourAmPm(h)}</span>
            <button type="button" onclick="quickFillTimelineHour(${h})" class="flex-1 h-full border-t border-white/10 hover:bg-white/[0.03] transition text-left" title="Klik untuk tambah jadwal jam ${String(h).padStart(2, '0')}:00"></button>
          </div>
        `;
      }

      // Compute side-by-side columns for overlapping events at the same time slot
      const parsedEvs = (dayEvents || []).map((ev) => {
        const [sh, sm] = String(ev.start || '09:00').split(':').map(Number);
        const [eh, em] = String(ev.end || '10:00').split(':').map(Number);
        const startMins = Math.max(startHour * 60, (sh || 0) * 60 + (sm || 0));
        const endMins = Math.min((endHour + 1) * 60, Math.max(startMins + 15, (eh || 0) * 60 + (em || 0)));
        return { ev, startMins, endMins, col: 0, totalCols: 1 };
      }).sort((a, b) => a.startMins - b.startMins || a.endMins - b.endMins);

      for (let i = 0; i < parsedEvs.length; i++) {
        const cur = parsedEvs[i];
        const overlapping = parsedEvs.filter((other) => other.startMins < cur.endMins && other.endMins > cur.startMins);
        const usedCols = new Set();
        for (const other of overlapping) {
          if (other === cur) break;
          usedCols.add(other.col);
        }
        let col = 0;
        while (usedCols.has(col)) col++;
        cur.col = col;
      }
      for (const cur of parsedEvs) {
        const overlapping = parsedEvs.filter((other) => other.startMins < cur.endMins && other.endMins > cur.startMins);
        const maxCol = overlapping.reduce((m, o) => Math.max(m, o.col), 0);
        cur.totalCols = Math.max(1, maxCol + 1);
      }

      // Render scheduled event blocks positioned by hour, duration, and side-by-side column
      for (const item of parsedEvs) {
        const { ev, startMins, endMins, col, totalCols } = item;
        const topPx = ((startMins - startHour * 60) / 60) * pxPerHour;
        const heightPx = Math.max(44, ((endMins - startMins) / 60) * pxPerHour - 2);
        const color = ev.color || '#0ea5e9';
        const durMins = calcMinutesBetween(ev.start, ev.end);
        const leftPct = (col / totalCols) * 100;
        const widthPct = (1 / totalCols) * 100;

        html += `
          <div onclick="editCalendarEvent(${ev.id})" class="absolute rounded-xl px-2.5 py-1 border cursor-pointer transition hover:brightness-110 flex items-center justify-between gap-1.5 overflow-hidden shadow-md" style="top:${topPx}px; height:${heightPx}px; left:calc(3rem + (100% - 3.25rem) * ${leftPct / 100}); width:calc((100% - 3.25rem) * ${widthPct / 100} - 2px); background-color:${hexToRgba(color, 0.22)}; border-color:${hexToRgba(color, 0.6)};">
            <div class="min-w-0 flex-1 leading-tight">
              <p class="text-[11px] font-semibold text-white truncate leading-snug">${escapeHtml(ev.title || 'Agenda')}</p>
              <p class="text-[10px] text-stone-200/90 truncate leading-snug">${escapeHtml(ev.start || '')}–${escapeHtml(ev.end || '')}${durMins > 0 ? ` • ${formatMinutesShort(durMins)}` : ''}${ev.notes ? ` • ${escapeHtml(ev.notes)}` : ''}</p>
            </div>
            <div onclick="event.stopPropagation()" class="flex items-center gap-1 shrink-0">
              <button type="button" onclick="openEventInGoogleCalendar(${ev.id})" class="w-5 h-5 rounded-full bg-black/30 hover:bg-black/50 flex items-center justify-center text-stone-200" title="Buka di Google Calendar">
                <i data-lucide="external-link" class="w-2.5 h-2.5"></i>
              </button>
              <button type="button" onclick="deleteCalendarEvent(${ev.id})" class="w-5 h-5 rounded-full bg-black/30 hover:bg-rose-500/40 flex items-center justify-center text-stone-200 hover:text-rose-200" title="Hapus jadwal">
                <i data-lucide="trash-2" class="w-2.5 h-2.5"></i>
              </button>
            </div>
          </div>
        `;
      }

      canvas.innerHTML = html;

      // Auto-scroll timeline to first event (or 07:00 AM) so early events are immediately visible
      const scrollParent = canvas.parentElement;
      if (scrollParent && typeof scrollParent.scrollTop === 'number') {
        const focusHour = parsedEvs.length > 0 ? Math.max(0, Math.floor(parsedEvs[0].startMins / 60) - 1) : 7;
        scrollParent.scrollTop = focusHour * pxPerHour;
      }
    }

    // --- CALENDAR NAVIGATION, CRUD & GOOGLE CALENDAR 2-WAY SYNC ---
    let calPickerYear = calViewYear;
    let gcalAccessToken = (() => {
      try {
        const tok = localStorage.getItem('aarya_gcal_token') || '';
        const exp = Number(localStorage.getItem('aarya_gcal_token_exp') || 0);
        return (tok && exp > Date.now() + 60000) ? tok : '';
      } catch { return ''; }
    })();

    function selectCalendarDate(iso) {
      if (!iso) return;
      calSelectedDate = iso;
      const parts = iso.split('-').map(Number);
      if (parts.length === 3 && parts[0] && parts[1]) {
        calViewYear = parts[0];
        calViewMonth = parts[1] - 1;
      }
      renderCalendarSection();
    }

    function changeCalendarMonth(delta) {
      calViewMonth += Number(delta || 0);
      if (calViewMonth < 0) {
        calViewMonth = 11;
        calViewYear -= 1;
      } else if (calViewMonth > 11) {
        calViewMonth = 0;
        calViewYear += 1;
      }
      renderCalendarSection();
    }

    function goToTodayCalendar() {
      const now = new Date();
      calViewYear = now.getFullYear();
      calViewMonth = now.getMonth();
      calSelectedDate = now.toISOString().slice(0, 10);
      resetCalendarForm();
      renderCalendarSection();
    }

    function toggleCalMonthPicker() {
      const picker = document.getElementById('cal-month-picker');
      const chev = document.getElementById('cal-month-chevron');
      if (!picker) return;
      const willOpen = picker.classList.contains('hidden');
      picker.classList.toggle('hidden', !willOpen);
      if (chev) chev.classList.toggle('rotate-180', willOpen);
      if (willOpen) {
        calPickerYear = calViewYear;
        renderCalMonthPickerGrid();
      }
    }

    function changeCalPickerYear(delta) {
      calPickerYear += Number(delta || 0);
      renderCalMonthPickerGrid();
    }

    function selectCalPickerMonth(monthIdx) {
      calViewYear = calPickerYear;
      calViewMonth = monthIdx;
      document.getElementById('cal-month-picker')?.classList.add('hidden');
      document.getElementById('cal-month-chevron')?.classList.remove('rotate-180');
      renderCalendarSection();
    }

    function renderCalMonthPickerGrid() {
      const yrEl = document.getElementById('cal-picker-year');
      const gridEl = document.getElementById('cal-picker-months');
      if (yrEl) yrEl.textContent = String(calPickerYear);
      if (!gridEl) return;
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
      gridEl.innerHTML = months.map((m, idx) => {
        const active = calPickerYear === calViewYear && idx === calViewMonth;
        return `<button type="button" onclick="selectCalPickerMonth(${idx})" class="py-1.5 rounded-xl text-[11px] font-medium transition ${
          active ? 'bg-sky-500 text-stone-950 font-semibold' : 'bg-white/5 hover:bg-white/15 text-stone-200'
        }">${m}</button>`;
      }).join('');
    }

    function resetCalendarForm() {
      const editEl = document.getElementById('cal-edit-id');
      const titleEl = document.getElementById('cal-title');
      const dateEl = document.getElementById('cal-date');
      const startEl = document.getElementById('cal-start');
      const endEl = document.getElementById('cal-end');
      const colorEl = document.getElementById('cal-color');
      const notesEl = document.getElementById('cal-notes');
      const formTitle = document.getElementById('cal-form-title');
      const cancelBtn = document.getElementById('cal-cancel-edit-btn');
      const submitBtn = document.getElementById('cal-submit-btn');

      if (editEl) editEl.value = '';
      if (titleEl) titleEl.value = '';
      if (dateEl) dateEl.value = calSelectedDate;
      if (startEl) startEl.value = '09:00';
      if (endEl) endEl.value = '10:00';
      if (colorEl) colorEl.value = '#0ea5e9';
      updateCalColorLabel('#0ea5e9');
      if (notesEl) notesEl.value = '';
      if (formTitle) formTitle.textContent = 'Tambah Jadwal Baru';
      if (cancelBtn) cancelBtn.classList.add('hidden');
      if (submitBtn) submitBtn.innerHTML = '<i data-lucide="save" class="w-3.5 h-3.5"></i> Simpan Jadwal';
      updateCalDurationPreview();
      safeRefreshIcons();
    }

    function editCalendarEvent(id) {
      const ev = calendarEvents.find(e => String(e.id) === String(id));
      if (!ev) return;
      document.getElementById('cal-edit-id').value = ev.id;
      document.getElementById('cal-title').value = ev.title || '';
      document.getElementById('cal-date').value = ev.date || calSelectedDate;
      document.getElementById('cal-start').value = ev.start || '09:00';
      document.getElementById('cal-end').value = ev.end || '10:00';
      const color = ev.color || '#0ea5e9';
      document.getElementById('cal-color').value = color;
      updateCalColorLabel(color);
      document.getElementById('cal-notes').value = ev.notes || '';
      const formTitle = document.getElementById('cal-form-title');
      const cancelBtn = document.getElementById('cal-cancel-edit-btn');
      const submitBtn = document.getElementById('cal-submit-btn');
      if (formTitle) formTitle.textContent = 'Edit Jadwal';
      if (cancelBtn) cancelBtn.classList.remove('hidden');
      if (submitBtn) submitBtn.innerHTML = '<i data-lucide="check" class="w-3.5 h-3.5"></i> Perbarui Jadwal';
      updateCalDurationPreview();
      safeRefreshIcons();
      document.getElementById('cal-title')?.focus();
    }

    async function saveCalendarEvent(e) {
      e.preventDefault();
      const editId = document.getElementById('cal-edit-id')?.value || '';
      const title = (document.getElementById('cal-title')?.value || '').trim();
      const date = document.getElementById('cal-date')?.value || calSelectedDate;
      const start = document.getElementById('cal-start')?.value || '09:00';
      const end = document.getElementById('cal-end')?.value || '10:00';
      const color = document.getElementById('cal-color')?.value || '#0ea5e9';
      const notes = (document.getElementById('cal-notes')?.value || '').trim();

      if (!title || !date) {
        showToast('Judul dan tanggal jadwal wajib diisi.', 'error');
        return;
      }
      if (calcMinutesBetween(start, end) <= 0) {
        showToast('Jam selesai harus lebih besar dari jam mulai.', 'error');
        return;
      }

      if (editId) {
        const idx = calendarEvents.findIndex(ev => String(ev.id) === String(editId));
        if (idx !== -1) {
          calendarEvents[idx] = { ...calendarEvents[idx], title, date, start, end, color, notes };
          calSelectedDate = date;
          saveCalendarState(false, true);
          if (gcalAccessToken && calendarEvents[idx].gcalId) {
            updateEventOnGoogleCalendar(calendarEvents[idx]);
          }
          resetCalendarForm();
          renderCalendarSection();
          showToast(`Jadwal "${title}" berhasil diperbarui!`, 'success');
          return;
        }
      }

      const newEv = {
        id: Date.now(),
        title,
        date,
        start,
        end,
        color,
        notes,
        source: 'Manual',
      };
      calendarEvents.push(newEv);
      calSelectedDate = date;
      const parts = date.split('-').map(Number);
      if (parts.length === 3 && parts[0] && parts[1]) {
        calViewYear = parts[0];
        calViewMonth = parts[1] - 1;
      }
      saveCalendarState(false, true);
      resetCalendarForm();
      renderCalendarSection();
      showToast(`Jadwal "${title}" (${start}–${end}) berhasil ditambahkan!`, 'success');

      if (gcalAccessToken) {
        const gcalId = await createEventOnGoogleCalendar(newEv);
        if (gcalId) {
          newEv.gcalId = gcalId;
          saveCalendarState(false, true);
        }
      }
    }

    async function deleteCalendarEvent(id) {
      const ev = calendarEvents.find(e => String(e.id) === String(id));
      if (!ev) return;
      calendarEvents = calendarEvents.filter(e => String(e.id) !== String(id));
      saveCalendarState(false, true);
      if (String(document.getElementById('cal-edit-id')?.value || '') === String(id)) {
        resetCalendarForm();
      }
      renderCalendarSection();
      showToast(`Jadwal "${ev.title || 'Agenda'}" dihapus.`, 'info');
      if (gcalAccessToken && ev.gcalId) {
        deleteEventOnGoogleCalendar(ev);
      }
    }

    function normalizeGcalTime(hhmm, fallback = '09:00') {
      const clean = String(hhmm || fallback).trim();
      if (/^\d{2}:\d{2}:\d{2}$/.test(clean)) return clean;
      if (/^\d{2}:\d{2}$/.test(clean)) return `${clean}:00`;
      return `${fallback}:00`;
    }

    function updateGcalOauthUI() {
      const statusEl = document.getElementById('gcal-oauth-status');
      const logoutBtn = document.getElementById('gcal-oauth-logout-btn');
      const syncBtn = document.getElementById('gcal-sync-now-btn');
      const headerSyncBtn = document.getElementById('gcal-header-sync-btn');
      const headerStatus = document.getElementById('gcal-header-status');
      const kpiEl = document.getElementById('cal-kpi-gcal');

      if (gcalAccessToken) {
        const label = gcalSettings.email ? `Terhubung (${gcalSettings.email})` : 'Terhubung ke Google';
        if (statusEl) {
          statusEl.textContent = label;
          statusEl.className = 'text-[11px] text-emerald-300 mt-0.5 font-medium';
        }
        if (logoutBtn) logoutBtn.classList.remove('hidden');
        if (syncBtn) syncBtn.classList.remove('hidden');
        if (headerSyncBtn) headerSyncBtn.classList.remove('hidden');
        if (headerStatus) headerStatus.textContent = gcalSettings.email ? `Google: ${gcalSettings.email}` : 'Google Terhubung';
        if (kpiEl) kpiEl.textContent = gcalSettings.email || 'Terhubung';
      } else {
        if (statusEl) {
          statusEl.textContent = gcalSettings.clientId ? 'Client ID tersimpan — klik Login dengan Google' : 'Belum terhubung';
          statusEl.className = 'text-[11px] text-amber-300 mt-0.5';
        }
        if (logoutBtn) logoutBtn.classList.add('hidden');
        if (syncBtn) syncBtn.classList.add('hidden');
        if (headerSyncBtn) headerSyncBtn.classList.add('hidden');
        if (headerStatus) headerStatus.textContent = 'Hubungkan Google Calendar';
        if (kpiEl) kpiEl.textContent = gcalSettings.email || 'Siap Sinkron';
      }
    }

    function loginWithGoogleCalendar() {
      if (typeof activeLicenseState !== 'undefined' && activeLicenseState?.active && typeof getActivePlanLimits === 'function' && !getActivePlanLimits().gcalSync) {
        showToast(`🔒 Sinkronisasi Google Calendar tersedia mulai paket PRO / AGENCY (paket Anda: ${activeLicenseState.plan}).`, 'error');
        return;
      }
      const ci = document.getElementById('gcal-client-id-input');
      const clientId = (ci?.value || gcalSettings.clientId || '').trim();
      if (!clientId) {
        showToast('Masukkan Google OAuth Client ID terlebih dahulu.', 'error');
        ci?.focus();
        return;
      }
      gcalSettings.clientId = clientId;
      saveCalendarState(false, true);

      if (!window.google?.accounts?.oauth2) {
        showToast('Library Google Sign-In belum termuat. Pastikan PC terhubung ke internet lalu muat ulang.', 'error');
        return;
      }

      try {
        const tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: 'https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/userinfo.email',
          callback: async (resp) => {
            if (resp?.error || !resp?.access_token) {
              showToast(`Login Google gagal: ${resp?.error_description || resp?.error || 'Dibatalkan'}`, 'error');
              return;
            }
            gcalAccessToken = resp.access_token;
            const expiresInSec = Number(resp.expires_in || 3500);
            try {
              localStorage.setItem('aarya_gcal_token', gcalAccessToken);
              localStorage.setItem('aarya_gcal_token_exp', String(Date.now() + expiresInSec * 1000));
            } catch {}

            try {
              const uRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
                headers: { Authorization: `Bearer ${gcalAccessToken}` },
              });
              if (uRes.ok) {
                const u = await uRes.json();
                if (u?.email) gcalSettings.email = u.email;
              }
            } catch {}

            saveCalendarState(false, true);
            updateGcalOauthUI();
            renderCalendarSection();
            showToast(`✅ Berhasil login Google Calendar${gcalSettings.email ? ' (' + gcalSettings.email + ')' : ''}!`, 'success');
            await syncFromGoogleCalendar();
          },
        });
        tokenClient.requestAccessToken({ prompt: 'consent' });
      } catch (err) {
        showToast(`Gagal memulai login Google: ${err.message}`, 'error');
      }
    }

    function logoutGoogleCalendar() {
      if (gcalAccessToken && window.google?.accounts?.oauth2) {
        try { window.google.accounts.oauth2.revoke(gcalAccessToken, () => {}); } catch {}
      }
      gcalAccessToken = '';
      gcalSettings.email = '';
      try {
        localStorage.removeItem('aarya_gcal_token');
        localStorage.removeItem('aarya_gcal_token_exp');
      } catch {}
      saveCalendarState(false, true);
      updateGcalOauthUI();
      renderCalendarSection();
      showToast('Koneksi Google Calendar diputuskan.', 'info');
    }

    async function createEventOnGoogleCalendar(ev) {
      if (!gcalAccessToken || !ev || !ev.date) return null;
      try {
        const body = {
          summary: ev.title || 'Agenda Whoof Agent',
          description: ev.notes || '',
          start: { dateTime: `${ev.date}T${normalizeGcalTime(ev.start, '09:00')}`, timeZone: 'Asia/Jakarta' },
          end: { dateTime: `${ev.date}T${normalizeGcalTime(ev.end, '10:00')}`, timeZone: 'Asia/Jakarta' },
        };
        const res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${gcalAccessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        });
        if (!res.ok) return null;
        const created = await res.json();
        return created?.id || null;
      } catch {
        return null;
      }
    }

    async function deleteEventOnGoogleCalendar(ev) {
      if (!gcalAccessToken || !ev?.gcalId) return false;
      try {
        const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(ev.gcalId)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${gcalAccessToken}` },
        });
        return res.ok || res.status === 404;
      } catch {
        return false;
      }
    }

    async function syncFromGoogleCalendar() {
      if (typeof activeLicenseState !== 'undefined' && activeLicenseState?.active && typeof getActivePlanLimits === 'function' && !getActivePlanLimits().gcalSync) {
        showToast(`🔒 Sinkronisasi Google Calendar tersedia mulai paket PRO / AGENCY (paket Anda: ${activeLicenseState.plan}).`, 'error');
        return;
      }
      if (!gcalAccessToken) {
        showToast('Silakan login dengan Google terlebih dahulu.', 'info');
        return;
      }
      try {
        const timeMin = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
        const timeMax = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString();
        const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&maxResults=250&timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}`;
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${gcalAccessToken}` },
        });
        if (res.status === 401) {
          gcalAccessToken = '';
          localStorage.removeItem('aarya_gcal_token');
          updateGcalOauthUI();
          showToast('Sesi Google berakhir, silakan klik Login dengan Google lagi.', 'error');
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const items = Array.isArray(data.items) ? data.items : [];
        let added = 0;

        for (const item of items) {
          if (!item?.id || item.status === 'cancelled') continue;
          const startRaw = item.start?.dateTime || item.start?.date || '';
          const endRaw = item.end?.dateTime || item.end?.date || '';
          if (!startRaw) continue;
          const date = startRaw.slice(0, 10);
          const start = item.start?.dateTime ? startRaw.slice(11, 16) : '09:00';
          const end = item.end?.dateTime ? endRaw.slice(11, 16) : '10:00';
          const existing = calendarEvents.find(ev => ev.gcalId === item.id);
          if (existing) {
            existing.title = item.summary || existing.title;
            existing.date = date;
            existing.start = start;
            existing.end = end;
            existing.notes = item.description || existing.notes || '';
          } else {
            calendarEvents.push({
              id: Date.now() + Math.floor(Math.random() * 10000),
              gcalId: item.id,
              title: item.summary || 'Agenda Google Calendar',
              date,
              start,
              end,
              color: '#0ea5e9',
              notes: item.description || '',
              source: 'Google Calendar',
            });
            added++;
          }
        }

        // Push local events that don't have gcalId yet up to Google Calendar
        let pushed = 0;
        for (const ev of calendarEvents) {
          if (!ev.gcalId && ev.date) {
            const gId = await createEventOnGoogleCalendar(ev);
            if (gId) {
              ev.gcalId = gId;
              pushed++;
            }
          }
        }

        saveCalendarState(false, true);
        renderCalendarSection();
        showToast(`✅ Sinkronisasi Google Calendar selesai (${added} masuk, ${pushed} terkirim).`, 'success');
      } catch (err) {
        showToast(`Gagal sinkron Google Calendar: ${err.message}`, 'error');
      }
    }

