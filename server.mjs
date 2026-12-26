import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = Number(process.env.DOUBAO_GUI_PORT || 3788);
const HOST = '127.0.0.1';
const DATA_DIR = process.env.DOUBAO_GUI_DATA || path.join(os.homedir(), '.local', 'share', 'doubao-work-gui');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const META_FILE = path.join(DATA_DIR, 'sessions-meta.json');
const MAX_UPLOAD = 100 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.tar': 'application/x-tar',
  '.gz': 'application/gzip',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
};

function findCli() {
  if (process.env.DOUBAO_CLI_BIN) return process.env.DOUBAO_CLI_BIN;
  const home = os.homedir();
  const xdg = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  const candidates = [
    path.join(xdg, 'doubao_cli', 'app', 'current', 'doubao'),
    path.join(home, '.local', 'share', 'doubao_cli', 'app', 'current', 'doubao'),
    path.join(home, '.local', 'bin', 'doubao'),
    '/usr/local/bin/doubao',
    '/usr/bin/doubao',
  ];
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) candidates.push(path.join(dir, 'doubao'));
  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {}
  }
  return 'doubao';
}

function findNodePaths() {
  const home = os.homedir();
  const found = [];
  const scan = base => {
    try {
      const entries = fs.readdirSync(base).sort().reverse();
      for (const entry of entries) {
        const dir = path.join(base, entry, 'bin');
        if (fs.existsSync(path.join(dir, 'node'))) { found.push(dir); break; }
      }
    } catch {}
  };
  scan(path.join(home, '.workbuddy', 'binaries', 'node', 'versions'));
  scan(path.join(home, '.nvm', 'versions', 'node'));
  if (fs.existsSync(path.join(home, '.local', 'bin'))) found.push(path.join(home, '.local', 'bin'));
  return found;
}

const NODE_PATHS = findNodePaths();
const CLI = findCli();

function cliEnv(extra = {}) {
  const PATH = [...NODE_PATHS, process.env.PATH || ''].filter(Boolean).join(path.delimiter);
  return { ...process.env, PATH, NO_COLOR: '1', ...extra };
}

function stripAnsi(text) {
  return String(text || '').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, '').replace(/\r/g, '');
}

function extractJson(text) {
  if (!text) return null;
  const clean = String(text).replace(/\r/g, '');
  let index = clean.length;
  while (index > 0) {
    index = clean.lastIndexOf('{', index - 1);
    if (index < 0) break;
    const slice = clean.slice(index).trim();
    try { return JSON.parse(slice); } catch {}
    const end = slice.lastIndexOf('}');
    if (end > 0) {
      try { return JSON.parse(slice.slice(0, end + 1)); } catch {}
    }
  }
  return null;
}

function extractJsonArray(text) {
  if (!text) return null;
  const clean = String(text).replace(/\r/g, '');
  const start = clean.indexOf('[');
  const end = clean.lastIndexOf(']');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(clean.slice(start, end + 1)); } catch { return null; }
}

function cliErrText(r, fallback = 'CLI 执行失败') {
  const out = stripAnsi(`${r.stderr || ''}\n${r.stdout || ''}`);
  const json = extractJson(out);
  if (json && Array.isArray(json.errors) && json.errors.length) return String(json.errors[0]);
  if (json && json.error && json.error.message) return String(json.error.message);
  const lines = out.split('\n').map(line => line.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (line.startsWith('{')) continue;
    const match = /^[a-z_]+:\s*(.+)$/i.exec(line);
    if (match) return match[1];
    return line;
  }
  return r.code ? `CLI 退出码 ${r.code}` : fallback;
}

function runCli(args, options = {}) {
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(CLI, args, { env: cliEnv(), cwd: options.cwd || os.homedir(), stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      resolve({ ok: false, code: -1, stdout: '', stderr: error.message, error: error.message });
      return;
    }
    let stdout = '';
    let stderr = '';
    let finished = false;
    const timeout = setTimeout(() => { if (!finished) child.kill('SIGTERM'); }, options.timeoutMs || 45000);
    child.stdout.on('data', chunk => { stdout += chunk.toString(); });
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.on('error', error => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      resolve({ ok: false, code: -1, stdout, stderr, error: error.message });
    });
    child.on('close', code => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      const ok = code === 0;
      resolve({ ok, code, stdout, stderr, error: ok ? null : cliErrText({ stdout, stderr, code }) });
    });
  });
}

