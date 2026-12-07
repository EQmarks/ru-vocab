// Supabase 账号 + 云进度客户端（替代 GitHub PAT 同步）。
// 账号用 Supabase Auth（邮箱+密码），进度存在 public.progress（JSONB），RLS 保证每人只能读写自己那一行。
// 纯浏览器 ESM，无 npm 依赖；单测通过注入 fetchImpl / storage / now。

const SUPABASE_URL = 'https://osncgaknzmhlnxpkyxeu.supabase.co';
const SUPABASE_KEY = 'sb_publishable_qsvPHu5XeDLuHLkcqrrRew_hV-BaxNw';
const SESSION_KEY = 'rv.cloud.session.v1';
const DEFAULT_DEBOUNCE_MS = 4000;

export const CLOUD_URL = SUPABASE_URL;
export const CLOUD_KEY = SUPABASE_KEY;

export class CloudError extends Error {
  constructor(message, options) {
    super(message);
    this.name = 'CloudError';
    const o = options || {};
    this.code = o.code || '';
    this.status = o.status || 0;
    this.offline = !!o.offline;
  }
}

function str(v) {
  return typeof v === 'string' ? v : '';
}

function decodeJwtSub(token) {
  try {
    const part = String(token || '').split('.')[1];
    if (!part) return '';
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const json = typeof atob === 'function' ? atob(pad) : Buffer.from(pad, 'base64').toString('binary');
    const payload = JSON.parse(decodeURIComponent(escape(json)));
    return str(payload.sub);
  } catch (err) {
    return '';
  }
}

function nowMs(fn) {
  const t = typeof fn === 'function' ? fn() : Date.now();
  return Number.isFinite(t) ? t : Date.now();
}

function friendlyAuthError(raw, status) {
  const msg = str(raw).toLowerCase();
  if (msg.includes('invalid login credentials')) return '邮箱或密码不正确';
  if (msg.includes('email not confirmed')) return '邮箱还没验证，请先点邮件里的确认链接';
  if (msg.includes('user already registered') || msg.includes('already been registered')) return '该邮箱已经注册过了，直接登录即可';
  if (msg.includes('password should be at least')) return '密码太短，至少 6 位';
  if (msg.includes('email rate limit') || msg.includes('over email send rate limit')) return '验证邮件发得太频繁，过一会儿再试';
  if (msg.includes('signup is disabled')) return '这个站点暂时关闭了注册';
  if (status === 429) return '请求太频繁，稍后再试';
  return str(raw) || '账号服务暂时不可用';
}

export class CloudClient {
  constructor(options) {
    const o = options || {};
    this._url = str(o.url) || SUPABASE_URL;
    this._key = str(o.key) || SUPABASE_KEY;
    this._storage = o.storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    this._fetch =
      typeof o.fetchImpl === 'function'
        ? o.fetchImpl
        : typeof fetch === 'function'
          ? fetch.bind(globalThis)
          : null;
    this._now = typeof o.now === 'function' ? o.now : () => Date.now();
    this._debounceMs = Number.isFinite(o.debounceMs) ? o.debounceMs : DEFAULT_DEBOUNCE_MS;

    this._store = null;
    this._session = null;
    this._state = 'idle';
    this._lastSyncAt = 0;
    this._lastError = null;
    this._pending = false;
    this._syncing = false;
    this._queue = Promise.resolve();
    this._listeners = new Set();
    this._timer = null;
    this._unsubscribeStore = null;
    this._lifecycle = null;
    this._readSession();
  }

  // ---------- 对外 API ----------

  async init(store) {
    if (!store || typeof store.mergeRemote !== 'function' || typeof store.exportPayload !== 'function') {
      throw new CloudError('cloud.init 需要传入 store');
    }
    this._store = store;
    this._lastSyncAt = Number(store.meta && store.meta.lastSyncAt) || 0;
    if (this._unsubscribeStore) {
      this._unsubscribeStore();
      this._unsubscribeStore = null;
    }
    if (typeof store.onSyncNeeded === 'function') {
      this._unsubscribeStore = store.onSyncNeeded(() => this.schedulePush());
    }
    this._bindLifecycle();
    if (this._session) this.pull().catch(() => {});
    return this.status();
  }

  async signUp(email, password) {
    const mail = str(email).trim().toLowerCase();
    if (!mail || !mail.includes('@')) throw new CloudError('请填写有效邮箱');
    if (str(password).length < 6) throw new CloudError('密码至少 6 位');
    this._state = 'syncing';
    this._lastError = null;
    this._notify();
    try {
      const data = await this._request('/auth/v1/signup', {
        method: 'POST',
        body: { email: mail, password: String(password) },
      });
      const session = data && data.session && data.session.access_token ? data.session : data && data.access_token ? data : null;
      if (session && session.access_token) {
        this._saveSession(session);
        this._state = 'idle';
        this._notify();
        await this.pull().catch(() => {});
        return { needsConfirmation: false, email: mail };
      }
      this._state = 'idle';
      this._notify();
      return { needsConfirmation: true, email: mail };
    } catch (err) {
      this._recordFailure(err);
      throw err;
    }
  }

