# ru-vocab 交接文档

> 更新：2026-12-14。先以本文件为准；README 有多处过期，不要直接照 README 开发。

## 0. 一句话状态

`ru-vocab` 是一个纯静态俄语背单词 PWA，已经上线并在真实使用。当前线上 App 版本 **1.5.6**，Service Worker **v1.0.25**，最新提交 **2657436**。学习已从旧的 SM-2 四档改为「四阶段学习 + 三档复习」；账号同步、旧数据迁移、设置、详情页、干扰项和桌面快捷键都已接好。

## 1. 入口与常用命令

- 仓库：`D:\XJTUpack\大一\俄语背单词\ru-vocab`
- 线上：https://eqmarks.github.io/ru-vocab/
- 远端：`EQmarks/ru-vocab`，分支 `main`
- 本地预览：`npm run dev`（默认 5173；指定端口用 `node scripts/serve.mjs --port 5200`）
- 测试：`npm test`
- 词库构建 / 校验：`npm run build`、`npm run validate`
- 发布：提交并推送到 `main` 后，GitHub Actions 自动部署 GitHub Pages

### 版本号在哪里改

- `public/js/app.js` 顶部 `APP_VERSION`
- `public/sw.js` 顶部 `VERSION`（改静态资源后一起 bump，让旧缓存失效）
- `package.json` 的 `version` 目前仍是 `1.0.0`，没有跟着应用版本走。

### 网络坑

GitHub HTTPS 在本机网络会间歇性被 reset。常规 `git push` 失败后，改用 GitHub API 写 blobs → tree → commit → 更新 `refs/heads/main`，再 `git fetch` / `reset` 本地。不要改远端历史；不要提交或打印 token（用 `gh auth token` 现场取）。

## 2. 已实现的行为

### 2.1 学习

- 新词走四阶段：1 俄语选中文（四个选项，同课/相邻课、优先同词性干扰）→ 2 看俄语想中文（自评认识/不认识）→ 3 看中文想俄语（自评）→ 4 看中文拼写。
- 每阶段答对进入下一阶段；答错 **清零连续答对**，从阶段 1 重来，词排到队尾。连续答对 `stageCount` 次才算学完（拼写开 = 4，拼写关 = 3）。
- 每个学习词完成后会进入复习队列；学习详情页和复习卡同一套居中布局：顶部计数、单元、新词/复习标签、总进度条；大卡片；按钮在卡片外。
- 学习页卡片顶部有四阶段进度条（选义/看词/看中/拼写；拼写关时只有前三段）；下面会话总进度按“词”计，不按阶段次数。
- 详情页显示重音、音节、释义、词性、例句、通过/需要重来或认识/模糊/忘记标记；下一词主按钮，复习详情在“认识”时可点“记错了”改判。
- 桌面端按钮/选项显示快捷键小标签：1–4、A/D、Enter、A；触屏不显示。复习是 A 认识 / W 模糊 / D 忘记了，可在设置改 `reviewKeys`。详情“记错了”按钮目前没有单独键位。

### 2.2 复习与间隔

- 复习一屏：只显示词 + 发音 + 三档按钮（认识/模糊/忘记了）。
- **认识**：`interval = max(2, round(interval × ease))`；`ease = min(2.8, ease + 0.1)`；`reps + 1`，Due = 当前 + interval 天；不再走详细流程。
- **模糊 / 忘记了**：`phase` 回到 `learning`，`stage=0/streak=0/stageMask=0`；`ease` 分别 `-0.15` / `-0.3`；忘记还会 `lapses+1`。随后完整重走四阶段学习流程。
- 学习完成时首次复习间隔由学习错误数决定：

| 学习错误数 | 首次 interval | 初始 ease |
| --- | --- | --- |
| 0 | 2 天 | 2.5 |
| 1–2 | 1 天 | 2.3 |
| 3+ | 1 天 | 2.1 |

- 掌握条件：`phase==='review' && interval >= 42` 天。旧的 `lapses <= 3` 条件已去掉。
- 旧的 `srs.grade()` 四档 SM-2 函数和旧测试还保留，用于兼容；**新的学习/复习 UI 不再调用它**。

### 2.3 设置

用户可改并随账号同步（`store.settings`，本地 + Supabase）：

