'use strict';

const COOKIE = process.env.SECURE_COOKIE === 'true' ? '__Host-cloudnote_auth' : 'cloudnote_topic_auth';
const TOPIC_SITE = 'https://topic.midonglab.com/';
const SESSION_SECONDS = 30 * 86400;

class AuthError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

function sessionToken(req) {
  const values = (req.headers.cookie || '').split(';').map(v => v.trim()).filter(v => v.startsWith(COOKIE + '='));
  if (values.length !== 1) return null;
  const value = values[0].slice(COOKIE.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

function cookie(res, token) {
  const secure = process.env.SECURE_COOKIE === 'true' ? '; Secure' : '';
  res.setHeader('Set-Cookie', [
    COOKIE + '=' + (token || '') + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + (token ? SESSION_SECONDS : 0) + secure,
    'litedoc_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' + secure
  ]);
}

function originCheck(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
  if (req.headers['sec-fetch-site'] === 'cross-site') throw new AuthError(403, '请从云笺页面内提交操作', 'ORIGIN_DENIED');
  if (!req.headers.origin) return;
  try {
    const protocol = process.env.SECURE_COOKIE === 'true' || req.socket.encrypted ? 'https' : 'http';
    if (new URL(req.headers.origin).origin === new URL(protocol + '://' + req.headers.host).origin) return;
  } catch (_) {}
  throw new AuthError(403, '请从云笺页面内提交操作', 'ORIGIN_DENIED');
}

function publicUser(account) {
  if (!account || typeof account.accountId !== 'string' || !/^[a-z0-9-]+$/.test(account.accountId) || typeof account.name !== 'string') {
    throw new AuthError(503, '账号服务暂时不可用，请稍后重试', 'IDENTITY_UNAVAILABLE');
  }
  if (account.status !== 'approved') {
    throw new AuthError(403, account.status === 'pending' ? '账号正在等待选题协作台管理员审核' : '账号未获批准，请联系选题协作台管理员', account.status === 'pending' ? 'ACCOUNT_PENDING' : 'ACCOUNT_REJECTED');
  }
  return { id: 'topic:' + account.accountId, memberId: account.id, nickname: account.name, avatar: '', phone: '', providers: ['topic'], role: account.role };
}

function createTopicAuth() {
  const base = new URL(process.env.TOPIC_AUTH_URL || 'http://127.0.0.1:4311');
  if (base.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(base.hostname) || base.username || base.password || base.pathname !== '/' || base.search || base.hash) {
    throw new Error('TOPIC_AUTH_URL must be a loopback HTTP origin');
  }
  async function upstream(method, token, input, resource = '/api/session') {
    let response;
    try {
      response = await fetch(new URL(resource, base), {
        method, redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { 'Content-Type': 'application/json', ...(token ? { Cookie: 'topic_auth=' + token } : {}) },
        ...(input ? { body: JSON.stringify(input) } : {})
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status >= 500) throw new Error('identity unavailable');
        throw new AuthError(response.status, typeof data.error === 'string' ? data.error : '账号验证失败，请重试', data.code || 'AUTH_FAILED');
      }
      return { data, headers: response.headers };
    } catch (error) {
      if (error instanceof AuthError) throw error;
      throw new AuthError(503, '选题协作台账号服务暂时不可用，请稍后重试', 'IDENTITY_UNAVAILABLE');
    }
  }
  function errorResponse(res, error) {
    if (error.status === 429) res.setHeader('Retry-After', '60');
    res.status(error.status || 503).json({ error: error.message, code: error.code || 'IDENTITY_UNAVAILABLE' });
  }
  async function middleware(req, res, next) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      originCheck(req);
      if (req.path.startsWith('/auth/') || req.path === '/health') return next();
      const token = sessionToken(req);
      req.topicUser = null;
      if (token) {
        const { data } = await upstream('GET', token);
        if (data.user) req.topicUser = publicUser(data.user);
        else {
          cookie(res, null);
          if (req.path !== '/me') throw new AuthError(401, '登录已过期或已被撤销，请重新登录', 'AUTH_REQUIRED');
        }
      }
      next();
    } catch (error) {
      if (error.status === 401 || error.status === 403) cookie(res, null);
      errorResponse(res, error);
    }
  }
  async function login(req, res) {
    try {
      const input = req.body || {};
      if (typeof input.name !== 'string' || typeof input.password !== 'string' || Object.keys(input).some(key => key !== 'name' && key !== 'password')) {
        throw new AuthError(400, '请使用选题协作台的真实姓名和密码登录', 'INVALID_INPUT');
      }
      const { data, headers } = await upstream('POST', sessionToken(req), { name: input.name, password: input.password });
      const match = (headers.get('set-cookie') || '').match(/(?:^|,\s*)topic_auth=([A-Za-z0-9_-]{43});/);
      if (!match) throw new AuthError(503, '账号服务未返回有效登录状态，请重试', 'IDENTITY_UNAVAILABLE');
      let user;
      try { user = publicUser(data.user); }
      catch (error) { await upstream('DELETE', match[1]); throw error; }
      cookie(res, match[1]);
      res.json({ ok: true, user });
    } catch (error) { errorResponse(res, error); }
  }
  async function logout(req, res) {
    cookie(res, null);
    try {
      const token = sessionToken(req);
      if (token) await upstream('DELETE', token);
      res.json({ ok: true });
    } catch (error) { errorResponse(res, error); }
  }
  function disabled(req, res) {
    res.status(410).json({ error: '账号统一由选题协作台管理，请前往选题协作台注册或管理账号', code: 'CENTRAL_ACCOUNT_ONLY', accountUrl: TOPIC_SITE });
  }
  async function members(req) {
    const token = sessionToken(req);
    if (!token || !req.topicUser) throw new AuthError(401, '请先登录', 'AUTH_REQUIRED');
    const { data } = await upstream('GET', token, undefined, '/api/workbench');
    if (!Array.isArray(data.members)) throw new AuthError(503, '账号目录暂时不可用', 'IDENTITY_UNAVAILABLE');
    return data.members.filter(m => m && typeof m.id === 'string' && typeof m.name === 'string').map(m => ({id:m.id,name:m.name}));
  }
  return { middleware, login, logout, disabled, members };
}

module.exports = { createTopicAuth };
