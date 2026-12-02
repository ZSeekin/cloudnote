import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const initSqlJs = require('sql.js');
const sourcePath = process.env.TOPIC_APP_PATH;
assert.ok(sourcePath, 'Set TOPIC_APP_PATH to the real topic-collab/server/index.mjs');
process.env.SECURE_COOKIE = 'false';
const { createApp } = await import(pathToFileURL(resolve(sourcePath)));
const root = fileURLToPath(new URL('../', import.meta.url));
const PASSWORD = 'isolated-test-password-2026';
const NEXT_PASSWORD = 'isolated-changed-password-2026';
async function freePort() {
  const s = net.createServer(); s.listen(0, '127.0.0.1'); await once(s, 'listening');
  const port = s.address().port; await new Promise(r => s.close(r)); return port;
}
function cookieFrom(headers) { return headers.getSetCookie().map(v => v.split(';')[0]).filter(v => !v.endsWith('=')).join('; '); }
async function fixture(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'cloudnote-central-auth-'));
  const source = createApp({ dataDir: join(dir, 'topic') });
  source.server.listen(0, '127.0.0.1'); await once(source.server, 'listening');
  const sourceBase = 'http://127.0.0.1:' + source.server.address().port;
  const port = await freePort(); const base = 'http://127.0.0.1:' + port;
  let child, errors = '', sourceClosed = false;
  async function request(at, path, method = 'GET', body, cookie = '', extra = {}) {
    const response = await fetch(at + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...extra }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json(), cookie: cookieFrom(response.headers), headers: response.headers };
  }
  const topic = (...args) => request(sourceBase, ...args);
  const cloud = (...args) => request(base, ...args);
  const admin = await topic('/api/setup', 'POST', { name: '隔离管理员', password: PASSWORD });
  assert.equal(admin.status, 200);
  async function start() {
    child = spawn(process.env.CLOUDNOTE_NODE || process.execPath, ['server.js'], { cwd: root, env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), TOPIC_AUTH_URL: sourceBase, DATA_DIR: join(dir, 'cloud-data'), UPLOAD_DIR: join(dir, 'uploads'), SECURE_COOKIE: options.secure ? 'true' : 'false' }, stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.on('data', c => { errors += c; });
    for (let attempt = 0; attempt < 100; attempt++) {
      try { if ((await cloud('/api/health')).status === 200) return; } catch (_) {}
      if (child.exitCode !== null) throw new Error('CloudNote failed: ' + errors);
      await new Promise(r => setTimeout(r, 30));
    }
    throw new Error('CloudNote startup timed out: ' + errors);
  }
  async function stop() {
    if (child && child.exitCode === null) { const done = once(child, 'exit'); child.kill('SIGTERM'); await done; }
  }
  async function stopSource() {
    if (sourceClosed) return;
    sourceClosed = true; source.server.closeAllConnections();
    await new Promise(r => source.server.close(r)); source.store.close();
  }
  t.after(async () => { await stop(); await stopSource(); await rm(dir, { recursive: true, force: true }); });
  await start();
  async function member(name = '隔离成员', status = 'approved') {
    const account = await topic('/api/admin/accounts', 'POST', { name, password: PASSWORD, role: 'user' }, admin.cookie);
    assert.equal(account.status, 201);
    if (status === 'rejected') await topic('/api/admin/accounts/' + account.body.account.accountId, 'PATCH', { status }, admin.cookie);
    return account.body.account;
  }
  async function database() { const SQL = await initSqlJs(); const { readFile } = await import('node:fs/promises'); return new SQL.Database(await readFile(join(dir, 'cloud-data', 'lite-doc.db'))); }
  return { cloud, topic, admin, source, member, stop, start, stopSource, database, base };
}