function runCliSimple(args, timeoutMs = 15000) {
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(CLI, args, { env: cliEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      resolve({ ok: false, stdout: '', stderr: error.message });
      return;
    }
    let stdout = '';
    let stderr = '';
    let finished = false;
    const timeout = setTimeout(() => { if (!finished) child.kill('SIGTERM'); }, timeoutMs);
    child.stdout.on('data', chunk => { stdout += chunk.toString(); });
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.on('error', error => { if (finished) return; finished = true; clearTimeout(timeout); resolve({ ok: false, stdout, stderr: error.message }); });
    child.on('close', code => { if (finished) return; finished = true; clearTimeout(timeout); resolve({ ok: code === 0, code, stdout, stderr }); });
  });
}

async function authStatus() {
  const r = await runCli(['auth', 'status'], { timeoutMs: 20000 });
  const out = stripAnsi(`${r.stdout}\n${r.stderr}`).trim();
  const notLogged = !r.ok || /login_required|未登录|not logged in/i.test(out);
  let accountId = '';
  let accountLabel = '';
  if (!notLogged) {
    const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(out);
    const digits = /\b(\d{8,24})\b/.exec(out);
    if (email) accountLabel = email[0];
    else if (digits) { accountId = digits[1]; accountLabel = `ID ····${digits[1].slice(-4)}`; }
    else accountLabel = '已登录';
  }
  return { loggedIn: !notLogged, loginRequired: notLogged, accountId, accountLabel };
}

function defaultWorkspace() {
  const home = os.homedir();
  for (const name of ['Doubao', 'doubao', 'Documents']) {
    const candidate = path.join(home, name);
    try { if (fs.statSync(candidate).isDirectory()) return candidate; } catch {}
  }
  return home;
}

function loadMeta() {
  try { return JSON.parse(fs.readFileSync(META_FILE, 'utf8')); } catch { return {}; }
}
function saveMeta(meta) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(META_FILE, JSON.stringify(meta, null, 2));
  } catch {}
}
function setMeta(id, patch) {
  const meta = loadMeta();
  meta[id] = { ...(meta[id] || {}), ...patch };
  saveMeta(meta);
  return meta[id];
}
function removeMeta(id) {
  const meta = loadMeta();
  if (meta[id]) { delete meta[id]; saveMeta(meta); }
}

function isoToSeconds(value) {
  if (value == null) return Math.floor(Date.now() / 1000);
  if (typeof value === 'number') return value < 1e12 ? value : Math.floor(value / 1000);
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : Math.floor(Date.now() / 1000);
}

async function listRemoteSessions(limit = 100) {
  const r = await runCli(['--list', '--limit', String(limit), '--json'], { timeoutMs: 30000 });
  if (!r.ok) throw Object.assign(new Error(r.error || '获取会话列表失败'), { status: 502 });
  const json = extractJson(r.stdout);
  const rows = json?.result?.sessions || json?.sessions || [];
  return rows.map(row => {
    const id = String(row.session_id || row.sessionId || row.id || '');
    return { id, title: row.title || row.name || '新会话', cwd: row.cwd || '', updatedAt: isoToSeconds(row.updated_at || row.updatedAt) };
  }).filter(row => row.id);
}

async function listSessions(archived, limit) {
  const meta = loadMeta();
  if (archived) {
    return Object.entries(meta)
      .filter(([, info]) => info.archived)
      .map(([id, info]) => ({ id, title: info.title || '新会话', runtime: 'local', cwd: info.cwd || '', updatedAt: info.updatedAt || 0, pinned: false, archived: true }))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }
  const rows = await listRemoteSessions(limit);
  const out = [];
  for (const row of rows) {
    const info = meta[row.id] || {};
    if (info.archived) continue;
    if (info.title && info.title !== row.title) row.title = info.title;
    out.push({ ...row, runtime: 'local', pinned: !!info.pinned, archived: false });
  }
  for (const [id, info] of Object.entries(meta)) {
    if (!info.archived && info.pinned && !out.some(row => row.id === id)) {
      out.push({ id, title: info.title || '新会话', runtime: 'local', cwd: info.cwd || '', updatedAt: info.updatedAt || 0, pinned: true, archived: false });
    }
  }
  out.sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || ((b.updatedAt || 0) - (a.updatedAt || 0)));
  return out;
}

function mapPermission(value) {
  if (value === 'AlwaysAsk') return 'ask_always';
  if (value === 'FullAccess') return 'always_allow';
  return 'ask_risky';
}

function buildTaskArgs(message, options) {
  const args = [];
  if (options.resume) args.push('--resume', options.resume);
  args.push('-C', options.workspace);
  args.push('-p', message);
  if (options.model) args.push('--model', options.model);
  if (options.effort) args.push('--effort', options.effort);
  args.push('--permission-mode', mapPermission(options.permission));
  args.push('--output-format', 'stream-json');
  return args;
}