- `learnMode`：`rich` / `simple`（**目前只存储，界面没有实际差异**）
- `sessionNewCount`：5 / 10 / 15 / 20
- `sessionReviewCount`：10 / 15 / 20 / 40
- `spellLearn`：默认 true，控制学习是否走第 4 阶段拼写
- `spellReview`：默认 true，**目前只存储，复习整组拼写尚未实现**
- `reviewKeys`：`{ known, fuzzy, forgot }`，默认 `a / w / d`，设置页可选其他字母
- 旧设置 `newPerDay`、`reviewPerDay` 仍在，`buildSession` 会取“每组数量”和“每日剩余上限”的较小值；两个入口都在设置页。

设备级、不同步：

- `localStorage` key `rv.device.spell` = `'1'` / `'0'`。
- 默认桌面不拼写、手机拼写；设置页“此设备启用拼写”可改。

固定、不给用户改：阶段数 4、掌握 42 天、错词次日复习（学习有错就给 1 天，未单独存 firstReviewMode）。

### 2.4 数据与同步

- `STATE_SCHEMA = 2`（`public/js/store.js`）。
- 卡片新增字段：`phase`（learning/review）、`stage`、`streak`、`stageMask`、`learnErrors`、`reviewCount`、`learnedAt`、`lastRating`。
- `sanitizeCard` 负责旧卡迁移：旧卡 `reps > 0` 且没有 `phase` → `phase='review'`, `stage=4`, `streak=4`, `stageMask=15`；旧新卡没有 reps → learning。
- `mergeRemote` 逐词按 `updatedAt` 合并，设置按 `updatedAt` 取新；Supabase 表仍是 `public.progress(user_id uuid pk, data jsonb, updated_at timestamptz)`，JSONB 不需要改表结构。
- 账号：邮箱密码登录，Supabase Auth；RLS 保证每个账号只能读写自己的行。项目 URL 和 publishable key 在 `public/js/cloud.js`，不在文档里重复。
- 邮箱确认开关仍可能开着；注册后收不到确认邮件时，检查垃圾邮件或在 Supabase Auth 设置里关闭 Confirm email。
- `.github/workflows/supabase-keepalive.yml` 每 3 天查询保活；已在运行。
- 公开站点与云端数据分开；不要把管理员密钥放进静态代码。

## 3. 代码地图

| 路径 | 作用 |
| --- | --- |
| `public/js/srs.js` | 核心调度：`newCard`、`advanceLearning`、`applyReview`、`isDue`、`isMastered`、`statusOf`、旧 `grade`、`checkAnswer`；常量 `STAGE_COUNT=4`、`MASTER_INTERVAL_DAYS=42`、`REVIEW_GRADES` |
| `public/js/store.js` | 状态、卡片/设置白名单与迁移、`learnCard`、`reviewCard`、`fixReviewCard`、`buildSession`、云同步入口、重置进度 |
| `public/js/app.js` | 视图与交互：`viewStudy`、`createStudySession`、`paintLearnCard`、`paintReviewCard`、`paintStudyDetail`、`studyDetailHTML`、`studyHeadHTML`、`stageProgressHTML`、`viewSettings`、`openWordDetail` |
| `public/js/distractors.js` | `buildChoices(word, words)` 四选一干扰项：同单元/相邻单元、同词性优先、去重、候选不足回退 |
| `public/css/app.css` | 主题变量、所有界面样式；末尾「四阶段进度 + 详情页与复习卡统一」「控件统一」「桌面端按键提示」是后来追加的覆盖段 |
| `public/sw.js` | Service Worker；`SHELL_ASSETS` 必须包含新模块（已含 distractors），改资源后 bump VERSION |
| `public/js/cloud.js` / `cloud-ui.js` | Supabase 登录/注册、初始拉取、本地更新防抖推送、状态面板 |
| `tests/srs.test.mjs` | 旧四档 SM-2 兼容测试 |
| `tests/store.test.mjs` | 存储、会话、迁移、重置、合并测试 |
| `tests/learning.test.mjs` | 四阶段、三档复习、旧卡迁移、store 新入口（新增） |
| `tests/distractors.test.mjs` | 选项包含正确项、去重、同单元/同词性优先、候选不足（新增） |
| `tests/sync.test.mjs` / `cloud.test.mjs` | 同步与云端测试；cloud 测试已改为期望 schema 2 |
| `docs/` | 原有契约/部署/云同步文档；本文件是交接说明 |
| `public/data/words.json` | 线上词库，当前 **854 词 / 18 单元**；源在 `data-src/units/*.json` |

### 关键 UI 细节