  async signIn(email, password) {
    const mail = str(email).trim().toLowerCase();
    if (!mail || !mail.includes('@')) throw new CloudError('请填写有效邮箱');
    if (!str(password)) throw new CloudError('请填写密码');
    this._state = 'syncing';
    this._lastError = null;
    this._notify();
    try {
      const data = await this._request('/auth/v1/token?grant_type=password', {
        method: 'POST',
        body: { email: mail, password: String(password) },
      });
      if (!data || !data.access_token) throw new CloudError('登录失败：服务器没有返回会话');
      this._saveSession(data);
      this._state = 'idle';
      this._notify();
      await this.pull().catch(() => {});
      return this.status();
    } catch (err) {
      this._recordFailure(err);
      throw err;
    }
  }

  async signOut() {
    const s = this._session;
    this._clearSession();
    this._pending = false;
    this._state = 'idle';
    this._lastError = null;
    this._notify();
    if (s && s.access_token) {
      try {
        await this._request('/auth/v1/logout', { method: 'POST', token: s.access_token });
      } catch (err) {
        // 本地会话已清掉即可；退出接口失败不影响。
      }
    }
    return this.status();
  }

  /** 兼容旧「清除本机数据」调用：退出登录。 */
  disconnect() {
    this.signOut().catch(() => {});
    return this.status();
  }

  async pull() {
    this._requireReady();
    return this._runExclusive(() => this._pullInner());
  }

  async push() {
    this._requireReady();
    return this._runExclusive(() => this._pushInner());
  }

  schedulePush() {
    if (!this._session || !this._store) return;
    this._pending = true;
    this._notify();
    if (this._isHidden()) {
      this._flushPushNow();
      return;
    }
    this._clearPushTimer();
    this._timer = setTimeout(() => {
      this._timer = null;
      this._flushPushNow();
    }, this._debounceMs);
  }

  status() {
    return {
      configured: !!this._session,
      state: this._state,
      lastSyncAt: this._lastSyncAt,
      lastError: this._lastError,
      error: this._lastError,
      pending: this._pending,
      email: this._session && this._session.user ? this._session.user.email : '',
      userId: this._session && this._session.user ? this._session.user.id : '',
    };
  }

  config() {
    if (!this._session) return null;
    return {
      email: this._session.user ? this._session.user.email : '',
      userId: this._session.user ? this._session.user.id : '',
    };
  }

  isConfigured() {
    return !!this._session;
  }