const runs = new Map();
function latestRunFor(sessionId) {
  let latest = null;
  for (const job of runs.values()) {
    if (job.sessionId === sessionId) {
      if (!latest || job.startedAt >= latest.startedAt) latest = job;
    }
  }
  return latest;
}

function newJob(sessionId, options) {
  return {
    runId: `${Date.now()}${Math.floor(Math.random() * 900 + 100)}`,
    sessionId: sessionId || '',
    status: 'running',
    progress: '正在启动豆包 CLI…',
    streamText: '',
    finalText: '',
    error: '',
    permissionDenials: [],
    tasks: { total: 0, running: 0, completed: 0, failed: 0, cancelled: 0, unknown: 0 },
    progressNotes: [],
    startedAt: Date.now(),
    endedAt: 0,
    stopping: false,
    resultSeen: false,
    child: null,
    workspace: options.workspace,
    model: options.model || '',
    effort: options.effort || '',
    permission: options.permission || 'AskOnRisk',
  };
}

function addNote(job, text) {
  if (!text) return;
  if (job.progressNotes[job.progressNotes.length - 1] === text) return;
  job.progressNotes.push(text);
  if (job.progressNotes.length > 10) job.progressNotes.shift();
  job.progress = job.progressNotes.join('\n');
}

function finishTerminal(job, status, text, error) {
  job.status = status;
  job.endedAt = Date.now();
  if (text != null && text !== '') job.finalText = text;
  if (error) job.error = error;
}

function handleStreamEvent(job, ev) {
  if (!ev || typeof ev !== 'object') return;
  if (ev.session_id || ev.sessionId) {
    if (!job.sessionId) job.sessionId = String(ev.session_id || ev.sessionId);
  }
  if (ev.type === 'session' && ev.session_id) {
    job.sessionId = String(ev.session_id);
    addNote(job, '已连接到豆包会话');
    return;
  }
  if (ev.type === 'system') {
    if (ev.session_id && !job.sessionId) job.sessionId = String(ev.session_id);
    addNote(job, '模型已就绪，开始执行任务');
    return;
  }
  if (ev.type === 'stream_event') {
    const inner = ev.event || {};
    if (inner.type === 'content_block_delta' && inner.delta && inner.delta.type === 'text_delta') {
      const mid = ev.message_id || ev.messageId || '';
      if (mid && job.streamMsgId && mid !== job.streamMsgId) job.streamText = '';
      if (mid) job.streamMsgId = mid;
      job.streamText += inner.delta.text || '';
    }
    return;
  }
  if (ev.type === 'assistant') {
    const content = (ev.message && ev.message.content) || [];
    for (const block of Array.isArray(content) ? content : []) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'tool_use') {
        const id = String(block.id || '');
        job._seen = job._seen || new Set();
        if (id && job._seen.has(id)) continue;
        if (id) job._seen.add(id);
        job.tasks.total += 1;
        job.tasks.running += 1;
        const name = block.name || '工具';
        job._tools = job._tools || new Map();
        if (id) job._tools.set(id, name);
        addNote(job, `正在调用工具：${name}`);
      } else if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
        if (!job.streamText.trim() || block.text.length >= job.streamText.length) job.streamText = block.text;
      }
    }
    return;
  }
  if (ev.type === 'user') {
    const content = (ev.message && ev.message.content) || [];
    for (const block of Array.isArray(content) ? content : []) {
      if (!block || block.type !== 'tool_result') continue;
      const id = String(block.tool_use_id || '');
      const name = (job._tools && job._tools.get(id)) || '工具';
      const failed = block.is_error === true || block.isError === true || block.content_status === 'error';
      if (job.tasks.running > 0) job.tasks.running -= 1;
      if (failed) job.tasks.failed += 1;
      else job.tasks.completed += 1;
      addNote(job, failed ? `工具执行失败：${name}` : `工具执行完成：${name}`);
    }
    return;
  }
  if (ev.type === 'result') {
    job.resultSeen = true;
    if (ev.session_id) job.sessionId = String(ev.session_id);
    job.permissionDenials = Array.isArray(ev.permission_denials) ? ev.permission_denials : [];
    const isError = ev.is_error === true || ev.subtype === 'error_during_execution';
    let text = '';
    if (ev.result && typeof ev.result === 'object') {
      if (typeof ev.result.content === 'string') text = ev.result.content;
      else if (typeof ev.result.text === 'string') text = ev.result.text;
    }
    if (isError) {
      let message = '';
      if (Array.isArray(ev.errors) && ev.errors.length) message = ev.errors.map(e => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n');
      else if (ev.error && ev.error.message) message = ev.error.message;
      else if (ev.error && ev.error.code) message = ev.error.code;
      finishTerminal(job, 'failed', text, message || '任务执行失败');
    } else {
      finishTerminal(job, 'completed', text || job.streamText || '');
    }
    if (job.tasks.running > 0) {
      job.tasks.completed += job.tasks.running;
      job.tasks.running = 0;
    }
  }
}