test('same source credentials and stable account ID; no local identity records or password storage; independent logout', async t => {
  const f = await fixture(t);
  const account = await f.member();
  const login = await f.cloud('/api/auth/login', 'POST', { name: account.name, password: PASSWORD });
  assert.equal(login.status, 200); assert.equal(login.body.user.id, 'topic:' + account.accountId);
  assert.equal(login.body.user.nickname, account.name);
  assert.match(login.headers.getSetCookie()[0], /HttpOnly; SameSite=Lax/);
  assert.doesNotMatch(login.headers.getSetCookie()[0], /Domain=/);
  assert.equal(f.source.store.db.prepare('SELECT COUNT(*) n FROM accounts').get().n, 2);
  const doc = await f.cloud('/api/docs', 'POST', { title: '统一账号文档', html: '<p>保留内容</p>' }, login.cookie);
  assert.equal(doc.status, 200); assert.equal(doc.body.owner_id, login.body.user.id);
  await f.stop(); const db = await f.database();
  assert.deepEqual(db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('users','identities','sessions','phone_codes')"), []);
  db.close(); await f.start();
  assert.equal((await f.cloud('/api/docs/' + doc.body.id, 'GET', undefined, login.cookie)).status, 200);
  assert.equal((await f.cloud('/api/auth/logout', 'POST', {}, login.cookie)).status, 200);
  assert.equal((await f.cloud('/api/docs', 'GET', undefined, login.cookie)).status, 401);
  assert.equal((await f.topic('/api/session', 'GET', undefined, f.admin.cookie)).body.user.role, 'admin');
});

test('pending/rejected accounts cannot log in; approval becomes effective immediately; later rejection revokes CloudNote', async t => {
  const f = await fixture(t);
  const pending = await f.topic('/api/register', 'POST', { name: '等待审核', password: PASSWORD });
  assert.equal(pending.status, 201);
  const blocked = await f.cloud('/api/auth/login', 'POST', { name: '等待审核', password: PASSWORD });
  assert.equal(blocked.status, 403); assert.equal(blocked.body.code, 'ACCOUNT_PENDING'); assert.equal(blocked.cookie, '');
  const path = '/api/admin/accounts/' + pending.body.user.accountId;
  await f.topic(path, 'PATCH', { status: 'approved' }, f.admin.cookie);
  const login = await f.cloud('/api/auth/login', 'POST', { name: '等待审核', password: PASSWORD });
  assert.equal(login.status, 200);
  await f.topic(path, 'PATCH', { status: 'rejected' }, f.admin.cookie);
  assert.equal((await f.cloud('/api/docs', 'GET', undefined, login.cookie)).status, 401);
  const rejected = await f.cloud('/api/auth/login', 'POST', { name: '等待审核', password: PASSWORD });
  assert.equal(rejected.status, 403); assert.equal(rejected.body.code, 'ACCOUNT_REJECTED');
});

test('source rename, password reset, and role changes invalidate existing sessions without losing document ownership', async t => {
  const f = await fixture(t); const a = await f.member(); const path = '/api/admin/accounts/' + a.accountId;
  const first = await f.cloud('/api/auth/login', 'POST', { name: a.name, password: PASSWORD });
  const doc = await f.cloud('/api/docs', 'POST', { title: '稳定归属' }, first.cookie);
  await f.topic(path, 'PATCH', { name: '更名后的成员' }, f.admin.cookie);
  assert.equal((await f.cloud('/api/docs', 'GET', undefined, first.cookie)).status, 401);
  assert.equal((await f.cloud('/api/auth/login', 'POST', { name: a.name, password: PASSWORD })).status, 401);
  const renamed = await f.cloud('/api/auth/login', 'POST', { name: '更名后的成员', password: PASSWORD });
  assert.equal(renamed.body.user.id, first.body.user.id);
  assert.equal((await f.cloud('/api/docs/' + doc.body.id, 'GET', undefined, renamed.cookie)).status, 200);
  await f.topic(path + '/reset-password', 'POST', { password: NEXT_PASSWORD }, f.admin.cookie);
  assert.equal((await f.cloud('/api/docs', 'GET', undefined, renamed.cookie)).status, 401);
  assert.equal((await f.cloud('/api/auth/login', 'POST', { name: '更名后的成员', password: PASSWORD })).status, 401);
  const changed = await f.cloud('/api/auth/login', 'POST', { name: '更名后的成员', password: NEXT_PASSWORD });
  assert.equal(changed.status, 200);
  await f.topic(path, 'PATCH', { role: 'admin' }, f.admin.cookie);
  assert.equal((await f.cloud('/api/docs', 'GET', undefined, changed.cookie)).status, 401);
  const promoted = await f.cloud('/api/auth/login', 'POST', { name: '更名后的成员', password: NEXT_PASSWORD });
  assert.equal(promoted.body.user.role, 'admin');
  assert.equal((await f.cloud('/api/docs/' + doc.body.id, 'GET', undefined, promoted.cookie)).status, 200);
});

test('source deletion blocks the old identity; a new account with a reused display name cannot claim its documents', async t => {
  const f = await fixture(t); const a = await f.member('旧姓名');
  const login = await f.cloud('/api/auth/login', 'POST', { name: a.name, password: PASSWORD });
  const doc = await f.cloud('/api/docs', 'POST', { title: '原账号文档' }, login.cookie);
  const path = '/api/admin/accounts/' + a.accountId;
  await f.topic(path, 'PATCH', { name: '归档姓名' }, f.admin.cookie);
  await f.topic(path, 'DELETE', undefined, f.admin.cookie);
  assert.equal((await f.cloud('/api/docs', 'GET', undefined, login.cookie)).status, 401);
  const replacement = await f.member('旧姓名'); assert.notEqual(replacement.accountId, a.accountId);
  const other = await f.cloud('/api/auth/login', 'POST', { name: replacement.name, password: PASSWORD });
  assert.equal((await f.cloud('/api/docs/' + doc.body.id, 'GET', undefined, other.cookie)).status, 403);
});

test('old registration, SMS, OAuth and local cookies cannot bypass the source; origins are checked', async t => {
  const f = await fixture(t);
  for (const [path, method] of [['/api/auth/register','POST'],['/api/auth/phone/code','POST'],['/api/auth/phone/verify','POST'],['/api/auth/wechat/start','GET'],['/api/auth/feishu/callback','GET']]) {
    const r = await f.cloud(path, method, method === 'POST' ? {} : undefined);
    assert.equal(r.status, 410); assert.equal(r.body.code, 'CENTRAL_ACCOUNT_ONLY');
  }
  assert.equal((await f.cloud('/api/me', 'GET', undefined, 'litedoc_sid=legacy-token')).body.user, null);
  assert.equal((await f.cloud('/api/docs', 'GET', undefined, 'litedoc_sid=legacy-token')).status, 401);
  assert.equal((await f.cloud('/api/auth/login', 'POST', { phone: '13800000000', password: PASSWORD })).status, 400);
  assert.equal((await f.cloud('/api/auth/login', 'POST', { name: '隔离管理员', password: PASSWORD }, '', { Origin: 'https://evil.example' })).status, 403);
  assert.equal(f.source.store.db.prepare('SELECT COUNT(*) n FROM accounts').get().n, 1);
});

test('source outage fails closed for signed requests and login, without deleting saved content', async t => {
  const f = await fixture(t); const a = await f.member();
  const login = await f.cloud('/api/auth/login', 'POST', { name: a.name, password: PASSWORD });
  const doc = await f.cloud('/api/docs', 'POST', { title: '故障期间保留' }, login.cookie);
  await f.stopSource();
  for (const path of ['/api/me', '/api/docs', '/api/docs/' + doc.body.id]) {
    const r = await f.cloud(path, 'GET', undefined, login.cookie); assert.equal(r.status, 503); assert.equal(r.body.code, 'IDENTITY_UNAVAILABLE');
  }
  assert.equal((await f.cloud('/api/auth/login', 'POST', { name: a.name, password: PASSWORD })).status, 503);
  assert.equal((await f.cloud('/api/health')).body.docs, 1);
});

test('sharing permissions remain in effect and authenticated author/presence names come from source', async t => {
  const f = await fixture(t); const a = await f.member();
  const login = await f.cloud('/api/auth/login', 'POST', { name: a.name, password: PASSWORD });
  const doc = await f.cloud('/api/docs', 'POST', { title: '私有与分享' }, login.cookie); const id = doc.body.id;
  assert.equal((await f.cloud('/api/docs/' + id + '/comments')).status, 403);
  const comment = await f.cloud('/api/docs/' + id + '/comments', 'POST', { cid: 'x', body: '真实署名', author: '冒名' }, login.cookie);
  assert.equal(comment.status, 200);
  const comments = await f.cloud('/api/docs/' + id + '/comments', 'GET', undefined, login.cookie);
  assert.equal(comments.body[0].author, a.name);
  assert.equal((await f.cloud('/api/comments/' + comment.body.id, 'DELETE')).status, 403);
  assert.equal((await f.cloud('/api/comments/' + comment.body.id + '/resolve', 'POST', {})).status, 403);
  assert.equal((await f.cloud('/api/docs/' + id + '/presence', 'POST', { userId: 'fake' })).status, 403);
  // Sharing now requires the team's eight complete evidence records.
  const fd=new FormData();fd.append('file',new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1sAAAAASUVORK5CYII=','base64')],{type:'image/png'}),'proof.png');
  const uploaded=await fetch(f.base+'/api/docs/'+id+'/research-assets',{method:'POST',headers:{Cookie:login.cookie},body:fd});assert.equal(uploaded.status,201);const asset=await uploaded.json();
  const w=doc.body.workflow;w.references=['product','competitor','capability'].flatMap(category=>[0,1].map(i=>({id:category+i,kind:'content',format:'simple',category,title:'参考',url:'https://example.com/'+category+'/'+i,comparison:'约5倍',insight:'真实场景',contentAssets:[],baselineAssets:[asset.id]}))).concat([0,1].map(i=>({id:'index'+i,kind:'index',query:'关键词'+i,indexValue:'500万',observedAt:'2026-12-02',insight:'相关需求',contentAssets:[asset.id],baselineAssets:[]})));
  assert.equal((await f.cloud('/api/docs/'+id,'PUT',{baseRev:doc.body.rev,workflow:w},login.cookie)).status,200);
  assert.equal((await f.cloud('/api/docs/' + id + '/share', 'PUT', { mode: 'view' }, login.cookie)).status,200);
  assert.equal((await f.cloud('/api/docs/' + id)).status, 200);
  assert.equal((await f.cloud('/api/docs/' + id + '/comments', 'POST', { cid: 'guest', body: '访客评论', author: '访客' })).status, 200);
  const second = await f.member('另一成员');
  const other = await f.cloud('/api/auth/login', 'POST', { name: second.name, password: PASSWORD });
  assert.equal((await f.cloud('/api/docs/' + id, 'GET', undefined, other.cookie)).body.can_edit, false);
  await f.cloud('/api/docs/' + id + '/share', 'PUT', { mode: 'edit' }, login.cookie);
  assert.equal((await f.cloud('/api/docs/' + id, 'GET', undefined, other.cookie)).body.can_edit, true);
  assert.equal((await f.cloud('/api/docs/' + id)).body.can_edit, false);
});

test('production cookie is host-only, HttpOnly and Secure; login does not disclose upstream token in JSON', async t => {
  const f = await fixture(t, { secure: true }); const a = await f.member();
  const login = await f.cloud('/api/auth/login', 'POST', { name: a.name, password: PASSWORD });
  assert.equal(login.status, 200);
  assert.match(login.headers.getSetCookie()[0], /^__Host-cloudnote_auth=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/);
  assert.doesNotMatch(JSON.stringify(login.body), /password|token|scrypt\$/);
  assert.equal((await f.cloud('/api/me', 'GET', undefined, login.cookie)).body.user.id, login.body.user.id);
});
