    function selectAgentCustomColor(hex) {
      selectedAgentColor = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.toLowerCase() : '#8b5cf6';
      const picker = document.getElementById('ca-color-picker');
      const hexLabel = document.getElementById('ca-color-hex');
      if (picker) picker.value = selectedAgentColor;
      if (hexLabel) hexLabel.textContent = selectedAgentColor.toUpperCase();
      renderColorSwatches();
      updateAgentAvatarPreview();
    }

    function updateAgentAvatarPreview() {
      const el = document.getElementById('ca-avatar-preview');
      if (!el) return;
      el.style.backgroundColor = hexToRgba(selectedAgentColor, 0.22);
      el.style.borderColor = hexToRgba(selectedAgentColor, 0.5);
      el.style.color = selectedAgentColor;
      if (pendingAgentPhoto) {
        el.innerHTML = `<img src="${escapeHtml(pendingAgentPhoto)}" alt="Preview Agent" class="w-full h-full object-cover object-center block rounded-[inherit]" />`;
      } else {
        el.innerHTML = `<i data-lucide="bot" class="w-6 h-6"></i>`;
        safeRefreshIcons();
      }
    }

    function handleAgentPhotoUpload(e) {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        showToast('File harus berupa gambar (JPG, PNG, WebP).', 'error');
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        showToast('Ukuran foto agent maksimal 2MB.', 'error');
        return;
      }
      const reader = new FileReader();
      reader.onload = function(evt) {
        pendingAgentPhoto = evt.target.result;
        document.getElementById('ca-photo-url').value = '';
        updateAgentAvatarPreview();
      };
      reader.readAsDataURL(file);
    }

    function updateAgentPhotoUrl(url) {
      pendingAgentPhoto = url.trim();
      updateAgentAvatarPreview();
    }

    function removeAgentPhoto() {
      pendingAgentPhoto = '';
      document.getElementById('ca-photo-url').value = '';
      document.getElementById('ca-photo-file').value = '';
      updateAgentAvatarPreview();
    }

    function importSkillFileToForm(e) {
      const file = e.target.files?.[0];
      if (!file) return;
      const lower = file.name.toLowerCase();
      if (!lower.endsWith('.txt') && !lower.endsWith('.md')) {
        showToast('Hanya mendukung file .TXT atau .MD.', 'error');
        return;
      }
      const reader = new FileReader();
      reader.onload = function(evt) {
        const el = document.getElementById('ca-knowledge-skill');
        const txt = String(evt.target.result || '').trim();
        el.value = el.value.trim() ? `${el.value.trim()}\n\n${txt}` : txt;
        showToast(`Skill / Knowledge dari "${file.name}" dimuat ke form!`, 'success');
      };
      reader.readAsText(file, 'UTF-8');
      e.target.value = '';
    }

    function getAgentProfileContext(agent, includeKnowledge = true) {
      if (!agent) return '';
      const parts = [];
      if (agent.role) parts.push(`- Jabatan / Role: ${agent.role}`);
      if (agent.tone) parts.push(`- Gaya Bahasa: ${agent.tone}`);
      if (agent.bio) parts.push(`- Data Diri / Bio: ${agent.bio}`);
      let ctx = parts.length ? `DATA DIRI AGENT:\n${parts.join('\n')}` : '';
      if (includeKnowledge) {
        const kbText = getAgentKnowledgeText(agent);
        if (kbText) {
          ctx += (ctx ? '\n\n' : '') + kbText;
        }
      }
      return ctx;
    }

    const AGENT_THEMES = {
      violet: {
        badge: 'bg-violet-500/20 text-violet-200 border-violet-400/30',
        icon: 'bg-violet-500/20 border-violet-400/30 text-violet-300',
        border: 'hover:border-violet-400/40',
        btn: 'bg-violet-500 hover:bg-violet-400 text-stone-950',
      },
      emerald: {
        badge: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30',
        icon: 'bg-emerald-500/20 border-emerald-400/30 text-emerald-300',
        border: 'hover:border-emerald-400/40',
        btn: 'bg-emerald-500 hover:bg-emerald-400 text-stone-950',
      },
      amber: {
        badge: 'bg-amber-500/20 text-amber-200 border-amber-400/30',
        icon: 'bg-amber-500/20 border-amber-400/30 text-amber-300',
        border: 'hover:border-amber-400/40',
        btn: 'bg-amber-400 hover:bg-amber-300 text-stone-950',
      },
      sky: {
        badge: 'bg-sky-500/20 text-sky-200 border-sky-400/30',
        icon: 'bg-sky-500/20 border-sky-400/30 text-sky-300',
        border: 'hover:border-sky-400/40',
        btn: 'bg-sky-400 hover:bg-sky-300 text-stone-950',
      },
      rose: {
        badge: 'bg-rose-500/20 text-rose-200 border-rose-400/30',
        icon: 'bg-rose-500/20 border-rose-400/30 text-rose-300',
        border: 'hover:border-rose-400/40',
        btn: 'bg-rose-400 hover:bg-rose-300 text-stone-950',
      },
    };

    function formatForWhatsApp(raw) {
      let s = String(raw || '').replace(/\r\n/g, '\n').trim();
      // Preserve Markdown **bold** with temporary tokens before converting *italic*
      const boldTokens = [];
      s = s.replace(/\*\*(.+?)\*\*/g, (_, inner) => {
        const idx = boldTokens.push(inner.trim()) - 1;
        return `\u0000B${idx}\u0000`;
      });
      // Convert remaining *italic* -> _italic_ (WhatsApp italic syntax)
      s = s.replace(/\*([^*\n]+?)\*/g, '_$1_');
      // Restore bold as single-asterisk WhatsApp *bold*
      s = s.replace(/\u0000B(\d+)\u0000/g, (_, idx) => `*${boldTokens[Number(idx)]}*`);
      // Clean bullet & excessive blank lines
      s = s.replace(/^[ \t]*-[ \t]+/gm, '• ');
      s = s.replace(/\n{3,}/g, '\n\n');
      return s;
    }

    function linkifyEscapedText(escaped) {
      let s = String(escaped || '');
      // 1) Linkify URLs first
      s = s.replace(
        /(https?:\/\/[^\s<]+|www\.[^\s<]+)/gi,
        (match) => {
          const href = match.startsWith('http') ? match : `https://${match}`;
          return `<a href="${href}" target="_blank" rel="noopener" class="underline text-sky-300 hover:text-sky-200 break-all">${match}</a>`;
        }
      );
      // 2) Render **bold** cleanly in chat bubbles
      s = s.replace(/\*\*(.+?)\*\*/g, '<strong class="font-semibold text-white">$1</strong>');
      // 3) Render *italic* and _italic_ cleanly
      s = s.replace(/(^|[\s(])\*([^*\n]+?)\*(?=[\s.,!?;:)]|$)/g, '$1<em class="italic">$2</em>');
      s = s.replace(/(^|[\s(])_([^_\n]+?)_(?=[\s.,!?;:)]|$)/g, '$1<em class="italic">$2</em>');
      // 4) Clean leading markdown "- " bullets into "• "
      s = s.replace(/^[ \t]*-[ \t]+/gm, '• ');
      return s;
    }

    function escapeHtml(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function slugifyKey(text) {
      return String(text || '')
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'input_kustom';
    }

    function scrollToAgentForm() {
      const card = document.getElementById('agent-form-card');
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'start' });
        document.getElementById('ca-name').focus();
      }
    }

    function renderCustomAgentsSection() {
      const total = customAgents.length;
      const active = customAgents.filter(a => a.active).length;
      const totalFields = customAgents.reduce((s, a) => s + (Array.isArray(a.fields) ? a.fields.length : 0), 0);

      const elTotal = document.getElementById('ca-kpi-total');
      if (!elTotal) return;
      elTotal.textContent = total;
      document.getElementById('ca-kpi-active').textContent = active;
      document.getElementById('ca-kpi-fields').textContent = totalFields;
      document.getElementById('ca-kpi-runs').textContent = agentLogs.length;

      renderCustomAgentCards();
    }

    // --- Dynamic Builder Fields ---
    function initDefaultBuilderFields() {
      builderFields = [
        { label: 'Nama / Judul Input', key: 'judul', type: 'text', placeholder: 'Contoh: Evaluasi Q4', required: true, options: '' },
      ];
      renderBuilderFields();
    }

    function addBuilderField() {
      builderFields.push({
        label: '',
        key: '',
        type: 'text',
        placeholder: '',
        required: false,
        options: '',
      });
      renderBuilderFields();
    }

    function removeBuilderField(index) {
      builderFields.splice(index, 1);
      renderBuilderFields();
    }

    function updateBuilderField(index, prop, value) {
      if (!builderFields[index]) return;
      builderFields[index][prop] = value;
      if (prop === 'label' && !builderFields[index]._keyEdited) {
        builderFields[index].key = slugifyKey(value);
        const keyInput = document.querySelector(`[data-bf-key="${index}"]`);
        if (keyInput) keyInput.value = builderFields[index].key;
      }
      if (prop === 'key') {
        builderFields[index]._keyEdited = true;
        builderFields[index].key = slugifyKey(value);
      }
      if (prop === 'type') {
        renderBuilderFields();
      }
    }

    function renderBuilderFields() {
      const container = document.getElementById('ca-builder-fields');
      if (!container) return;

      if (builderFields.length === 0) {
        container.innerHTML = `<p class="text-[11px] text-stone-400 text-center py-3">Belum ada field input kustom. Klik "+ Tambah Field" untuk menambahkan.</p>`;
        return;
      }

      container.innerHTML = builderFields.map((f, idx) => `
        <div class="bg-white/5 border border-white/10 rounded-xl p-2.5 space-y-2">
          <div class="grid grid-cols-12 gap-2 items-center">
            <input type="text" value="${escapeHtml(f.label)}" oninput="updateBuilderField(${idx}, 'label', this.value)" placeholder="Label field (mis: Omzet)" class="col-span-5 bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-[11px] text-white placeholder-stone-500 focus:outline-none focus:border-violet-400/60" />
            <input type="text" data-bf-key="${idx}" value="${escapeHtml(f.key)}" oninput="updateBuilderField(${idx}, 'key', this.value)" placeholder="variabel" class="col-span-4 bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-[11px] text-violet-200 placeholder-stone-500 focus:outline-none focus:border-violet-400/60" />
            <select onchange="updateBuilderField(${idx}, 'type', this.value)" class="col-span-2 bg-black/45 border border-white/10 rounded-lg px-1 py-1.5 text-[10px] text-white focus:outline-none">
              <option value="text" ${f.type === 'text' ? 'selected' : ''}>Text</option>
              <option value="number" ${f.type === 'number' ? 'selected' : ''}>Angka</option>
              <option value="textarea" ${f.type === 'textarea' ? 'selected' : ''}>Panjang</option>
              <option value="select" ${f.type === 'select' ? 'selected' : ''}>Pilihan</option>
              <option value="date" ${f.type === 'date' ? 'selected' : ''}>Tanggal</option>
            </select>
            <button type="button" onclick="removeBuilderField(${idx})" class="col-span-1 text-stone-400 hover:text-rose-400 flex items-center justify-center" title="Hapus Field">
              <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
            </button>
          </div>
          <div class="flex items-center gap-2">
            ${f.type === 'select'
              ? `<input type="text" value="${escapeHtml(f.options)}" oninput="updateBuilderField(${idx}, 'options', this.value)" placeholder="Opsi dipisah koma (mis: Harian, Mingguan, Bulanan)" class="flex-1 bg-black/35 border border-white/10 rounded-lg px-2.5 py-1 text-[10px] text-stone-200 placeholder-stone-500 focus:outline-none" />`
              : `<input type="text" value="${escapeHtml(f.placeholder)}" oninput="updateBuilderField(${idx}, 'placeholder', this.value)" placeholder="Placeholder / petunjuk isi (opsional)" class="flex-1 bg-black/35 border border-white/10 rounded-lg px-2.5 py-1 text-[10px] text-stone-200 placeholder-stone-500 focus:outline-none" />`
            }
            <label class="inline-flex items-center gap-1 text-[10px] text-stone-300 shrink-0 cursor-pointer">
              <input type="checkbox" ${f.required ? 'checked' : ''} onchange="updateBuilderField(${idx}, 'required', this.checked)" class="rounded border-white/20 bg-black/40" />
              Wajib
            </label>
          </div>
        </div>
      `).join('');
      safeRefreshIcons();
    }

    function insertFieldVarsHint() {
      const promptEl = document.getElementById('ca-prompt');
      const vars = builderFields
        .map(f => (f.key || slugifyKey(f.label)))
        .filter(Boolean)
        .map(k => `{{${k}}}`);
      if (vars.length === 0) {
        showToast('Tambahkan minimal 1 field input kustom terlebih dahulu.', 'info');
        return;
      }
      promptEl.value = (promptEl.value ? promptEl.value + ' ' : '') + vars.join(' ');
      promptEl.focus();
    }

    function saveCustomAgent(e) {
      e.preventDefault();
      const editId = document.getElementById('ca-edit-id').value;
      const name = document.getElementById('ca-name').value.trim();
      const category = document.getElementById('ca-category').value.trim() || 'Universal';
      const role = document.getElementById('ca-role').value.trim();
      const desc = '';
      const tone = '';
      const bio = document.getElementById('ca-bio').value.trim();
      const apiProvider = document.getElementById('ca-api-provider')?.value || 'auto';
      const apiModel = (document.getElementById('ca-api-model-override')?.value || '').trim();
      const accentColor = selectedAgentColor || '#8b5cf6';
      const photoUrl = pendingAgentPhoto || '';

      if (!name) return;

      const autoPrompt = `Kamu adalah ${name}${role ? ' (' + role + ')' : ''} di kategori ${category}. ${bio || desc || 'Bantu owner sesuai tugas dan knowledge yang diberikan.'}`;

      if (editId) {
        const idx = customAgents.findIndex(a => String(a.id) === String(editId));
        if (idx !== -1) {
          customAgents[idx] = {
            ...customAgents[idx],
            name,
            category,
            accentColor,
            photoUrl,
            role,
            tone,
            bio,
            apiProvider,
            apiModel,
            desc: desc || bio || 'Custom AI Agent pembukuan & analisis bisnis.',
            prompt: autoPrompt,
          };
          delete customAgents[idx].knowledgeSkill;
          showToast(`Custom AI Agent "${name}" berhasil diperbarui!`, 'success');
        }
      } else {
        if (typeof getActivePlanLimits === 'function' && activeLicenseState?.active) {
          const lim = getActivePlanLimits();
          if (lim.maxAgents !== null && customAgents.length >= lim.maxAgents) {
            showToast(`🔒 Paket ${activeLicenseState.plan || 'STARTER'} maksimal ${lim.maxAgents} Custom Agent. Upgrade ke PRO/AGENCY untuk menambah lebih banyak!`, 'error');
            return;
          }
        }
        customAgents.unshift({
          id: Date.now(),
          name,
          category,
          theme: 'violet',
          accentColor,
          photoUrl,
          role,
          tone,
          bio,
          apiProvider,
          apiModel,
          knowledge: [],
          desc: desc || bio || 'Custom AI Agent pembukuan & analisis bisnis.',
          active: true,
          fields: [],
          prompt: autoPrompt,
        });
        showToast(`Custom AI Agent "${name}" berhasil ditambahkan!`, 'success');
      }

      saveState();
      resetAgentForm();
      renderCustomAgentsSection();
      renderOverviewAgentHub();
      renderWaAdminAgentUI();
      safeRefreshIcons();
    }

    function resetAgentForm() {
      document.getElementById('ca-edit-id').value = '';
      document.getElementById('ca-name').value = '';
      document.getElementById('ca-category').value = '';
      document.getElementById('ca-role').value = '';
      document.getElementById('ca-bio').value = '';
      if (document.getElementById('ca-api-provider')) document.getElementById('ca-api-provider').value = 'auto';
      if (document.getElementById('ca-api-model-override')) document.getElementById('ca-api-model-override').value = '';
      document.getElementById('ca-photo-url').value = '';
      document.getElementById('ca-photo-file').value = '';
      pendingAgentPhoto = '';
      selectAgentCustomColor('#8b5cf6');
      document.getElementById('ca-form-title').textContent = 'Buat Custom AI Agent';
      document.getElementById('inline-kb-panel')?.classList.add('hidden');
      activeKnowledgeAgentId = null;
      switchAgentEditorSubtab('profil');
      document.getElementById('ca-submit-btn').innerHTML = '<i data-lucide="save" class="w-3.5 h-3.5"></i> Simpan Custom AI Agent';
      document.getElementById('ca-cancel-edit-btn').classList.add('hidden');
      renderCustomAgentCards();
    }

    function editCustomAgent(id) {
      const agent = customAgents.find(a => a.id === id);
      if (!agent) return;

      document.getElementById('ca-edit-id').value = agent.id;
      document.getElementById('ca-name').value = agent.name;
      document.getElementById('ca-category').value = agent.category;
      document.getElementById('ca-role').value = agent.role || '';
      document.getElementById('ca-bio').value = agent.bio || '';
      if (document.getElementById('ca-api-provider')) document.getElementById('ca-api-provider').value = agent.apiProvider || 'auto';
      if (document.getElementById('ca-api-model-override')) document.getElementById('ca-api-model-override').value = agent.apiModel || '';
      pendingAgentPhoto = agent.photoUrl || '';
      document.getElementById('ca-photo-url').value = (agent.photoUrl && !agent.photoUrl.startsWith('data:')) ? agent.photoUrl : '';
      document.getElementById('ca-photo-file').value = '';
      selectAgentCustomColor(getAgentColor(agent));
      document.getElementById('ca-form-title').textContent = 'Edit Custom AI Agent';
      document.getElementById('ca-submit-btn').innerHTML = '<i data-lucide="check" class="w-3.5 h-3.5"></i> Simpan Perubahan';
      document.getElementById('ca-cancel-edit-btn').classList.remove('hidden');

      renderCustomAgentCards();
      openAgentKnowledge(id, false);
      switchAgentEditorSubtab('profil');
      if (window.innerWidth < 1024) scrollToAgentForm();
      safeRefreshIcons();
    }

    function toggleCustomAgentActive(id) {
      const agent = customAgents.find(a => a.id === id);
      if (!agent) return;
      agent.active = !agent.active;
      saveState();
      renderCustomAgentsSection();
      showToast(`Agent "${agent.name}" ${agent.active ? 'diaktifkan' : 'dinonaktifkan'}.`, 'info');
    }

    function duplicateCustomAgent(id) {
      const agent = customAgents.find(a => a.id === id);
      if (!agent) return;
      const copy = JSON.parse(JSON.stringify(agent));
      if (typeof getActivePlanLimits === 'function' && activeLicenseState?.active) {
        const lim = getActivePlanLimits();
        if (lim.maxAgents !== null && customAgents.length >= lim.maxAgents) {
          showToast(`🔒 Paket ${activeLicenseState.plan || 'STARTER'} maksimal ${lim.maxAgents} Custom Agent. Upgrade ke PRO/AGENCY untuk duplikasi!`, 'error');
          return;
        }
      }
      copy.id = Date.now();
      copy.name = `${agent.name} (Salinan)`;
      customAgents.unshift(copy);
      saveState();
      renderCustomAgentsSection();
      renderWaAdminAgentUI();
      showToast('Custom AI Agent berhasil diduplikasi.', 'success');
    }

    function deleteCustomAgent(id) {
      const agent = customAgents.find(a => a.id === id);
      customAgents = customAgents.filter(a => a.id !== id);
      if (String(settings.waAdminAgentId) === String(id)) {
        settings.waAdminAgentId = customAgents[0] ? String(customAgents[0].id) : '';
      }
      if (Array.isArray(settings.waRoutingRules)) {
        settings.waRoutingRules = settings.waRoutingRules.filter(r => String(r.agentId) !== String(id));
      }
      if (String(document.getElementById('ca-edit-id')?.value || '') === String(id)) {
        resetAgentForm();
      }
      saveState();
      renderCustomAgentsSection();
      renderOverviewAgentHub();
      renderWaAdminAgentUI();
      showToast(`Agent "${agent ? agent.name : ''}" dihapus.`, 'info');
    }

    function setAgentFilter(filter) {
      currentAgentFilter = filter;
      document.querySelectorAll('.ca-filter-btn').forEach(btn => {
        if (btn.dataset.cafilter === filter) {
          btn.classList.add('glass-pill-active', 'text-white');
          btn.classList.remove('glass-pill', 'text-stone-300');
        } else {
          btn.classList.remove('glass-pill-active', 'text-white');
          btn.classList.add('glass-pill', 'text-stone-300');
        }
      });
      renderCustomAgentCards();
    }

    function renderCustomAgentCards() {
      const grid = document.getElementById('ca-cards-grid');
      if (!grid) return;

      const filtered = customAgents.filter(a => {
        const matchFilter =
          currentAgentFilter === 'all' ||
          (currentAgentFilter === 'active' && a.active) ||
          a.category === currentAgentFilter;
        const matchSearch =
          !globalSearchQuery ||
          a.name.toLowerCase().includes(globalSearchQuery) ||
          (a.desc || '').toLowerCase().includes(globalSearchQuery) ||
          (a.category || '').toLowerCase().includes(globalSearchQuery);
        return matchFilter && matchSearch;
      });

      if (filtered.length === 0) {
        grid.innerHTML = `<div class="py-6 text-center text-[11px] text-stone-400">Belum ada agent yang sesuai filter.</div>`;
        return;
      }

      const activeEditId = String(document.getElementById('ca-edit-id')?.value || '');

      grid.innerHTML = filtered.map(a => {
        const color = getAgentColor(a);
        const isSelected = activeEditId && String(a.id) === activeEditId;
        const kbCount = (a.knowledge || []).length;
        const mediaCount = (a.mediaAssets || []).length;
        const metaParts = [escapeHtml(a.category || 'Universal')];
        if (kbCount > 0) metaParts.push(`${kbCount} KB`);
        if (mediaCount > 0) metaParts.push(`${mediaCount} Foto`);
        const rowBg = isSelected ? 'bg-white/[0.10]' : 'bg-white/[0.03] hover:bg-white/[0.06]';
        const rowBorder = isSelected ? hexToRgba(color, 0.7) : hexToRgba(color, 0.2);

        return `
          <div onclick="editCustomAgent(${a.id})" class="group rounded-xl px-2.5 py-2 border cursor-pointer transition min-w-0 ${rowBg} ${a.active ? '' : 'opacity-60'}" style="border-color:${rowBorder};">
            <div class="flex items-center gap-2 min-w-0">
              <div class="relative shrink-0">
                ${renderAgentAvatarMarkup(a, 'w-8 h-8 rounded-lg')}
                <span class="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-stone-900 ${a.active ? 'bg-emerald-400' : 'bg-stone-500'}" title="${a.active ? 'Online' : 'Offline'}"></span>
              </div>
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 min-w-0">
                  <h3 class="text-xs font-semibold text-white truncate">${escapeHtml(a.name)}</h3>
                  ${isSelected ? `<span class="px-1.5 py-[1px] rounded-full text-[8px] font-semibold bg-white/15 text-white shrink-0">Edit</span>` : ''}
                </div>
                <p class="text-[10px] text-stone-400 truncate">${metaParts.join(' • ')}</p>
              </div>
              <label onclick="event.stopPropagation()" class="relative inline-flex items-center cursor-pointer shrink-0" title="Online / Offline Agent">
                <input type="checkbox" ${a.active ? 'checked' : ''} onchange="toggleCustomAgentActive(${a.id})" class="sr-only peer" />
                <div class="w-7 h-3.5 bg-white/15 rounded-full peer peer-checked:bg-emerald-500 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-2.5 after:w-2.5 after:transition-all peer-checked:after:translate-x-3.5"></div>
              </label>
            </div>
            <div class="flex items-center justify-between gap-1.5 mt-1.5 pt-1.5 border-t border-white/[0.06]">
              <span class="text-[9px] text-amber-200/80 truncate min-w-0">${escapeHtml(getAgentModelLabel(a))}</span>
              <div onclick="event.stopPropagation()" class="flex items-center gap-1 shrink-0">
                <button type="button" onclick="editCustomAgent(${a.id})" class="w-6 h-6 rounded-full glass-pill hover:bg-white/15 flex items-center justify-center text-stone-300 hover:text-white" title="Edit">
                  <i data-lucide="pencil" class="w-2.5 h-2.5"></i>
                </button>
                <button type="button" onclick="duplicateCustomAgent(${a.id})" class="w-6 h-6 rounded-full glass-pill hover:bg-white/15 flex items-center justify-center text-stone-300 hover:text-white" title="Duplikat">
                  <i data-lucide="copy" class="w-2.5 h-2.5"></i>
                </button>
                <button type="button" onclick="deleteCustomAgent(${a.id})" class="w-6 h-6 rounded-full glass-pill hover:bg-rose-500/20 flex items-center justify-center text-stone-300 hover:text-rose-300" title="Hapus">
                  <i data-lucide="trash-2" class="w-2.5 h-2.5"></i>
                </button>
              </div>
            </div>
          </div>
        `;
      }).join('');
      safeRefreshIcons();
    }

    // --- Runner Modal ---
    function openAgentRunner(id) {
      const agent = customAgents.find(a => a.id === id);
      if (!agent) return;
      activeRunnerAgentId = id;
      lastRunnerOutput = '';

      applyAgentAvatar(document.getElementById('runner-icon-box'), agent);
      document.getElementById('runner-agent-name').textContent = agent.name;
      document.getElementById('runner-agent-category').textContent = agent.category;
      document.getElementById('runner-agent-desc').textContent = agent.desc || 'Isi input kustom di bawah untuk memproses AI Agent.';
      document.getElementById('runner-output-wrap').classList.add('hidden');
      document.getElementById('runner-output-text').textContent = '';

      const fieldsContainer = document.getElementById('runner-dynamic-fields');
      const fields = agent.fields || [];
      if (fields.length === 0) {
        fieldsContainer.innerHTML = `<div class="col-span-full text-xs text-stone-400 bg-black/25 rounded-2xl p-3 border border-white/10">Agent ini tidak memiliki field tambahan. Klik "Proses dengan AI Agent" untuk menjalankan prompt langsung.</div>`;
      } else {
        fieldsContainer.innerHTML = fields.map((f, i) => {
          const isFull = f.type === 'textarea';
          const reqAttr = f.required ? 'required' : '';
          const reqMark = f.required ? '<span class="text-rose-400">*</span>' : '';
          let inputHtml = '';

          if (f.type === 'textarea') {
            inputHtml = `<textarea data-runner-key="${escapeHtml(f.key)}" oninput="updateRunnerPreview()" rows="3" ${reqAttr} placeholder="${escapeHtml(f.placeholder)}" class="w-full bg-black/40 border border-white/15 rounded-2xl px-3.5 py-2 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-violet-400/60"></textarea>`;
          } else if (f.type === 'select') {
            const opts = (f.options || 'Opsi 1, Opsi 2').split(',').map(o => o.trim()).filter(Boolean);
            inputHtml = `<select data-runner-key="${escapeHtml(f.key)}" onchange="updateRunnerPreview()" ${reqAttr} class="w-full bg-black/45 border border-white/15 rounded-2xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-violet-400/60">
              ${opts.map(o => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join('')}
            </select>`;
          } else {
            const inputType = f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text';
            const valAttr = f.type === 'date' ? `value="${new Date().toISOString().slice(0, 10)}"` : '';
            inputHtml = `<input type="${inputType}" ${valAttr} data-runner-key="${escapeHtml(f.key)}" oninput="updateRunnerPreview()" ${reqAttr} placeholder="${escapeHtml(f.placeholder)}" class="w-full bg-black/40 border border-white/15 rounded-2xl px-3.5 py-2 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-violet-400/60" />`;
          }

          return `
            <div class="${isFull ? 'sm:col-span-2' : ''}">
              <label class="block text-xs text-stone-300 mb-1">${escapeHtml(f.label)} ${reqMark} <span class="text-[10px] text-violet-300/80">{{${escapeHtml(f.key)}}}</span></label>
              ${inputHtml}
            </div>
          `;
        }).join('');
      }

      updateRunnerPreview();
      const modal = document.getElementById('agent-runner-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      safeRefreshIcons();
    }

    function closeAgentRunner() {
      animateCloseModal(document.getElementById('agent-runner-modal'));
      activeRunnerAgentId = null;
    }

    function getRunnerValues() {
      const values = {};
      document.querySelectorAll('[data-runner-key]').forEach(el => {
        values[el.dataset.runnerKey] = el.value.trim();
      });
      return values;
    }

    function buildFilledPrompt(agent, values) {
      let prompt = agent.prompt || '';
      Object.entries(values).forEach(([k, v]) => {
        prompt = prompt.replaceAll(`{{${k}}}`, v || `[${k}]`);
      });
      return prompt;
    }

    function updateRunnerPreview() {
      const agent = customAgents.find(a => a.id === activeRunnerAgentId);
      if (!agent) return;
      const preview = buildFilledPrompt(agent, getRunnerValues());
      document.getElementById('runner-prompt-preview').textContent = preview;
    }

    async function runCustomAgent(e) {
      e.preventDefault();
      const agent = customAgents.find(a => a.id === activeRunnerAgentId);
      if (!agent) return;

      const values = getRunnerValues();
      const filledPrompt = buildFilledPrompt(agent, values);
      const includeFinance = document.getElementById('runner-include-finance').checked;
      const btn = document.getElementById('runner-submit-btn');
      const outputWrap = document.getElementById('runner-output-wrap');
      const outputText = document.getElementById('runner-output-text');

      btn.disabled = true;
      const origHtml = btn.innerHTML;
      btn.textContent = 'Memproses AI...';

      const { income, expense, profit, margin } = getFinancialSummary();
      const financeContext = includeFinance
        ? `\n\nKonteks Keuangan Real-Time:\n- Total Pemasukan: ${formatRupiah(income)}\n- Total Pengeluaran: ${formatRupiah(expense)}\n- Laba Bersih: ${formatRupiah(profit)}\n- Margin Laba: ${margin}%\n- Estimasi PPh Final 0.5%: ${formatRupiah(Math.round(income * 0.005))}`
        : '';

      let result = '';
      if (settings.apiKey && settings.apiKey.trim().length > 10) {
        try {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${settings.model}:generateContent?key=${encodeURIComponent(settings.apiKey)}`;
          const kbText = getAgentProfileContext(agent);
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: `${settings.persona}\nNama Brand / Perusahaan: ${profile.brandName}\nNama Owner: ${profile.ownerName}${kbText ? '\n\n' + kbText : ''}\n\nTugas Custom AI Agent "${agent.name}" (${agent.category}):\n${filledPrompt}${financeContext}\n\nBerikan jawaban terstruktur, ringkas, dan siap ditindaklanjuti dalam bahasa Indonesia.` }] }],
              generationConfig: { temperature: 0.4 },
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
          result = data?.candidates?.[0]?.content?.parts?.[0]?.text || 'Tidak ada respons dari Gemini API.';
        } catch (err) {
          result = `⚠️ Gagal terhubung ke Gemini API (${err.message}). Menampilkan hasil simulasi lokal:\n\n` + generateLocalCustomAgentReply(agent, values, { income, expense, profit, margin });
        }
      } else {
        await new Promise(r => setTimeout(r, 550));
        result = generateLocalCustomAgentReply(agent, values, { income, expense, profit, margin });
      }

      lastRunnerOutput = result;
      outputText.textContent = result;
      outputWrap.classList.remove('hidden');

      agentLogs.unshift({
        id: Date.now(),
        agentName: agent.name,
        category: agent.category,
        time: `${new Date().toLocaleDateString('id-ID')} ${getCurrentTime()}`,
        inputs: values,
        prompt: filledPrompt,
        output: result,
        mode: settings.apiKey && settings.apiKey.trim().length > 10 ? 'Gemini API' : 'Mode Demo Lokal',
      });
      if (agentLogs.length > 30) agentLogs = agentLogs.slice(0, 30);

      saveState();
      renderCustomAgentsSection();
      showToast(`Custom AI Agent "${agent.name}" selesai memproses!`, 'success');

      btn.disabled = false;
      btn.innerHTML = origHtml;
      safeRefreshIcons();
    }

    function generateLocalCustomAgentReply(agent, values, summary) {
      const inputLines = Object.entries(values)
        .filter(([, v]) => v)
        .map(([k, v]) => `• ${k}: ${v}`)
        .join('\n') || '• (Tanpa input tambahan)';

      const estTax = Math.round(summary.income * 0.005);
      return `🤖 Hasil Analisis [${agent.name}] (Mode Demo Lokal)\n\n📥 Input Kustom Diterima:\n${inputLines}\n\n📊 Acuan Data Pembukuan Saat Ini:\n• Omzet / Pemasukan: ${formatRupiah(summary.income)}\n• Total Pengeluaran: ${formatRupiah(summary.expense)}\n• Laba Bersih: ${formatRupiah(summary.profit)} (Margin ${summary.margin}%)\n• Estimasi PPh Final 0.5%: ${formatRupiah(estTax)}\n\n✅ Rekomendasi Utama:\n1. Pastikan data input kustom di atas telah sesuai dengan bukti transaksi di tab Keuangan.\n2. Pertahankan efisiensi beban operasional agar margin tetap di atas target bisnis Anda.\n3. Masukkan Gemini API Key di menu "🔑 API Key" agar Custom AI Agent ini menghasilkan analisis AI mendalam secara real-time.`;
    }

    function copyRunnerOutput() {
      if (!lastRunnerOutput) return;
      const ta = document.createElement('textarea');
      ta.value = lastRunnerOutput;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showToast('Hasil analisis AI Agent berhasil disalin!', 'success');
    }

    function sendRunnerOutputToWa() {
      if (!lastRunnerOutput) return;
      waMessages.push({
        id: Date.now(),
        sender: 'ai',
        text: lastRunnerOutput,
        time: getCurrentTime(),
      });
      saveState();
      renderAll();
      closeAgentRunner();
      switchTab('chatwa');
      showToast('Hasil AI Agent dikirim ke ruang Chat WA!', 'success');
    }

    // --- Export ---
    function exportCustomAgentsJSON() {
      const blob = new Blob([JSON.stringify(customAgents, null, 2)], { type: 'application/json;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const brandSlug = (profile.brandName || 'Aarya').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      a.download = `Custom_AI_Agents_${brandSlug}_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Konfigurasi Custom AI Agent (JSON) berhasil diunduh!', 'success');
    }

    // --- PROFILE & COMPANY BRAND MANAGEMENT ---
    function getProfileInitials(brandName, ownerName) {
      const source = (brandName || ownerName || 'AK').trim();
      const parts = source.split(/\s+/).filter(Boolean);
      if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
      return source.slice(0, 2).toUpperCase();
    }

    function setAvatarContent(el, photoUrl, brandName, ownerName) {
      if (!el) return;
      if (photoUrl) {
        el.innerHTML = `<img src="${escapeHtml(photoUrl)}" alt="${escapeHtml(brandName || ownerName)}" class="w-full h-full object-cover object-center block rounded-[inherit]" onerror="this.remove(); this.parentElement.textContent='${escapeHtml(getProfileInitials(brandName, ownerName))}';" />`;
      } else {
        el.textContent = getProfileInitials(brandName, ownerName);
      }
    }

    function renderProfileUI() {
      const brand = profile.brandName || DEFAULT_PROFILE.brandName;
      const owner = profile.ownerName || DEFAULT_PROFILE.ownerName;

      setAvatarContent(document.getElementById('topbar-profile-avatar'), profile.photoUrl, brand, owner);
      setAvatarContent(document.getElementById('sidebar-owner-avatar'), profile.photoUrl, brand, owner);
      const sideOwnerLbl = document.getElementById('sidebar-owner-label');
      if (sideOwnerLbl) sideOwnerLbl.textContent = owner;
      const topBrand = document.getElementById('topbar-brand-name');
      const topOwner = document.getElementById('topbar-owner-name');
      if (topBrand) topBrand.textContent = brand;
      if (topOwner) topOwner.textContent = `Owner: ${owner}`;

      const chatTitle = document.getElementById('chat-brand-title');
      if (chatTitle) {
        const adminAgent = getWaAdminAgent();
        chatTitle.textContent = adminAgent ? `${adminAgent.name} — WA Admin` : `${brand} (WA Bot)`;
      }

      document.title = brand === 'Whoof Agent' ? 'Whoof Agent' : `${brand} | Whoof Agent`;
    }

    function renderProfilePage() {
      const brand = profile.brandName || DEFAULT_PROFILE.brandName;
      const owner = profile.ownerName || DEFAULT_PROFILE.ownerName;
      const handle = profile.handle || DEFAULT_PROFILE.handle;

      setAvatarContent(document.getElementById('page-owner-avatar'), profile.photoUrl, brand, owner);
      const b = document.getElementById('page-brand-name');
      const o = document.getElementById('page-owner-name');
      const h = document.getElementById('page-handle');
      if (b) b.textContent = brand;
      if (o) o.textContent = `Owner: ${owner}`;
      if (h) h.textContent = handle;

      const bi = document.getElementById('page-brand-input');
      const oi = document.getElementById('page-owner-input');
      const hi = document.getElementById('page-handle-input');
      const active = document.activeElement;
      if (bi && active !== bi) bi.value = profile.brandName || '';
      if (oi && active !== oi) oi.value = profile.ownerName || '';
      if (hi && active !== hi) hi.value = profile.handle || '';

      const aiEl = document.getElementById('page-ai-status');
      if (aiEl) {
        const label = getAgentModelLabel(null);
        aiEl.textContent = label;
        aiEl.className = label === 'Demo Lokal' ? 'font-medium text-amber-300 truncate max-w-[180px]' : 'font-medium text-emerald-300 truncate max-w-[180px]';
      }
      const waEl = document.getElementById('page-wa-status');
      if (waEl) {
        waEl.textContent = settings.waConnected ? '● Terhubung' : 'Menunggu Scan';
        waEl.className = settings.waConnected ? 'font-medium text-emerald-300' : 'font-medium text-amber-300';
      }
      let bytes = 0;
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          bytes += (k.length + (localStorage.getItem(k) || '').length) * 2;
        }
      } catch {}
      const s = document.getElementById('page-storage-size');
      if (s) s.textContent = `${(bytes / 1024).toFixed(1)} KB`;
      renderProfileFinanceSummary();
      renderProfileMiniCalendar();
      renderProfileChatHistory();
      safeRefreshIcons();
    }

    let profileMiniCalDate = new Date();
    function shiftProfileMiniCal(delta) {
      profileMiniCalDate = new Date(profileMiniCalDate.getFullYear(), profileMiniCalDate.getMonth() + delta, 1);
      renderProfileMiniCalendar();
    }

    let hideProfileFinanceAmounts = localStorage.getItem('aarya_hide_finance_amounts') === '1';

    function toggleProfileFinancePrivacy() {
      hideProfileFinanceAmounts = !hideProfileFinanceAmounts;
      try { localStorage.setItem('aarya_hide_finance_amounts', hideProfileFinanceAmounts ? '1' : '0'); } catch {}
      renderProfileFinanceSummary();
      safeRefreshIcons();
    }

    function renderProfileFinanceSummary() {
      const incTxs = (transactions || []).filter(t => t.type === 'pemasukan');
      const expTxs = (transactions || []).filter(t => t.type === 'pengeluaran');
      const income = incTxs.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
      const expense = expTxs.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
      const profit = income - expense;
      const tax = Math.round(income * 0.005);
      const margin = income > 0 ? Math.max(0, Math.min(100, Math.round((profit / income) * 100))) : 0;
      const expRatio = income > 0 ? Math.max(0, Math.min(100, Math.round((expense / income) * 100))) : 0;
      const mask = (v) => hideProfileFinanceAmounts ? 'Rp ••••••' : formatRupiah(v);

      const eyeIcon = document.getElementById('profile-fin-eye-icon');
      const eyeBtn = document.getElementById('profile-fin-eye-btn');
      if (eyeIcon) eyeIcon.setAttribute('data-lucide', hideProfileFinanceAmounts ? 'eye-off' : 'eye');
      if (eyeBtn) eyeBtn.title = hideProfileFinanceAmounts ? 'Tampilkan Nominal Uang' : 'Sembunyikan Nominal Uang';

      const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
      const setW = (id, pct) => { const el = document.getElementById(id); if (el) el.style.width = `${pct}%`; };
      setTxt('page-fin-income', mask(income));
      setTxt('page-fin-income-count', `${incTxs.length} transaksi masuk`);
      setW('page-fin-income-bar', hideProfileFinanceAmounts ? 0 : (income > 0 ? 100 : 0));

      setTxt('page-fin-expense', mask(expense));
      setTxt('page-fin-expense-ratio', hideProfileFinanceAmounts ? 'Disembunyikan' : `${expRatio}% dari omzet`);
      setW('page-fin-expense-bar', hideProfileFinanceAmounts ? 0 : expRatio);

      setTxt('page-fin-profit', mask(profit));
      setTxt('page-fin-tax', `PPh 0.5%: ${mask(tax)}`);
      setW('page-fin-margin-bar', hideProfileFinanceAmounts ? 0 : margin);
      setTxt('page-fin-margin-text', hideProfileFinanceAmounts ? 'Nominal disembunyikan' : `Margin bersih ${margin}%`);
    }

    function renderProfileMiniCalendar() {
      const grid = document.getElementById('page-cal-grid');
      const label = document.getElementById('page-cal-month-label');
      const summary = document.getElementById('page-cal-summary');
      if (!grid || !label) return;

      const y = profileMiniCalDate.getFullYear();
      const m = profileMiniCalDate.getMonth();
      const monthNames = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
      label.textContent = `${monthNames[m]} ${y}`;

      const firstDay = new Date(y, m, 1).getDay();
      const daysInMonth = new Date(y, m + 1, 0).getDate();
      const todayIso = new Date().toISOString().slice(0, 10);
      const evByDate = {};
      (Array.isArray(calendarEvents) ? calendarEvents : []).forEach(ev => {
        if (!ev || !ev.date) return;
        evByDate[ev.date] = evByDate[ev.date] || [];
        evByDate[ev.date].push(ev);
      });

      const cells = [];
      for (let i = 0; i < firstDay; i++) cells.push('<div class="h-8"></div>');
      let monthEventCount = 0;
      for (let d = 1; d <= daysInMonth; d++) {
        const iso = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const evs = evByDate[iso] || [];
        monthEventCount += evs.length;
        const isToday = iso === todayIso;
        const isSun = new Date(y, m, d).getDay() === 0;
        const cls = isToday
          ? 'bg-emerald-500 text-stone-950 font-bold shadow-md'
          : evs.length > 0
            ? 'bg-sky-500/25 border border-sky-400/40 text-white font-semibold hover:bg-sky-500/35'
            : `hover:bg-white/10 ${isSun ? 'text-rose-300/90' : 'text-stone-300'}`;
        cells.push(`<button type="button" onclick="openProfileDateInCalendar('${iso}')" class="h-8 rounded-xl flex flex-col items-center justify-center transition relative ${cls}"><span>${d}</span>${evs.length > 0 && !isToday ? '<span class="w-1 h-1 rounded-full bg-amber-300 absolute bottom-1"></span>' : ''}</button>`);
      }
      grid.innerHTML = cells.join('');
      if (summary) summary.textContent = `${monthEventCount} agenda pada ${monthNames[m]} ${y}`;
    }

    function openProfileDateInCalendar(iso) {
      if (typeof calSelectedDate !== 'undefined') calSelectedDate = iso;
      switchTab('kalender');
      if (typeof renderCalendar === 'function') renderCalendar();
    }

    function renderProfileChatHistory() {
      const listEl = document.getElementById('page-chat-history-list');
      const badge = document.getElementById('page-inbox-badge');
      if (!listEl) return;

      const list = Array.isArray(waClients) ? waClients : [];
      const unreadTotal = list.reduce((sum, c) => sum + (c.unread || 0), 0);
      if (badge) badge.textContent = unreadTotal > 0 ? `${unreadTotal} baru` : `${list.length} chat`;

      const recent = sortWaClientsByLatest(list).slice(0, 4);
      if (recent.length === 0) {
        listEl.innerHTML = `<div class="h-full flex items-center justify-center text-xs text-stone-400 py-8">Belum ada riwayat chat WhatsApp.</div>`;
        return;
      }

      listEl.innerHTML = recent.map((c, idx) => {
        const lastMsg = (c.messages || [])[c.messages.length - 1];
        const preview = lastMsg ? String(lastMsg.text || '[Media]').replace(/\n/g, ' ') : 'Belum ada pesan';
        const initials = getProfileInitials(c.name, c.name);
        const color = c.color || '#10b981';
        const activeStyle = idx === 0
          ? 'bg-emerald-500/15 border-emerald-400/35'
          : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08]';
        return `
          <button type="button" onclick="openProfileWaClient(${c.id})" class="w-full text-left p-2.5 rounded-2xl border transition flex items-center gap-2.5 ${activeStyle}">
            <div class="w-9 h-9 aspect-square rounded-full flex items-center justify-center font-bold text-[11px] text-stone-950 shrink-0 overflow-hidden p-0" style="background-color:${color};">
              ${c.avatarUrl ? `<img src="${escapeHtml(c.avatarUrl)}" alt="${escapeHtml(c.name)}" class="w-full h-full object-cover object-center block rounded-[inherit]" onerror="this.remove(); this.parentElement.textContent='${initials}';" />` : initials}
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between gap-1">
                <p class="text-xs font-semibold text-white truncate">${escapeHtml(c.name)}</p>
                <span class="text-[9px] text-stone-400 shrink-0">${escapeHtml(c.lastTime || lastMsg?.time || '')}</span>
              </div>
              <p class="text-[10px] text-stone-300 truncate">${escapeHtml(preview)}</p>
            </div>
            ${(c.unread || 0) > 0 ? `<span class="px-1.5 py-0.5 rounded-full bg-emerald-500 text-stone-950 font-bold text-[9px] shrink-0">${c.unread}</span>` : ''}
          </button>
        `;
      }).join('');
    }

    function openProfileWaClient(clientId) {
      switchTab('chatwa');
      if (typeof selectWaClient === 'function') selectWaClient(clientId);
    }

    function openOwnerAccountModal() {
      const brand = profile.brandName || DEFAULT_PROFILE.brandName;
      const owner = profile.ownerName || DEFAULT_PROFILE.ownerName;
      const handle = profile.handle || DEFAULT_PROFILE.handle;

      setAvatarContent(document.getElementById('acct-owner-avatar'), profile.photoUrl, brand, owner);
      document.getElementById('acct-brand-name').textContent = brand;
      document.getElementById('acct-owner-name').textContent = `Owner: ${owner}`;
      document.getElementById('acct-handle').textContent = handle;

      const aiEl = document.getElementById('acct-ai-status');
      if (aiEl) {
        const label = getAgentModelLabel(null);
        aiEl.textContent = label;
        aiEl.className = label === 'Demo Lokal' ? 'font-medium text-amber-300 truncate max-w-[180px]' : 'font-medium text-emerald-300 truncate max-w-[180px]';
      }

      const waEl = document.getElementById('acct-wa-status');
      if (waEl) {
        waEl.textContent = settings.waConnected ? '● Terhubung' : 'Menunggu Scan';
        waEl.className = settings.waConnected ? 'font-medium text-emerald-300' : 'font-medium text-amber-300';
      }

      let bytes = 0;
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          bytes += (k.length + (localStorage.getItem(k) || '').length) * 2;
        }
      } catch {}
      const sizeEl = document.getElementById('acct-storage-size');
      if (sizeEl) sizeEl.textContent = `${(bytes / 1024).toFixed(1)} KB`;
      updateTenantDbUiIndicators();

      const modal = document.getElementById('owner-account-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      safeRefreshIcons();
    }

    function closeOwnerAccountModal() {
      animateCloseModal(document.getElementById('owner-account-modal'));
    }

    function backupAllDataJSON() {
      const backup = {
        exportedAt: new Date().toISOString(),
        version: '2.4.0',
        profile,
        settings,
        customAgents,
        transactions,
        waClients,
        agentChats,
        calendarEvents,
        gcalSettings,
        appTheme,
      };
      downloadTextFile(
        `backup_${slugifyKey(profile.brandName || 'aarya')}_${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify(backup, null, 2),
        'application/json'
      );
      showToast('Backup seluruh data dashboard (JSON) berhasil diunduh!', 'success');
    }

    function restoreBackupJSON(e) {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function(evt) {
        try {
          const data = JSON.parse(String(evt.target.result || '{}'));
          if (data.profile) profile = { ...DEFAULT_PROFILE, ...data.profile };
          if (data.settings) settings = { ...DEFAULT_SETTINGS, ...data.settings };
          if (Array.isArray(data.customAgents)) customAgents = data.customAgents;
          if (Array.isArray(data.transactions)) transactions = data.transactions;
          if (Array.isArray(data.waClients)) {
            waClients = data.waClients;
            selectedWaClientId = waClients[0]?.id || null;
          }
          if (data.agentChats && typeof data.agentChats === 'object') agentChats = data.agentChats;
          if (Array.isArray(data.calendarEvents)) calendarEvents = data.calendarEvents;
          if (data.gcalSettings) gcalSettings = { ...gcalSettings, ...data.gcalSettings };
          if (data.appTheme) {
            appTheme = { ...DEFAULT_THEME, ...data.appTheme };
            saveAppTheme();
            applyAppTheme();
          }
          saveState();
          saveCalendarState();
          renderAll();
          closeOwnerAccountModal();
          showToast('Semua data backup (profil, agent, knowledge, tema, chat & kalender) berhasil dipulihkan!', 'success');
        } catch (err) {
          showToast(`Gagal membaca file backup JSON: ${err.message}`, 'error');
        }
      };
      reader.readAsText(file, 'UTF-8');
      e.target.value = '';
    }

    function handleOwnerLogout() {
      closeOwnerAccountModal();
      showToast('Sesi owner berhasil keluar. Semua data lokal Anda tetap aman tersimpan.', 'info');
    }

    // --- SUBSCRIPTION & LICENSE GATE CLIENT ---
    let activeLicenseState = null;

    function getActivePlanLimits() {
      const defaults = { maxAgents: null, kasirku: true, kalender: true, gcalSync: true, radarLeads: true, label: 'VIP' };
      if (!activeLicenseState || !activeLicenseState.active) return defaults;
      const plan = String(activeLicenseState.plan || 'PRO').toUpperCase();
      const map = {
        TRIAL:   { maxAgents: 2,    kasirku: true, kalender: true, gcalSync: true,  radarLeads: true,  label: 'Trial' },
        STARTER: { maxAgents: 3,    kasirku: true, kalender: true, gcalSync: false, radarLeads: false, label: 'Starter' },
        PRO:     { maxAgents: 10,   kasirku: true, kalender: true, gcalSync: true,  radarLeads: true,  label: 'Pro' },
        AGENCY:  { maxAgents: null, kasirku: true, kalender: true, gcalSync: true,  radarLeads: true,  label: 'Agency' },
        VIP:     { maxAgents: null, kasirku: true, kalender: true, gcalSync: true,  radarLeads: true,  label: 'VIP' },
      };
      return activeLicenseState.limits || map[plan] || defaults;
    }

    function toggleProfileLicenseCard() {
      const wrap = document.getElementById('profile-license-accordion');
      const chev = document.getElementById('profile-license-chevron');
      if (!wrap) return;
      const isOpen = wrap.classList.toggle('open');
      if (chev) chev.classList.toggle('rotate-180', isOpen);
    }

    function updateLicenseUi(lic) {
      activeLicenseState = lic || null;
      const reasonEl = document.getElementById('license-gate-reason');
      const machineEl = document.getElementById('license-gate-machine-id');
      const storeEl = document.getElementById('license-store-link');
      const badgeEl = document.getElementById('acct-license-badge');
      const expEl = document.getElementById('acct-license-expiry');
      const profBadgeEl = document.getElementById('profile-license-badge');
      const profExpEl = document.getElementById('profile-license-expiry');
      const profExpMiniEl = document.getElementById('profile-license-expiry-mini');
      const profEmailEl = document.getElementById('profile-license-email');
      const deactBtn = document.getElementById('profile-license-deactivate-btn');
      const emailInput = document.getElementById('license-email-input');

      if (machineEl && lic?.machineId) machineEl.textContent = lic.machineId;
      if (storeEl && lic?.storeUrl) storeEl.href = lic.storeUrl;

      if (lic && lic.active) {
        const activeLabel = `${lic.plan || 'PRO'} • Aktif`;
        const expiryText = lic.expiresAt
          ? `${new Date(lic.expiresAt).toLocaleDateString('id-ID')} (${lic.daysLeft ?? 0} hari lagi)`
          : 'Selamanya (Lifetime)';
        if (profExpMiniEl) profExpMiniEl.textContent = expiryText;

        if (badgeEl) {
          badgeEl.className = 'px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-[10px] font-semibold text-emerald-300';
          badgeEl.textContent = activeLabel;
        }
        if (expEl) expEl.textContent = expiryText;
        if (profBadgeEl) {
          profBadgeEl.className = 'px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-[10px] font-semibold text-emerald-300';
          profBadgeEl.textContent = activeLabel;
        }
        if (profExpEl) profExpEl.textContent = expiryText;
        if (profEmailEl) profEmailEl.textContent = lic.email || '-';
        if (emailInput && !emailInput.value && lic.email) emailInput.value = lic.email;
        if (deactBtn) deactBtn.classList.remove('hidden');
        if (reasonEl) {
          reasonEl.className = 'rounded-xl bg-emerald-500/10 border border-emerald-400/25 px-3 py-2 text-[10px] text-emerald-200 leading-relaxed';
          reasonEl.textContent = `✅ Lisensi ${lic.plan || 'PRO'} aktif (${expiryText}).`;
        }
      } else {
        const statusText = lic?.status === 'expired' ? 'Expired' : 'Belum Aktif';
        if (reasonEl && lic?.reason) {
          reasonEl.textContent = lic.reason;
          reasonEl.className = lic.status === 'expired'
            ? 'rounded-xl bg-rose-500/15 border border-rose-400/35 px-3 py-2 text-[10px] text-rose-200 leading-relaxed'
            : 'rounded-xl bg-amber-500/10 border border-amber-400/25 px-3 py-2 text-[10px] text-amber-200 leading-relaxed';
        }
        if (badgeEl) {
          badgeEl.className = 'px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-400/30 text-[10px] font-semibold text-rose-300';
          badgeEl.textContent = statusText;
        }
        if (expEl) expEl.textContent = 'Perlu Aktivasi';
        if (profBadgeEl) {
          profBadgeEl.className = 'px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-400/30 text-[10px] font-semibold text-rose-300';
          profBadgeEl.textContent = statusText;
        }
        if (profExpEl) profExpEl.textContent = lic?.expiresAt ? `Habis ${new Date(lic.expiresAt).toLocaleDateString('id-ID')}` : 'Belum Diaktivasi';
        if (profExpMiniEl) profExpMiniEl.textContent = 'Klik untuk aktivasi lisensi';
        if (profEmailEl) profEmailEl.textContent = lic?.email || '-';
        if (deactBtn) deactBtn.classList.add('hidden');
        if (typeof currentTab !== 'undefined' && currentTab !== 'profile' && typeof switchTab === 'function') {
          switchTab('profile');
        }
        const acc = document.getElementById('profile-license-accordion');
        const chev = document.getElementById('profile-license-chevron');
        if (acc && !acc.classList.contains('open')) acc.classList.add('open');
        if (chev) chev.classList.add('rotate-180');
      }
      safeRefreshIcons();
    }

    async function checkAppLicenseGate(attempt = 1) {
      try {
        const base = getWaBridgeBaseUrl();
        const res = await fetch(`${base}/api/license/status`, { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        updateLicenseUi(data);
      } catch {
        if (attempt < 5 && location.protocol.startsWith('http')) {
          setTimeout(() => checkAppLicenseGate(attempt + 1), 1200);
        }
      }
    }

    async function activateAppLicense(e) {
      e.preventDefault();
      const email = (document.getElementById('license-email-input')?.value || '').trim();
      const licenseKey = (document.getElementById('license-key-input')?.value || '').trim().toUpperCase();
      const btn = document.getElementById('license-activate-btn');
      const reasonEl = document.getElementById('license-gate-reason');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Memverifikasi...';
      }
      try {
        const res = await fetch(`${getWaBridgeBaseUrl()}/api/license/activate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, licenseKey }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Aktivasi gagal');
        }
        updateLicenseUi(data);
        showToast(`✅ Lisensi ${data.plan || 'PRO'} berhasil diaktifkan! Semua fitur terbuka.`, 'success');
        if (typeof switchTab === 'function') switchTab('agent');
      } catch (err) {
        if (reasonEl) {
          reasonEl.textContent = `❌ ${err.message}`;
          reasonEl.className = 'rounded-2xl bg-rose-500/15 border border-rose-400/35 px-3.5 py-2.5 text-xs text-rose-200 leading-relaxed';
        }
        showToast(err.message, 'error');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = '<i data-lucide="key-round" class="w-4 h-4"></i> Aktifkan Lisensi &amp; Masuk';
          safeRefreshIcons();
        }
      }
    }

    async function deactivateAppLicense() {
      if (!confirm('Keluarkan lisensi dari perangkat ini? Anda harus memasukkan Kode Lisensi lagi untuk masuk.')) return;
      try {
        const res = await fetch(`${getWaBridgeBaseUrl()}/api/license/deactivate`, { method: 'POST' });
        const data = await res.json();
        closeOwnerAccountModal();
        updateLicenseUi(data);
        showToast('Lisensi dikeluarkan dari perangkat ini.', 'info');
      } catch {
        showToast('Gagal mengeluarkan lisensi.', 'error');
      }
    }

    function toggleHeaderUpdatePopover() {
      const pop = document.getElementById('header-update-popover');
      if (!pop) return;
      const willOpen = pop.classList.contains('hidden');
      document.getElementById('wa-notif-popover')?.classList.add('hidden');
      pop.classList.toggle('hidden', !willOpen);
      if (willOpen) {
        checkHeaderUpdateIndicator(false);
      }
    }

    let headerUpdatePollTimer = null;

    function renderUpdaterProgress(pct, label) {
      const wrap = document.getElementById('header-update-progress-wrap');
      const bar = document.getElementById('header-update-progress-bar');
      const txt = document.getElementById('header-update-progress-text');
      if (wrap) wrap.classList.remove('hidden');
      if (bar) bar.style.width = `${Math.max(0, Math.min(100, Number(pct || 0)))}%`;
      if (txt && label) txt.textContent = label;
    }

    function stopUpdaterStatusPoll() {
      if (headerUpdatePollTimer) {
        clearInterval(headerUpdatePollTimer);
        headerUpdatePollTimer = null;
      }
    }

    function startUpdaterStatusPoll() {
      stopUpdaterStatusPoll();
      headerUpdatePollTimer = setInterval(async () => {
        try {
          const res = await fetch(`${getWaBridgeBaseUrl()}/api/app/updater-status`, { cache: 'no-store' });
          if (!res.ok) return;
          const st = await res.json();
          const installBtn = document.getElementById('header-update-install-btn');
          const checkBtn = document.getElementById('header-update-check-btn');
          const body = document.getElementById('header-update-body');

          if (st.state === 'checking') {
            renderUpdaterProgress(8, 'Menyiapkan unduhan pembaruan...');
          } else if (st.state === 'downloading') {
            const pct = Number(st.percent || 0);
            const mbDone = ((st.transferred || 0) / (1024 * 1024)).toFixed(1);
            const mbTotal = st.total ? ((st.total || 0) / (1024 * 1024)).toFixed(1) : '';
            const sizeInfo = mbTotal ? ` (${mbDone}/${mbTotal} MB)` : '';
            renderUpdaterProgress(pct, `Mengunduh pembaruan... ${pct}%${sizeInfo}`);
            if (installBtn) {
              installBtn.disabled = true;
              installBtn.textContent = `${pct}%`;
            }
          } else if (st.state === 'downloaded') {
            stopUpdaterStatusPoll();
            renderUpdaterProgress(100, '✅ Unduhan selesai! Memasang & menimpa aplikasi...');
            if (body) {
              body.innerHTML = `<span class="text-emerald-300 font-semibold">✅ Pembaruan v${escapeHtml(st.version || '')} siap dipasang!</span><br><span class="text-[10px] text-stone-400">Aplikasi akan restart otomatis dalam beberapa detik...</span>`;
            }
            if (installBtn) {
              installBtn.disabled = true;
              installBtn.textContent = 'Memasang...';
            }
            if (typeof syncToSqliteNow === 'function') {
              try { await syncToSqliteNow(); } catch {}
            }
          } else if (st.state === 'error') {
            stopUpdaterStatusPoll();
            if (body) body.innerHTML = `<span class="text-rose-300">❌ Gagal update: ${escapeHtml(st.error || 'Error tidak diketahui')}</span>`;
            if (installBtn) {
              installBtn.disabled = false;
              installBtn.textContent = 'Coba Lagi';
            }
            if (checkBtn) checkBtn.disabled = false;
          }
        } catch {}
      }, 450);
    }

    async function startInAppUpdate() {
      const installBtn = document.getElementById('header-update-install-btn');
      const checkBtn = document.getElementById('header-update-check-btn');
      const body = document.getElementById('header-update-body');
      const base = getWaBridgeBaseUrl();

      if (installBtn) {
        installBtn.disabled = true;
        installBtn.textContent = 'Memulai...';
      }
      if (checkBtn) checkBtn.disabled = true;
      renderUpdaterProgress(5, 'Menghubungkan ke server update...');

      try {
        if (typeof syncToSqliteNow === 'function') {
          try { await syncToSqliteNow(); } catch {}
        }
        const res = await fetch(`${base}/api/app/download-install-update`, { method: 'POST' });
        const data = await res.json();
        if (data.ok) {
          startUpdaterStatusPoll();
          return;
        }
        if (data.fallbackWeb) {
          renderUpdaterProgress(45, 'Mengunduh file pembaruan aplikasi...');
          const webRes = await fetch(`${base}/api/app/apply-web-update`, { method: 'POST' });
          const webData = await webRes.json();
          if (!webRes.ok || !webData.ok) throw new Error(webData.error || `HTTP ${webRes.status}`);
          renderUpdaterProgress(100, `✅ ${webData.updated?.length || 0} file diperbarui! Memuat ulang...`);
          if (body) body.innerHTML = `<span class="text-emerald-300 font-semibold">✅ Update selesai!</span> Halaman akan dimuat ulang...`;
          setTimeout(() => location.reload(), 1200);
          return;
        }
        throw new Error(data.error || 'Gagal memulai update');
      } catch (err) {
        stopUpdaterStatusPoll();
        if (body) body.innerHTML = `<span class="text-rose-300">❌ Gagal update: ${escapeHtml(err.message)}</span>`;
        if (installBtn) {
          installBtn.disabled = false;
          installBtn.textContent = 'Update Sekarang';
        }
        if (checkBtn) checkBtn.disabled = false;
      }
    }

    async function checkHeaderUpdateIndicator(forceToast = false) {
      const btn = document.getElementById('header-update-btn');
      const dot = document.getElementById('header-update-dot');
      const body = document.getElementById('header-update-body');
      const verBadge = document.getElementById('header-update-ver-badge');
      const installBtn = document.getElementById('header-update-install-btn');
      const checkBtn = document.getElementById('header-update-check-btn');
      const progWrap = document.getElementById('header-update-progress-wrap');
      if (checkBtn) {
        checkBtn.disabled = true;
        checkBtn.textContent = 'Mengecek...';
      }
      try {
        const res = await fetch(`${getWaBridgeBaseUrl()}/api/app/check-update`, { cache: 'no-store' });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (verBadge && data.localVersion) verBadge.textContent = `v${data.localVersion}`;
        if (data.localVersion) {
          document.querySelectorAll('[data-app-version-badge]').forEach((el) => {
            el.textContent = `v${data.localVersion}`;
          });
        }
        if (data.hasUpdate) {
          if (dot) dot.classList.remove('hidden');
          if (btn) {
            btn.classList.add('text-emerald-300', 'border-emerald-400/50', 'bg-emerald-500/15');
            btn.title = `Update v${data.remoteVersion} tersedia!`;
          }
          if (body) {
            body.innerHTML = `<span class="text-emerald-300 font-semibold">✨ Update v${escapeHtml(data.remoteVersion)} tersedia!</span><br><span class="text-[10px] text-stone-400">Versi terpasang: v${escapeHtml(data.localVersion)}</span>`;
          }
          if (installBtn) {
            installBtn.classList.remove('hidden');
            installBtn.disabled = false;
            installBtn.textContent = 'Update Sekarang';
          }
          if (forceToast) showToast(`✨ Tersedia versi baru v${data.remoteVersion}!`, 'success');
        } else {
          if (dot) dot.classList.add('hidden');
          if (progWrap) progWrap.classList.add('hidden');
          if (btn) {
            btn.classList.remove('text-emerald-300', 'border-emerald-400/50', 'bg-emerald-500/15');
            btn.title = `Whoof Agent v${data.localVersion} (Terbaru)`;
          }
          if (body) {
            body.innerHTML = `<span class="text-emerald-300 font-medium">✅ Aplikasi sudah versi terbaru (v${escapeHtml(data.localVersion)}).</span>`;
          }
          if (installBtn) installBtn.classList.add('hidden');
          if (forceToast) showToast(`Aplikasi sudah versi terbaru (v${data.localVersion}).`, 'info');
        }
      } catch (err) {
        if (body) body.innerHTML = `<span class="text-amber-300">⚠️ Belum bisa cek update: ${escapeHtml(err.message)}</span>`;
      } finally {
        if (checkBtn) {
          checkBtn.disabled = false;
          checkBtn.textContent = 'Cek Update';
        }
      }
    }

    document.addEventListener('click', (e) => {
      const pop = document.getElementById('header-update-popover');
      const btn = document.getElementById('header-update-btn');
      if (pop && !pop.classList.contains('hidden') && !pop.contains(e.target) && (!btn || !btn.contains(e.target))) {
        pop.classList.add('hidden');
      }
    });

    async function checkOnlineAppUpdate() {
      const btn = document.getElementById('acct-check-update-btn');
      const box = document.getElementById('acct-update-box');
      const base = getWaBridgeBaseUrl();
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i data-lucide="loader-2" class="w-3.5 h-3.5 animate-spin"></i> Mengecek ke GitHub...';
        safeRefreshIcons();
      }
      try {
        const res = await fetch(`${base}/api/app/check-update`, { cache: 'no-store' });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (box) {
          box.classList.remove('hidden');
          if (data.hasUpdate) {
            box.innerHTML = `
              <p class="font-semibold text-emerald-300">✨ Tersedia Versi Baru: v${escapeHtml(data.remoteVersion)} <span class="text-stone-400 font-normal">(Terpasang: v${escapeHtml(data.localVersion)})</span></p>
              ${data.notes ? `<p class="text-[10px] text-stone-300 leading-relaxed">${escapeHtml(data.notes)}</p>` : ''}
              <div class="flex flex-wrap gap-1.5 pt-1">
                ${!data.isPackaged ? `<button type="button" onclick="applyOnlineFolderUpdate()" class="px-3 py-1.5 rounded-full bg-emerald-500 hover:bg-emerald-400 text-stone-950 font-semibold text-[10px] transition">Update File Sekarang</button>` : ''}
                <a href="${escapeHtml(data.releaseUrl || data.exeUrl)}" target="_blank" rel="noopener" class="px-3 py-1.5 rounded-full bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-sky-200 font-semibold text-[10px] transition">Buka Rilis (.exe / .apk) ↗</a>
              </div>
            `;
          } else {
            box.innerHTML = `<p class="text-emerald-300 font-medium">✅ Aplikasi sudah versi terbaru (v${escapeHtml(data.localVersion)}).</p>`;
          }
        }
      } catch (err) {
        if (box) {
          box.classList.remove('hidden');
          box.innerHTML = `<p class="text-amber-300">⚠️ Belum bisa mengecek update online: ${escapeHtml(err.message)}</p>`;
        }
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = '<i data-lucide="cloud-download" class="w-3.5 h-3.5"></i> Cek Update Online (GitHub)';
          safeRefreshIcons();
        }
      }
    }

    async function applyOnlineFolderUpdate() {
      const box = document.getElementById('acct-update-box');
      const base = getWaBridgeBaseUrl();
      if (box) box.innerHTML = `<p class="text-sky-300">⏳ Mengunduh file terbaru dari GitHub...</p>`;
      try {
        const res = await fetch(`${base}/api/app/apply-web-update`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (box) {
          box.innerHTML = `<p class="text-emerald-300 font-semibold">✅ ${escapeHtml(data.updated.length)} file diperbarui! Restart server lalu refresh (F5) browser Anda.</p>`;
        }
        showToast('Update online berhasil diunduh! Restart server untuk menerapkan.', 'success');
      } catch (err) {
        if (box) box.innerHTML = `<p class="text-rose-300">❌ Gagal update: ${escapeHtml(err.message)}</p>`;
      }
    }

    function openProfileModal() {
      pendingProfilePhoto = profile.photoUrl || '';
      document.getElementById('profile-brand-input').value = profile.brandName || '';
      document.getElementById('profile-owner-input').value = profile.ownerName || '';
      document.getElementById('profile-handle-input').value = profile.handle || '';
      document.getElementById('profile-photo-url').value = (profile.photoUrl && !profile.photoUrl.startsWith('data:')) ? profile.photoUrl : '';
      document.getElementById('profile-photo-file').value = '';
      updateProfilePreview();

      const modal = document.getElementById('profile-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      safeRefreshIcons();
    }

    function closeProfileModal() {
      animateCloseModal(document.getElementById('profile-modal'));
    }

    function handleProfilePhotoUpload(e) {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        showToast('File harus berupa gambar (JPG, PNG, atau WebP).', 'error');
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        showToast('Ukuran foto maksimal 2MB agar penyimpanan browser tetap aman.', 'error');
        return;
      }
      const reader = new FileReader();
      reader.onload = function(evt) {
        pendingProfilePhoto = evt.target.result;
        document.getElementById('profile-photo-url').value = '';
        updateProfilePreview();
      };
      reader.readAsDataURL(file);
    }

    function updateProfilePreviewFromUrl(url) {
      pendingProfilePhoto = url.trim();
      updateProfilePreview();
    }

    function removeProfilePhoto() {
      pendingProfilePhoto = '';
      document.getElementById('profile-photo-url').value = '';
      document.getElementById('profile-photo-file').value = '';
      updateProfilePreview();
    }

    function updateProfilePreview() {
      const brand = document.getElementById('profile-brand-input').value.trim() || DEFAULT_PROFILE.brandName;
      const owner = document.getElementById('profile-owner-input').value.trim() || DEFAULT_PROFILE.ownerName;
      const handle = document.getElementById('profile-handle-input').value.trim() || DEFAULT_PROFILE.handle;

      document.getElementById('profile-preview-brand').textContent = brand;
      document.getElementById('profile-preview-owner').textContent = `Owner: ${owner}`;
      document.getElementById('profile-preview-handle').textContent = handle;
      setAvatarContent(document.getElementById('profile-preview-avatar'), pendingProfilePhoto, brand, owner);
    }

    function saveProfile(e) {
      e.preventDefault();
      const brandName = document.getElementById('profile-brand-input').value.trim();
      const ownerName = document.getElementById('profile-owner-input').value.trim();
      const handle = document.getElementById('profile-handle-input').value.trim() || DEFAULT_PROFILE.handle;

      if (!brandName || !ownerName) return;

      profile = {
        brandName,
        ownerName,
        handle,
        photoUrl: pendingProfilePhoto,
      };
      saveState(false, true);
      renderAll();
      closeProfileModal();
      showToast(`Profil & brand "${brandName}" (Owner: ${ownerName}) berhasil disimpan!`, 'success');
    }

    function saveProfileInline(e) {
      e.preventDefault();
      const brandName = (document.getElementById('page-brand-input')?.value || '').trim();
      const ownerName = (document.getElementById('page-owner-input')?.value || '').trim();
      const handle = (document.getElementById('page-handle-input')?.value || '').trim() || DEFAULT_PROFILE.handle;
      if (!brandName || !ownerName) {
        showToast('Nama Brand/Company dan Nama Owner wajib diisi.', 'error');
        return;
      }
      profile = {
        ...profile,
        brandName,
        ownerName,
        handle,
      };
      saveState(false, true);
      renderAll();
      showToast(`Identitas "${brandName}" (Owner: ${ownerName}) berhasil disimpan!`, 'success');
    }

    function handlePageProfilePhotoUpload(e) {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        showToast('File harus berupa gambar (JPG, PNG, atau WebP).', 'error');
        return;
      }
      if (file.size > 1.5 * 1024 * 1024) {
        showToast('Ukuran foto profil maksimal 1.5MB agar penyimpanan browser tetap aman.', 'error');
        return;
      }
      const reader = new FileReader();
      reader.onload = function(evt) {
        profile.photoUrl = String(evt.target.result || '');
        saveState(false, true);
        renderAll();
        showToast('Foto profil owner/brand diperbarui!', 'success');
      };
      reader.readAsDataURL(file);
      e.target.value = '';
    }

    function resetProfileDefault() {
      profile = { ...DEFAULT_PROFILE };
      pendingProfilePhoto = '';
      saveState(false, true);
      openProfileModal();
      renderAll();
      showToast('Profil & brand dikembalikan ke default.', 'info');
    }

    // =========================================================
    // OVERVIEW: DIRECT CHAT HUB (OWNER × AGENT TASKS)
    // =========================================================
    function getQuickPromptsForAgent(agent) {
      if (!agent) return [];
      const cat = (agent.category || '').toLowerCase();
      if (cat.includes('pajak')) {
        return [
          'Hitung estimasi PPh Final UMKM bulan ini',
          'Apa saja tenggat pelaporan pajak terdekat?',
          'Checklist dokumen pajak untuk omzet saat ini',
        ];
      }
      if (cat.includes('audit')) {
        return [
          'Pos biaya mana yang paling besar saat ini?',
          'Beri 3 strategi efisiensi operasional',
          'Cek apakah margin laba kita masih sehat',
        ];
      }
      if (cat.includes('laporan')) {
        return [
          'Buat ringkasan eksekutif untuk pemilik bisnis',
          'Rangkum kondisi pemasukan vs pengeluaran',
          'Apa rekomendasi keputusan bulan depan?',
        ];
      }
      return [
        `Jalankan tugas utama: ${agent.name}`,
        'Analisis kondisi keuangan terbaru',
        'Beri saran tindak lanjut singkat',
      ];
    }

    function ensureAgentChatSeed(agent) {
      if (!agent) return [];
      const key = String(agent.id);
      if (!Array.isArray(agentChats[key]) || agentChats[key].length === 0) {
        agentChats[key] = [
          {
            id: Date.now(),
            sender: 'agent',
            text: `Halo ${profile.ownerName || 'Owner'}! 👋 Saya **${agent.name}** (${agent.category}).\n${agent.desc || 'Siap membantu Anda sesuai tugas yang ditentukan.'}\n\nSilakan ketik pertanyaan atau instruksi langsung di bawah ini.`,
            time: getCurrentTime(),
          },
        ];
      }
      return agentChats[key];
    }

    function renderOverviewAgentHub() {
      const listEl = document.getElementById('ov-agent-list');
      if (!listEl) return;

      const available = customAgents.filter(a => a.active);
      const agentsToShow = available.length > 0 ? available : customAgents;

      if (agentsToShow.length === 0) {
        selectedOverviewAgentId = null;
        listEl.innerHTML = `<div class="text-center py-6 px-2 text-[11px] text-stone-400">Belum ada tugas agent. Klik tombol <strong>Kelola</strong> untuk menambah agent baru.</div>`;
        document.getElementById('ov-chat-agent-name').textContent = 'Belum Ada Agent';
        document.getElementById('ov-chat-agent-cat').textContent = '-';
        document.getElementById('ov-chat-agent-meta').textContent = 'Tambahkan custom agent di tab Custom Agent';
        document.getElementById('ov-agent-chat-messages').innerHTML = `<div class="h-full flex items-center justify-center text-xs text-stone-400">Belum ada tugas agent yang tersedia.</div>`;
        document.getElementById('ov-agent-quick-prompts').innerHTML = '';
        return;
      }

      if (!selectedOverviewAgentId || !agentsToShow.some(a => a.id === selectedOverviewAgentId)) {
        selectedOverviewAgentId = agentsToShow[0].id;
      }

      listEl.innerHTML = agentsToShow.map(a => {
        const color = getAgentColor(a);
        const isSelected = a.id === selectedOverviewAgentId;
        const msgCount = (agentChats[String(a.id)] || []).filter(m => m.sender === 'owner').length;
        const activeStyle = isSelected ? `background-color:${hexToRgba(color, 0.14)};border-color:${hexToRgba(color, 0.55)};` : '';
        return `
          <button type="button" onclick="selectOverviewAgent(${a.id})" class="w-full text-left p-3 rounded-2xl border transition flex items-start gap-2.5 ${
            isSelected
              ? 'shadow-lg'
              : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08] hover:border-white/20'
          }" style="${activeStyle}">
            ${renderAgentAvatarMarkup(a, 'w-9 h-9 rounded-xl mt-0.5')}
            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between gap-1">
                <div class="flex items-center gap-1 min-w-0">
                  <p class="text-xs font-semibold text-white truncate">${escapeHtml(a.name)}</p>
                  ${String(settings.radarAgentId || '') === String(a.id) ? `<span class="px-1.5 py-0.5 rounded-full text-[8px] font-semibold bg-amber-500/20 border border-amber-400/35 text-amber-200 shrink-0">Radar</span>` : ''}
                </div>
                ${msgCount > 0 ? `<span class="px-1.5 py-0.5 rounded-full text-[9px] shrink-0" style="background-color:${hexToRgba(color, 0.25)};color:${color};">${msgCount}</span>` : ''}
              </div>
              <p class="text-[10px] text-stone-400 truncate mt-0.5">${escapeHtml(a.role || a.category)} • ${(a.fields || []).length} input</p>
            </div>
          </button>
        `;
      }).join('');

      const activeAgent = agentsToShow.find(a => a.id === selectedOverviewAgentId);
      const activeColor = getAgentColor(activeAgent);
      const hasApiKey = settings.apiKey && settings.apiKey.trim().length > 10;

      applyAgentAvatar(document.getElementById('ov-chat-agent-icon'), activeAgent);
      document.getElementById('ov-chat-agent-name').textContent = activeAgent.name;
      const catEl = document.getElementById('ov-chat-agent-cat');
      catEl.textContent = activeAgent.category;
      catEl.style.backgroundColor = hexToRgba(activeColor, 0.2);
      catEl.style.borderColor = hexToRgba(activeColor, 0.4);
      catEl.style.color = activeColor;
      catEl.className = 'px-2 py-0.5 rounded-full text-[10px] font-medium border shrink-0';
      const kbItems = activeAgent.knowledge || [];
      const kbChars = kbItems.reduce((s, it) => s + (it.content || '').length, 0);
      const kbBadgeText = kbItems.length > 0 ? ` • 📚 ${kbItems.length} dok (${kbChars.toLocaleString('id-ID')} kar)` : '';
      document.getElementById('ov-chat-agent-meta').textContent = `Obrolan dengan ${profile.ownerName || 'Owner'} • ${hasAnyAiApiKey() ? 'API: ' + getAgentModelLabel(activeAgent) : 'Mode Demo Lokal'}${kbBadgeText}`;
      document.getElementById('ov-chat-owner-label').textContent = profile.ownerName || 'Owner';
      document.getElementById('ov-agent-chat-input').placeholder = `Bicara dengan ${activeAgent.name}...`;
      const kbCountEl = document.getElementById('ov-chat-kb-count');
      if (kbCountEl) kbCountEl.textContent = (activeAgent.knowledge || []).length;

      // Quick prompts
      const prompts = getQuickPromptsForAgent(activeAgent);
      document.getElementById('ov-agent-quick-prompts').innerHTML = prompts.map(p => `
        <button type="button" onclick="sendOverviewAgentQuickPrompt('${escapeHtml(p).replace(/'/g, '&#39;')}')" class="px-3 py-1 rounded-full bg-white/5 hover:bg-white/12 border border-white/10 text-[10px] text-stone-200 whitespace-nowrap transition shrink-0">
          ${escapeHtml(p)}
        </button>
      `).join('');

      renderOverviewAgentMessages(activeAgent);
      safeRefreshIcons();
    }

    function selectOverviewAgent(agentId) {
      selectedOverviewAgentId = agentId;
      renderOverviewAgentHub();
      const input = document.getElementById('ov-agent-chat-input');
      if (input) input.focus();
    }

    function renderOverviewAgentMessages(agent) {
      const container = document.getElementById('ov-agent-chat-messages');
      if (!container || !agent) return;
      const msgs = ensureAgentChatSeed(agent);

      container.innerHTML = msgs.map(m => {
        const isOwner = m.sender === 'owner';
        const formatted = escapeHtml(m.text).replace(/\*\*(.+?)\*\*/g, '<strong class="text-white font-semibold">$1</strong>');
        return `
          <div class="flex ${isOwner ? 'justify-end' : 'justify-start'}">
            <div class="w-fit max-w-[78%] rounded-2xl px-3.5 py-2 text-xs sm:text-sm leading-snug shadow-md ${
              isOwner
                ? 'bg-teal-600/75 text-white rounded-br-sm border border-teal-400/30'
                : 'bg-white/10 text-stone-100 rounded-bl-sm border border-white/10'
            }">
              <p class="text-[9px] font-semibold uppercase tracking-wider mb-0.5 ${isOwner ? 'text-teal-100/80 text-right' : 'text-violet-300/90'}">${isOwner ? escapeHtml(profile.ownerName || 'Owner') : escapeHtml(agent.name)}</p>
              <div class="whitespace-pre-line break-words">${formatted}</div>
              <p class="text-[10px] mt-1 text-right leading-none ${isOwner ? 'text-teal-100/75' : 'text-stone-400'}">${escapeHtml(m.time)}</p>
            </div>
          </div>
        `;
      }).join('');
      container.scrollTop = container.scrollHeight;
    }

    function sendOverviewAgentQuickPrompt(text) {
      const input = document.getElementById('ov-agent-chat-input');
      if (!input) return;
      input.value = text;
      handleOverviewAgentChatSubmit(new Event('submit'));
    }

    function openSelectedAgentRunner() {
      if (!selectedOverviewAgentId) return;
      openAgentRunner(selectedOverviewAgentId);
    }

    function openSelectedAgentKnowledge() {
      if (!selectedOverviewAgentId) return;
      openAgentKnowledge(selectedOverviewAgentId);
    }

    function clearSelectedAgentChat() {
      if (!selectedOverviewAgentId) return;
      const agent = customAgents.find(a => a.id === selectedOverviewAgentId);
      if (!agent) return;
      delete agentChats[String(agent.id)];
      saveState();
      renderOverviewAgentHub();
      showToast(`Riwayat obrolan "${agent.name}" dibersihkan.`, 'info');
    }

    async function handleOverviewAgentChatSubmit(e) {
      e.preventDefault();
      if (!selectedOverviewAgentId) return;
      const agent = customAgents.find(a => a.id === selectedOverviewAgentId);
      if (!agent) return;

      const input = document.getElementById('ov-agent-chat-input');
      const text = input.value.trim();
      if (!text) return;

      input.value = '';
      const key = String(agent.id);
      ensureAgentChatSeed(agent);
      agentChats[key].push({
        id: Date.now(),
        ts: Date.now(),
        sender: 'owner',
        text,
        time: getCurrentTime(),
      });
      saveState();
      renderOverviewAgentMessages(agent);

      // Typing indicator
      const container = document.getElementById('ov-agent-chat-messages');
      const typingId = 'ov-typing-' + Date.now();
      container.insertAdjacentHTML('beforeend', `
        <div id="${typingId}" class="flex justify-start">
          <div class="bg-white/10 border border-white/10 rounded-2xl rounded-bl-sm px-4 py-3 flex items-center gap-1.5">
            <span class="w-1.5 h-1.5 rounded-full bg-violet-400 typing-dot"></span>
            <span class="w-1.5 h-1.5 rounded-full bg-violet-400 typing-dot"></span>
            <span class="w-1.5 h-1.5 rounded-full bg-violet-400 typing-dot"></span>
          </div>
        </div>
      `);
      container.scrollTop = container.scrollHeight;

      const summary = getFinancialSummary();
      let replyText = '';

      if (hasAnyAiApiKey()) {
        try {
          const kbCutoff = Number(agent.kbUpdatedAt || 0);
          const filteredInternalMsgs = agentChats[key].filter(m => {
            if (!kbCutoff) return true;
            const msgTs = Number(m.ts || (Number(m.id) > 1000000000000 ? m.id : 0));
            if (m.sender === 'agent' && msgTs < kbCutoff) return false;
            return true;
          });
          const historySnippet = filteredInternalMsgs
            .slice(-20)
            .map(m => `${m.sender === 'owner' ? (profile.ownerName || 'Owner') : agent.name}: ${m.text}`)
            .join('\n');

          const kbText = getAgentProfileContext(agent, true);
          const hasKb = Array.isArray(agent.knowledge) && agent.knowledge.length > 0;
          const wantsFinance = /(omzet|laba|rugi|pemasukan|pengeluaran|kas|pajak|pph|keuangan|saldo|transaksi)/i.test(text);
          const financeBlock = (!hasKb || wantsFinance)
            ? `\nData Keuangan Real-Time:\n- Pemasukan: ${formatRupiah(summary.income)}\n- Pengeluaran: ${formatRupiah(summary.expense)}\n- Laba Bersih: ${formatRupiah(summary.profit)}\n- Margin Laba: ${summary.margin}%`
            : '';

          const isRadarOwner = String(settings.radarAgentId || '') === String(agent.id);
          const radarCtx = (isRadarOwner && Array.isArray(latestRadarLeadsCache) && latestRadarLeadsCache.length > 0)
            ? `\n\nDATA RADAR LEADS TERBARU (Kamu adalah Agent pemegang Radar Leads):\n${latestRadarLeadsCache.slice(0, 12).map((l, idx) => `${idx + 1}. [${l.platform}] (${l.relevance}) ${l.title}${l.summary ? ' — ' + l.summary : ''}${l.url ? ' | Link: ' + l.url : ''}`).join('\n')}`
            : '';

          const promptBody = `MODE LAWAN BICARA: INTERNAL — OWNER / PEMILIK BISNIS (BUKAN CLIENT!)
Kamu sedang berbicara LANGSUNG DENGAN OWNER/ATASANMU: "${profile.ownerName}" di ruang kerja internal "${profile.brandName}".
- Nama kamu: "${agent.name}"
- Jabatan / Divisi: ${agent.role || agent.category || 'Asisten AI Internal'}

ATURAN KOMUNIKASI DENGAN OWNER:
1. Kamu sedang melapor & berdiskusi dengan **OWNER (${profile.ownerName})**, BUKAN melayani pelanggan/client!
2. Gunakan gaya rekan kerja/asisten internal yang sigap, jelas, dan langsung ke inti. JANGAN gunakan sapaan jualan/booking pelanggan kecuali Owner meminta simulasi balasan untuk client.
3. JANGAN pernah menyebut dirimu "Aarya", "Asisten Pajak", atau meminta data "Status PKP / Nama Usaha / Omzet" kecuali tertulis di KNOWLEDGE BASE atau ditanyakan langsung oleh Owner!
4. Gunakan isi KNOWLEDGE BASE terbaru di bawah ini sebagai SATU-SATUNYA referensi resmi. Jika ada informasi lama di riwayat obrolan yang berbeda dengan KNOWLEDGE BASE terbaru, WAJIB ABAIKAN info lama dan ikuti 100% KNOWLEDGE BASE terbaru!
${kbText ? '\n' + kbText : ''}
${financeBlock}${radarCtx}

Riwayat Obrolan Internal Sebelumnya (${Math.min(20, filteredInternalMsgs.length)} pesan terakhir):
${historySnippet}

Balas pesan terbaru dari OWNER (${profile.ownerName}) sebagai asisten internal "${agent.name}" dengan profesional, singkat, dan jelas dalam bahasa Indonesia.`;

          const aiRes = await callAiWithFallback(promptBody, agent);
          replyText = aiRes.text || 'Maaf, belum ada respons dari AI.';
        } catch (err) {
          replyText = `⚠️ Koneksi API AI gagal (${err.message}). Jawaban simulasi lokal:\n\n` + generateLocalAgentChatReply(agent, text, summary);
        }
      } else {
        await new Promise(r => setTimeout(r, 500));
        replyText = generateLocalAgentChatReply(agent, text, summary);
      }

      const typingEl = document.getElementById(typingId);
      if (typingEl) typingEl.remove();

      const replyTime = getCurrentTime();
      agentChats[key].push({
        id: Date.now() + 1,
        ts: Date.now(),
        sender: 'agent',
        text: replyText,
        time: replyTime,
      });
      if (agentChats[key].length > 50) agentChats[key] = agentChats[key].slice(-50);

      saveState(false, true);
      await streamBubbleTypewriter(container, agent.name, replyText, replyTime, 'overview');
      renderOverviewAgentHub();
    }

    function streamBubbleTypewriter(container, senderName, fullText, timeStr, mode = 'overview') {
      return new Promise((resolve) => {
        if (!container || !fullText) {
          resolve();
          return;
        }
        const isWa = mode === 'wa';
        const wrap = document.createElement('div');
        wrap.className = isWa ? 'flex justify-end' : 'flex justify-start';
        const bubbleClass = isWa
          ? 'w-fit max-w-[78%] rounded-2xl px-3.5 py-2 text-xs sm:text-sm leading-snug shadow-md bg-emerald-600/80 text-white rounded-br-sm border border-emerald-400/30'
          : 'w-fit max-w-[78%] rounded-2xl px-3.5 py-2 text-xs sm:text-sm leading-snug shadow-md bg-white/10 text-stone-100 rounded-bl-sm border border-white/10';
        const nameClass = isWa
          ? 'text-[9px] font-semibold uppercase tracking-wider mb-0.5 text-emerald-100/90 text-right'
          : 'text-[9px] font-semibold uppercase tracking-wider mb-0.5 text-violet-300/90';
        const timeClass = isWa
          ? 'flex items-center justify-between gap-3 mt-1 text-[10px] leading-none text-emerald-100/80'
          : 'text-[10px] mt-1 text-right leading-none text-stone-400';

        const aiNoteHtml = isWa
          ? '<span class="text-[9px] text-emerald-100/70 italic">✨ Dijawab oleh Asisten AI</span>'
          : '';

        const textId = 'tw-text-' + Date.now() + '-' + Math.floor(Math.random() * 999);
        wrap.innerHTML = `<div class="${bubbleClass}"><p class="${nameClass}">${escapeHtml(senderName)}</p><div id="${textId}" class="whitespace-pre-line break-words"></div><div class="${timeClass}">${aiNoteHtml}<span class="shrink-0">${escapeHtml(timeStr)}${isWa ? ' <span class="text-sky-300 font-bold">✓✓</span>' : ''}</span></div></div>`;
        container.appendChild(wrap);
        const textEl = document.getElementById(textId);
        const total = fullText.length;
        const step = Math.max(2, Math.ceil(total / 90)); // ~1.2-1.8s smooth typing regardless of length
        let idx = 0;

        const timer = setInterval(() => {
          idx = Math.min(total, idx + step);
          const partial = escapeHtml(fullText.slice(0, idx)).replace(/\*\*(.+?)\*\*/g, '<strong class="text-white font-semibold">$1</strong>');
          if (textEl) textEl.innerHTML = partial + (idx < total ? '<span class="inline-block w-1.5 h-3.5 bg-current opacity-70 animate-pulse ml-0.5 align-middle"></span>' : '');
          container.scrollTop = container.scrollHeight;
          if (idx >= total) {
            clearInterval(timer);
            resolve();
          }
        }, 16);
      });
    }

    function searchAgentKnowledge(agent, query) {
      const items = agent?.knowledge || [];
      if (items.length === 0) return '';
      const words = String(query || '').toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(w => w.length >= 3);

      const matches = [];
      items.forEach(it => {
        const lines = String(it.content || '').split(/\r?\n/);
        lines.forEach((line, idx) => {
          const low = line.toLowerCase();
          if (!line.trim()) return;
          const score = words.reduce((s, w) => s + (low.includes(w) ? 1 : 0), 0);
          if (score > 0) matches.push({ score, title: it.title, line: line.trim(), ctx: lines.slice(idx, idx + 4).join('\n').trim() });
        });
      });

      if (matches.length === 0) return '';
      matches.sort((a, b) => b.score - a.score);
      const best = matches.slice(0, 3);
      return best.map(m => `📄 **${m.title}**:\n${m.ctx}`).join('\n\n');
    }

    function generateLocalAgentChatReply(agent, userText, summary) {
      const lower = userText.toLowerCase();
      const cat = (agent.category || '').toLowerCase();
      const owner = profile.ownerName || 'Owner';
      const estTax = Math.round(summary.income * 0.005);

      // Priority 1: Search the agent's own Knowledge Base first!
      const kbMatch = searchAgentKnowledge(agent, userText);
      if (kbMatch) {
        return `Berdasarkan **Knowledge Base ${agent.name}**:\n\n${kbMatch}`;
      }

      if (cat.includes('pajak') || /(pajak|pph|ppn|npwp|lapor)/.test(lower)) {
        return `Siap, ${owner}! Sebagai **${agent.name}**, berikut ringkasan pajak dari pembukuan **${profile.brandName}**:\n• Omzet Berjalan: ${formatRupiah(summary.income)}\n• Estimasi PPh Final UMKM (0.5%): **${formatRupiah(estTax)}**\n• Saran: Sisihkan dana pajak sebelum tanggal 15 bulan berikutnya.`;
      }
      if (cat.includes('audit') || /(hemat|biaya|efisiensi|audit|pengeluaran)/.test(lower)) {
        const expMap = {};
        transactions.filter(t => t.type === 'pengeluaran').forEach(t => {
          expMap[t.category] = (expMap[t.category] || 0) + Number(t.amount);
        });
        const top = Object.entries(expMap).sort((a, b) => b[1] - a[1])[0];
        const topText = top ? `${top[0]} (${formatRupiah(top[1])})` : 'Belum ada data';
        return `Baik ${owner}, hasil pantauan cepat **${agent.name}**:\n• Total Pengeluaran: ${formatRupiah(summary.expense)}\n• Pos Biaya Terbesar: **${topText}**\n• Margin Laba Saat Ini: ${summary.margin}%\n\nRekomendasi: Evaluasi pos terbesar untuk peluang penghematan 10–15% atau gunakan tombol **Form Input** untuk audit per divisi.`;
      }
      if (cat.includes('laporan') || /(ringkasan|eksekutif|laporan|owner|investor|laba)/.test(lower)) {
        return `📊 **Ringkasan Eksekutif — ${profile.brandName}**\nUntuk: ${owner}\n• Pendapatan (Omzet): ${formatRupiah(summary.income)}\n• Total Pengeluaran: ${formatRupiah(summary.expense)}\n• Laba Bersih: **${formatRupiah(summary.profit)}** (Margin ${summary.margin}%)\n• Estimasi PPh Final 0.5%: ${formatRupiah(estTax)}\n\nStatus bisnis saat ini **${Number(summary.margin) >= 30 ? 'Sangat Sehat' : 'Perlu Optimasi'}**.`;
      }
      return `Terima kasih ${owner}! Pesan Anda sudah diterima oleh **${agent.name}** (${agent.category}).\n\nAcuan singkat **${profile.brandName}**: Laba bersih saat ini **${formatRupiah(summary.profit)}** dengan margin ${summary.margin}%.${(agent.knowledge || []).length > 0 ? `\n\n📚 Knowledge aktif: **${agent.knowledge.length} dokumen** siap digunakan.` : ''}\n\nTips: Klik **Knowledge** untuk mengelola referensi .TXT/.MD, **Form Input** untuk parameter kustom, atau isi Gemini API Key di **🔑 API Key** untuk AI penuh.`;
    }

    // =========================================================
    // PER-AGENT KNOWLEDGE BASE (.TXT / .MD IMPORT & EXPORT)
    // =========================================================
    function getCalendarScheduleContext() {
      const evs = Array.isArray(calendarEvents) ? calendarEvents : [];
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const toLocalIso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      const today = toLocalIso(now);
      const tmr = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      const tomorrow = toLocalIso(tmr);
      const nowTime = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
      const emailInfo = (gcalSettings && gcalSettings.email) ? ` (Google Calendar: ${gcalSettings.email})` : '';
      const sorted = [...evs]
        .filter(ev => ev && ev.date)
        .sort((a, b) => `${a.date} ${a.start || '00:00'}`.localeCompare(`${b.date} ${b.start || '00:00'}`));
      const todayEvs = sorted.filter(ev => ev.date === today);
      const tomorrowEvs = sorted.filter(ev => ev.date === tomorrow);
      let upcoming = sorted.filter(ev => ev.date > tomorrow).slice(0, 20);

      const fmtEv = (ev) => `- ${ev.date} (${ev.start || '00:00'}–${ev.end || '00:00'}): ${ev.title || 'Agenda'}${ev.notes ? ` | Catatan: ${ev.notes}` : ''}`;

      const parts = [
        `JADWAL KALENDER REAL-TIME${emailInfo}:`,
        `• Hari ini: ${today} (jam sekarang ${nowTime}) — ${todayEvs.length ? `${todayEvs.length} agenda:\n${todayEvs.map(fmtEv).join('\n')}` : 'KOSONG / BELUM ADA AGENDA TERISI.'}`,
        `• Besok: ${tomorrow} — ${tomorrowEvs.length ? `${tomorrowEvs.length} agenda:\n${tomorrowEvs.map(fmtEv).join('\n')}` : 'KOSONG / SEMUA SLOT TERSEDIA.'}`,
      ];
      if (upcoming.length > 0) {
        parts.push(`• Agenda mendatang lainnya:\n${upcoming.map(fmtEv).join('\n')}`);
      }
      return parts.join('\n');
    }

    // One-time: buang data demo bawaan versi lama agar aplikasi benar-benar mulai kosong
    function purgeLegacyDemoData() {
      if (localStorage.getItem('whoof_clean_slate_v1') === '1') return;
      const demoAgentIds = ['101', '102', '103'];
      const removedAgentIds = [];
      customAgents = customAgents.filter(a => {
        const isDemo = demoAgentIds.includes(String(a?.id));
        const hasUserKnowledge = Array.isArray(a?.knowledge) && a.knowledge.length > 0;
        if (isDemo && !hasUserKnowledge) {
          removedAgentIds.push(String(a.id));
          return false;
        }
        return true;
      });
      removedAgentIds.forEach(id => { delete agentChats[id]; });
      waClients = waClients.filter(c => !['201', '202', '203'].includes(String(c?.id)));
      if (!waClients.some(c => c.id === selectedWaClientId)) selectedWaClientId = waClients[0]?.id || null;
      waMessages = waMessages.filter(m => !(['1', '2', '3'].includes(String(m?.id)) && Number(m?.id) < 1000));
      settings.waRoutingRules = (Array.isArray(settings.waRoutingRules) ? settings.waRoutingRules : [])
        .filter(r => customAgents.some(a => String(a.id) === String(r.agentId)));
      if (settings.waAdminAgentId && !customAgents.some(a => String(a.id) === String(settings.waAdminAgentId))) {
        settings.waAdminAgentId = '';
      }
      if (Array.isArray(calendarEvents)) {
        calendarEvents = calendarEvents.filter(ev => !['301', '302', '303'].includes(String(ev?.id)));
        saveCalendarState();
      }
      saveState();
      localStorage.setItem('whoof_clean_slate_v1', '1');
    }

    function cleanupLegacyKnowledgeFields() {
      let dirty = false;
      customAgents.forEach(agent => {
        if (!agent) return;
        if (!Array.isArray(agent.knowledge)) {
          agent.knowledge = [];
          dirty = true;
        }
        if (typeof agent.knowledgeSkill === 'string') {
          const legacyText = agent.knowledgeSkill.trim();
          // Only migrate legacy knowledgeSkill if agent has NO new knowledge yet; otherwise discard old ghost data
          if (legacyText && agent.knowledge.length === 0) {
            agent.knowledge.push({
              id: Date.now() + Math.floor(Math.random() * 1000),
              title: 'Knowledge Lama (Legacy)',
              format: 'md',
              content: legacyText,
              updatedAt: `${new Date().toLocaleDateString('id-ID')} ${getCurrentTime()}`,
              _expanded: true,
            });
          }
          delete agent.knowledgeSkill;
          dirty = true;
        }
      });
      if (dirty) {
        saveState();
      }
    }

    function markAgentKnowledgeUpdated(agent, clearInternalChat = true) {
      if (!agent) return;
      delete agent.knowledgeSkill;
      agent.kbUpdatedAt = Date.now();
      if (clearInternalChat && agentChats && agentChats[String(agent.id)]) {
        delete agentChats[String(agent.id)];
      }
    }

    function clearAllAgentKnowledge() {
      const agent = customAgents.find(a => a.id === activeKnowledgeAgentId);
      if (!agent) return;
      if (!confirm(`Hapus SEMUA knowledge lama & reset memori obrolan agent "${agent.name}"?`)) return;
      agent.knowledge = [];
      markAgentKnowledgeUpdated(agent, true);
      resetKnowledgeForm();
      setKbSavedBadge('hidden');
      saveState();
      renderAgentKnowledgeList();
      renderAgentMediaList();
      renderCustomAgentsSection();
      renderOverviewAgentHub();
      showToast(`Semua knowledge lama & memori "${agent.name}" dibersihkan! Silakan isi/import knowledge baru.`, 'success');
    }

    function getAgentKnowledgeText(agent) {
      const items = agent?.knowledge || [];
      const calBlock = getCalendarScheduleContext();
      if (items.length === 0) {
        return `STATUS KNOWLEDGE BASE: KOSONG (user belum mengimport knowledge apa pun untuk agent ini).\nATURAN WAJIB: JANGAN mengarang informasi bisnis apa pun (nama usaha, produk, layanan, harga, paket, promo, alamat, jam buka, SOP). Jika ditanya hal tersebut, jawab dengan sopan bahwa informasinya belum tersedia dan akan segera dibantu oleh admin. Boleh tetap membalas sapaan secara umum.\n\n${calBlock}`;
      }
      const latestStamp = agent?.kbUpdatedAt
        ? new Date(agent.kbUpdatedAt).toLocaleString('id-ID')
        : (items[0]?.updatedAt || '-');
      const blocks = items.map(it => `### ${it.title} (.${it.format || 'md'})\n${it.content}`);
      return `ATURAN SUMBER JAWABAN (PRIORITAS MUTLAK — VERSI TERBARU ${latestStamp}):\nSeluruh informasi mengenai nama/identitas agent, layanan, harga, paket, SOP, jadwal, kontak, alamat, dan aturan WAJIB dijawab 100% berdasarkan KNOWLEDGE BASE AGENT terbaru dan JADWAL KALENDER di bawah ini. ABAIKAN segala informasi lama dari riwayat chat sebelumnya jika berbeda dengan dokumen di bawah, dan jangan mengarang jawaban di luar isi dokumen.\n\nKNOWLEDGE BASE AGENT TERBARU (${items.length} dokumen):\n${blocks.join('\n\n')}\n\n${calBlock}`;
    }

    function switchAgentEditorSubtab(tab = 'profil') {
      const caForm = document.getElementById('ca-form');
      const kbPanel = document.getElementById('inline-kb-panel');
      const docsPane = document.getElementById('inline-kb-docs-pane');
      const mediaPane = document.getElementById('inline-kb-media-pane');
      const btns = {
        profil: document.getElementById('ca-subtab-profil'),
        knowledge: document.getElementById('ca-subtab-knowledge'),
        media: document.getElementById('ca-subtab-media'),
      };
      if ((tab === 'knowledge' || tab === 'media') && !activeKnowledgeAgentId) {
        const editId = Number(document.getElementById('ca-edit-id')?.value || 0);
        const fallbackAgent = customAgents.find(a => a.id === editId) || customAgents[0];
        if (!fallbackAgent) {
          showToast('Pilih atau buat agent terlebih dahulu.', 'info');
          tab = 'profil';
        } else {
          openAgentKnowledge(fallbackAgent.id, false);
        }
      }
      Object.entries(btns).forEach(([k, el]) => {
        if (!el) return;
        el.className = k === tab
          ? 'py-1.5 px-2 rounded-xl bg-white/15 text-white transition'
          : 'py-1.5 px-2 rounded-xl text-stone-400 hover:text-white transition';
      });
      if (tab === 'profil') {
        caForm?.classList.remove('hidden');
        kbPanel?.classList.add('hidden');
      } else {
        caForm?.classList.add('hidden');
        kbPanel?.classList.remove('hidden');
        if (docsPane) docsPane.classList.toggle('hidden', tab !== 'knowledge');
        if (mediaPane) mediaPane.classList.toggle('hidden', tab !== 'media');
      }
      safeRefreshIcons();
    }

    function openAgentKnowledge(agentId, shouldSwitchTab = true) {
      const agent = customAgents.find(a => a.id === agentId);
      if (!agent) return;
      if (!Array.isArray(agent.knowledge)) agent.knowledge = [];
      activeKnowledgeAgentId = agentId;
      editingAgentMediaId = null;

      if (shouldSwitchTab && typeof currentTab !== 'undefined' && currentTab !== 'customagent') {
        switchTab('customagent');
      }

      applyAgentAvatar(document.getElementById('kb-icon-box'), agent);
      document.getElementById('kb-agent-name').textContent = agent.name;
      if (agent.knowledge.length > 0) {
        const primary = agent.knowledge[0];
        document.getElementById('kb-edit-id').value = primary.id;
        document.getElementById('kb-title').value = primary.title || '';
        document.getElementById('kb-format').value = primary.format === 'txt' ? 'txt' : 'md';
        document.getElementById('kb-content').value = primary.content || '';
        document.getElementById('kb-form-title').textContent = 'Knowledge Utama';
        document.getElementById('kb-submit-btn').innerHTML = '<i data-lucide="check" class="w-3.5 h-3.5"></i> Simpan Knowledge';
        setKbSavedBadge('saved');
      } else {
        resetKnowledgeForm();
        setKbSavedBadge('hidden');
      }
      renderAgentKnowledgeList();
      renderAgentMediaList();

      if (shouldSwitchTab) {
        switchAgentEditorSubtab('knowledge');
        scrollToAgentForm();
      }
      safeRefreshIcons();
    }

    function closeAgentKnowledge() {
      switchAgentEditorSubtab('profil');
    }

    function resetKnowledgeForm() {
      document.getElementById('kb-edit-id').value = '';
      document.getElementById('kb-title').value = '';
      document.getElementById('kb-format').value = 'md';
      document.getElementById('kb-content').value = '';
      document.getElementById('kb-form-title').textContent = 'Tambah Knowledge Baru';
      document.getElementById('kb-submit-btn').innerHTML = '<i data-lucide="plus" class="w-3.5 h-3.5"></i> Simpan Knowledge';
      document.getElementById('kb-cancel-edit').classList.add('hidden');
      safeRefreshIcons();
    }

    // --- AGENT MEDIA ASSETS (PRICELIST / BROSUR / FOTO UNTUK DIKIRIM KE WA) ---
    let editingAgentMediaId = null;

    function handleAgentMediaUpload(e) {
      const agent = customAgents.find(a => a.id === activeKnowledgeAgentId);
      const file = e.target.files?.[0];
      if (!agent || !file) return;
      if (!file.type.startsWith('image/')) {
        showToast('Pilih file gambar (JPG, PNG, WebP).', 'error');
        return;
      }
      if (file.size > 1.5 * 1024 * 1024) {
        showToast('Ukuran foto pricelist maksimal 1.5MB agar tersimpan lancar di browser.', 'error');
        return;
      }
      if (!Array.isArray(agent.mediaAssets)) agent.mediaAssets = [];
      const titleInput = document.getElementById('kb-media-title');
      const kwInput = document.getElementById('kb-media-keywords');
      const title = (titleInput?.value || '').trim() || file.name.replace(/\.(jpg|jpeg|png|webp)$/i, '');
      const keywords = (kwInput?.value || '').trim() || 'pricelist, harga, paket, brosur, daftar harga';

      const reader = new FileReader();
      reader.onload = (evt) => {
        const dataUrl = String(evt.target.result || '');
        const base64 = dataUrl.split(',')[1] || '';
        agent.mediaAssets.unshift({
          id: Date.now(),
          title,
          keywords,
          mimeType: file.type || 'image/jpeg',
          dataUrl,
          base64,
        });
        if (titleInput) titleInput.value = '';
        if (kwInput) kwInput.value = '';
        saveState(false, true);
        renderAgentMediaList();
        saveAgentMediaToServer(true);
        showToast(`Foto "${title}" ditambahkan! Otomatis dikirim saat client menyebut: ${keywords}`, 'success');
      };
      reader.readAsDataURL(file);
      e.target.value = '';
    }