function startJob(args, options) {
  const job = newJob(options.resume || '', options);
  runs.set(job.runId, job);
  let child;
  try {
    child = spawn(CLI, args, { env: cliEnv(), cwd: options.workspace, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    finishTerminal(job, 'failed', '', error.message);
    return job;
  }
  job.child = child;
  let buf = '';
  let errBuf = '';
  child.stdout.on('data', chunk => {
    buf += chunk.toString();
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, '').trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let ev = null;
      try { ev = JSON.parse(line); } catch { continue; }
      handleStreamEvent(job, ev);
    }
  });
  child.stderr.on('data', chunk => {
    errBuf += chunk.toString();
    if (errBuf.length > 20000) errBuf = errBuf.slice(-12000);
    const lines = stripAnsi(errBuf).split('\n');
    for (const raw of lines) {
      const line = raw.trim();
      if (!line.startsWith('{')) continue;
      try {
        const ev = JSON.parse(line);
        if (ev && ev.type === 'session' && ev.session_id && !job.sessionId) {
          job.sessionId = String(ev.session_id);
          addNote(job, '已连接到豆包会话');
        }
      } catch {}
    }
  });
  child.on('error', error => {
    finishTerminal(job, 'failed', job.streamText || '', `无法启动豆包 CLI：${error.message}`);
    job.child = null;
  });
  child.on('close', code => {
    const tail = buf.trim();
    if (tail) {
      let ev = null;
      try { ev = JSON.parse(tail); } catch {}
      if (ev) handleStreamEvent(job, ev);
    }
    job.child = null;
    if (job.status === 'running' && !job.resultSeen) {
      if (job.stopping || code === 143 || code === 130 || code === 137) {
        finishTerminal(job, 'cancelled', job.streamText || '', '');
      } else if (code === 0) {
        finishTerminal(job, 'completed', job.streamText || '');
      } else {
        const clean = stripAnsi(errBuf).trim();
        let message = '';
        const lines = clean.split('\n').map(l => l.trim()).filter(Boolean);
        for (let i = lines.length - 1; i >= 0; i--) {
          if (lines[i].startsWith('{')) continue;
          const match = /^[a-z_]+:\s*(.+)$/i.exec(lines[i]);
          message = match ? match[1] : lines[i];
          break;
        }
        finishTerminal(job, 'failed', job.streamText || '', message || `豆包 CLI 退出码 ${code}`);
      }
    }
    if (job.status === 'failed' && job.tasks.running > 0) {
      job.tasks.failed += job.tasks.running;
      job.tasks.running = 0;
    }
  });
  return job;
}

function waitForStart(job, timeoutMs = 60000) {
  return new Promise(resolve => {
    const started = Date.now();
    const tick = () => {
      if (job.sessionId || job.status !== 'running') { resolve(true); return; }
      if (Date.now() - started > timeoutMs) { resolve(false); return; }
      setTimeout(tick, 120);
    };
    tick();
  });
}

function jobSnapshot(job, fallbackId) {
  const snapshot = {
    platform: 'doubao-cli',
    conversationId: job.sessionId || fallbackId || '',
    runId: job.runId,
    status: job.status,
    progress: job.progress,
    streamText: job.streamText,
    tasks: job.tasks,
    pending: [],
    artifacts: [],
    startedAt: job.startedAt,
  };
  if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
    snapshot.reply = job.finalText ? { role: 'assistant', text: job.finalText } : null;
  } else {
    snapshot.reply = null;
  }
  if (job.status === 'failed') snapshot.message = job.error || '任务执行失败';
  if (job.permissionDenials && job.permissionDenials.length) snapshot.permissionDenials = job.permissionDenials;
  return snapshot;
}

