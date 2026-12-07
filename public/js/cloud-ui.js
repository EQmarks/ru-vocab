// 设置页「账号同步」面板：Supabase 邮箱+密码登录/注册，登录后自动云同步。
// 只操作自己的 DOM；样式用 .rv-cloud-* 前缀注入一次。
import { sync } from './cloud.js';

const STYLE_ID = 'rv-cloud-styles';
const mountedEls = new WeakMap();

const STYLES = `
.rv-cloud-panel{box-sizing:border-box;padding:16px;margin:12px 0;border:1px solid var(--rv-cloud-border,var(--border,#e5e7eb));border-radius:var(--rv-cloud-radius,14px);background:var(--rv-cloud-bg,var(--card,#fff));color:var(--rv-cloud-fg,var(--text,#1f2937));font-size:14px;line-height:1.55}
.rv-cloud-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 6px}
.rv-cloud-title{margin:0;font-size:16px;font-weight:600}
.rv-cloud-hint{margin:0 0 12px;color:var(--rv-cloud-muted,var(--muted,#6b7280));font-size:13px}
.rv-cloud-tabs{display:flex;gap:8px;margin:0 0 12px}
.rv-cloud-tab{flex:1;min-height:40px;padding:0 10px;border-radius:10px;border:1px solid var(--rv-cloud-border,var(--border,#d1d5db));background:transparent;color:inherit;font-size:14px;font-weight:600;cursor:pointer}
.rv-cloud-tab.is-active{background:var(--rv-cloud-accent,var(--accent,#2563eb));border-color:var(--rv-cloud-accent,var(--accent,#2563eb));color:#fff}
.rv-cloud-form{display:grid;gap:12px}
.rv-cloud-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.rv-cloud-label{font-size:13px;color:var(--rv-cloud-muted,var(--muted,#6b7280))}
.rv-cloud-input{box-sizing:border-box;width:100%;min-height:44px;padding:10px 12px;font-size:16px;color:inherit;background:var(--rv-cloud-input-bg,var(--bg,#fff));border:1px solid var(--rv-cloud-border,var(--border,#d1d5db));border-radius:10px}
.rv-cloud-input:focus-visible{outline:2px solid var(--rv-cloud-accent,var(--accent,#2563eb));outline-offset:1px}
.rv-cloud-btn{box-sizing:border-box;min-height:44px;padding:0 14px;font-size:14px;font-weight:600;border-radius:10px;border:1px solid var(--rv-cloud-border,var(--border,#d1d5db));background:var(--rv-cloud-btn-bg,var(--bg,#fff));color:inherit;cursor:pointer}
.rv-cloud-btn:disabled{opacity:.55;cursor:not-allowed}
.rv-cloud-btn--primary{background:var(--rv-cloud-accent,var(--accent,#2563eb));border-color:var(--rv-cloud-accent,var(--accent,#2563eb));color:#fff}
.rv-cloud-btn--danger{color:var(--rv-cloud-danger,var(--danger,#b91c1c));border-color:var(--rv-cloud-danger,var(--danger,#b91c1c))}
.rv-cloud-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:12px}
.rv-cloud-status{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:4px 0}
.rv-cloud-dot{display:inline-block;width:10px;height:10px;border-radius:50%;background:#9ca3af;flex:none}
.rv-cloud-dot--ok{background:#16a34a}
.rv-cloud-dot--busy{background:#2563eb;animation:rv-cloud-pulse 1s ease-in-out infinite}
.rv-cloud-dot--warn{background:#d97706}
.rv-cloud-dot--err{background:#dc2626}
@keyframes rv-cloud-pulse{0%,100%{opacity:1}50%{opacity:.35}}
.rv-cloud-meta{margin:2px 0;color:var(--rv-cloud-muted,var(--muted,#6b7280));font-size:13px;overflow-wrap:anywhere}
.rv-cloud-error{margin:8px 0 0;padding:8px 10px;border-radius:8px;background:var(--rv-cloud-error-bg,rgba(220,38,38,.08));color:var(--rv-cloud-danger,var(--danger,#b91c1c));font-size:13px;overflow-wrap:anywhere}
.rv-cloud-ok{margin:8px 0 0;padding:8px 10px;border-radius:8px;background:rgba(22,163,74,.08);color:#166534;font-size:13px}
.rv-cloud-help{margin-top:12px;font-size:13px;color:var(--rv-cloud-muted,var(--muted,#6b7280))}
`;

function ensureStyles() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLES;
  document.head.appendChild(style);
}

