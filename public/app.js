(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const icon = (name, cls = '') => `<svg class="ic ${cls}"><use href="#i-${name}"/></svg>`;
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  const DEFAULT_PREFS = { mode: 'work', runtime: 'local', workspace: '', permission: 'FullAccess', model: '', reasoning: '', project: 'none', enterprise: false, theme: 'system' };
  const LS_PREFS = 'dwg.prefs';
  const LS_RUNS = 'dwg.runs';
  const LS_META = 'dwg.sessionMeta';

  const state = {
    info: null,
    sessions: [],
    archived: null,
    models: [],
    projects: [],
    currentId: null,
    messages: [],
    live: null,
    sending: false,
    attachments: [],
    prefs: loadPrefs(),
    pollTimer: null,
    pollToken: 0,
    elapsedTimer: null,
    popAnchor: null,
    loginPoll: null,
    loginQrSig: '',
    modalOnClose: null,
    loadingSession: false,
  };

  function loadPrefs() {
    try {
      return { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem(LS_PREFS) || '{}')) };
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }
  function savePrefs() {
    try { localStorage.setItem(LS_PREFS, JSON.stringify(state.prefs)); } catch {}
  }
  const darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function normalizeTheme(value) {
    return value === 'light' || value === 'dark' ? value : 'system';
  }
  function resolvedTheme(value) {
    const pref = normalizeTheme(value);
    if (pref !== 'system') return pref;
    return darkQuery && darkQuery.matches ? 'dark' : 'light';
  }
  function applyTheme() {
    const pref = normalizeTheme(state.prefs.theme);
    const resolved = resolvedTheme(pref);
    const root = document.documentElement;
    root.dataset.theme = pref;
    root.dataset.resolvedTheme = resolved;
    root.style.colorScheme = resolved;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolved === 'dark' ? '#121419' : '#ffffff');
  }
  function loadRuns() {
    try { return JSON.parse(localStorage.getItem(LS_RUNS) || '{}'); } catch { return {}; }
  }
  function saveRuns(runs) {
    try { localStorage.setItem(LS_RUNS, JSON.stringify(runs)); } catch {}
  }
  function saveRun(cid, info) {
    const runs = loadRuns();
    runs[cid] = info;
    saveRuns(runs);
  }
  function clearRun(cid) {
    const runs = loadRuns();
    if (runs[cid]) { delete runs[cid]; saveRuns(runs); }
  }
  function loadMeta() {
    try { return JSON.parse(localStorage.getItem(LS_META) || '{}'); } catch { return {}; }
  }
  function saveSessionMeta(cid, meta) {
    const all = loadMeta();
    all[cid] = { ...(all[cid] || {}), ...meta };
    try { localStorage.setItem(LS_META, JSON.stringify(all)); } catch {}
  }
  function sessionMeta(cid) {
    return loadMeta()[cid] || {};
  }

  function toMs(value) {
    const n = Number(value);
    if (!n) return 0;
    return n < 1e12 ? n * 1000 : n;
  }
  function fmtTime(value) {
    const ms = toMs(value);
    if (!ms) return '';
    const now = new Date();
    const date = new Date(ms);
    const diff = (now.getTime() - ms) / 1000;
    if (diff >= 0 && diff < 60) return '刚刚';
    if (diff >= 0 && diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
    const sameDay = now.toDateString() === date.toDateString();
    if (sameDay) return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (yesterday.toDateString() === date.toDateString()) return '昨天';
    if (now.getFullYear() === date.getFullYear()) return `${date.getMonth() + 1}月${date.getDate()}日`;
    return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
  }
  function fmtSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
  }
  function fmtDateTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const now = new Date();
    const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    if (date.toDateString() === now.toDateString()) return `今天 ${time}`;
    return `${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
  }
  function basename(p) {
    if (!p) return '';
    const parts = String(p).replace(/\/+$/, '').split('/');
    return parts[parts.length - 1] || '/';
  }
  function shortModel(name) {
    if (!name) return '选择模型';
    return String(name).slice(0, 20);
  }

  async function api(path, options = {}) {
    const init = { method: options.method || 'GET', headers: {} };
    if (options.body !== undefined) {
      if (options.body instanceof Blob || options.body instanceof ArrayBuffer) init.body = options.body;
      else {
        init.headers['content-type'] = 'application/json';
        init.body = JSON.stringify(options.body);
      }
    }
    let res;
    try {
      res = await fetch(path, init);
    } catch (error) {
      throw new Error('无法连接到本地服务，请确认启动脚本仍在运行');
    }
    let data = null;
    try { data = await res.json(); } catch {}
    if (!res.ok || (data && data.ok === false)) {
      const message = (data && (data.message || data.error)) || `请求失败（HTTP ${res.status}）`;
      const error = new Error(message);
      error.data = data;
      error.status = res.status;
      throw error;
    }
    return data;
  }

  function toast(message, kind = '') {
    const wrap = $('#toast-wrap');
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateY(-6px)'; el.style.transition = 'all .2s'; }, 2600);
    setTimeout(() => el.remove(), 2900);
  }

  function renderMarkdown(text) {
    const source = String(text == null ? '' : text);
    if (!window.marked || !window.DOMPurify) return `<p>${esc(source)}</p>`;
    try {
      const raw = window.marked.parse(source, { gfm: true, breaks: true });
      return window.DOMPurify.sanitize(raw);
    } catch {
      return `<p>${esc(source)}</p>`;
    }
  }

  function enhanceMarkdown(root) {
    $$('pre', root).forEach(pre => {
      if (pre.dataset.enh) return;
      pre.dataset.enh = '1';
      const code = pre.querySelector('code');
      const langMatch = code ? /language-([\w+#-]+)/.exec(code.className || '') : null;
      const head = document.createElement('div');
      head.className = 'code-head';
      head.innerHTML = `<span>${esc(langMatch ? langMatch[1] : 'code')}</span><button class="code-copy">${icon('copy', 'ic-sm')}复制</button>`;
      pre.prepend(head);
      const btn = head.querySelector('.code-copy');
      btn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(code ? code.textContent : '');
          btn.innerHTML = `${icon('check', 'ic-sm')}已复制`;
          setTimeout(() => { btn.innerHTML = `${icon('copy', 'ic-sm')}复制`; }, 1400);
        } catch {
          toast('复制失败', 'error');
        }
      });
    });
    $$('a', root).forEach(a => {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    });
  }

  function isNearBottom() {
    const el = $('#chat-scroll');
    return el.scrollHeight - el.scrollTop - el.clientHeight < 160;
  }
  function scrollToBottom(force = false) {
    const el = $('#chat-scroll');
    if (force || isNearBottom()) el.scrollTop = el.scrollHeight;
  }

  function updateConn() {
    const pill = $('#conn-pill');
    const info = state.info;
    if (!info) {
      pill.className = 'conn-pill offline';
      $('#conn-text').textContent = '未连接';
      return;
    }
    const logged = info.status && info.status.loggedIn;
    pill.className = `conn-pill ${logged ? 'online' : 'offline'}`;
    $('#conn-text').textContent = logged ? `已连接 · CLI ${info.cliVersion || ''}`.trim() : '未登录';
    const account = info.status && info.status.accountId ? String(info.status.accountId) : '';
    $('#acc-name').textContent = logged ? '豆包账号' : '未登录';
    $('#acc-sub').textContent = logged ? (info.status.accountLabel || (account ? `ID ····${account.slice(-4)}` : '已登录')) : '点击登录豆包账号';
  }

  function sessionRuntimeInfo(session) {
    return { runtime: 'local', mode: 'work' };
  }

  function renderSidebar() {
    const list = $('#session-list');
    const query = ($('#session-search').value || '').trim().toLowerCase();
    const sessions = state.sessions.filter(s => !query || String(s.title || '新会话').toLowerCase().includes(query));
    $('#session-count').textContent = state.sessions.length ? String(state.sessions.length) : '';
    if (!sessions.length) {
      list.innerHTML = `<div class="empty-sessions">${query ? '没有找到匹配的会话' : '还没有会话，点击“新建任务”开始吧'}</div>`;
      return;
    }
    list.innerHTML = sessions.map(session => {
      const title = session.title || '新会话';
      const { runtime, mode } = sessionRuntimeInfo(session);
      const active = session.id === state.currentId ? 'active' : '';
      const dotClass = runtime;
      const runtimeLabel = '本地电脑';
      return `<div class="session-item ${active}" data-id="${session.id}">
        <div class="session-main">
          <div class="session-title-row">${session.pinned ? icon('pin', 'session-pin') : ''}<span class="session-title">${esc(title)}</span></div>
          <div class="session-meta"><span class="session-dot ${dotClass}"></span><span>${runtimeLabel}</span><span class="session-time">${fmtTime(session.updatedAt)}</span></div>
        </div>
        <button class="session-more" data-more="${session.id}" title="更多操作">${icon('more', 'ic-sm')}</button>
      </div>`;
    }).join('');
  }

  async function loadSessions() {
    try {
      const res = await api('/api/sessions');
      state.sessions = res.sessions || [];
      renderSidebar();
    } catch (error) {
      renderSidebar();
    }
  }

  async function toggleArchived() {
    const wrap = $('#archived-wrap');
    const box = $('#archived-list');
    const btn = $('#toggle-archived');
    if (!box.classList.contains('hidden')) {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    box.innerHTML = `<div class="empty-sessions">加载中…</div>`;
    try {
      const res = await api('/api/sessions?archived=1&limit=50');
      const sessions = res.sessions || [];
      box.innerHTML = sessions.length ? sessions.map(s => `<div class="session-item" data-id="${s.id}"><div class="session-main"><div class="session-title-row"><span class="session-title">${esc(s.title || '新会话')}</span></div><div class="session-meta"><span>${fmtTime(s.updatedAt)}</span></div></div></div>`).join('') : `<div class="empty-sessions">没有已归档的会话</div>`;
    } catch (error) {
      box.innerHTML = `<div class="empty-sessions">加载失败</div>`;
    }
  }

  function renderTopbar() {
    const session = state.sessions.find(s => s.id === state.currentId);
    const meta = state.currentId ? sessionRuntimeInfo(session || { id: state.currentId }) : { runtime: state.prefs.runtime, mode: state.prefs.mode };
    $('#chat-title').textContent = session ? (session.title || '新会话') : '新任务';
    $('#chat-badges').innerHTML = `<span class="badge badge-local">${icon('laptop')}本地电脑</span>`;
  }

  function renderWelcomeState() {
    const showWelcome = !state.messages.length && !state.live && !state.loadingSession;
    $('#welcome').classList.toggle('hidden', !showWelcome);
    $('#messages').classList.toggle('hidden', showWelcome);
  }

  function deepFindArtifact(artifact, index) {
    let content = artifact.content;
    if (typeof content === 'string') {
      try { content = JSON.parse(content); } catch {}
    }
    const strings = [];
    const walk = value => {
      if (typeof value === 'string') strings.push(value);
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk(content);
    let url = '';
    let localPath = '';
    const extRe = /\.(pptx|docx|xlsx|pdf|md|txt|png|jpe?g|gif|webp|csv|zip|tar|gz|mp4|mp3|html?|py|js|ts|json|svg|pptx?|docx?)$/i;
    let name = '';
    for (const key of ['name', 'title', 'file_name', 'filename', 'fileName', 'display_name']) {
      if (content && typeof content === 'object' && typeof content[key] === 'string' && content[key].trim()) { name = content[key].trim(); break; }
    }
    for (const value of strings) {
      if (!url && /^https?:\/\//i.test(value)) url = value;
      if (!localPath && value.startsWith('/') && !value.includes('\n') && value.length < 400) localPath = value;
      if (!name && extRe.test(value) && value.length < 180 && !value.includes('\n')) name = basename(value);
    }
    const labels = { artifact_block: '生成文件', file_block: '文件', local_file_block: '本地文件', creation_block: '作品', artifact_code_file_block: '代码文件', image_block: '图片' };
    return { name: name || `产物 ${index + 1}`, url, localPath, label: labels[artifact.type] || '产物', content };
  }

  function artifactsHtml(list) {
    if (!list || !list.length) return '';
    const cards = list.map((artifact, index) => {
      const info = deepFindArtifact(artifact, index);
      const actions = [];
      if (info.localPath) {
        const href = `/api/local-file?path=${encodeURIComponent(info.localPath)}`;
        actions.push(`<a href="${href}" target="_blank" title="打开">${icon('globe')}</a>`);
        actions.push(`<a href="${href}&download=1" title="下载">${icon('download')}</a>`);
      }
      if (info.url) actions.push(`<a href="${esc(info.url)}" target="_blank" rel="noopener noreferrer" title="打开链接">${icon('globe')}</a>`);
      if (!info.url && !info.localPath) actions.push(`<button class="artifact-toggle" title="查看详情">${icon('more')}</button>`);
      const metaText = `${info.label}${info.localPath ? ' · ' + esc(info.localPath) : info.url ? ' · 在线文件' : ''}`;
      return `<div class="artifact-item">
        <div class="artifact-card">
          <span class="artifact-icon">${icon('file')}</span>
          <div class="artifact-info"><div class="artifact-name">${esc(info.name)}</div><div class="artifact-meta">${metaText}</div></div>
          <div class="artifact-actions">${actions.join('')}</div>
        </div>
        <pre class="artifact-json hidden">${esc(JSON.stringify(info.content, null, 2))}</pre>
      </div>`;
    }).join('');
    return `<div class="artifacts">${cards}</div>`;
  }

  function bindArtifactToggles(root) {
    $$('.artifact-toggle', root).forEach(btn => {
      btn.addEventListener('click', () => {
        const pre = btn.closest('.artifact-item').querySelector('.artifact-json');
        pre.classList.toggle('hidden');
      });
    });
  }

  function appendMessage(message) {
    const list = $('#messages');
    if (message.role === 'user') {
      const row = document.createElement('div');
      row.className = 'msg-row user';
      row.innerHTML = `<div class="msg-body"><div class="user-bubble">${esc(message.text)}</div><div class="msg-actions" style="justify-content:flex-end"><button class="act-btn copy-msg">${icon('copy')}复制</button></div></div>`;
      const btn = row.querySelector('.copy-msg');
      btn.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(message.text || ''); toast('已复制', 'ok'); } catch { toast('复制失败', 'error'); }
      });
      list.appendChild(row);
      return;
    }
    const row = document.createElement('div');
    row.className = 'msg-row assistant';
    if (message.error) {
      row.innerHTML = `<div class="msg-avatar">${icon('sparkle')}</div><div class="msg-body" style="flex:1"><div class="msg-name">豆包</div><div class="error-card">${esc(message.text)}</div></div>`;
      list.appendChild(row);
      return;
    }
    row.innerHTML = `<div class="msg-avatar">${icon('sparkle')}</div>
      <div class="msg-body" style="flex:1">
        <div class="msg-name">豆包</div>
        <div class="msg-text"><div class="md">${renderMarkdown(message.text)}</div></div>
        ${artifactsHtml(message.artifacts)}
        <div class="msg-actions"><button class="act-btn copy-msg">${icon('copy')}复制</button></div>
      </div>`;
    enhanceMarkdown(row);
    bindArtifactToggles(row);
    const btn = row.querySelector('.copy-msg');
    btn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(message.text || ''); toast('已复制', 'ok'); } catch { toast('复制失败', 'error'); }
    });
    list.appendChild(row);
  }

  function pendingText(pending) {
    if (!Array.isArray(pending) || !pending.length) return '';
    const parts = [];
    for (const item of pending) {
      if (item.kind === 'input') {
        const questions = Array.isArray(item.questions) ? item.questions : [];
        const texts = questions.map(q => {
          if (typeof q === 'string') return q;
          if (!q || typeof q !== 'object') return '';
          return q.question || q.text || q.title || q.content || q.name || (q.options ? '请选择选项' : '');
        }).filter(Boolean);
        parts.push(texts.length ? texts.join('\n') : '豆包需要你补充信息');
      } else if (item.kind === 'approval') {
        const items = Array.isArray(item.items) ? item.items : [];
        const labels = items.map(i => (i && (i.text || i.title || i.name)) || '').filter(Boolean);
        parts.push(labels.length ? labels.join(' / ') : '有一项操作需要你确认');
      }
    }
    return parts.join('\n');
  }

  function statusLabel(live) {
    if (live.stopping) return '正在停止…';
    const map = { submitting: '正在提交任务…', running: '正在执行任务', waiting_input: '等待你的处理', unknown: '正在同步状态…', completed: '已完成', failed: '执行失败', cancelled: '已取消' };
    return map[live.status] || '正在执行任务';
  }

  function renderLive() {
    const list = $('#messages');
    let node = $('#live-msg');
    if (!state.live) {
      if (node) node.remove();
      return;
    }
    if (!node) {
      node = document.createElement('div');
      node.className = 'msg-row assistant msg-live';
      node.id = 'live-msg';
      list.appendChild(node);
    }
    const live = state.live;
    const elapsed = Math.max(0, Math.round((Date.now() - live.startedAt) / 1000));
    const tasks = live.tasks || {};
    const pills = [];
    if (tasks.total) {
      if (tasks.running) pills.push(`<span class="task-pill run">执行中 ${tasks.running}</span>`);
      if (tasks.completed) pills.push(`<span class="task-pill done">已完成 ${tasks.completed}</span>`);
      if (tasks.failed) pills.push(`<span class="task-pill fail">失败 ${tasks.failed}</span>`);
      if (!tasks.running && !tasks.completed && !tasks.failed) pills.push(`<span class="task-pill">子任务 ${tasks.total}</span>`);
    }
    const progress = (live.progress || '').trim();
    const stream = (live.streamText || '').trim();
    const progressHtml = progress ? `<div class="live-notes md">${renderMarkdown(progress)}</div>` : '';
    const streamHtml = stream ? `<div class="live-stream md">${renderMarkdown(stream)}</div>` : '';
    const pending = pendingText(live.pending);
    const dots = live.status === 'running' || live.status === 'submitting' || live.status === 'unknown' ? `<span class="thinking-dots"><i></i><i></i><i></i></span>` : '';
    node.innerHTML = `<div class="msg-avatar">${icon('sparkle')}</div>
      <div class="msg-body" style="flex:1">
        <div class="msg-name">豆包 <span class="live-time">已用时 ${elapsed} 秒</span></div>
        <div class="live-card">
          <div class="live-head"><span class="live-spinner"></span><span class="live-state">${statusLabel(live)}</span>${dots}<div class="live-meta">${pills.join('')}</div></div>
          <div class="live-progress">${progressHtml}${streamHtml}</div>
          ${pending ? `<div class="pending-box"><b>等待你的处理</b>${esc(pending)}<br>请在豆包 App 或客户端中处理，完成后会自动继续。</div>` : ''}
        </div>
      </div>`;
    enhanceMarkdown(node);
  }

  function renderMessages() {
    const list = $('#messages');
    list.innerHTML = '';
    for (const message of state.messages) appendMessage(message);
    if (state.loadingSession) {
      list.innerHTML = `<div class="msg-row assistant"><div class="msg-avatar">${icon('sparkle')}</div><div class="msg-body"><div class="msg-name">豆包</div><div class="live-card"><div class="live-head"><span class="live-spinner"></span><span class="live-state">正在加载会话…</span></div></div></div></div>`;
    }
    if (state.live) renderLive();
    renderWelcomeState();
  }

  function renderAttachRow() {
    const row = $('#attach-row');
    if (!state.attachments.length) {
      row.classList.add('hidden');
      row.innerHTML = '';
      return;
    }
    row.classList.remove('hidden');
    row.innerHTML = state.attachments.map((file, index) => `<span class="attach-chip">${icon('file', 'ic-sm')}<span class="name">${esc(file.name)}</span><span class="size">${fmtSize(file.size)}</span><button class="attach-remove" data-att="${index}" title="移除">${icon('close')}</button></span>`).join('');
    $$('.attach-remove', row).forEach(btn => btn.addEventListener('click', () => {
      state.attachments.splice(Number(btn.dataset.att), 1);
      renderAttachRow();
      updateSendButton();
    }));
  }

  function updateSendButton() {
    const btn = $('#btn-send');
    const text = ($('#input').value || '').trim();
    if (state.live || state.sending) {
      btn.className = 'send-btn stop';
      btn.disabled = false;
      btn.title = '停止任务';
      btn.innerHTML = icon('stop');
    } else {
      btn.className = 'send-btn';
      btn.disabled = !text;
      btn.title = '发送';
      btn.innerHTML = icon('arrow-up');
    }
    $('#send-hint').textContent = state.live ? '任务执行中，可点击右侧按钮停止' : 'Enter 发送 · Shift+Enter 换行';
    $('#send-hint').classList.toggle('hidden', !state.live);
  }

  function currentModelName() {
    const model = state.models.find(m => m.name === state.prefs.model || m.id === state.prefs.model);
    return model ? model.name : state.prefs.model;
  }

  function updateComposer() {
    const prefs = state.prefs;
    $('#pill-mode').classList.add('hidden');
    const runtimePill = $('#pill-runtime');
    runtimePill.className = 'pill pill-local';
    runtimePill.innerHTML = `${icon('laptop')}<span class="pill-label">本地电脑</span>`;
    const wsPill = $('#pill-workspace');
    wsPill.classList.remove('hidden');
    wsPill.innerHTML = `${icon('folder')}<span class="name">${esc(prefs.workspace ? basename(prefs.workspace) : '选择目录')}</span>`;
    const permPill = $('#pill-permission');
    permPill.classList.remove('hidden');
    const permNames = { AskOnRisk: '按需确认', AlwaysAsk: '始终询问', FullAccess: '全部允许' };
    permPill.className = `pill ${prefs.permission === 'FullAccess' ? 'pill-warn' : ''}`;
    permPill.innerHTML = `${icon('shield')}<span class="pill-label">${permNames[prefs.permission] || '全部允许'}</span>${icon('chevron-down', 'pill-caret')}`;
    $('#pill-model').innerHTML = `${icon('sparkle')}<span class="pill-label">${esc(shortModel(currentModelName()))}</span>${icon('chevron-down', 'pill-caret')}`;
    $('#pill-project').classList.add('hidden');
    $('#btn-attach').classList.add('hidden');
    $('#btn-usage').classList.add('hidden');
    updateSendButton();
    renderTopbar();
  }

  function autoGrow() {
    const input = $('#input');
    input.style.height = 'auto';
    input.style.height = `${Math.min(200, Math.max(28, input.scrollHeight))}px`;
  }

  function closePopover() {
    const pop = $('#popover');
    if (pop.classList.contains('hidden')) return;
    pop.classList.add('hidden');
    pop.innerHTML = '';
    if (state.popAnchor) {
      state.popAnchor.classList.remove('active');
      state.popAnchor = null;
    }
  }

  function showPopover(anchor, html, onMount) {
    closePopover();
    const pop = $('#popover');
    pop.innerHTML = html;
    pop.classList.remove('hidden');
    pop.scrollTop = 0;
    const rect = anchor.getBoundingClientRect();
    const pw = pop.offsetWidth;
    const ph = pop.offsetHeight;
    let left = Math.min(Math.max(8, rect.left), window.innerWidth - pw - 8);
    let top = rect.top - ph - 8;
    if (top < 8) top = Math.min(window.innerHeight - ph - 8, rect.bottom + 8);
    pop.style.left = `${left}px`;
    pop.style.top = `${Math.max(8, top)}px`;
    state.popAnchor = anchor;
    anchor.classList.add('active');
    onMount && onMount(pop);
  }

  function openModePopover(anchor) {
    const items = [
      { value: 'work', icon: 'sparkle', title: '工作任务', sub: '本地或云端执行，可交付文件' },
      { value: 'chat', icon: 'globe', title: '普通对话', sub: '快速问答，不执行任务' },
      { value: 'goal', icon: 'chart', title: '目标模式', sub: '设定可衡量的目标并持续推进' },
    ];
    const html = `<div class="pop-section">任务模式</div>` + items.map(item => `<button class="pop-item ${state.prefs.mode === item.value ? 'selected' : ''}" data-value="${item.value}">${icon(item.icon)}<span class="pop-main"><span>${item.title}</span><div class="pop-sub">${item.sub}</div></span>${state.prefs.mode === item.value ? icon('check', 'check') : ''}</button>`).join('') + `<div class="pop-note">模式在新建会话时生效；已有会话继续沿用原来的模式。</div>`;
    showPopover(anchor, html, pop => {
      $$('.pop-item', pop).forEach(btn => btn.addEventListener('click', () => {
        state.prefs.mode = btn.dataset.value;
        savePrefs();
        closePopover();
        updateComposer();
        if (!state.currentId) newSession();
      }));
    });
  }

  function openRuntimePopover(anchor) {
    const items = [
      { value: 'cloud', icon: 'cloud', title: '云电脑', sub: '云端隔离环境，关机也能继续跑任务' },
      { value: 'local', icon: 'laptop', title: '本地电脑', sub: '直接读写本机文件，运行本机命令与工具' },
    ];
    const html = `<div class="pop-section">运行环境</div>` + items.map(item => `<button class="pop-item ${state.prefs.runtime === item.value ? 'selected' : ''}" data-value="${item.value}">${icon(item.icon)}<span class="pop-main"><span>${item.title}</span><div class="pop-sub">${item.sub}</div></span>${state.prefs.runtime === item.value ? icon('check', 'check') : ''}</button>`).join('');
    showPopover(anchor, html, pop => {
      $$('.pop-item', pop).forEach(btn => btn.addEventListener('click', () => {
        state.prefs.runtime = btn.dataset.value;
        if (state.prefs.runtime === 'local' && !state.prefs.workspace && state.info) state.prefs.workspace = state.info.defaultWorkspace;
        savePrefs();
        closePopover();
        updateComposer();
      }));
    });
  }

  function openPermissionPopover(anchor) {
    const items = [
      { value: 'AskOnRisk', icon: 'shield', title: '按需确认', sub: '仅在删除文件、修改权限等风险操作前确认' },
      { value: 'AlwaysAsk', icon: 'shield', title: '始终询问', sub: '读取目录外文件或联网前都要确认' },
      { value: 'FullAccess', icon: 'sparkle', title: '全部允许', sub: '自主执行本机读写与命令，不再逐项询问（提交前确认）' },
    ];
    const html = `<div class="pop-section">本地权限</div>` + items.map(item => `<button class="pop-item ${state.prefs.permission === item.value ? 'selected' : ''}" data-value="${item.value}">${icon(item.icon)}<span class="pop-main"><span>${item.title}</span><div class="pop-sub">${item.sub}</div></span>${state.prefs.permission === item.value ? icon('check', 'check') : ''}</button>`).join('') + `<div class="pop-note">CLI 在无终端交互时无法弹出逐项审批，“按需确认/始终询问”遇到风险操作会自动拒绝；需要连续执行复杂任务时请选“全部允许”。</div>`;
    showPopover(anchor, html, pop => {
      $$('.pop-item', pop).forEach(btn => btn.addEventListener('click', () => {
        state.prefs.permission = btn.dataset.value;
        savePrefs();
        closePopover();
        updateComposer();
      }));
    });
  }

  function openModelPopover(anchor) {
    const prefs = state.prefs;
    const models = state.models;
    const body = models.length ? models.map(model => {
      const selected = prefs.model === model.id || prefs.model === model.name;
      const sub = [model.id, model.is_default ? '默认' : ''].filter(Boolean).join(' · ');
      return `<button class="pop-item ${selected ? 'selected' : ''}" data-model="${esc(model.id)}">${icon('sparkle')}<span class="pop-main"><span>${esc(model.name)}</span>${sub ? `<div class="pop-sub">${esc(sub)}</div>` : ''}</span>${selected ? icon('check', 'check') : ''}</button>`;
    }).join('') : `<div class="empty-sessions">暂无可用模型，请确认已登录</div>`;
    const current = models.find(m => m.id === prefs.model || m.name === prefs.model);
    const efforts = (current && current.efforts) || [];
    const labelMap = { none: '关闭', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高' };
    const levels = [['', '默认'], ...efforts.map(e => [e, labelMap[e] || e])];
    const reasoning = efforts.length ? `<div class="pop-divider"></div><div class="pop-section">推理强度</div><div class="pop-seg">${levels.map(([value, label]) => `<button class="${prefs.reasoning === value ? 'on' : ''}" data-reasoning="${value}">${label}</button>`).join('')}</div>` : '';
    showPopover(anchor, `<div class="pop-section">模型</div>${body}${reasoning}`, pop => {
      $$('[data-model]', pop).forEach(btn => btn.addEventListener('click', () => {
        state.prefs.model = btn.dataset.model;
        const model = state.models.find(m => m.id === state.prefs.model);
        if (model && state.prefs.reasoning && !model.efforts.includes(state.prefs.reasoning)) state.prefs.reasoning = '';
        savePrefs();
        closePopover();
        updateComposer();
      }));
      $$('[data-reasoning]', pop).forEach(btn => btn.addEventListener('click', () => {
        state.prefs.reasoning = btn.dataset.reasoning;
        savePrefs();
        closePopover();
        updateComposer();
      }));
    });
  }

  function openProjectPopover(anchor) {
    const prefs = state.prefs;
    const rows = [`<button class="pop-item ${!prefs.project || prefs.project === 'none' ? 'selected' : ''}" data-project="none">${icon('layers')}<span class="pop-main"><span>不使用项目</span></span>${!prefs.project || prefs.project === 'none' ? icon('check', 'check') : ''}</button>`].concat(state.projects.map(p => {
      const folder = p.folders && p.folders[0] ? p.folders[0].path : '';
      const selected = prefs.project === p.id || prefs.project === p.name;
      return `<button class="pop-item ${selected ? 'selected' : ''}" data-project="${esc(p.id)}" data-project-name="${esc(p.name)}">${icon('folder')}<span class="pop-main"><span>${esc(p.name)}</span>${folder ? `<div class="pop-sub">${esc(folder)}</div>` : ''}</span>${selected ? icon('check', 'check') : ''}</button>`;
    }));
    const html = `<div class="pop-section">项目</div>${rows.join('')}<div class="pop-divider"></div><div class="pop-input-row"><input id="new-project-name" placeholder="新建项目名称"><button id="new-project-btn">创建</button></div><div class="pop-note">项目内的资料会自动作为后续任务上下文。</div>`;
    showPopover(anchor, html, pop => {
      $$('[data-project]', pop).forEach(btn => btn.addEventListener('click', () => {
        state.prefs.project = btn.dataset.project;
        savePrefs();
        closePopover();
        updateComposer();
      }));
      const create = async () => {
        const input = $('#new-project-name', pop);
        const name = (input.value || '').trim();
        if (!name) return;
        try {
          const body = { name };
          if (state.prefs.runtime === 'local' && state.prefs.workspace) body.workspace = state.prefs.workspace;
          const res = await api('/api/projects', { method: 'POST', body });
          const project = res.project;
          state.projects.push({ id: project.id, name: project.name, folders: project.folders || [] });
          state.prefs.project = project.id;
          savePrefs();
          closePopover();
          updateComposer();
          toast('项目已创建', 'ok');
        } catch (error) {
          toast(error.message, 'error');
        }
      };
      $('#new-project-btn', pop).addEventListener('click', create);
      $('#new-project-name', pop).addEventListener('keydown', event => { if (event.key === 'Enter') create(); });
    });
  }

  function openDirPicker(initial, onPick) {
    let currentDir = initial || (state.info && state.info.defaultWorkspace) || '';
    const modal = openModal({
      title: '选择本地工作目录',
      wide: true,
      bodyHtml: `<div class="dir-path"><input id="dir-input" value="${esc(currentDir)}" spellcheck="false"><button class="btn btn-ghost" id="dir-go" style="height:36px">前往</button></div>
        <div class="dir-list" id="dir-list"><div class="dir-empty">加载中…</div></div>
        <div class="dir-actions"><input id="dir-new-name" placeholder="在当前目录新建文件夹…"><button class="btn btn-ghost" id="dir-new-btn" style="height:34px">新建</button></div>`,
      footHtml: `<button class="btn btn-ghost" data-close>取消</button><button class="btn btn-primary" id="dir-pick">选择当前目录</button>`,
      onMount(m, close) {
        const listEl = $('#dir-list', m);
        const inputEl = $('#dir-input', m);
        const load = async dir => {
          try {
            const res = await api(`/api/fs?dir=${encodeURIComponent(dir || '')}`);
            currentDir = res.dir;
            inputEl.value = res.dir;
            const rows = [];
            if (res.parent && res.parent !== res.dir) rows.push(`<button class="dir-item dir-up" data-dir="${esc(res.parent)}">${icon('folder')}<span>.. 上一级</span></button>`);
            for (const d of res.dirs) rows.push(`<button class="dir-item" data-dir="${esc(d.path)}">${icon('folder')}<span>${esc(d.name)}</span></button>`);
            listEl.innerHTML = rows.length ? rows.join('') : `<div class="dir-empty">这个目录下没有子文件夹</div>`;
            $$('.dir-item', listEl).forEach(btn => btn.addEventListener('click', () => load(btn.dataset.dir)));
          } catch (error) {
            listEl.innerHTML = `<div class="dir-empty">${esc(error.message)}</div>`;
          }
        };
        $('#dir-go', m).addEventListener('click', () => load(inputEl.value.trim()));
        inputEl.addEventListener('keydown', event => { if (event.key === 'Enter') load(inputEl.value.trim()); });
        $('#dir-new-btn', m).addEventListener('click', async () => {
          const name = ($('#dir-new-name', m).value || '').trim();
          if (!name) return;
          try {
            const target = `${currentDir.replace(/\/+$/, '')}/${name}`;
            await api('/api/fs/mkdir', { method: 'POST', body: { path: target } });
            $('#dir-new-name', m).value = '';
            load(currentDir);
          } catch (error) {
            toast(error.message, 'error');
          }
        });
        $('#dir-pick', m).addEventListener('click', () => { close(); onPick(currentDir); });
        load(currentDir);
      },
    });
    return modal;
  }

  function openModal({ title, bodyHtml, footHtml, wide = false, onMount, onClose, dismissible = true }) {
    const modal = $('#modal');
    modal.className = `modal${wide ? ' modal-wide' : ''}`;
    modal.innerHTML = `<div class="modal-head"><div class="modal-title">${esc(title)}</div><button class="icon-btn" id="modal-x" title="关闭">${icon('close')}</button></div>
      <div class="modal-body">${bodyHtml}</div>${footHtml ? `<div class="modal-foot">${footHtml}</div>` : ''}`;
    const backdrop = $('#modal-backdrop');
    backdrop.classList.remove('hidden');
    backdrop.dataset.dismissible = dismissible ? '1' : '0';
    state.modalOnClose = onClose || null;
    const close = () => closeModal();
    $('#modal-x', modal).addEventListener('click', close);
    $$('[data-close]', modal).forEach(btn => btn.addEventListener('click', close));
    onMount && onMount(modal, close);
    return modal;
  }

  function closeModal() {
    $('#modal-backdrop').classList.add('hidden');
    const callback = state.modalOnClose;
    state.modalOnClose = null;
    callback && callback();
  }

  function openRenameModal(session) {
    openModal({
      title: '重命名会话',
      bodyHtml: `<div class="field"><label class="field-label">会话标题</label><input class="field-input" id="rename-input" maxlength="20" value="${esc(session.title || '')}" placeholder="输入新标题"></div>`,
      footHtml: `<button class="btn btn-ghost" data-close>取消</button><button class="btn btn-primary" id="rename-ok">保存</button>`,
      onMount(m, close) {
        const input = $('#rename-input', m);
        input.focus();
        input.select();
        const submit = async () => {
          const title = input.value.trim();
          if (!title) { toast('标题不能为空', 'error'); return; }
          try {
            await api(`/api/sessions/${session.id}/rename`, { method: 'POST', body: { title } });
            close();
            await loadSessions();
            renderTopbar();
          } catch (error) {
            toast(error.message, 'error');
          }
        };
        $('#rename-ok', m).addEventListener('click', submit);
        input.addEventListener('keydown', event => { if (event.key === 'Enter') submit(); });
      },
    });
  }

  function openSessionMenu(anchor, session) {
    const items = [
      `<button class="pop-item" data-action="rename">${icon('edit')}<span class="pop-main">重命名</span></button>`,
      session.pinned
        ? `<button class="pop-item" data-action="unpin">${icon('unpin')}<span class="pop-main">取消置顶</span></button>`
        : `<button class="pop-item" data-action="pin">${icon('pin')}<span class="pop-main">置顶会话</span></button>`,
      `<button class="pop-item" data-action="archive">${icon('archive')}<span class="pop-main">归档会话</span></button>`,
      `<button class="pop-item" data-action="delete">${icon('close')}<span class="pop-main">删除会话</span></button>`,
    ];
    showPopover(anchor, `<div class="pop-section">会话操作</div>${items.join('')}`, pop => {
      $$('[data-action]', pop).forEach(btn => btn.addEventListener('click', async () => {
        const action = btn.dataset.action;
        closePopover();
        if (action === 'rename') { openRenameModal(session); return; }
        if (action === 'delete') {
          openModal({
            title: '删除会话',
            bodyHtml: `<p style="margin:0">确定删除会话「${esc(session.title || '新会话')}」吗？该操作会同时删除豆包端的聊天记录，无法恢复。</p>`,
            footHtml: `<button class="btn btn-ghost" data-close>取消</button><button class="btn btn-danger" id="del-ok">删除</button>`,
            onMount(m, close) {
              $('#del-ok', m).addEventListener('click', async () => {
                try {
                  await api(`/api/sessions/${session.id}/delete`, { method: 'POST', body: {} });
                  close();
                  await loadSessions();
                  if (state.currentId === session.id) newSession();
                  renderTopbar();
                  toast('会话已删除', 'ok');
                } catch (error) { toast(error.message, 'error'); }
              });
            },
          });
          return;
        }
        try {
          const res = await api(`/api/sessions/${session.id}/${action}`, { method: 'POST', body: {} });
          if (res && res.verified === false) throw new Error('操作未确认');
          await loadSessions();
          renderTopbar();
          if (action === 'archive' && state.currentId === session.id) newSession();
          else if (action === 'pin' || action === 'unpin') toast(action === 'pin' ? '已置顶' : '已取消置顶', 'ok');
          else if (action === 'archive') toast('已归档', 'ok');
        } catch (error) {
          toast(error.message, 'error');
        }
      }));
    });
  }

  function confirmFullAccess(onConfirm) {
    openModal({
      title: '允许豆包完全访问本机？',
      bodyHtml: `<p style="margin:0">“全部允许”模式下，豆包工作会在本地电脑上自主执行任务，不再逐项询问：</p>
        <ul class="confirm-list"><li>读取、创建、修改或删除你有权限访问的文件</li><li>执行终端命令并调用本机已安装的软件</li><li>访问互联网，并把完成任务所需的内容发送给云端模型</li></ul>
        <p class="field-hint" style="margin-top:10px">此模式没有额外的系统级沙箱保护，请只在信任的任务中使用。</p>`,
      footHtml: `<button class="btn btn-ghost" data-close>取消</button><button class="btn btn-primary" id="fa-ok">我确认，继续执行</button>`,
      onMount(m, close) {
        $('#fa-ok', m).addEventListener('click', () => { close(); onConfirm(); });
      },
    });
  }

  function stopPolling() {
    state.pollToken += 1;
    if (state.pollTimer) { clearTimeout(state.pollTimer); state.pollTimer = null; }
    if (state.elapsedTimer) { clearInterval(state.elapsedTimer); state.elapsedTimer = null; }
  }

  async function newSession() {
    stopPolling();
    state.currentId = null;
    state.messages = [];
    state.live = null;
    state.sending = false;
    state.loadingSession = false;
    state.attachments = [];
    history.replaceState(null, '', '#/');
    $('#chat-title').textContent = '新任务';
    renderMessages();
    renderAttachRow();
    renderSidebar();
    renderTopbar();
    updateComposer();
    autoGrow();
    setTimeout(() => $('#input').focus(), 30);
  }

  async function openSession(id) {
    if (!id) { await newSession(); return; }
    stopPolling();
    state.currentId = id;
    state.live = null;
    state.sending = false;
    state.messages = [];
    state.attachments = [];
    state.loadingSession = true;
    if (location.hash !== `#/s/${id}`) history.replaceState(null, '', `#/s/${id}`);
    closePopover();
    renderSidebar();
    renderTopbar();
    renderMessages();
    renderAttachRow();
    updateComposer();
    try {
      const res = await api(`/api/sessions/${id}/messages?limit=100`);
      if (state.currentId !== id) return;
      state.messages = (res.messages || []).filter(m => m && typeof m.text === 'string' && m.text.trim());
      state.loadingSession = false;
      renderMessages();
      scrollToBottom(true);
    } catch (error) {
      if (state.currentId !== id) return;
      state.loadingSession = false;
      state.messages = [{ role: 'assistant', error: true, text: `加载会话失败：${error.message}` }];
      renderMessages();
    }
    const runs = loadRuns();
    const saved = runs[id];
    if (saved && saved.runId) {
      try {
        const st = await api(`/api/sessions/${id}/status?run=${encodeURIComponent(saved.runId)}`);
        if (state.currentId !== id) return;
        if (['running', 'unknown', 'waiting_input'].includes(st.status || '')) {
          state.sending = true;
          state.live = { runId: saved.runId, status: st.status || 'running', progress: st.progress || '', streamText: st.streamText || '', tasks: st.tasks || null, pending: st.pending || [], artifacts: st.artifacts || [], startedAt: saved.startedAt || Date.now(), stopping: false };
          renderMessages();
          updateComposer();
          scrollToBottom(true);
          startPolling(id, saved.runId);
        } else {
          clearRun(id);
        }
      } catch {
        clearRun(id);
      }
    }
  }

  function parseHashSession() {
    const match = /^#\/s\/([A-Za-z0-9_-]{4,64})/.exec(location.hash || '');
    return match ? match[1] : null;
  }

  async function sendMessage(confirmedFull = false) {
    if (state.sending || state.live) return;
    const input = $('#input');
    const text = (input.value || '').trim();
    if (!text) return;
    const prefs = state.prefs;
    if (!prefs.workspace) { toast('请先选择本地工作目录', 'error'); openDirPicker('', dir => { state.prefs.workspace = dir; savePrefs(); updateComposer(); }); return; }
    if (prefs.permission === 'FullAccess' && !confirmedFull) { confirmFullAccess(() => sendMessage(true)); return; }
    const body = {
      message: text,
      workspace: prefs.workspace,
      permission: prefs.permission,
      model: prefs.model || undefined,
      reasoning: prefs.reasoning || undefined,
    };
    if (prefs.permission === 'FullAccess') body.confirmFullAccess = true;
    const isNew = !state.currentId;
    const targetId = state.currentId;
    input.value = '';
    autoGrow();
    state.messages.push({ role: 'user', text });
    state.sending = true;
    state.live = { runId: null, status: 'submitting', progress: '', streamText: '', tasks: null, pending: [], artifacts: [], startedAt: Date.now(), stopping: false };
    renderMessages();
    scrollToBottom(true);
    updateComposer();
    try {
      const res = await api(isNew ? '/api/sessions' : `/api/sessions/${targetId}/send`, { method: 'POST', body });
      const result = res.result || {};
      const cid = result.conversationId || targetId;
      if (!cid) throw new Error(result.message || result.error || '提交任务失败');
      if (result.runId) saveRun(cid, { runId: result.runId, startedAt: Date.now() });
      saveSessionMeta(cid, { runtime: 'local', mode: 'work', model: prefs.model });
      if (isNew) {
        state.currentId = cid;
        history.replaceState(null, '', `#/s/${cid}`);
        renderTopbar();
        renderSidebar();
      }
      if (result.status === 'completed' || result.status === 'failed' || result.reply) {
        await finishTurn(cid, result);
        return;
      }
      state.live = { runId: result.runId || null, status: result.status || 'running', progress: result.progress || '', streamText: result.streamText || '', tasks: result.tasks || null, pending: result.pending || [], artifacts: result.artifacts || [], startedAt: Date.now(), stopping: false };
      renderLive();
      updateComposer();
      loadSessions();
      if (result.runId) startPolling(cid, result.runId);
      else { state.sending = false; state.live = null; renderLive(); updateComposer(); }
    } catch (error) {
      state.sending = false;
      state.live = null;
      state.messages.push({ role: 'assistant', error: true, text: error.message || '发送失败' });
      renderMessages();
      updateComposer();
      scrollToBottom(true);
      toast(error.message || '发送失败', 'error');
    }
  }

  function startPolling(cid, runId) {
    stopPolling();
    const token = state.pollToken;
    if (state.elapsedTimer) clearInterval(state.elapsedTimer);
    state.elapsedTimer = setInterval(() => { if (state.live && state.currentId === cid) renderLive(); }, 1000);
    let failures = 0;
    const tick = async () => {
      if (token !== state.pollToken || state.currentId !== cid) return;
      try {
        const st = await api(`/api/sessions/${cid}/status?run=${encodeURIComponent(runId)}`);
        if (token !== state.pollToken || state.currentId !== cid) return;
        failures = 0;
        const status = st.status || 'unknown';
        if (state.live) {
          state.live.status = status;
          state.live.progress = st.progress || state.live.progress || '';
          state.live.streamText = st.streamText || state.live.streamText || '';
          state.live.tasks = st.tasks || state.live.tasks;
          state.live.pending = st.pending || [];
          state.live.artifacts = st.artifacts || state.live.artifacts || [];
          renderLive();
          scrollToBottom();
        }
        if (['completed', 'failed', 'cancelled'].includes(status)) {
          await finishTurn(cid, st);
          return;
        }
        state.pollTimer = setTimeout(tick, status === 'waiting_input' ? 2400 : 1100);
      } catch (error) {
        if (token !== state.pollToken || state.currentId !== cid) return;
        failures += 1;
        if (failures === 4) toast(`查询任务状态失败：${error.message}`, 'error');
        state.pollTimer = setTimeout(tick, Math.min(4000, 1200 + failures * 400));
      }
    };
    tick();
  }

  async function finishTurn(cid, result) {
    stopPolling();
    clearRun(cid);
    state.sending = false;
    state.live = null;
    if (state.currentId !== cid) {
      loadSessions();
      return;
    }
    let messages = [];
    try {
      const res = await api(`/api/sessions/${cid}/messages?limit=100`);
      messages = (res.messages || []).filter(m => m && typeof m.text === 'string' && m.text.trim());
    } catch {}
    const replyText = result && result.reply && result.reply.text ? String(result.reply.text) : '';
    const artifacts = (result && result.artifacts) || [];
    if (replyText) {
      const last = messages[messages.length - 1];
      if (last && last.role === 'assistant' && last.text.trim() === replyText.trim()) {
        if (artifacts.length) last.artifacts = artifacts;
      } else if (last && last.role === 'assistant' && last.text.trim().startsWith(replyText.trim().slice(0, 80)) && artifacts.length && !last.artifacts) {
        last.artifacts = artifacts;
      } else {
        const exists = messages.some(m => m.role === 'assistant' && m.text.trim() === replyText.trim());
        if (!exists) messages.push({ role: 'assistant', text: replyText, artifacts });
      }
    } else if (artifacts.length) {
      let idx = -1;
      for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'assistant') { idx = i; break; }
      if (idx >= 0) messages[idx].artifacts = artifacts;
      else messages.push({ role: 'assistant', text: '', artifacts });
    }
    if (!messages.length && state.messages.length) messages = state.messages;
    const status = result ? result.status : 'completed';
    if (status === 'failed') {
      messages.push({ role: 'assistant', error: true, text: result.message || result.error || '任务执行失败，请稍后重试。' });
    } else if (status === 'cancelled') {
      const last = messages[messages.length - 1];
      if (!last || last.role !== 'assistant') messages.push({ role: 'assistant', error: true, text: '任务已停止。' });
    }
    if (state.currentId === cid) {
      state.messages = messages;
      renderMessages();
      updateComposer();
      scrollToBottom(true);
    }
    loadSessions();
    if (status === 'completed') {
      toast('任务已完成', 'ok');
      if (result && Array.isArray(result.permissionDenials) && result.permissionDenials.length) toast(`有 ${result.permissionDenials.length} 项操作因权限被拒绝，可切换为“全部允许”后重试`, 'error');
    }
    else if (status === 'cancelled') toast('任务已停止');
    else if (status === 'failed') toast('任务执行失败', 'error');
  }

  async function stopTask() {
    if (!state.live) return;
    if (!state.live.runId) { toast('任务还在提交中，请稍候'); return; }
    state.live.stopping = true;
    renderLive();
    updateComposer();
    try {
      const res = await api(`/api/sessions/${state.currentId}/stop`, { method: 'POST', body: { runId: state.live.runId } });
      if (res && res.stopped === false) toast('停止请求未被确认');
      else toast('已请求停止任务');
    } catch (error) {
      state.live.stopping = false;
      renderLive();
      updateComposer();
      toast(error.message, 'error');
    }
  }

  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []);
    for (const file of files) {
      if (file.size > 100 * 1024 * 1024) { toast(`${file.name} 超过 100MB 限制`, 'error'); continue; }
      try {
        const res = await api(`/api/upload?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
        state.attachments.push({ name: res.name, path: res.path, size: res.size });
        renderAttachRow();
        updateSendButton();
      } catch (error) {
        toast(`上传 ${file.name} 失败：${error.message}`, 'error');
      }
    }
  }

  function maskedAccount() {
    const label = state.info && state.info.status && state.info.status.accountLabel;
    if (label) return label;
    const id = state.info && state.info.status && state.info.status.accountId ? String(state.info.status.accountId) : '';
    return id ? `豆包账号（ID ····${id.slice(-4)}）` : '豆包账号';
  }

  async function openUsage() {
    openModal({
      title: '用量与订阅',
      bodyHtml: `<div id="usage-body"><div class="dir-empty">正在查询用量…</div></div>`,
      footHtml: `<button class="btn btn-ghost" data-close>关闭</button>`,
      onMount(m) {
        const body = $('#usage-body', m);
        const render = () => {
          const usage = state.usage;
          if (!usage) return;
          const periodNames = { '5 hours': '5 小时', '7 days': '7 天', 'subscription total': '订阅总量', month: '月' };
          const sourceNames = { personal: '个人', enterprise: '企业', package: '套餐包', incentive: '激励额度' };
          const rows = (usage.windows || []).map(w => {
            const pct = w.unlimited ? '不限' : w.lessThanOnePercent ? '<1%' : w.usedPercent == null ? '—' : `${Math.round(w.usedPercent)}%`;
            const width = w.unlimited ? 100 : w.usedPercent == null ? 0 : Math.max(0, Math.min(100, w.usedPercent));
            return `<div class="usage-card">
              <div class="usage-top"><span class="usage-name">${esc(w.name || w.featureGroup || sourceNames[w.source] || '额度')}</span><span class="usage-pct">已用 ${pct}</span></div>
              <div class="usage-bar"><div class="usage-fill ${w.exhausted ? 'exhausted' : ''}" style="width:${width}%"></div></div>
              <div class="usage-meta"><span>${periodNames[w.period] || esc(w.period || '')} · ${sourceNames[w.source] || esc(w.source || '')}</span><span>${w.usedAmount != null && w.totalAmount != null ? `${w.usedAmount} / ${w.totalAmount}` : ''}${w.resetsAt ? ` · 重置于 ${fmtDateTime(w.resetsAt)}` : ''}</span></div>
            </div>`;
          }).join('');
          body.innerHTML = `<div style="margin-bottom:12px;font-size:13px">当前订阅：<b style="color:var(--text)">${esc(usage.subscription || '无')}</b>${usage.enterpriseSubscription ? ` · 企业订阅：${esc(usage.enterpriseSubscription)}` : ''}</div>${rows || '<div class="dir-empty">暂无用量窗口数据</div>'}<div class="field-hint" style="margin-top:8px">数据来自豆包账号服务，仅供参考。</div>`;
        };
        if (state.usage) render();
        api('/api/usage').then(res => { state.usage = res; render(); }).catch(error => { body.innerHTML = `<div class="error-card">查询用量失败：${esc(error.message)}</div>`; });
      },
    });
  }

  function openSettings() {
    const info = state.info || {};
    const originalTheme = normalizeTheme(state.prefs.theme);
    let pendingTheme = originalTheme;
    let saved = false;
    openModal({
      title: '设置',
      wide: true,
      bodyHtml: `
        <div class="field">
          <label class="field-label">外观</label>
          <div class="seg-control" id="set-theme">
            <button type="button" data-theme="system" class="${pendingTheme === 'system' ? 'on' : ''}">跟随系统</button>
            <button type="button" data-theme="light" class="${pendingTheme === 'light' ? 'on' : ''}">浅色</button>
            <button type="button" data-theme="dark" class="${pendingTheme === 'dark' ? 'on' : ''}">深色</button>
          </div>
          <div class="field-hint">默认跟随系统深浅色，系统切换时界面会自动更新。</div>
        </div>
        <div class="field">
          <label class="field-label">默认本地工作目录</label>
          <div class="field-row"><input class="field-input" id="set-workspace" value="${esc(state.prefs.workspace || '')}" spellcheck="false"><button class="btn btn-ghost" id="set-browse" style="height:36px">浏览…</button></div>
          <div class="field-hint">豆包 CLI 会在这个目录里读写文件、运行命令（通过 -C 传入）。</div>
        </div>
        <div class="field">
          <label class="field-label">默认本地权限</label>
          <select class="field-input" id="set-permission">
            <option value="AskOnRisk" ${state.prefs.permission === 'AskOnRisk' ? 'selected' : ''}>按需确认</option>
            <option value="AlwaysAsk" ${state.prefs.permission === 'AlwaysAsk' ? 'selected' : ''}>始终询问</option>
            <option value="FullAccess" ${state.prefs.permission === 'FullAccess' ? 'selected' : ''}>全部允许（每次提交前确认）</option>
          </select>
        </div>
        <div class="field">
          <label class="field-label">连接信息</label>
          <div class="settings-meta">
            <b>账号</b><span>${esc(maskedAccount())}</span>
            <b>豆包 CLI</b><span>${esc(info.cliVersion || '未知')} · ${esc(info.cliPath || 'doubao')}</span>
            <b>服务端</b><span>Node.js ${esc(info.nodeVersion || '')}</span>
            <b>主机</b><span>${esc(info.hostname || '')}（${esc(info.platform || 'linux')}）</span>
          </div>
        </div>`,
      footHtml: `<button class="btn btn-danger" id="set-logout" style="margin-right:auto">${icon('logout')}退出登录</button><button class="btn btn-ghost" data-close>取消</button><button class="btn btn-primary" id="set-save">保存设置</button>`,
      onClose() {
        if (!saved && state.prefs.theme !== originalTheme) {
          state.prefs.theme = originalTheme;
          applyTheme();
        }
      },
      onMount(m, close) {
        $$('#set-theme button', m).forEach(btn => {
          btn.addEventListener('click', () => {
            pendingTheme = normalizeTheme(btn.dataset.theme);
            state.prefs.theme = pendingTheme;
            applyTheme();
            $$('#set-theme button', m).forEach(b => b.classList.toggle('on', b.dataset.theme === pendingTheme));
          });
        });
        $('#set-browse', m).addEventListener('click', () => {
          openDirPicker($('#set-workspace', m).value.trim(), dir => {
            const el = $('#set-workspace');
            if (el) el.value = dir;
            else { state.prefs.workspace = dir; savePrefs(); updateComposer(); }
          });
        });
        $('#set-save', m).addEventListener('click', () => {
          const ws = $('#set-workspace', m).value.trim();
          state.prefs.workspace = ws;
          state.prefs.permission = $('#set-permission', m).value;
          state.prefs.theme = pendingTheme;
          saved = true;
          savePrefs();
          applyTheme();
          close();
          updateComposer();
          toast('设置已保存', 'ok');
        });
        $('#set-logout', m).addEventListener('click', async () => {
          try {
            await api('/api/logout', { method: 'POST', body: {} });
            close();
            state.currentId = null;
            state.messages = [];
            state.sessions = [];
            state.usage = null;
            stopPolling();
            await refreshStatus();
            toast('已退出登录');
          } catch (error) {
            toast(error.message, 'error');
          }
        });
      },
    });
  }

  function drawQr(canvas, matrix) {
    if (!matrix || !matrix.length) return;
    const n = matrix.length;
    canvas.width = n;
    canvas.height = n;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, n, n);
    ctx.fillStyle = '#111418';
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (matrix[y][x]) ctx.fillRect(x, y, 1, 1);
      }
    }
  }

  function stopLoginPoll() {
    if (state.loginPoll) { clearInterval(state.loginPoll); state.loginPoll = null; }
  }

  function resetLoginCard() {
    const box = $('#qr-box');
    const status = $('#login-status');
    const startBtn = $('#btn-login-start');
    const cancelBtn = $('#btn-login-cancel');
    if (!box) return;
    box.innerHTML = `<div class="qr-placeholder">点击下方按钮获取登录二维码</div>`;
    status.className = 'login-status';
    status.textContent = '尚未登录';
    startBtn.classList.remove('hidden');
    startBtn.disabled = false;
    startBtn.textContent = '获取二维码';
    cancelBtn.classList.add('hidden');
    state.loginQrSig = '';
  }

  function showLogin() {
    const overlay = $('#login-overlay');
    overlay.classList.remove('hidden');
    overlay.innerHTML = `<div class="login-card">
      <div class="login-logo"><span class="logo-badge logo-xl"><svg viewBox="0 0 64 64"><path d="M18 22c0-4 3-7 7-7h14c4 0 7 3 7 7v11c0 4-3 7-7 7H31l-8 7v-7h-1c-2 0-4-2-4-4z" fill="#fff"/><circle cx="27" cy="28" r="2.6" fill="#5b6cff"/><circle cx="37" cy="28" r="2.6" fill="#5b6cff"/></svg></span></div>
      <h1 class="login-title">登录豆包账号</h1>
      <p class="login-desc">豆包工作 Linux 终端版通过官方 CLI 连接豆包。<br>使用手机上的豆包 App 扫描二维码并确认即可登录。</p>
      <div class="qr-box" id="qr-box"><div class="qr-placeholder">点击下方按钮获取登录二维码</div></div>
      <div class="login-status" id="login-status">尚未登录</div>
      <div class="login-actions"><button class="btn btn-primary" id="btn-login-start">获取二维码</button><button class="btn btn-ghost hidden" id="btn-login-cancel">取消</button></div>
      <div class="login-foot">登录凭据由豆包 CLI 加密保存在本机用户目录<br>二维码获取后请尽快扫码，过期可重新获取</div>
    </div>`;
    state.loginQrSig = '';
    $('#btn-login-start').addEventListener('click', startLogin);
    $('#btn-login-cancel').addEventListener('click', cancelLogin);
  }

  async function startLogin() {
    const startBtn = $('#btn-login-start');
    const cancelBtn = $('#btn-login-cancel');
    const status = $('#login-status');
    startBtn.disabled = true;
    startBtn.textContent = '获取中…';
    status.className = 'login-status';
    status.textContent = '正在向豆包请求二维码…';
    try {
      await api('/api/login', { method: 'POST', body: {} });
    } catch (error) {
      status.className = 'login-status error';
      status.textContent = error.message;
      startBtn.disabled = false;
      startBtn.textContent = '重新获取';
      return;
    }
    cancelBtn.classList.remove('hidden');
    stopLoginPoll();
    state.loginPoll = setInterval(pollLogin, 750);
    pollLogin();
  }

  async function pollLogin() {
    if (!state.info || (state.info.status && state.info.status.loggedIn)) return;
    let res;
    try {
      res = await api('/api/login/state');
    } catch {
      return;
    }
    const box = $('#qr-box');
    const status = $('#login-status');
    const startBtn = $('#btn-login-start');
    const cancelBtn = $('#btn-login-cancel');
    if (!box || !status) { stopLoginPoll(); return; }
    if (res.state === 'waiting' && res.qrUrl) {
      if (res.qrUrl !== state.loginQrSig) {
        state.loginQrSig = res.qrUrl;
        box.innerHTML = `<img id="qr-img" class="qr-img" src="${esc(res.qrUrl)}" alt="登录二维码"><div class="qr-scan-line"></div>`;
      }
      status.className = 'login-status';
      status.innerHTML = `<span class="live-spinner"></span>${esc(res.message || '请用豆包 App 扫码并确认登录')}`;
      startBtn.classList.add('hidden');
      cancelBtn.classList.remove('hidden');
    } else if (res.state === 'waiting') {
      status.className = 'login-status';
      status.innerHTML = `<span class="live-spinner"></span>${esc(res.message || '正在生成二维码…')}`;
      startBtn.classList.add('hidden');
      cancelBtn.classList.remove('hidden');
    } else if (res.state === 'success') {
      stopLoginPoll();
      status.className = 'login-status';
      status.textContent = '登录成功，正在进入…';
      startBtn.classList.add('hidden');
      cancelBtn.classList.add('hidden');
      setTimeout(async () => {
        state.info = null;
        await refreshStatus();
      }, 600);
    } else if (res.state === 'error') {
      stopLoginPoll();
      status.className = 'login-status error';
      status.textContent = res.message || '登录失败，请重新获取二维码';
      startBtn.classList.remove('hidden');
      startBtn.disabled = false;
      startBtn.textContent = '重新获取';
      cancelBtn.classList.add('hidden');
      state.loginQrSig = '';
    } else if (res.state === 'starting') {
      status.className = 'login-status';
      status.innerHTML = `<span class="live-spinner"></span>${esc(res.message || '正在获取二维码…')}`;
    } else if (res.state === 'cancelled' || res.state === 'idle') {
      stopLoginPoll();
      resetLoginCard();
    }
  }

  async function cancelLogin() {
    stopLoginPoll();
    try { await api('/api/login', { method: 'DELETE' }); } catch {}
    resetLoginCard();
  }

  function hideLogin() {
    stopLoginPoll();
    $('#login-overlay').classList.add('hidden');
    $('#login-overlay').innerHTML = '';
  }

  async function loadModels() {
    try {
      const res = await api('/api/models');
      state.models = (res.models || []).filter(m => m.available !== false);
      const exists = state.models.some(m => m.name === state.prefs.model || m.id === state.prefs.model);
      if (!exists) {
        const def = state.models.find(m => m.is_default) || state.models[0];
        state.prefs.model = def ? def.id : '';
        state.prefs.reasoning = '';
        savePrefs();
      }
    } catch (error) {
      state.models = [];
    }
  }

  async function loadProjects() {
    try {
      const res = await api('/api/projects');
      state.projects = res.projects || [];
      if (state.prefs.project !== 'none' && !state.projects.some(p => p.id === state.prefs.project || p.name === state.prefs.project)) {
        state.prefs.project = 'none';
        savePrefs();
      }
    } catch {
      state.projects = [];
    }
  }

  async function refreshStatus() {
    try {
      const info = await api('/api/status');
      state.info = info;
      updateConn();
      if (!info.status || !info.status.loggedIn) {
        showLogin();
        return;
      }
      hideLogin();
      if (!state.prefs.workspace) {
        state.prefs.workspace = info.defaultWorkspace || '';
        savePrefs();
      }
      await Promise.all([loadModels(), loadProjects(), loadSessions()]);
      updateComposer();
      const hashId = parseHashSession();
      if (hashId) await openSession(hashId);
      else if (!state.currentId) await newSession();
      else { renderMessages(); renderSidebar(); renderTopbar(); updateComposer(); }
    } catch (error) {
      updateConn();
      toast(error.message || '无法连接本地服务', 'error');
    }
  }

  function bindEvents() {
    $('#new-task').addEventListener('click', () => newSession());
    $('#session-search').addEventListener('input', renderSidebar);
    $('#toggle-archived').addEventListener('click', toggleArchived);

    $('#session-list').addEventListener('click', event => {
      const more = event.target.closest('[data-more]');
      if (more) {
        event.stopPropagation();
        const session = state.sessions.find(s => s.id === more.dataset.more);
        if (session) openSessionMenu(more, session);
        return;
      }
      const item = event.target.closest('.session-item');
      if (!item) return;
      $('#app').classList.remove('side-open');
      openSession(item.dataset.id);
    });
    $('#archived-list').addEventListener('click', event => {
      const item = event.target.closest('.session-item');
      if (!item) return;
      $('#app').classList.remove('side-open');
      openSession(item.dataset.id);
    });

    $('#account-box').addEventListener('click', () => {
      if (state.info && state.info.status && state.info.status.loggedIn) openSettings();
      else showLogin();
    });
    $('#btn-usage').addEventListener('click', openUsage);
    $('#btn-settings').addEventListener('click', () => {
      if (state.info && state.info.status && state.info.status.loggedIn) openSettings();
      else showLogin();
    });

    $('#btn-menu').addEventListener('click', () => $('#app').classList.toggle('side-open'));
    $('#btn-side-collapse').addEventListener('click', () => $('#app').classList.remove('side-open'));

    const input = $('#input');
    input.addEventListener('input', () => { autoGrow(); updateSendButton(); });
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        if (!(state.live || state.sending)) sendMessage();
      }
    });
    $('#btn-send').addEventListener('click', () => {
      if (state.live || state.sending) stopTask();
      else sendMessage();
    });
    $('#btn-attach').addEventListener('click', () => $('#file-input').click());
    $('#file-input').addEventListener('change', event => {
      uploadFiles(event.target.files);
      event.target.value = '';
    });

    $('#pill-permission').addEventListener('click', event => { event.stopPropagation(); openPermissionPopover(event.currentTarget); });
    $('#pill-model').addEventListener('click', event => { event.stopPropagation(); openModelPopover(event.currentTarget); });
    $('#pill-workspace').addEventListener('click', event => {
      event.stopPropagation();
      openDirPicker(state.prefs.workspace, dir => {
        state.prefs.workspace = dir;
        savePrefs();
        updateComposer();
      });
    });

    $('#suggest-grid').addEventListener('click', event => {
      const card = event.target.closest('.suggest-card');
      if (!card) return;
      state.prefs.mode = 'work';
      state.prefs.runtime = 'local';
      if (!state.prefs.workspace && state.info) state.prefs.workspace = state.info.defaultWorkspace;
      savePrefs();
      updateComposer();
      const inputEl = $('#input');
      inputEl.value = card.dataset.prompt || '';
      autoGrow();
      updateSendButton();
      inputEl.focus();
      inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
    });

    document.addEventListener('click', event => {
      const pop = $('#popover');
      if (pop.classList.contains('hidden')) return;
      if (pop.contains(event.target)) return;
      if (state.popAnchor && state.popAnchor.contains(event.target)) return;
      closePopover();
    });

    $('#modal-backdrop').addEventListener('mousedown', event => {
      if (event.target !== event.currentTarget) return;
      if (event.currentTarget.dataset.dismissible === '0') return;
      closeModal();
    });

    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        if (!$('#popover').classList.contains('hidden')) closePopover();
        else if (!$('#modal-backdrop').classList.contains('hidden')) closeModal();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'n') {
        event.preventDefault();
        newSession();
      }
    });

    window.addEventListener('hashchange', () => {
      const id = parseHashSession();
      if (id && id !== state.currentId) openSession(id);
      else if (!id && state.currentId) newSession();
    });

    window.addEventListener('resize', closePopover);
  }

  async function init() {
    applyTheme();
    if (darkQuery) {
      const onSchemeChange = () => { if (normalizeTheme(state.prefs.theme) === 'system') applyTheme(); };
      if (darkQuery.addEventListener) darkQuery.addEventListener('change', onSchemeChange);
      else if (darkQuery.addListener) darkQuery.addListener(onSchemeChange);
    }
    bindEvents();
    await refreshStatus();
    if (state.info && state.info.status && !state.info.status.loggedIn) pollLogin();
  }

  init();
})();