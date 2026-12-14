# 俄语背单词 · Ру́сский слова́рь

手机和电脑都能用、数据在设备间同步的俄语背单词 PWA。纯静态站点，无需自己搭服务器：账号与数据用 Supabase（免费额度），托管借 GitHub Pages（或任意静态托管）。

## 功能

- **18 单元 / 854 词**，每课可在词表单独浏览。
- **四阶段学习**依次为看词选义、听音选义、看俄语回想中文、看中文回想俄语。最后一段默认自评，本机和学习拼写开关均打开时改为输入俄语。听音时可点「显示俄语」辅助辨认。答错回到第一阶段，优先隔两个词重试，重试仍错则排到队尾。
- **三档复习**：认识会延长复习间隔，模糊和忘记了会把词放回学习流程。新学全对的词两天后首复，答错过的词次日首复。复习间隔达到 42 天视为掌握。
- **学习 / 测试 / 词表 / 统计 / 设置** 五个主界面；选择题（俄→中、中→俄、听音）与拼写测试。
- **俄语发音**：优先使用内置录音，录音不可用时尝试浏览器俄语语音合成。
- **重音标注**：每个词带重音符，手机电脑都清晰显示（CSS 绘制，不依赖字体）。
- **俄语字体切换**：设置里可切「印刷体 / 手写体」，手写体用于练习阅读俄语连笔字。
- **自定义生词**：可随时添加教材/课堂生词，带重音、性别、体、例句，纳入同一套复习。
- **多端同步**：Supabase 邮箱账号登录，进度存 Postgres（JSONB），逐词「最后修改胜出」合并，手机和电脑用同一账号即可共享。
- **PWA**：可添加到手机主屏幕，离线可打开（HTTPS 或本机 localhost）。

## 快速开始（电脑）

需要 Node.js 18+（不用 npm install，项目零依赖）。

    cd ru-vocab
    npm run dev

浏览器打开 http://localhost:5173 。

## 手机上打开

1. 电脑和手机连同一个 Wi-Fi；
2. 运行 npm run dev，终端会打印「手机访问: http://192.168.x.x:5173/」；
3. 手机浏览器输入该地址即可。

注意：局域网 http 地址能正常学习与同步，但 Service Worker/离线缓存与「添加到主屏幕」需要 HTTPS，正式用请按下一节部署到 GitHub Pages（自带 HTTPS）。

## 部署到 GitHub Pages（推荐，手机随时可用）

1. 在 GitHub 新建仓库（公开私有均可，私有仓库的 Pages 需要付费计划；建议公开仓库放站点、私有仓库放进度数据）；
2. 把项目内容推到这个仓库根目录；
3. 仓库 Settings → Pages → Source 选 GitHub Actions；工程自带 .github/workflows/pages.yml，推送后自动构建 public/ 并发布；
4. 得到 https://<用户名>.github.io/<仓库名>/ ，手机打开后可「添加到主屏幕」。

详细步骤与备选托管见 docs/DEPLOY.md。

## 配置账号同步（Supabase）

站点已经接好 Supabase 项目，普通用户只需要：

1. 打开应用 → 设置 → 账号同步；
2. 点「注册」，填邮箱和至少 6 位密码；
3. 去邮箱点确认链接（若管理员在 Supabase 后台关闭了 Confirm email，则注册后直接登录）；
4. 登录后进度自动同步；手机、电脑用同一账号登录即可。

部署者/维护说明（建表 SQL、RLS、环境配置）见 docs/CLOUD-SYNC.md。

## 数据与隐私

- 学习进度默认只在本机浏览器（localStorage）；登录账号后才会同步到 Supabase 的 public.progress 表。
- 每个账号只能读写自己那一行（RLS）；站点代码里只有公开的 publishable key，没有管理员密钥。
- 导出的 JSON 备份不包含登录凭证。
- 「重置进度」会清空学习记录（云端旧记录也会被墓碑覆盖，不会复活）。

## 词库

- 内置词条按 18 课组织，包含俄语、重音、转写、中文释义和词性，部分词条附有例句。
- 参考大学俄语（东方新版）第一册的入门主题编排，但**不是教材原文照搬**；教材生词可用「添加生词」自行补充。
- 词库源文件在 data-src/units/*.json，改完执行 npm run build 重新生成 public/data/words.json。

## 目录结构

    ru-vocab/
    ├── public/            站点根目录（部署时发布它）
    │   ├── index.html
    │   ├── css/  js/  icons/
    │   ├── data/words.json   由构建生成
    │   ├── manifest.webmanifest  sw.js
    ├── data-src/units/    词库源（18 个 JSON）
    ├── scripts/           serve / build / validate / audit
    ├── tests/             node:test 单测
    ├── docs/              契约、账号同步、部署说明
    └── package.json

## 开发命令

    npm run dev       本地服务器（0.0.0.0:5173，打印局域网地址）
    npm run build     合并词库 → public/data/words.json
    npm run validate  词库校验（结构、重音、转写、去重）
    npm run audit     词库复核辅助（例句/释义/转写可疑项）
    npm test          SRS / store / 账号同步 单测（直接 node 跑，不 spawn）

## 常见问题

- **手机打不开**：确认同一 Wi-Fi、电脑防火墙放行 5173 端口；或改用 GitHub Pages。
- **没有声音**：浏览器/系统缺少俄语语音包；Chrome/Edge 可在系统设置里安装「俄语」语音。
- **登录/同步报错**：确认邮箱已验证、网络能访问 supabase.co；建表与 RLS 见 docs/CLOUD-SYNC.md。
- **同步冲突**：按每个词的修改时间合并，不会整份覆盖；两端都学过的词以最后修改为准。
