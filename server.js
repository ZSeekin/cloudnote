'use strict';
/**
 * 云笺 CloudNote · 服务端（分享 / 多人协作 / 划线评论）
 * Node + Express + sql.js（纯 WASM 的 SQLite，无需编译原生模块）
 * 数据库文件：./data/lite-doc.db（标准 SQLite 格式）
 * 媒体文件（图片/动图/视频）：./uploads，以 URL 形式在文档中引用。
 */
const path = require('path');
const fs = require('fs');
const express = require('express');
const multer = require('multer');
const initSqlJs = require('sql.js');

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = __dirname;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(ROOT, 'uploads'));
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const DB_PATH = path.join(DATA_DIR, 'lite-doc.db');

const topicAuth = require('./topic-auth').createTopicAuth();

/* ---------- 数据库（sql.js / SQLite） ---------- */
let db = null;
let persistTimer = null;

function persistNow() {
  if (!db) return;
  fs.writeFileSync(DB_PATH + '.tmp', Buffer.from(db.export()));
  fs.renameSync(DB_PATH + '.tmp', DB_PATH);
}
function schedulePersist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(persistNow, 300);
}
function all(sql, params) {
  const stmt = db.prepare(sql);
  if (params) stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}
function get(sql, params) { return all(sql, params)[0] || null; }
function run(sql, params) { db.run(sql, params || []); schedulePersist(); }

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ---------- 身份由选题协作台实时校验，云笺不保存账号或密码 ---------- */
function getSessionUser(req) { return req.topicUser || null; }

/* ---------- 在线状态（内存，15 秒超时） ---------- */
const presence = new Map(); // docId -> Map(userId -> {name, color, ts})
const PRESENCE_TTL = 15000;
function touchPresence(docId, u) {
  if (!presence.has(docId)) presence.set(docId, new Map());
  const m = presence.get(docId);
  const now = Date.now();
  m.set(u.userId, { name: u.name, color: u.color, ts: now });
  const others = [];
  m.forEach((v, k) => {
    if (now - v.ts > PRESENCE_TTL) m.delete(k);
    else if (k !== u.userId) others.push({ userId: k, name: v.name, color: v.color });
  });
  return others;
}

/* ---------- 应用 ---------- */
const app = express();
app.use(express.json({ limit: '20mb' }));
app.use('/api', topicAuth.middleware);
app.use(express.static(path.join(ROOT, 'public')));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '30d', immutable: true }));

/* 分享页路由 */
app.get('/share/:id', (req, res) => res.sendFile(path.join(ROOT, 'public', 'share.html')));

/* ---------- 媒体上传 ---------- */
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    let ext = path.extname(file.originalname || '').slice(0, 10).toLowerCase().replace(/[^a-z0-9.]/g, '');
    cb(null, uid() + ext);
  }
});
const upload = multer({ storage, limits: { fileSize: 200 * 1024 * 1024 } });

app.post('/api/upload', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'no file' });
  res.json({
    url: '/uploads/' + req.file.filename,
    name: req.file.originalname,
    size: req.file.size,
    type: req.file.mimetype
  });
});

/* ---------- 文档权限模型 ----------
 * 创建：必须登录；文档默认私有（share_mode='off'）只有作者可见。
 * 读：作者本人 或 已开启分享（view/edit）；owner_id 为空的为历史匿名文档，保持公开。
 * 写：作者本人；或 share_mode='edit' 且已登录的协作者；历史匿名文档不限制。
 * 删除/分享设置：仅作者（历史匿名文档保持原开放行为）。
 */
function isOwner(doc, u) { return !!(u && doc.owner_id && doc.owner_id === u.id); }
function canReadDoc(doc, u) {
  if (!doc) return false;
  if (isOwner(doc, u) || !doc.owner_id) return true;
  return doc.share_mode !== 'off';
}
function canWriteDoc(doc, u) {
  if (!doc) return false;
  if (isOwner(doc, u) || !doc.owner_id) return true;
  return doc.share_mode === 'edit' && !!u;
}
function canManageDoc(doc, u) {
  if (!doc) return false;
  if (!doc.owner_id) return true; // 历史匿名文档
  return isOwner(doc, u);
}

const workflow = require('./article-workflow').installWorkflow({app, all, get, run, persistNow, user:getSessionUser, canWriteDoc, canReadDoc, isOwner, dataDir:DATA_DIR});

/* ---------- 文档 CRUD（带版本号 rev，支持协作冲突检测） ---------- */
app.get('/api/docs', (req, res) => {
  const u = getSessionUser(req);
  if (!u) return res.status(401).json({ error: 'login_required' });
  const docs=all('SELECT id,title,updated,owner_id,share_mode FROM docs ORDER BY updated DESC').filter(d=>isOwner(d,u));
  res.json(docs.map(d=>{const w=workflow.flow(d.id);return {...d,stage:w.stage};}));
});