let loginJob = null;
function startLogin() {
  if (loginJob && loginJob.child) return loginJob;
  const job = { state: 'starting', message: '正在请求登录二维码…', qrPath: '', startedAt: Date.now(), child: null, output: '', done: false };
  let child;
  try {
    child = spawn(CLI, ['login', '--qr=png'], { env: cliEnv({ TERM: 'xterm-256color' }), stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    job.state = 'error';
    job.message = `无法启动登录：${error.message}`;
    loginJob = job;
    return job;
  }
  job.child = child;
  const scan = () => {
    if (job.qrPath) return;
    const clean = stripAnsi(job.output);
    const matches = clean.match(/\/[^\s"'`()<>]+\.png/g);
    if (!matches) return;
    for (let i = matches.length - 1; i >= 0; i--) {
      const candidate = matches[i];
      try {
        if (fs.statSync(candidate).isFile()) {
          job.qrPath = candidate;
          job.state = 'waiting';
          job.message = '请用豆包 App 扫描二维码并确认登录';
          return;
        }
      } catch {}
    }
  };
  const onData = chunk => {
    job.output += chunk.toString();
    if (job.output.length > 30000) job.output = job.output.slice(-16000);
    scan();
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  const timeout = setTimeout(() => {
    if (!job.done) {
      job.done = true;
      try { child.kill('SIGTERM'); } catch {}
      if (job.state !== 'success') {
        job.state = 'error';
        job.message = '二维码等待超时，请重新获取';
      }
      job.child = null;
    }
  }, 300000);
  child.on('error', error => {
    clearTimeout(timeout);
    job.done = true;
    job.child = null;
    job.state = 'error';
    job.message = `登录进程启动失败：${error.message}`;
  });
  child.on('close', code => {
    clearTimeout(timeout);
    job.child = null;
    if (job.done) return;
    job.done = true;
    if (job.state === 'cancelled') return;
    if (code === 0) {
      job.state = 'success';
      job.message = '登录成功';
      job.qrPath = '';
      return;
    }
    const clean = stripAnsi(job.output).trim();
    const lines = clean.split('\n').map(l => l.trim()).filter(Boolean);
    let message = '';
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].endsWith('.png')) continue;
      const match = /^[a-z_]+:\s*(.+)$/i.exec(lines[i]);
      message = match ? match[1] : lines[i];
      break;
    }
    job.state = 'error';
    job.message = message || `登录失败（退出码 ${code}）`;
  });
  loginJob = job;
  return job;
}

async function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString()); } catch { throw Object.assign(new Error('请求格式错误'), { status: 400 }); }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

function fail(res, error) {
  sendJson(res, error.status || 500, { ok: false, error: error.message || '服务错误', message: error.message || '服务错误' });
}

function checkId(value) {
  const id = String(value || '');
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) throw Object.assign(new Error('无效的会话 ID'), { status: 400 });
  return id;
}

let modelsCache = { at: 0, value: null };