  onChange(fn) {
    if (typeof fn !== 'function') return () => {};
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  // ---------- 内部：会话 ----------

  _readSession() {
    this._session = null;
    if (!this._storage) return;
    let raw = null;
    try {
      raw = this._storage.getItem(SESSION_KEY);
    } catch (err) {
      return;
    }
    if (!raw) return;
    try {
      const data = JSON.parse(raw);
      if (data && data.access_token && data.refresh_token) {
        const user = data.user && data.user.id ? data.user : { id: decodeJwtSub(data.access_token), email: data.email || '' };
        if (user.id) this._session = { access_token: data.access_token, refresh_token: data.refresh_token, expires_at: Number(data.expires_at) || 0, user };
      }
    } catch (err) {
      this._session = null;
    }
  }

  _saveSession(data) {
    const expiresIn = Number(data.expires_in) || 3600;
    const user = data.user
      ? { id: str(data.user.id), email: str(data.user.email) }
      : { id: decodeJwtSub(data.access_token), email: str(data.email) };
    if (!user.id) throw new CloudError('登录失败：无法识别账号');
    this._session = {
      access_token: str(data.access_token),
      refresh_token: str(data.refresh_token),
      expires_at: nowMs(this._now) + expiresIn * 1000,
      user,
    };
    if (this._storage) {
      try {
        this._storage.setItem(SESSION_KEY, JSON.stringify(this._session));
      } catch (err) {
        // 存不了就只保留内存会话
      }
    }
  }

  _clearSession() {
    this._session = null;
    if (this._storage) {
      try {
        this._storage.removeItem(SESSION_KEY);
      } catch (err) {
        // 忽略
      }
    }
  }

  async _ensureSession() {
    if (!this._session) throw new CloudError('请先登录账号', { code: 'auth' });
    if (this._session.expires_at && this._session.expires_at - nowMs(this._now) < 60000) {
      try {
        const data = await this._request('/auth/v1/token?grant_type=refresh_token', {
          method: 'POST',
          body: { refresh_token: this._session.refresh_token },
        });
        this._saveSession(data);
      } catch (err) {
        this._clearSession();
        this._state = 'error';
        this._lastError = '登录已过期，请重新登录';
        this._notify();
        throw new CloudError('登录已过期，请重新登录', { code: 'auth', status: 401 });
      }
    }
    return this._session;
  }

  // ---------- 内部：同步 ----------

  async _pullInner() {
    await this._ensureSession();
    this._state = 'syncing';
    this._lastError = null;
    this._syncing = true;
    this._notify();
    try {
      const rows = await this._restGet();
      if (!rows.length) {
        this._syncing = false;
        await this._pushInner();
        return this.status();
      }
      const remote = rows[0] && rows[0].data;
      const result = this._store.mergeRemote(remote);
      if (result && result.localChanged) {
        this._syncing = false;
        await this._pushInner();
        return this.status();
      }
      this._syncing = false;
      this._lastSyncAt = nowMs(this._now);
      this._pending = false;
      this._state = 'ok';
      if (typeof this._store.markSynced === 'function') this._store.markSynced(this._lastSyncAt);
      this._notify();
      return this.status();
    } catch (err) {
      this._syncing = false;
      this._recordFailure(err);
      throw err;
    }
  }

  async _pushInner() {
    await this._ensureSession();
    this._state = 'syncing';
    this._lastError = null;
    this._syncing = true;
    this._notify();
    try {
      const payload = this._store.exportPayload();
      const userId = this._session.user.id;
      await this._restUpsert(userId, payload);
      this._syncing = false;
      this._lastSyncAt = nowMs(this._now);
      this._pending = false;
      this._state = 'ok';
      if (typeof this._store.markSynced === 'function') this._store.markSynced(this._lastSyncAt);
      this._notify();
      return this.status();
    } catch (err) {
      this._syncing = false;
      this._recordFailure(err);
      throw err;
    }
  }

  async _restGet() {
    const s = await this._ensureSession();
    const query = 'select=data,updated_at&user_id=eq.' + encodeURIComponent(s.user.id);
    const data = await this._request('/rest/v1/progress?' + query, { token: s.access_token });
    return Array.isArray(data) ? data : [];
  }

  async _restUpsert(userId, payload) {
    const s = await this._ensureSession();
    await this._request('/rest/v1/progress?on_conflict=user_id', {
      method: 'POST',
      token: s.access_token,
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: {
        user_id: userId,
        data: payload,
        updated_at: new Date(nowMs(this._now)).toISOString(),
      },
    });
  }

  _recordFailure(err) {
    this._pending = true;
    this._state = err && err.offline ? 'offline' : 'error';
    this._lastError = err && err.message ? err.message : '同步失败';
    this._notify();
  }

  _flushPushNow() {
    this._clearPushTimer();
    if (!this._pending || !this._session) return;
    this.push().catch(() => {});
  }

  _runExclusive(fn) {
    const run = this._queue.then(fn, fn);
    this._queue = run.catch(() => {});
    return run;
  }

  _requireReady() {
    if (!this._store) throw new CloudError('同步尚未初始化');
    if (!this._session) throw new CloudError('请先登录账号', { code: 'auth' });
  }

  // ---------- 内部：HTTP ----------

  async _request(path, options) {
    const o = options || {};
    const method = o.method || 'GET';
    const headers = { apikey: this._key, Accept: 'application/json', ...(o.headers || {}) };
    const token = o.token || (this._session && this._session.access_token) || this._key;
    headers.Authorization = 'Bearer ' + token;
    let body;
    if (o.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(o.body);
    }
    let res;
    try {
      res = await this._fetch(this._url + path, { method, headers, body });
    } catch (err) {
      throw new CloudError('网络连接失败，请检查网络', { code: 'offline', offline: true });
    }
    let text = '';
    try {
      text = await res.text();
    } catch (err) {
      text = '';
    }
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (err) {
        data = null;
      }
    }
    if (!res.ok) {
      const raw = data ? data.msg || data.message || data.error_description || data.error || text : text;
      const status = res.status;
      if (status === 401 && o.token && !o._retried) {
        try {
          const refreshed = await this._request('/auth/v1/token?grant_type=refresh_token', {
            method: 'POST',
            body: { refresh_token: this._session.refresh_token },
          });
          this._saveSession(refreshed);
          return this._request(path, { ...o, token: this._session.access_token, _retried: true });
        } catch (err) {
          this._clearSession();
        }
      }
      throw new CloudError(status === 401 && !o.token ? '账号或密码不正确' : friendlyAuthError(raw, status), { status, code: data && data.code });
    }
    return data;
  }

  // ---------- 内部：生命周期 ----------

  _bindLifecycle() {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    if (this._lifecycle) return;
    const onOnline = () => {
      if (this._session) this.pull().catch(() => {});
    };
    const onVisibility = () => {
      if (this._isHidden()) {
        if (this._pending) this._flushPushNow();
      } else if (this._session) {
        this.pull().catch(() => {});
      }
    };
    window.addEventListener('online', onOnline);
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    this._lifecycle = { onOnline, onVisibility };
  }

  _isHidden() {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden';
  }

  _clearPushTimer() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
  }

  _notify() {
    for (const fn of [...this._listeners]) {
      try {
        fn(this.status());
      } catch (err) {
        // 单个监听器异常不影响其它监听器
      }
    }
  }
}

export const sync = new CloudClient();