app.get('/api/docs/:id', (req, res) => {
  const u = getSessionUser(req);
  const row = get('SELECT * FROM docs WHERE id = ?', [req.params.id]);
  if (!row) return res.status(404).json({ error: 'not found' });
  if (!canReadDoc(row, u)) return res.status(403).json({ error: 'no_permission' });
  row.can_edit = canWriteDoc(row, u);
  row.is_owner = isOwner(row, u) || !row.owner_id;
  res.json(workflow.enrich(row,u));
});

/* 轻量轮询：只返回版本号等元数据 */
app.get('/api/docs/:id/meta', (req, res) => {
  const u = getSessionUser(req);
  const row = get('SELECT id, rev, updated, share_mode, owner_id FROM docs WHERE id = ?', [req.params.id]);
  if (!row) return res.status(404).json({ error: 'not found' });
  if (!canReadDoc(row, u)) return res.status(403).json({ error: 'no_permission' });
  res.json({ rev: row.rev, updated: row.updated, share_mode: row.share_mode, can_edit: canWriteDoc(row, u) });
});

app.post('/api/docs', (req, res) => {
  const u = getSessionUser(req);
  if (!u) return res.status(401).json({ error: 'login_required' });
  const b = req.body || {};
  const id = uid();
  run("INSERT INTO docs (id, title, html, updated, rev, share_mode, owner_id) VALUES (?, ?, ?, ?, 0, 'off', ?)",
    [id, String(b.title || ''), String(b.html || ''), Date.now(), u.id]);
  workflow.create(id, !!b.html);
  const row = get('SELECT * FROM docs WHERE id = ?', [id]);
  row.can_edit = true; row.is_owner = true;
  res.json(workflow.enrich(row,u));
});

/* 记录浏览（登录用户记到账号，匿名记到浏览器标识） */
app.post('/api/docs/:id/view', (req, res) => {
  const u = getSessionUser(req);
  const doc = get('SELECT id, owner_id, share_mode FROM docs WHERE id = ?', [req.params.id]);
  if (!doc || !canReadDoc(doc, u)) return res.status(403).json({ error: 'no_permission' });
  const anonKey = String((req.body || {}).anonKey || '').slice(0, 60);
  const key = u ? 'u:' + u.id : (anonKey ? 'a:' + anonKey : null);
  if (!key) return res.json({ ok: true });
  run('INSERT INTO views (userKey, docId, viewed_at) VALUES (?, ?, ?) ' +
      'ON CONFLICT(userKey, docId) DO UPDATE SET viewed_at = excluded.viewed_at',
    [key, req.params.id, Date.now()]);
  schedulePersist();
  res.json({ ok: true });
});

/* 保存：带 baseRev 时检测冲突（409），不带则强制覆盖（后保存者胜） */
app.put('/api/docs/:id', (req, res) => {
  const b = req.body || {};
  const u = getSessionUser(req);
  const row = get('SELECT id, title, html, rev, owner_id, share_mode FROM docs WHERE id = ?', [req.params.id]);
  if (!row) return res.status(404).json({ error: 'not found' });
  if (!canWriteDoc(row, u)) {
    if (!u && row.share_mode === 'edit') return res.status(401).json({ error: 'login_required' });
    return res.status(403).json({ error: 'no_permission' });
  }
  if (b.baseRev !== undefined && b.baseRev !== null && Number(b.baseRev) !== row.rev) {
    return res.status(409).json({ error: 'conflict', rev: row.rev });
  }
  if(row.share_mode!=='off'){
    const items=workflow.sharingRequirements(workflow.flow(row.id),{html:b.html===undefined?row.html:String(b.html)});
    if(items.length)return res.status(422).json({error:'分享中的文章需保留完整调研与至少 3 个初稿标题；可先关闭分享再保存未完成内容',items});
  }
  const newRev = row.rev + 1;
  run('UPDATE docs SET title = COALESCE(?, title), html = COALESCE(?, html), updated = ?, rev = ? WHERE id = ?',
    [b.title === undefined ? null : String(b.title),
     b.html === undefined ? null : String(b.html),
     Date.now(), newRev, req.params.id]);
  persistNow();
  res.json({ ok: true, updated: Date.now(), rev: newRev });
});

/* 分享设置：off / view / edit（仅作者） */
app.put('/api/docs/:id/share', (req, res) => {
  const u = getSessionUser(req);
  const mode = (req.body && req.body.mode) || 'off';
  if (['off', 'view', 'edit'].indexOf(mode) < 0) return res.status(400).json({ error: 'bad mode' });
  const row = get('SELECT id, owner_id, share_mode, html FROM docs WHERE id = ?', [req.params.id]);
  if (!row) return res.status(404).json({ error: 'not found' });
  if (!canManageDoc(row, u)) return res.status(403).json({ error: 'no_permission' });
  if(mode!=='off'){
    const items=workflow.sharingRequirements(workflow.flow(row.id),{html:row.html,stage:(req.body||{}).stage});
    if(items.length)return res.status(422).json({error:'开启分享前，请补齐调研与标题',items});
  }
  run('UPDATE docs SET share_mode = ? WHERE id = ?', [mode, req.params.id]);
  persistNow();
  res.json({ ok: true, mode });
});