- `study` 对象（模块级变量）保存当前会话：`items`、`index`、`totalWords`、`doneWords`、`stageCount`、`detail`、`feedback`。
- 学习卡：`paintLearnCard`；阶段 0 四选一，1/2 自评，3 拼写。学习结果通过 `finishLearnAnswer(ok)` → `store.learnCard`，详情页 `study.detail`；`finishStudyDetail()` 决定 push 回队尾还是计入完成。
- 复习卡：`paintReviewCard`；`finishReview(grade)` → `store.reviewCard`；`grade !== 2` 时把词作为 learning 项排到队尾。
- 卡片高度：`study-card` 与 `study-card--detail` 都是 `min-height: min(56vh, 440px)`。
- 底部动作：`认识 / 不认识` 都是整行宽的 `.btn`（认识蓝、不认识描边），与详情 `下一词` 同高 52px；`detail-actions` 为单列。
- 设置页分段选择 `.segmented` 是开放按钮，不是封闭灰底容器（2/3 项不会改变外容器边界）。
- 桌面键提示：`.key-hint` 默认隐藏，`@media (hover:hover) and (pointer:fine)` 才显示。

## 4. 已知未完成 / 不要误以为已做

1. **`spellReview` 没有行为**：设置页“复习后整组拼写”能开关、能同步，但复习结束后没有整组拼写流程。
2. **`learnMode` 没有行为**：丰富/简洁能存，学习页目前两种模式一样。
3. **“看答案”文案没有按钮**：阶段 1 选择卡片提示“想不起来可以点「看答案」”，UI 里没有对应 `data-` 按钮。要么补按钮（当作答错/重置连续答对），要么把文案删掉。
4. 详情页只有词库现有数据（重音、音节、释义、词性、例句），没有词根/搭配/近义词数据。
5. 学习/复习首页没有“复习优先”弹窗（这是用户明确要求删掉的，不是遗漏）。
6. README 仍是旧版本（720 词/12 单元、四档 SM-2、旧目录 `俄语-ai/vocab-site`、默认端口 5173 等）；以本文件、代码和 `docs/` 实际内容为准。
7. 拼写关闭时阶段进度条只有三段；若希望始终显示四段（拼写段置灰标“关闭”），这是产品选择，用户目前接受按开启状态动态显示。
8. `newPerDay` / `reviewPerDay` 与新的每组数量同时在设置里，新手可能会困惑；若后续简化，先确定是否保留每日上限。

## 5. 测试与验收

- `npm test` 当前 52 项通过：SRS 13、store 12、sync 13、cloud 6、learning 5、distractors 3。
- 最近的改动只涉及 UI 文案/CSS/键提示，测试仍全绿；没有新增 UI 自动化测试。
- 手工/脚本验收建议：本地 `npm run dev` 开新浏览器 profile，依次检查 `#/study?mode=new`、四阶段完成后的详情页、`#/study?mode=review`（需要种子进度或等待到期）、`#/settings`、桌面宽度 1000 下的键提示与移动端 390 下无键提示。
- 浏览器测试时注意 Service Worker 缓存；换端口/profile 或 bump SW VERSION。

## 6. 用户已经定下的产品决策（不要自行改）

- 四阶段，连续答对清零重算；拼写关闭为三阶段。
- 复习三档：认识 / 模糊 / 忘记了；认识才直接安排下次；模糊/忘记重走完整学习。
- 首复：无错 2 天、有错 1 天；掌握 42 天。
- 默认键位 A 认识 / W 模糊 / D 忘记了；详情下一词 A（跟认识键绑定），回车也能继续；「记错了」目前只有点击按钮，没有单独快捷键（用户曾提过想用 D，可以补）；设置可改。
- 不设重复上限；不做复习优先弹窗；复习/学习各走各的入口。
- 干扰项同课/相邻课优先、同词性优先，不追求字面相似。
- 用户可改设置只有：学习模式、每组新学、每组复习、学习拼写、复习拼写、复习键位；设备拼写只存本机。
- 不要用“不背”的 UI 风格，只借行为。

## 7. 下一位最该先做的

1. 修“看答案”文案/按钮不一致（小改动，用户容易遇到）。
2. 决定是补 `spellReview` 复习后整组拼写，还是先隐藏这个开关；`learnMode` 同理。
3. 更新 README 到当前版本（词数、学习流程、目录、命令）。
4. 加 UI 回归测试或至少一个浏览器脚本，覆盖四阶段完成/答错回退/复习转学习。
5. 小步部署时始终同步 bump `APP_VERSION` 与 SW `VERSION`；提交前跑 `npm test`。
