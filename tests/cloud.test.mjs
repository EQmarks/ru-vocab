// Supabase 账号/同步单测：用注入 fetchImpl 模拟 GoTrue + PostgREST。
// 运行：node tests/cloud.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { CloudClient } from '../public/js/cloud.js';
import { createStore } from '../public/js/store.js';

const T0 = new Date('2026-12-07T10:00:00+08:00').getTime();
const SESSION = {
  access_token: 'jwt-access',
  refresh_token: 'jwt-refresh',
  expires_in: 3600,
  user: { id: 'user-1', email: 'me@example.com' },
};

const WORDS = {
  version: 1,
  units: [
    {
      id: 'u01',
      title: '第1单元',
      titleRu: 'Первый',
      level: 'A1',
      words: [
        { id: 'u01-001', ru: 'дом', stress: 'дом', tr: 'dom', zh: '房子', pos: '名词', gender: 'м', level: 1 },
        { id: 'u01-002', ru: 'стол', stress: 'сто́л', tr: 'stol', zh: '桌子', pos: '名词', gender: 'м', level: 2 },
      ],
    },
  ],
};

function memStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

function response(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
    json: async () => body,
    headers: { get: () => null },
  };
}

class FakeSupabase {
  constructor() {
    this.rows = [];
    this.calls = [];
    this.failNext = null;
    this.fetch = async (url, init) => {
      const options = init || {};
      const method = String(options.method || 'GET').toUpperCase();
      const u = new URL(url);
      let body = null;
      if (options.body) {
        try { body = JSON.parse(options.body); } catch (err) { body = null; }
      }
      this.calls.push({ method, path: u.pathname + u.search, headers: options.headers || {}, body });
      if (this.failNext) {
        const err = this.failNext;
        this.failNext = null;
        if (err === 'network') throw new TypeError('Failed to fetch');
        return response(err, { msg: 'fail' });
      }
      if (u.pathname === '/auth/v1/token') return response(200, SESSION);
      if (u.pathname === '/auth/v1/signup') return response(200, { user: SESSION.user, session: SESSION });
      if (u.pathname === '/auth/v1/logout') return response(204, undefined);
      if (u.pathname === '/rest/v1/progress') {
        if (method === 'GET') return response(200, this.rows);
        if (method === 'POST') {
          const row = { user_id: body.user_id, data: body.data, updated_at: body.updated_at };
          this.rows = [row];
          return response(201, null);
        }
      }
      return response(404, { msg: 'not found' });
    };
  }
}

async function makeStore(now) {
  const storage = memStorage();
  const store = createStore({ storage, now: () => now || T0 });
  await store.init({ words: WORDS, fetchImpl: null });
  store.setDeviceName('测试设备');
  return { store, storage };
}

function makeClient(storage, fake, extra) {
  return new CloudClient({
    storage,
    fetchImpl: fake.fetch,
    now: () => T0,
    debounceMs: 10,
    ...(extra || {}),
  });
}

function remotePayload(overrides) {
  return Object.assign({
    schema: 1,
    updatedAt: T0 - 1000,
    cards: {},
    customWords: [],
    settings: { newPerDay: 15, reviewPerDay: 80, autoAudio: true, showTranslit: true, showExample: true, theme: 'auto', updatedAt: 0 },
    stats: { days: {} },
    meta: { resetAt: 0 },
  }, overrides || {});
}

test('登录保存会话并推首份进度', async () => {
  const fake = new FakeSupabase();
  const { store, storage } = await makeStore();
  const client = makeClient(storage, fake);
  await client.init(store);
  const st = await client.signIn('me@example.com', 'secret123');
  assert.equal(st.configured, true);
  assert.equal(st.email, 'me@example.com');
  assert.equal(st.state, 'ok');
  assert.ok(storage.getItem('rv.cloud.session.v1'));
  const push = fake.calls.find((c) => c.method === 'POST' && c.path.startsWith('/rest/v1/progress'));
  assert.ok(push, '应该向 progress 表 POST 一条进度');
  assert.equal(push.body.user_id, 'user-1');
  assert.equal(push.body.data.schema, 1);
  assert.equal(fake.rows.length, 1);
});

test('拉取远端进度并合并到本地', async () => {
  const fake = new FakeSupabase();
  fake.rows = [{
    user_id: 'user-1',
    data: remotePayload({
      cards: { 'u01-001': { ease: 2.5, interval: 3, due: T0 + 86400000, reps: 2, lapses: 0, updatedAt: T0 - 500 } },
    }),
    updated_at: new Date(T0 - 500).toISOString(),
  }];
  const { store, storage } = await makeStore();
  const client = makeClient(storage, fake);
  await client.init(store);
  await client.signIn('me@example.com', 'secret123');
  assert.ok(store.cards['u01-001'], '远端卡片应合并进本地');
  assert.equal(store.cards['u01-001'].reps, 2);
  const push = fake.calls.find((c) => c.method === 'POST' && c.path.startsWith('/rest/v1/progress'));
  assert.equal(push, undefined, '仅远端有新数据时不应回写');
});

test('本地改动防抖后自动推送', async () => {
  const fake = new FakeSupabase();
  const { store, storage } = await makeStore();
  const client = makeClient(storage, fake);
  await client.init(store);
  await client.signIn('me@example.com', 'secret123');
  const before = fake.calls.filter((c) => c.method === 'POST' && c.path.startsWith('/rest/v1/progress')).length;
  store.grade('u01-001', 3);
  client.schedulePush();
  await new Promise((resolve) => setTimeout(resolve, 40));
  const after = fake.calls.filter((c) => c.method === 'POST' && c.path.startsWith('/rest/v1/progress')).length;
  assert.ok(after > before, '防抖后应推送本地改动');
});

test('退出登录清掉本机会话', async () => {
  const fake = new FakeSupabase();
  const { store, storage } = await makeStore();
  const client = makeClient(storage, fake);
  await client.init(store);
  await client.signIn('me@example.com', 'secret123');
  assert.ok(storage.getItem('rv.cloud.session.v1'));
  await client.signOut();
  assert.equal(storage.getItem('rv.cloud.session.v1'), null);
  assert.equal(client.isConfigured(), false);
  assert.equal(client.status().state, 'idle');
});

test('网络失败时状态变为离线且保留会话', async () => {
  const fake = new FakeSupabase();
  const { store, storage } = await makeStore();
  const client = makeClient(storage, fake);
  await client.init(store);
  await client.signIn('me@example.com', 'secret123');
  fake.failNext = 'network';
  await assert.rejects(() => client.pull());
  const st = client.status();
  assert.equal(st.state, 'offline');
  assert.ok(st.lastError);
  assert.equal(st.configured, true);
});

test('登录失败给出中文错误', async () => {
  const fake = new FakeSupabase();
  fake.fetch = async () => response(400, { msg: 'Invalid login credentials' });
  const { store, storage } = await makeStore();
  const client = makeClient(storage, fake);
  await client.init(store);
  await assert.rejects(() => client.signIn('me@example.com', 'bad'), /邮箱或密码不正确/);
  assert.equal(client.isConfigured(), false);
});