function el(tag, props, children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = String(value);
      else if (key === 'hidden') node.hidden = !!value;
      else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
      else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
      else node.setAttribute(key, value === true ? '' : String(value));
    }
  }
  const list = children ? [].concat(children) : [];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function clearNode(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function showToast(message) {
  if (typeof document === 'undefined' || !document.body) return;
  const toast = el('div', { class: 'rv-cloud-toast', role: 'status', text: message });
  toast.style.cssText = 'position:fixed;left:50%;bottom:calc(20px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:9999;max-width:86vw;padding:10px 14px;border-radius:10px;background:rgba(17,24,39,.92);color:#fff;font-size:13px;line-height:1.45;box-shadow:0 8px 24px rgba(0,0,0,.25);overflow-wrap:anywhere';
  document.body.appendChild(toast);
  setTimeout(() => {
    if (toast.parentNode) toast.parentNode.removeChild(toast);
  }, 2800);
}

function formatTime(t) {
  const d = new Date(Number(t) || 0);
  if (!Number.isFinite(d.getTime()) || d.getTime() <= 0) return '';
  const pad = (n) => (n < 10 ? '0' + n : String(n));
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function stateText(st) {
  if (st.state === 'syncing') return '正在同步…';
  if (st.state === 'offline') return '离线，联网后自动重试';
  if (st.state === 'error') return '同步失败';
  if (st.pending) return '有改动待同步';
  if (st.state === 'ok') return '已同步';
  return '已登录';
}

function dotClass(st) {
  if (st.state === 'syncing') return 'rv-cloud-dot--busy';
  if (st.state === 'ok') return st.pending ? 'rv-cloud-dot--warn' : 'rv-cloud-dot--ok';
  if (st.state === 'error') return 'rv-cloud-dot--err';
  if (st.state === 'offline') return 'rv-cloud-dot--warn';
  return '';
}

export function mountCloudPanel(hostEl) {
  const noop = { refresh() {}, destroy() {} };
  if (!hostEl || typeof document === 'undefined') return noop;
  ensureStyles();
  const previous = mountedEls.get(hostEl);
  if (previous) previous.destroy();

  let unsubscribe = null;
  let mode = 'signin';
  let submitting = false;
  let notice = '';
  const section = el('section', { class: 'rv-cloud-panel', 'aria-label': '账号同步设置' });
  hostEl.appendChild(section);

  const handle = {
    refresh: () => render(),
    destroy() {
      if (unsubscribe) unsubscribe();
      unsubscribe = null;
      if (section.parentNode) section.parentNode.removeChild(section);
      mountedEls.delete(hostEl);
    },
  };
  mountedEls.set(hostEl, handle);

  function render() {
    clearNode(section);
    if (sync.isConfigured()) renderSignedIn();
    else renderForm();
  }

  function renderForm() {
    const emailInput = el('input', {
      class: 'rv-cloud-input', type: 'email', name: 'email', autocomplete: 'email',
      inputmode: 'email', autocapitalize: 'none', spellcheck: 'false', placeholder: 'you@example.com', required: true,
    });
    const passwordInput = el('input', {
      class: 'rv-cloud-input', type: 'password', name: 'password',
      autocomplete: mode === 'signup' ? 'new-password' : 'current-password',
      placeholder: mode === 'signup' ? '至少 6 位' : '密码', required: true,
    });
    const errorEl = el('p', { class: 'rv-cloud-error', role: 'alert', hidden: true });
    const noticeEl = el('p', { class: 'rv-cloud-ok', role: 'status', hidden: !notice }, notice);
    const submitBtn = el('button', { class: 'rv-cloud-btn rv-cloud-btn--primary', type: 'submit' }, mode === 'signup' ? '注册并登录' : '登录');
    const tabs = el('div', { class: 'rv-cloud-tabs', role: 'tablist' }, [
      el('button', {
        class: 'rv-cloud-tab' + (mode === 'signin' ? ' is-active' : ''), type: 'button', role: 'tab',
        'aria-selected': mode === 'signin' ? 'true' : 'false',
        onclick: () => { mode = 'signin'; notice = ''; render(); },
      }, '登录'),
      el('button', {
        class: 'rv-cloud-tab' + (mode === 'signup' ? ' is-active' : ''), type: 'button', role: 'tab',
        'aria-selected': mode === 'signup' ? 'true' : 'false',
        onclick: () => { mode = 'signup'; notice = ''; render(); },
      }, '注册'),
    ]);
    const form = el('form', { class: 'rv-cloud-form', novalidate: true }, [
      tabs,
      el('label', { class: 'rv-cloud-field' }, [el('span', { class: 'rv-cloud-label' }, '邮箱'), emailInput]),
      el('label', { class: 'rv-cloud-field' }, [el('span', { class: 'rv-cloud-label' }, '密码'), passwordInput]),
      el('div', { class: 'rv-cloud-actions' }, [submitBtn]),
      errorEl,
      noticeEl,
    ]);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (submitting) return;
      submitting = true;
      errorEl.hidden = true;
      noticeEl.hidden = true;
      submitBtn.disabled = true;
      submitBtn.textContent = mode === 'signup' ? '注册中…' : '登录中…';
      try {
        if (mode === 'signup') {
          const result = await sync.signUp(emailInput.value, passwordInput.value);
          if (result.needsConfirmation) {
            notice = '注册成功，验证邮件已发送到 ' + result.email + '，点邮件里的链接确认后再登录。';
            submitting = false;
            render();
            return;
          }
          showToast('注册成功，已登录');
        } else {
          await sync.signIn(emailInput.value, passwordInput.value);
          showToast('登录成功，开始同步');
        }
        submitting = false;
        render();
      } catch (err) {
        submitting = false;
        errorEl.textContent = err && err.message ? err.message : '操作失败';
        errorEl.hidden = false;
        submitBtn.disabled = false;
        submitBtn.textContent = mode === 'signup' ? '注册并登录' : '登录';
      }
    });

    section.appendChild(el('p', { class: 'rv-cloud-hint' }, '登录后学习进度保存到云端，换设备用同一账号登录即可共享；不登录也能纯本地使用。'));
    section.appendChild(form);
    section.appendChild(el('p', { class: 'rv-cloud-help' }, '注册需要邮箱验证；如果收不到邮件，可先检查垃圾箱，或在 Supabase 后台把 Confirm email 关掉。'));
  }

  function renderSignedIn() {
    const st = sync.status();
    const cfg = sync.config() || {};
    const syncing = st.state === 'syncing';
    const syncBtn = el('button', { class: 'rv-cloud-btn', type: 'button' }, syncing ? '同步中…' : '立即同步');
    const signOutBtn = el('button', { class: 'rv-cloud-btn rv-cloud-btn--danger', type: 'button' }, '退出登录');
    syncBtn.disabled = syncing;
    signOutBtn.disabled = syncing;

    syncBtn.addEventListener('click', async () => {
      syncBtn.disabled = true;
      syncBtn.textContent = '同步中…';
      try {
        await sync.pull();
        if (sync.status().pending) await sync.push();
        showToast('已完成同步');
      } catch (err) {
        showToast('同步失败：' + (err && err.message ? err.message : '未知错误'));
      }
    });
    signOutBtn.addEventListener('click', async () => {
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        const ok = window.confirm('退出登录后，本机学习进度仍保留，但不再自动同步。确定退出？');
        if (!ok) return;
      }
      await sync.signOut().catch(() => {});
      showToast('已退出登录');
      render();
    });

    section.appendChild(el('div', { class: 'rv-cloud-status' }, [
      el('span', { class: 'rv-cloud-dot ' + dotClass(st), 'aria-hidden': 'true' }),
      el('strong', {}, stateText(st)),
    ]));
    section.appendChild(el('p', { class: 'rv-cloud-meta' }, '账号：' + (cfg.email || '—')));
    section.appendChild(el('p', { class: 'rv-cloud-meta' }, st.lastSyncAt ? '上次同步：' + formatTime(st.lastSyncAt) : '尚未完成过一次同步'));
    if (st.pending) section.appendChild(el('p', { class: 'rv-cloud-meta' }, '有本地改动待推送'));
    if (st.lastError) section.appendChild(el('p', { class: 'rv-cloud-error', role: 'alert' }, st.lastError));
    section.appendChild(el('div', { class: 'rv-cloud-actions' }, [syncBtn, signOutBtn]));
    section.appendChild(el('p', { class: 'rv-cloud-hint' }, '进度只存在你自己的账号下；同一账号可在手机、电脑同时登录。'));
  }

  unsubscribe = sync.onChange(() => {
    if (hostEl.isConnected) {
      if (sync.isConfigured()) {
        if (section.querySelector('.rv-cloud-form')) render();
      } else if (!section.querySelector('.rv-cloud-form')) {
        render();
      }
    }
  });

  render();
  return handle;
}
