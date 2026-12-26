# 上传/图片交互死点击修复：引擎空闲预初始化 + 解码窗口守卫

- Change：上传/图片交互死点击连续多日（本次 5/14 会话，35%）；同日 2 会话完整走通去水印+下载=核心可用；与 P0 优化单（引擎预初始化+CTA 守卫）方向一
- Task：task_7aeec259a4cc447591ad — 修复上传/图片交互死点击：引擎预初始化+上传区守卫
- 基准提交：9e7864a60d99b99b73e2e879e6297b08328d5c68（= 默认分支当前 head）
- 证据：Clarity 5 次会话（中国、美国，全天）在上传或与图交互时死点击、部分随后放弃，占比 35%。
- 边界：只改 components/native/WatermarkEraser.tsx（上传交互组件本体）；VariantToolPage 是壳组件、无上传逻辑，HomeToolCard 不在本任务写边界且无需改动；主流程与备用功能（样例、fine refine、Check it → 交接）一律未动。

## 站主原则（本次执行口径）
估算不确定或超出建议范围时只提示（说明可能效果与系统处理方式），主按钮照样能点，由访客决定；只有文件损坏、格式不支持这类真做不到的才可拦，且给明确原因；不许把主按钮置灰或拦死。

## 根因（基准源码逐行核对）

1. **解码窗口死点击（主因）**：`loadFile` 先切 phase="editing"（让主按钮立即出现），解码 `createImageBitmap` 异步进行；窗口内按主按钮 → `startRun` → `run()` 首行 `if (!baseRef.current || !imgRef.current.w) return;` **静默返回**——按钮在、能点、点了没反应。`pendingFileRef` 的注释声称「press that arrives while decoding still completes the job」，但该 ref 从未被读取，意图从未实现。大图/HEIC 解码越慢窗口越长，与巡检「上传后与图交互死点击」吻合。
2. **引擎加载落在流程中段**：103 MB 模型只在第一次 run 的按压后才按需加载，访客「选图→标记→按下」后先等下载，长等待被读作按钮无响应。
3. **同窗口次要静默点**：Auto-detect 在画布未就绪时静默返回；画布 pointerdown 在解码窗口把笔画画进空掩码，无任何反馈。
4. **读取竞态放大怪状态**：解码落地前换图 / 点样例 / Start over，旧读取仍会 applyImage 覆盖新流程。

## 修复（全部在 components/native/WatermarkEraser.tsx）

| # | 修复 | 位置 |
|---|---|---|
| 1 | 解码窗口主按钮守卫：`run()` 未就绪且所选照片读取仍在飞行时，await `readInFlightRef` 同一份读取 promise，照片落地后继续完成这次删除——按下仍完成按下的事（one primary） | run() |
| 2 | 读取状态可见：loadFile 进入即置状态行「Reading your photo — the removal starts the moment it's on screen.」，applyImage / 失败卡随后接管 | loadFile · READING_NOTE |
| 3 | 读取去竞态：解码落地前若已被取代（换图/样例/Start over，按 pendingFileRef 判定）则安静放弃，不覆盖新流程 | loadFile |
| 4 | 引擎空闲预初始化：页面 idle 后（requestIdleCallback，8s 兜底；不支持则 2.5s 定时）自动触发既有 loadModel——与 run/startRefine 共用同一份加载 promise，mid-load 按压 await 同一份；**刻意不是 mount 加载**（旧 mount 加载曾拖垮 loaded 设备与 QA 探针），也不排任何探针 pass（设备仍按第一段真实工作测量）；失败/停滞由既有 stall watch 自清，后续按压仍按需加载 | 新 useEffect（loadModel 之后） |
| 5 | Auto-detect 与画布 pointerdown 在解码窗口改为状态行应答（READING_NOTE），不再静默 | autoDetect / onPointerDown |

## CTA / 禁用态审计结论（复核，无需改码）

- 主按钮任何相位都无 disabled；`dimPrimary` 仅 working 相位（诚实的处理态），按压有 WORKING_PRESS_NOTE 应答（2026-12-19 已修，本次复核）。
- 无 mask 的编辑态主按钮不置灰：按压走自动检测或「原样返回」，从不拦（2026-12-18 已修，本次复核）。
- 拦截仅两处、都有原因卡+reasonKey：格式不支持（unsupported-format）、超 80 MP（too-large——浏览器装不下，属「真做不到」，与 capabilities 契约一致）；40–80 MP 按 P28 只在解码时降一次、照常跑完并在结果里说明交付尺寸，估算不确定不拦。
- 空态 dropzone 是 `<label htmlFor={pickerId}>`（2026-12-05 契约）：框内任意处与按钮开同一选择器；`.dropzone .mask` SVG 为 pointer-events:none 装饰（click-affordance 对照表已核）；hosted 模式主按钮走 onPickShared 开宿主唯一选择器。
- 覆盖层/透明元素：未发现 z-index / pointer-events 死区；死点击源头是上面的异步窗口，而非遮挡。

## 验证点（待质检实测；本文件不冒充已执行）

1. 选大图（≥40 MP 或 HEIC），选择器关闭后立刻连点主按钮：状态行先答「Reading your photo…」，照片出现后删除自动开始；全程无「点了没动」。
2. 冷访问首页/任一变体工具页，不做任何操作：Network 应在页面空闲后自行开始 /runtime/lama-fp32-* 下载；随后首次「去水印」不再出现模型下载长等待（若 pre-init 未完成，按压与 pre-init 共用同一加载，不重复下载）。
3. 解码进行中点 Auto-detect / 在画布上划一笔：状态行应答，不静默。
4. 解码进行中 Start over 或换图：旧读取安静作废，界面不回跳、不被覆盖。
5. 回归主流程：样例 chips、去水印、下载 PNG/JPG、Check it → 元数据交接行为与基准一致；fine refine 等备用功能未变。
6. 回滚面：五项修复互相独立，可逐项单独 revert（#4 只增一个 effect；#1/#2/#3/#5 只加守卫与状态文案）。