app.delete('/api/docs/:id', (req, res) => {
  const u = getSessionUser(req);
  const row = get('SELECT id, owner_id FROM docs WHERE id = ?', [req.params.id]);
  if (!row) return res.status(404).json({ error: 'not found' });
  if (!canManageDoc(row, u)) return res.status(403).json({ error: 'no_permission' });
  run('DELETE FROM docs WHERE id = ?', [req.params.id]);
  run('DELETE FROM comments WHERE docId = ?', [req.params.id]);
  run('DELETE FROM article_workflows WHERE doc_id = ?', [req.params.id]);
  run('DELETE FROM article_reviews WHERE doc_id = ?', [req.params.id]);
  persistNow();
  res.json({ ok: true });
});

/* ---------- 划线评论 ---------- */
app.get('/api/docs/:id/comments', (req, res) => {
  const doc = get('SELECT id, owner_id, share_mode FROM docs WHERE id = ?', [req.params.id]);
  if (!doc || !canReadDoc(doc, getSessionUser(req))) return res.status(403).json({ error: 'no_permission' });
  const scope=req.query.scope==='outline'?'outline':'draft';
  res.json(all('SELECT * FROM comments WHERE docId = ? AND scope = ? ORDER BY created ASC', [req.params.id,scope]));
});

app.post('/api/docs/:id/comments', (req, res) => {
  const b = req.body || {};
  if (!b.body || !b.cid) return res.status(400).json({ error: 'body & cid required' });
  const u = getSessionUser(req);
  const row = get('SELECT id, owner_id, share_mode FROM docs WHERE id = ?', [req.params.id]);
  if (!row) return res.status(404).json({ error: 'not found' });
  if (!canReadDoc(row, u)) return res.status(403).json({ error: 'no_permission' });
  const scope=b.scope==='outline'?'outline':'draft';
  const id = uid();
  run('INSERT INTO comments (id, docId, cid, quote, body, author, color, created, scope) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, req.params.id, String(b.cid), String(b.quote || '').slice(0, 500),
     String(b.body).slice(0, 2000), u ? u.nickname : String(b.author || '匿名'), String(b.color || '#8f959e'), Date.now(), scope]);
  persistNow();
  res.json({ ok: true, id });
});

app.post('/api/comments/:id/resolve', (req, res) => {
  const b = req.body || {};
  const row = get('SELECT id, docId FROM comments WHERE id = ?', [req.params.id]);
  if (!row) return res.status(404).json({ error: 'not found' });
  const u = getSessionUser(req);
  const doc = get('SELECT id, owner_id, share_mode FROM docs WHERE id = ?', [row.docId]);
  if (!doc || !canWriteDoc(doc, u)) return res.status(403).json({ error: 'no_permission' });
  run('UPDATE comments SET resolved = 1, resolved_at = ?, resolved_by = ?, after_text = ? WHERE id = ?',
    [Date.now(), u ? u.nickname : String(b.resolvedBy || '').slice(0, 60), String(b.after || '').slice(0, 500), req.params.id]);
  persistNow();
  res.json({ ok: true });
});

app.delete('/api/comments/:id', (req, res) => {
  const row = get('SELECT docId FROM comments WHERE id = ?', [req.params.id]);
  const doc = row && get('SELECT id, owner_id, share_mode FROM docs WHERE id = ?', [row.docId]);
  if (!doc || !canWriteDoc(doc, getSessionUser(req))) return res.status(403).json({ error: 'no_permission' });
  run('DELETE FROM comments WHERE id = ?', [req.params.id]);
  persistNow();
  res.json({ ok: true });
});

/* ---------- 在线状态 ---------- */
app.post('/api/docs/:id/presence', (req, res) => {
  const b = req.body || {};
  const u = getSessionUser(req);
  const doc = get('SELECT id, owner_id, share_mode FROM docs WHERE id = ?', [req.params.id]);
  if (!doc || !canReadDoc(doc, u)) return res.status(403).json({ error: 'no_permission' });
  if (!b.userId) return res.status(400).json({ error: 'userId required' });
  res.json({
    others: touchPresence(req.params.id, {
      userId: u ? u.id : String(b.userId),
      name: u ? u.nickname : String(b.name || '匿名'),
      color: String(b.color || '#8f959e')
    })
  });
});