async function handleApi(req, res, url) {
  const method = req.method || 'GET';
  const pathname = url.pathname;

  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, cli: CLI, port: PORT });
  }

  if (method === 'GET' && pathname === '/api/status') {
    const [auth, version] = await Promise.all([authStatus(), runCliSimple(['--version'])]);
    const rawVersion = stripAnsi(version.stdout).trim();
    const cliVersion = (rawVersion.match(/(\d+\.\d+\.\d+)/) || [])[1] || rawVersion || 'unknown';
    return sendJson(res, 200, {
      ok: true,
      status: { platform: 'doubao-cli', profile: 'default', loggedIn: auth.loggedIn, loginRequired: auth.loginRequired, accountId: auth.accountId, accountLabel: auth.accountLabel },
      cliVersion,
      cliPath: CLI,
      nodeVersion: process.version,
      home: os.homedir(),
      hostname: os.hostname(),
      platform: process.platform,
      defaultWorkspace: defaultWorkspace(),
    });
  }

  if (method === 'GET' && pathname === '/api/models') {
    if (modelsCache.value && Date.now() - modelsCache.at < 30000) return sendJson(res, 200, { ok: true, models: modelsCache.value });
    const r = await runCli(['model', 'list', '--json'], { timeoutMs: 30000 });
    if (!r.ok) return sendJson(res, 502, { ok: false, error: r.error || '获取模型列表失败' });
    const json = extractJson(r.stdout);
    const raw = json?.result?.models || [];
    const models = raw.map(m => ({
      id: String(m.id || m.modelId || ''),
      name: m.name || m.id || '模型',
      is_default: !!m.is_default,
      efforts: Array.isArray(m.efforts) ? m.efforts.map(e => (typeof e === 'string' ? e : e.level)).filter(Boolean) : [],
      default_effort: m.default_effort || m.defaultEffort || '',
      available: true,
    })).filter(m => m.id);
    modelsCache = { at: Date.now(), value: models };
    return sendJson(res, 200, { ok: true, models });
  }

  if (method === 'GET' && pathname === '/api/usage') {
    return sendJson(res, 501, { ok: false, error: '当前豆包 CLI 2.41 不提供用量查询接口' });
  }
  if (method === 'GET' && pathname === '/api/model') {
    return sendJson(res, 200, { ok: true, model: modelsCache.value?.[0] || null });
  }

  if (method === 'GET' && pathname === '/api/projects') {
    return sendJson(res, 200, { ok: true, projects: [] });
  }
  if (method === 'POST' && pathname === '/api/projects') {
    return sendJson(res, 501, { ok: false, error: '当前豆包 CLI 2.41 不支持项目功能' });
  }

  if (method === 'GET' && pathname === '/api/sessions') {
    const archived = url.searchParams.get('archived') === '1';
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 60));
    try {
      const sessions = await listSessions(archived, limit);
      return sendJson(res, 200, { ok: true, source: 'cli', sessions });
    } catch (error) {
      return sendJson(res, error.status || 502, { ok: false, error: error.message });
    }
  }

  if (method === 'POST' && pathname === '/api/sessions') {
    const body = await readJson(req);
    const message = String(body.message || '').trim();
    if (!message) throw Object.assign(new Error('消息不能为空'), { status: 400 });
    const workspace = String(body.workspace || '').trim() || defaultWorkspace();
    if (!path.isAbsolute(workspace) || !fs.existsSync(workspace)) throw Object.assign(new Error('工作目录不存在，请重新选择'), { status: 400 });
    if (body.permission === 'FullAccess' && body.confirmFullAccess !== true) {
      return sendJson(res, 409, { ok: false, error: 'FULL_ACCESS_CONFIRMATION_REQUIRED', message: '选择“全部允许”需要先确认授权' });
    }
    const options = { workspace, model: body.model || '', effort: body.effort || body.reasoning || '', permission: body.permission || 'AskOnRisk' };
    const job = startJob(buildTaskArgs(message, options), options);
    const ok = await waitForStart(job, 60000);
    if (!ok) {
      try { job.child && job.child.kill('SIGTERM'); } catch {}
      return sendJson(res, 504, { ok: false, error: '启动豆包 CLI 超时，请检查终端里的 doubao 是否可以正常运行' });
    }
    if (job.status === 'failed' && !job.sessionId) {
      return sendJson(res, 502, { ok: false, error: job.error || '任务启动失败' });
    }
    if (job.sessionId) setMeta(job.sessionId, { title: message.replace(/\s+/g, ' ').slice(0, 20), cwd: workspace, updatedAt: Math.floor(Date.now() / 1000), model: options.model });
    return sendJson(res, 200, { ok: true, result: { ...jobSnapshot(job, ''), mode: 'work', accepted: true } });
  }

  const sessionMatch = /^\/api\/sessions\/([^/]+)(?:\/(messages|status|stop|rename|pin|unpin|archive|unarchive|send|delete))?$/.exec(pathname);
  if (sessionMatch) {
    const id = checkId(sessionMatch[1]);
    const action = sessionMatch[2] || '';
    if (method === 'GET' && action === 'messages') {
      const meta = loadMeta()[id] || {};
      const r = await runCli(['--export', id], { timeoutMs: 30000, cwd: meta.cwd || defaultWorkspace() });
      if (!r.ok) {
        if (/不存在|not found/i.test(r.error || '')) return sendJson(res, 200, { ok: true, messages: [] });
        return sendJson(res, 502, { ok: false, error: r.error || '读取会话失败' });
      }
      const pairs = extractJsonArray(r.stdout) || [];
      const messages = [];
      pairs.forEach((pair, index) => {
        if (!pair || typeof pair !== 'object') return;
        const query = typeof pair.query === 'string' ? pair.query : (pair.query == null ? '' : JSON.stringify(pair.query));
        let response = pair.response;
        if (response && typeof response === 'object') {
          if (typeof response.content === 'string') response = response.content;
          else if (typeof response.text === 'string') response = response.text;
          else response = JSON.stringify(response);
        }
        if (query && String(query).trim()) messages.push({ role: 'user', text: String(query), messageId: `u${index}` });
        if (response && String(response).trim()) messages.push({ role: 'assistant', text: String(response), messageId: `a${index}` });
      });
      return sendJson(res, 200, { ok: true, conversationId: id, messages });
    }
    if (method === 'GET' && action === 'status') {
      const runId = url.searchParams.get('run');
      let job = runId ? runs.get(runId) : null;
      if (!job) job = latestRunFor(id);
      if (!job) {
        return sendJson(res, 200, { ok: true, platform: 'doubao-cli', conversationId: id, status: 'failed', progress: '', tasks: null, pending: [], artifacts: [], reply: null, message: '任务状态已失效（本地服务可能已重启），请重新发送消息。' });
      }
      return sendJson(res, 200, { ok: true, ...jobSnapshot(job, id) });
    }
    if (method === 'POST' && action === 'send') {
      const body = await readJson(req);
      const message = String(body.message || '').trim();
      if (!message) throw Object.assign(new Error('消息不能为空'), { status: 400 });
      const meta = loadMeta()[id] || {};
      const workspace = String(body.workspace || meta.cwd || '').trim() || defaultWorkspace();
      if (!path.isAbsolute(workspace) || !fs.existsSync(workspace)) throw Object.assign(new Error('工作目录不存在，请重新选择'), { status: 400 });
      if (body.permission === 'FullAccess' && body.confirmFullAccess !== true) {
        return sendJson(res, 409, { ok: false, error: 'FULL_ACCESS_CONFIRMATION_REQUIRED', message: '选择“全部允许”需要先确认授权' });
      }
      const options = { resume: id, workspace, model: body.model || '', effort: body.effort || body.reasoning || '', permission: body.permission || 'AskOnRisk' };
      const job = startJob(buildTaskArgs(message, options), options);
      job.sessionId = id;
      const ok = await waitForStart(job, 60000);
      if (!ok) {
        try { job.child && job.child.kill('SIGTERM'); } catch {}
        return sendJson(res, 504, { ok: false, error: '启动豆包 CLI 超时' });
      }
      if (job.status === 'failed' && !job.resultSeen) {
        return sendJson(res, 502, { ok: false, error: job.error || '发送任务失败' });
      }
      return sendJson(res, 200, { ok: true, result: { ...jobSnapshot(job, id), accepted: true } });
    }
    if (method === 'POST' && action === 'stop') {
      const body = await readJson(req);
      const job = (body.runId && runs.get(body.runId)) || latestRunFor(id);
      if (!job || !job.child) return sendJson(res, 200, { ok: true, status: job ? job.status : 'unknown', stopped: false });
      job.stopping = true;
      const child = job.child;
      try { child.kill('SIGTERM'); } catch {}
      setTimeout(() => {
        try { if (job.child === child) child.kill('SIGKILL'); } catch {}
        if (job.status === 'running') finishTerminal(job, 'cancelled', job.streamText || '', '');
      }, 2500);
      return sendJson(res, 200, { ok: true, status: 'cancelled', stopped: true, runId: job.runId });
    }
    if (method === 'POST' && action === 'rename') {
      const body = await readJson(req);
      const title = String(body.title || '').trim();
      if (!title) throw Object.assign(new Error('标题不能为空'), { status: 400 });
      if (title.length > 20) throw Object.assign(new Error('CLI 会话名称不能超过 20 个字符'), { status: 400 });
      const meta = loadMeta()[id] || {};
      const r = await runCli(['rename', id, title], { timeoutMs: 30000, cwd: meta.cwd || defaultWorkspace() });
      if (!r.ok) return sendJson(res, 502, { ok: false, error: r.error || '重命名失败' });
      setMeta(id, { title });
      return sendJson(res, 200, { ok: true, verified: true, changed: true });
    }
    if (method === 'POST' && action === 'delete') {
      const meta = loadMeta()[id] || {};
      const r = await runCli(['delete', id, '--yes'], { timeoutMs: 30000, cwd: meta.cwd || defaultWorkspace() });
      if (!r.ok) return sendJson(res, 502, { ok: false, error: r.error || '删除失败' });
      removeMeta(id);
      return sendJson(res, 200, { ok: true, verified: true, changed: true });
    }
    if (method === 'POST' && ['pin', 'unpin', 'archive', 'unarchive'].includes(action)) {
      const meta = loadMeta();
      let info = meta[id] || { title: '新会话', cwd: '', updatedAt: Math.floor(Date.now() / 1000) };
      if (action === 'pin') info = { ...info, pinned: true };
      if (action === 'unpin') info = { ...info, pinned: false };
      if (action === 'archive') info = { ...info, archived: true, archivedAt: Date.now() };
      if (action === 'unarchive') info = { ...info, archived: false };
      meta[id] = info;
      saveMeta(meta);
      return sendJson(res, 200, { ok: true, verified: true, changed: true });
    }
  }

  if (method === 'POST' && pathname === '/api/login') {
    const job = startLogin();
    return sendJson(res, 200, { ok: true, state: job.state, message: job.message });
  }
  if (method === 'GET' && pathname === '/api/login/state') {
    if (!loginJob) return sendJson(res, 200, { ok: true, state: 'idle', message: '尚未登录' });
    const qrUrl = loginJob.qrPath && fs.existsSync(loginJob.qrPath) ? `/api/login/qr?t=${loginJob.startedAt}` : null;
    return sendJson(res, 200, { ok: true, state: loginJob.state, qrUrl, message: loginJob.message });
  }
  if (method === 'GET' && pathname === '/api/login/qr') {
    if (!loginJob || !loginJob.qrPath) { res.writeHead(404); res.end('no qr'); return; }
    let stat;
    try { stat = await fsp.stat(loginJob.qrPath); } catch { res.writeHead(404); res.end('no qr'); return; }
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': stat.size, 'cache-control': 'no-store' });
    fs.createReadStream(loginJob.qrPath).pipe(res);
    return;
  }
  if (method === 'DELETE' && pathname === '/api/login') {
    if (loginJob && loginJob.child) {
      loginJob.state = 'cancelled';
      loginJob.message = '已取消登录';
      loginJob.done = true;
      const child = loginJob.child;
      loginJob.child = null;
      try { child.kill('SIGTERM'); } catch {}
    } else if (loginJob) {
      loginJob.state = 'cancelled';
      loginJob.message = '已取消登录';
    }
    return sendJson(res, 200, { ok: true });
  }
  if (method === 'POST' && pathname === '/api/logout') {
    if (loginJob && loginJob.child) {
      try { loginJob.child.kill('SIGTERM'); } catch {}
    }
    loginJob = null;
    const r = await runCli(['logout'], { timeoutMs: 30000 });
    if (!r.ok) return sendJson(res, 502, { ok: false, error: r.error || '退出登录失败' });
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'POST' && pathname === '/api/upload') {
    const rawName = String(url.searchParams.get('name') || 'file');
    const name = path.basename(rawName).replace(/[\u0000-\u001f]/g, '').slice(0, 180) || 'file';
    const buffer = await readBody(req, MAX_UPLOAD);
    await fsp.mkdir(UPLOAD_DIR, { recursive: true });
    const target = path.join(UPLOAD_DIR, `${Date.now()}-${randomBytes(3).toString('hex')}-${name}`);
    await fsp.writeFile(target, buffer);
    return sendJson(res, 200, { ok: true, name, path: target, size: buffer.length });
  }

  if (method === 'GET' && pathname === '/api/fs') {
    const requested = url.searchParams.get('dir') || os.homedir();
    let dir = path.resolve(requested.startsWith('~') ? path.join(os.homedir(), requested.slice(1)) : requested);
    let stat;
    try { stat = await fsp.stat(dir); } catch { dir = os.homedir(); stat = await fsp.stat(dir); }
    if (!stat.isDirectory()) dir = path.dirname(dir);
    let entries = [];
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch (error) { throw Object.assign(new Error(`无法读取目录：${error.message}`), { status: 400 }); }
    const dirs = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      try {
        let isDir = entry.isDirectory();
        if (entry.isSymbolicLink()) isDir = (await fsp.stat(full)).isDirectory();
        if (isDir) dirs.push({ name: entry.name, path: full });
      } catch {}
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    return sendJson(res, 200, { ok: true, dir, parent: path.dirname(dir), home: os.homedir(), dirs });
  }

  if (method === 'POST' && pathname === '/api/fs/mkdir') {
    const body = await readJson(req);
    const target = String(body.path || '').trim();
    if (!target || !path.isAbsolute(target)) throw Object.assign(new Error('请输入绝对路径'), { status: 400 });
    await fsp.mkdir(target, { recursive: true });
    return sendJson(res, 200, { ok: true, path: target });
  }

  if (method === 'GET' && pathname === '/api/local-file') {
    const target = url.searchParams.get('path') || '';
    if (!target || !path.isAbsolute(target)) throw Object.assign(new Error('无效的文件路径'), { status: 400 });
    let stat;
    try { stat = await fsp.stat(target); } catch { throw Object.assign(new Error('文件不存在'), { status: 404 }); }
    if (!stat.isFile()) throw Object.assign(new Error('不是文件'), { status: 400 });
    const ext = path.extname(target).toLowerCase();
    const download = url.searchParams.get('download') === '1';
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'content-length': stat.size,
      'content-disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(path.basename(target))}`,
      'cache-control': 'no-store',
    });
    fs.createReadStream(target).pipe(res);
    return;
  }

  throw Object.assign(new Error('接口不存在'), { status: 404 });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || HOST}`);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const filePath = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^([/\\])+/, ''));
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    let stat;
    try { stat = await fsp.stat(filePath); } catch { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('404'); return; }
    if (!stat.isFile()) { res.writeHead(404); res.end('404'); return; }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'content-length': stat.size,
      'cache-control': ext === '.html' || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=86400',
    });
    fs.createReadStream(filePath).pipe(res);
  } catch (error) {
    if (res.headersSent) {
      try { res.end(); } catch {}
      return;
    }
    fail(res, error);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Doubao Work GUI: http://${HOST}:${PORT}`);
  console.log(`CLI: ${CLI}`);
});