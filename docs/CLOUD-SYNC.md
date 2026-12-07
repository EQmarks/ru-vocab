# 账号同步（Supabase）

站点用 Supabase 做账号与云端进度，替代原来的 GitHub PAT 同步。

## 项目信息

- 项目：ru-vocab-cloud（ap-southeast-1）
- URL：`https://osncgaknzmhlnxpkyxeu.supabase.co`
- 前端只用 **publishable key**（公开安全），不包含 service_role。

配置写在 `public/js/cloud.js` 顶部：

```js
const SUPABASE_URL = 'https://osncgaknzmhlnxpkyxeu.supabase.co';
const SUPABASE_KEY = 'sb_publishable_...';
```

## 数据表与 RLS

在 Supabase SQL Editor 执行：

```sql
create table if not exists public.progress (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.progress enable row level security;

drop policy if exists "progress_select_own" on public.progress;
create policy "progress_select_own" on public.progress
  for select using (auth.uid() = user_id);

drop policy if exists "progress_insert_own" on public.progress;
create policy "progress_insert_own" on public.progress
  for insert with check (auth.uid() = user_id);

drop policy if exists "progress_update_own" on public.progress;
create policy "progress_update_own" on public.progress
  for update using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "progress_delete_own" on public.progress;
create policy "progress_delete_own" on public.progress
  for delete using (auth.uid() = user_id);

create or replace function public.touch_progress_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists trg_progress_touch on public.progress;
create trigger trg_progress_touch
  before update on public.progress
  for each row execute function public.touch_progress_updated_at();
```

## 账号设置

- Authentication → Providers → Email：开启。
- **Confirm email**：开启时注册后要收邮件确认；自己测试可临时关掉，注册后直接登录。
- 注册接口默认开放；只想让特定的人用，可在 Authentication → Settings 里关闭公开注册，再用后台 Invite 创建账号。

## 前端行为

- `public/js/cloud.js`：GoTrue 登录/注册/刷新/退出 + PostgREST 读写 `progress`；会话存 `localStorage` 的 `rv.cloud.session.v1`。
- `public/js/cloud-ui.js`：设置页「账号同步」面板。
- 登录后启动时拉取 → `store.mergeRemote` 合并 → 本地有更新则回写；学习中的改动 4 秒防抖推送，页面隐藏时立即推送。
- 合并仍沿用逐卡/逐词/逐日 LWW + 墓碑删除，多设备不会整份覆盖。
- 未登录时纯本地使用，不发任何云请求。

## 验证

```bash
cd 俄语背单词/ru-vocab
npm test
```

`tests/cloud.test.mjs` 用假 Supabase 覆盖登录、首次推送、远端合并、防抖推送、退出、离线和错误提示。

## 保活（防止免费项目暂停）

Supabase 免费项目连续 7 天没有活动会被暂停。仓库里的 `.github/workflows/supabase-keepalive.yml` 每 3 天执行一次 REST 查询（`/rest/v1/progress?select=user_id&limit=1`），命中数据库即算活动；也可以在 Actions 页面点 **Run workflow** 手动触发。

注意：GitHub 公开仓库如果连续 60 天没有任何提交，定时 workflow 可能被自动停用；届时点一次手动运行或随便提交一次即可恢复。
