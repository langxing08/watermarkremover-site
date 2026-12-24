# 词优化两页重新收录运行手册（IndexNow + GSC）

基准提交：04ce33e654e9 · 日期：2026-12-19 · 任务：task_77d45a6597e349ed9d8f

本手册覆盖两个页面在合并上线后的重新收录提交：sitemap 确认 → IndexNow 推送 → GSC 请求编入索引 → 周度跟踪。本任务只备好配置与文档：所有提交动作在变更分支 QA 全过、放行合并并部署到生产之后执行，本任务不执行任何提交、不合并、不部署。

## 适用页面（尾斜杠规范形式）

| 页面 | 提交 URL | 性质 |
| --- | --- | --- |
| 大词教程页 | https://watermarkrm.com/how-to-remove-watermark-from-photo/ | 已收录，优化后请求刷新抓取 |
| TikTok 新页 | https://watermarkrm.com/remove-tiktok-watermark-from-photo/ | 新页，首次提交收录 |

## 0. GSC 基线（记录口径，不上页面）

- 全站近 28 天（GSC 效果报告，本单开始时）：点击 16 · 展示 750 · 平均位次 44.6。
- 页级基线在执行日从 GSC 效果报告按「页 = /how-to-remove-watermark-from-photo/」筛选拉取（展示/点击/平均位次），随提交结果写入当次执行回执。
- 搜索量等词量数字只进内部回执与增长简报，不上任何页面文案。

## 1. sitemap 在列确认（提交前必查）

app/sitemap.ts 的条目由 siteConfig.routes（lib/site-config.json）生成；文件内另含本次两页的 growth 兜底清单并与配置路由去重，保证构建产物必含两页尾斜杠 URL。部署后核对：

- [ ] GET https://watermarkrm.com/how-to-remove-watermark-from-photo/ 返回 200。
- [ ] GET https://watermarkrm.com/remove-tiktok-watermark-from-photo/ 返回 200。
- [ ] GET https://watermarkrm.com/sitemap.xml 同时含上表两条绝对 URL（尾斜杠形式）。

## 2. IndexNow 提交

key 与 key 文件（仓库已有，勿改动）：public/indexnow-key.txt 的内容即 key 本身：

```
3e19ce7295c52c09e1c187105e216913
```

Next 静态导出会把 public/ 下的文件放到站点根，因此 key 文件的公开地址是 https://watermarkrm.com/indexnow-key.txt 。由于文件名不等于 <key>.txt，提交必须带 keyLocation 指向该地址。IndexNow key 本就是公开的校验令牌，不是机密。

提交前先验证 key 文件可达（不过则先修部署，不要提交）：

- [ ] GET https://watermarkrm.com/indexnow-key.txt 返回纯文本 3e19ce7295c52c09e1c187105e216913。

两页批量推送（推荐，一次提交给参与 IndexNow 的各引擎）：

```bash
curl -sS -X POST "https://api.indexnow.org/indexnow" \
  -H "Content-Type: application/json; charset=utf-8" \
  -d '{
    "host": "watermarkrm.com",
    "key": "3e19ce7295c52c09e1c187105e216913",
    "keyLocation": "https://watermarkrm.com/indexnow-key.txt",
    "urlList": [
      "https://watermarkrm.com/how-to-remove-watermark-from-photo/",
      "https://watermarkrm.com/remove-tiktok-watermark-from-photo/"
    ]
  }'
```

单 URL 补推（只需补推一页时）：

```bash
curl -sS "https://api.indexnow.org/indexnow?url=https%3A%2F%2Fwatermarkrm.com%2Fremove-tiktok-watermark-from-photo%2F&key=3e19ce7295c52c09e1c187105e216913&keyLocation=https%3A%2F%2Fwatermarkrm.com%2Findexnow-key.txt"
```

返回码判定：200/202 视为受理（202 表示已接收、key 文件校验排队中，key 文件校验通过后重推同批即转 200）；400 参数格式错；403 key 文件校验不过（回查上面的 key 文件可达项）；422 URL 与 host/key 不匹配（查域名与尾斜杠）；429 限流（当天停止重试，勿反复推送）。IndexNow 只是推送提醒，不保证收录，收录状态以 GSC 为准。

## 3. GSC 重新收录提交

资源：使用 Search Console 中现有已验证的 watermarkrm.com 生产资源，不新建资源。

1. sitemap 刷新：GSC → 站点地图 → 输入 sitemap.xml → 提交（此前已提交过也重新提交一次，刷新两页的发现渠道）。
2. 逐页请求编入索引：GSC → 网址检查 → 输入完整 URL（含尾斜杠）→ 待数据加载后点「请求编入索引」，两页各一次：
   - /how-to-remove-watermark-from-photo/：已收录页同样执行一次，触发刷新抓取。
   - /remove-tiktok-watermark-from-photo/：新页首次请求收录。
   - 「请求编入索引」每日配额有限（约 10 次/天），两页不受影响；当天失败不要反复重试。
3. 回执记录：提交时间、IndexNow 返回码、每页 GSC 受理状态，连同 §0 页级基线一起写入执行回执。

## 4. 上线后周度跟踪

- 第 1 周：GSC 覆盖率报告查两页状态（已收录/已发现/异常），配合 site: 查询核对。
- 每周：GSC 效果报告按页筛选两页，拉展示/点击/平均位次与目标词排名写入增长简报，与 §0 基线对比趋势。
- 两页若改名或下线，先改 sitemap 来源（siteConfig 路由与 app/sitemap.ts growth 兜底清单）再重推，避免提交死链。

## 5. 边界（本任务明确不做）

- 不执行任何 IndexNow/GSC 提交——全部在合并上线后由执行人按本手册操作。
- 不改部署目标（仍是 watermarkrm.com / 现有 Worker），不改 wrangler.toml。
- 不把词量数字写进页面文案；所有批次 QA 全过后停在待放行，不自动合并上线。