/* ---------- 健康检查 ---------- */
app.get('/api/health', (req, res) =>
  res.json({ ok: true, docs: all('SELECT COUNT(*) c FROM docs')[0].c }));

/* ==================== 统一账号入口 ==================== */
app.get('/api/me', (req, res) => { res.json({user:getSessionUser(req)}); });
app.get('/api/auth/providers', (req, res) => res.json({ topic: true, phone: false, wechat: false, feishu: false, wecom: false, accountUrl: 'https://topic.midonglab.com/' }));
app.post('/api/auth/login', topicAuth.login);
app.post('/api/auth/logout', topicAuth.logout);
app.all('/api/auth/*', topicAuth.disabled);

/* ---------- 我写的 / 浏览过的（分开） ---------- */
app.get('/api/my/docs', (req, res) => {
  const u = getSessionUser(req);
  const anonKey = String(req.query.anonKey || '').slice(0, 60);
  const owned = u ? all('SELECT id, title, updated FROM docs WHERE owner_id = ? ORDER BY updated DESC', [u.id]) : [];
  const key = u ? 'u:' + u.id : (anonKey ? 'a:' + anonKey : null);
  let viewed = [];
  if (key) {
    viewed = all('SELECT d.id, d.title, d.updated, v.viewed_at FROM views v ' +
      'JOIN docs d ON d.id = v.docId WHERE v.userKey = ? ORDER BY v.viewed_at DESC LIMIT 50', [key]);
  }
  const ownedIds = new Set(owned.map((o) => o.id));
  viewed = viewed.filter((v) => !ownedIds.has(v.id));
  res.json({ owned, viewed });
});

/* ---------- 启动（含旧库迁移） ---------- */
initSqlJs().then(function (SQL) {
  db = fs.existsSync(DB_PATH) ? new SQL.Database(fs.readFileSync(DB_PATH)) : new SQL.Database();
  db.run(`CREATE TABLE IF NOT EXISTS docs (
    id     TEXT PRIMARY KEY,
    title  TEXT NOT NULL DEFAULT '',
    html   TEXT NOT NULL DEFAULT '',
    updated INTEGER NOT NULL DEFAULT 0,
    rev    INTEGER NOT NULL DEFAULT 0,
    share_mode TEXT NOT NULL DEFAULT 'off'
  )`);
  // 旧库迁移：补齐新增列
  const cols = all('PRAGMA table_info(docs)').map((c) => c.name);
  if (cols.indexOf('rev') < 0) db.run('ALTER TABLE docs ADD COLUMN rev INTEGER NOT NULL DEFAULT 0');
  if (cols.indexOf('share_mode') < 0) db.run("ALTER TABLE docs ADD COLUMN share_mode TEXT NOT NULL DEFAULT 'off'");
  if (cols.indexOf('owner_id') < 0) db.run("ALTER TABLE docs ADD COLUMN owner_id TEXT NOT NULL DEFAULT ''");
  db.run(`CREATE TABLE IF NOT EXISTS comments (
    id      TEXT PRIMARY KEY,
    docId   TEXT NOT NULL,
    cid     TEXT NOT NULL,
    quote   TEXT NOT NULL DEFAULT '',
    body    TEXT NOT NULL DEFAULT '',
    author  TEXT NOT NULL DEFAULT '',
    color   TEXT NOT NULL DEFAULT '',
    created INTEGER NOT NULL DEFAULT 0
  )`);
  // 旧库迁移：评论解决状态（归档而非删除）
  const ccols = all('PRAGMA table_info(comments)').map((c) => c.name);
  if (ccols.indexOf('resolved') < 0) {
    db.run('ALTER TABLE comments ADD COLUMN resolved INTEGER NOT NULL DEFAULT 0');
    db.run('ALTER TABLE comments ADD COLUMN resolved_at INTEGER NOT NULL DEFAULT 0');
    db.run("ALTER TABLE comments ADD COLUMN resolved_by TEXT NOT NULL DEFAULT ''");
    db.run("ALTER TABLE comments ADD COLUMN after_text TEXT NOT NULL DEFAULT ''");
  }
  db.run(`CREATE TABLE IF NOT EXISTS views (
    userKey TEXT NOT NULL, docId TEXT NOT NULL, viewed_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (userKey, docId))`);
  workflow.init();
  persistNow();
  const server = app.listen(PORT, HOST, function () {
    console.log('[lite-doc] listening on ' + HOST + ':' + PORT + ' (v2: share/collab/comments)');
  });
  function shutdown() {
    clearTimeout(persistTimer);
    persistNow();
    server.close(function () {
      clearTimeout(persistTimer);
      persistNow();
      process.exit(0);
    });
    setTimeout(function () { persistNow(); process.exit(1); }, 10000).unref();
  }
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}).catch(function (err) {
  console.error('[lite-doc] failed to init database:', err);
  process.exit(1);
});
