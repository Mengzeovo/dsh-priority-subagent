# dsh-priority-subagent（子代理模型优先级路由）

[English](README.md) | 中文

为 **DeepSeek Harness (DSH) 0.3** PTC 普通子代理委派提供有序自动候选队列与逐模型推理强度偏好，直接集成在官方 **「插件 → 子智能体」** 设置页下方，并支持无缝回退官方 `defaultModel`。

- **适用版本：** DeepSeek Harness `>=0.3.0-rc.2 <0.4.0`（`ptc` 预设）
- **Node.js：** `>=22.12`
- **分发方式：** 仓库内置可直接运行的纯 ESM JavaScript（声明 `dsh.bundle` 与 `dsh.client`，从 GitHub 安装无需 `prepare` 构建脚本或 `pnpm allowBuilds` 授权）

---

## 界面预览

| 桌面端（浅色） | 窄屏 / 移动端（深色） |
| --- | --- |
| ![子智能体设置页与自动候选队列（桌面端）](docs/subagent-settings-desktop.png) | ![子智能体设置页与自动候选队列（窄屏暗色）](docs/subagent-settings-mobile-dark.png) |

*（以上截图基于真实 DSH Web 前端、插件管理器与官方子智能体表单，在隔离测试环境中采集，使用本地测试模型。）*

---

## 功能与路由优先级

### 1. 同页集成至官方「子智能体」设置
- 通过 DSH 原生 `plugins.detail.section` 插槽仅挂载在 `item/subagent` 表单下方，不再创建重复的独立插件卡片。
- **授权、默认回退与候选优先级解耦：**
  - 上方官方表单管理 **「运行限制」**、**「默认模型（`defaultModel`）」** 与 **「模型选择（`enabled` / `allowedModels`）」**。
  - 下方 **「自动候选队列」** 仅负责本插件的有序 `candidates: [{ provider, model, effort? }]`（路由偏好）。
- 当上方同时配置了官方 `defaultModel` 时，下方自动显示优先级状态提示，明确告知当前由自动候选队列优先接管还是回退使用官方默认模型。
- 在上方勾选模型并点击原生 **「保存」** 后，下方可添加模型下拉框自动重新核对已保存授权，同时保留未保存的排序、强度草稿与乐观锁版本号。
- 移出队列不会撤销官方授权；加入队列也不会扩大授权范围。

### 2. 路由优先级与 DSH 0.3 运行时兼容（`ptc` 预设）
1. **显式指定路由（传入 `provider` + `model`，可选 `reasoning_effort`）：**
   - 实时核验官方 `ctx.subagentModelSelection.allowedRoutes()`，未授权直接拒绝。
   - 推理强度解析顺序：调用显式值 → 候选队列中该路由偏好 → 模型默认值。
   - 显式指定路由仅做预检，**从不**自动改投其他模型。
2. **省略路由参数（`provider`、`model`、`reasoning_effort` 均省略或为空串 `""`）：**
   - **第一顺位（自动候选队列）：** 官方模型选择开启时，按队列顺序对已授权候选逐一通过 `llm.resolveCallConfig` 预检，仅对 `NO_ADAPTER`、`UNKNOWN_MODEL`、`UNSUPPORTED_REASONING_EFFORT` 自动顺延。预检仅验证宿主配置与元数据，不证明远端额度可用，也不做请求级自动重试。
   - **第二顺位（官方 `defaultModel` 回退）：** 当队列为空、模型选择关闭、无已授权候选或全部候选预检均失败，且官方配置了 `ctx.subagentModelSelection.defaultRoute()` 时，回退至该官方默认模型（使用模型默认推理强度）并经预检启动。
   - **第三顺位（Fail-Closed 安全兜底）：** 两者均不可用时直接失败，绝不静默退回父会话模型。
3. **原生 DSH 0.3 特性兼容：**
   - 直连实时服务 `ctx.subagentModelSelection`（`allowedRoutes()` / `defaultRoute()`），不再依赖已移除的 `sessionProjections`。
   - 完整支持 `subagent-spawn-in-process` 的 `continuable: true` 模式：在 `startActivation()` 内完成选路、预检与故障转移，保留 0.3 `send_message` 可续聊指引。
   - 实时转发 `ctx.subagents.maxActiveSubagents`，并保持 `subagent_fork`、非 PTC 预设及直接调用宿主 `startActivation` 的原生路径不变。

### 3. 版本约束的独立 PTC 伴生覆盖包
- 单独安装 `dsh-priority-subagent` 只挂载设置接口与界面区域，**不会**自动接管 `preset-ptc`。
- 由于 Cordis 补丁按整份 `config` 替换而非深度合并预设子项，`scripts/preview.mjs` 使用 DSH 0.3 的 `parseEntryYaml` / `stringifyEntryYaml` 对当前 profile 做只读预演，并生成独立的本机伴生覆盖包 `@local/dsh-priority-subagent-ptc`（声明 `engines.dsh: ">=0.3.0-rc.2 <0.4.0"`），原样保留所有 `!!js` 表达式与 0.3 PTC 升级项，并记录 SHA-256 指纹。
- 未来升级到新主/次版本（如 `0.4.x`）前应先撤回该伴生覆盖包；版本不匹配时宿主也会自动跳过该覆盖层。

---

## 安装与使用

### 第一步：安装主插件包

直接从 GitHub 安装（无需构建脚本权限）：

```sh
dsh plugin --profile desktop add github:Mengzeovo/dsh-priority-subagent#v1.1.0
```

*（将 `desktop` 替换为你的目标 profile 名称；建议固定版本标签 `#v1.1.0` 或精确 commit SHA。）*

生效后：
1. 打开 DSH 的 **插件 → 子智能体**。
2. 在 **模型选择** 中启用并勾选要授权的模型（可选设置官方默认模型），点击官方 **保存**。
3. 在下方 **自动候选队列** 中添加已授权模型、调整顺序与推理强度，点击 **保存队列**。

### 第二步：预演、暂存并校验本机 PTC 覆盖包

如需让普通 `subagent` 按自动候选队列路由，先在已安装插件目录执行**只读**预演（如有额外启动 `--patch` 文件，按真实启动顺序追加在 `<DSH_HOME>` 之后）：

```powershell
$install = '<DSH_DESKTOP_INSTALL_DIR>' # 例如 C:/Program Files/DeepSeek Harness
$env:ELECTRON_RUN_AS_NODE = '1'
$exe = "$install/DeepSeek Harness.exe"
$preview = @('--expose-internals', './scripts/preview.mjs', $install, "$HOME/.dsh/profiles/desktop", "$HOME/.dsh")
& $exe @preview | Out-String
```

核对输出的 JSON 摘要无误后，将独立覆盖包暂存到 **DSH 安装目录、profile 与 `$DSH_HOME` 之外的新目录**：

```powershell
& $exe @preview --stage '<NEW_LOCAL_STAGE_DIR>' | Out-String
```

该命令生成私有本机覆盖包 `@local/dsh-priority-subagent-ptc`（仅含 `package.json` 与派生后的 `cordis.patch.yml`，包含本机有效 PTC 组合，请勿对外共享）。

启用前及每次修改预设后，用同一命令复核漂移：

```powershell
& $exe @preview --verify '<NEW_LOCAL_STAGE_DIR>' | Out-String
```

启用与回退约束：
- 将 `@local/dsh-priority-subagent-ptc` 作为 `dsh.profile.bundles` 的**最后一个**组合包（位于 profile、Home 与启动覆盖之前）；**不要**把原始预设 YAML 拼接到用户 `cordis.patch.yml`。
- 禁止为 `@local/dsh-priority-subagent-ptc` 添加版本兼容豁免。
- 仅在无活跃子代理委派时执行切换或回退。
- 如需恢复 DSH 原生行为，从 profile 的 bundle 列表中移除 `@local/dsh-priority-subagent-ptc` 即可。

---

## 仓库结构

```text
dsh-priority-subagent/
├── package.json            # DSH 组合包与 Web 客户端清单及展示元信息
├── cordis.patch.yml        # 宿主设置服务插件行
├── index.js                # 宿主设置服务与接口 (/api/priority-subagent/*)
├── delegation.js           # 受作用域限制的 DSH 0.3 PTC 子代理适配入口 (./delegation)
├── client.js               # 预构建浏览器模块（由 src/client/*.js 组装）
├── icon.svg                # 自包含插件图标
├── locale/
│   ├── en.json             # 英文展示元信息
│   └── zh.json             # 中文展示元信息
├── lib/
│   ├── catalog.js          # 模型目录与按 ID 精确查询分类
│   ├── config.js           # 候选配置 Schema、校验与 0.x 迁移预览
│   ├── plugin.js           # DSH 0.3 局部依赖视图与脱敏路由诊断
│   ├── policy.js           # 实时 subagentModelSelection 读取（allowedRoutes / defaultRoute）
│   ├── preset.js           # DSH 0.3 版本校验、PTC 预设派生与伴生清单构造
│   ├── selection.js        # 自动候选队列、官方 defaultModel 回退与预检选路
│   └── settings.js         # 带乐观锁版本号的设置持久化
├── src/client/             # 客户端源码分片（修改后需运行 npm run build）
├── scripts/
│   ├── build-client.mjs    # 组装并校验 client.js
│   ├── preview.mjs         # 离线只读预演、暂存与漂移复核工具（DSH 0.3 YAML）
│   └── check-host.ps1      # Windows 桌面 DSH 0.3 宿主验证脚本
├── test/                   # 单元测试、DSH 0.3 路由回归与清单契约测试 (node --test)
└── integration/            # 隔离 DSH 0.3 真实宿主集成验证脚本
```

---

## 开发与验证

### 单元测试与清单校验（跨平台）

```sh
npm run build       # 修改 src/client/*.js 后重建 client.js
npm test            # 校验 client.js 同步并运行全部 node:test 套件
npm pack --dry-run  # 预览发布包内容
```

### DSH 0.3 桌面宿主集成验证（Windows）

需要 DeepSeek Harness Desktop `>=0.3.0-rc.2 <0.4.0` 与 Node `>=22.12`：

```powershell
$env:DSH_INSTALL_DIR = '<DSH_DESKTOP_INSTALL_DIR>'
powershell -ExecutionPolicy Bypass -File ./scripts/check-host.ps1
```

该脚本使用临时 profile 与真实 DSH 0.3 模块（`dsh-app-boot`、`cordis-plugin-include`、`dsh-tool-subagent` 及随附 `ptc.patch.yml`），不会触碰在用桌面配置或调用任何远端模型。

---

## 开源协议

[MITNC-1.0（MIT + No Claude）](LICENSE)：除 Anthropic, PBC 及其关联方等排除对象外，授予与 MIT 相同的权利；排除对象不获得任何授权。该许可证属于源码可用（source-available），并非 OSI 认可的开源许可证。
