# 技能管理（@JSH-BITSAE/dsh-skill-manager）

> 非官方社区插件，由 JSH-BITSAE 独立开发维护，与 DeepSeek 官方无关。

DSH Web 的侧栏入口 + 全屏面板，用来集中查看和管理本机全部技能（Skill）：

- **全部技能**：列表只放名称、来源徽标、描述与操作（归档/只读），不再堆加载次数与路径/时间；
  路径、时间、大小、调用方式与加载情况都在点开后的详情里。技能按**可编辑的类别**分组（新建、重命名、删除、移入移出，或让默认模型一键智能分类），
  可折叠分组、搜索、按类别筛选、按名称/修改时间/加载次数排序。
- 列表行里的「归档」动作为橙色（取 `--dsw-alias-state-warn-label` / `--dsw-alias-state-warn-primary`，兜底 `#d97706`），与蓝色的「复制指令」等链接操作区分，避免误点归档；悬停时保持橙色并带浅橙底色。
- **复制指令**：每个活动且用户可调用的技能行右侧（「归档」/「只读」左边）有「复制指令」按钮，复制的内容是前后各带一个空格的 ` /<技能名> `（例如 ` /abaqus-compute `），可直接粘贴到会话输入框调用该技能；点击后按钮短暂显示「已复制」（1.6 秒），剪贴板不可用时显示「复制失败」。归档技能与仅模型可见（`userInvocable: false`）的技能不显示该按钮。
- **会话里的 `/` 菜单同步分组**：在会话输入框键入 `/` 呼出的技能列表按插件里的类别分组排序（小节标题即类别名，「未分类」在最后），改名、移动或删除类别后下次呼出即生效；命令组与 `@` 引用不受影响。
- **来源一到具体位置**：来源徽标显示「类别 · 根目录/包名」，例如 `用户技能 · data/skills`、
  `预设软件包 · dsh-agent-preset`、`插件 · dsh-office`；经 junction 接入的技能显示真实所在根（如 `skills-src`），
  详情里另有「来源根目录 / 软件包 / 链接来源」。没有独立指令文件路径的虚拟技能若在注册时带了 `resourceBase` 目录，
  也会按该目录归属识别：位于 `node_modules` 内的归为「插件 · 包短名」（如 `插件 · browser-skill-dsh-plugin`），详情显示对应包名与目录；没有 `resourceBase` 或 provider 为 `runtime` 的仍显示「内置技能」。
- **归档**：把技能移到它所在**技能根目录下的 `_archived` 文件夹**，源文件一个都不删。
  `dsh-skill-filesystem` 只认 `<root>/<name>/SKILL.md` 与 `<root>/<name>.md`（深度一层），
  因此归档后 DSH 不会在系统提示的技能目录里列出它，`skill` 工具也无法加载它；下一次目录刷新即生效。
- **已归档**：单独窗口列出归档项，可**恢复**（移回原位）或**彻底删除**（删除已归档的文件，需输入技能名确认）。
- **启停与删除自动同步 README 与 Git**：技能根目录带 `## 技能一览` 的 `README.md` 会在归档、恢复、彻底删除时自动更新启用表、停用名单与数量；每次操作还会把本次路径变动与 README 改动自动提交到技能根所在的 Git 仓库，不触碰其它未提交改动。
- **全文预览与编辑**：详情弹窗底部「全文」打开指令文件（`SKILL.md` 或扁平 `.md`）——默认用轻量 Markdown 渲染预览，
  切到「编辑」可改全文并保存，或「保存并提交」把该文件提交到它所在的 Git 仓库；版本校验防止覆盖别处的修改，只读技能与归档技能只能预览。
- **创建与修改记录 + git 状态**：详情弹窗里按需加载（不拖慢列表）——
  - 技能自身的创建时间、最近修改时间、目录里最近变动的文件（最多 8 个，按 mtime）；
  - 若技能所在目录在 git 仓库里：仓库、分支（或游离 HEAD）、**该技能路径**的未提交项与仓库整体未提交项、最近 6 条**触碰该技能的提交**（时间 + 摘要 + 短 hash）；
  - 不在仓库里就只显示文件时间；内置技能（`node_modules`）跳过 git；已归档技能用归档前路径查历史，所以仍能看到提交与被删除的状态。
- **统计**：不拦截技能注册表，而是**解压本机会话日志**逐条统计：
  - `tool/call` 且 `data.name === "skill"` → 一次模型调用；配对的 `tool/result` 判断成功/失败；
  - `user/message` 且 `data.source.kind === "skill-invocation"` → 一次用户调用；
  - 汇总 成功加载 / 尝试 / 失败 / 模型 / 用户、用过的技能数、涉及会话、近 14 天趋势、加载排行、最近加载、按工作区分布；
  - 每个技能详情里也有自己的 14 天趋势、最近记录与工作区分布。

## 截图

![技能管理：技能列表与分类分组](assets/screenshots/01-skills-list.png)

![技能管理：使用统计](assets/screenshots/02-usage-statistics.png)

![技能管理：管理类别](assets/screenshots/03-manage-categories.png)

## 安装

要求：DSH 0.3.0 或更新（Web profile）。

**在 DSH Web 里装**：**Plugins** → 安装插件，填入 `github:JSH-BITSAE/dsh-skill-manager`，安装后启用本 bundle，再刷新页面（Ctrl+Shift+R）。

**命令行**：

```bash
dsh plugin --profile web add "github:JSH-BITSAE/dsh-skill-manager"
```

装完在 Plugins 页确认已启用。

**本地开发**：克隆本仓库后安装本地目录：

```bash
dsh plugin --profile web add "link:<本仓库路径>"
```

再在 `$DSH_HOME/profiles/web/cordis.patch.yml` 追加：

```yaml
- insert:
    - id: skill-manager
      name: '@JSH-BITSAE/dsh-skill-manager'
      config:
        rev: 1
        catalogCacheTtlMs: 1500
        maxAgents: 8
```

`rev` 没有业务含义，改大即可让 loader 重新加载 Host 半；Client 半改动刷新页面即可。

**卸载**：`dsh plugin --profile web remove "@JSH-BITSAE/dsh-skill-manager"`，再删掉 patch 里对应的 `insert` 段。

## 统计是怎么做的（准确性）

- 日志位置：`$DSH_HOME/sessions/<workspace>/<session>/session*.jsonl[.zstd]`，全部扫描（含子智能体会话、已归档会话）。
- **DSH 每次追加事件都写一个独立的 zstd frame**，整个文件是多帧拼接；Node 的一次性 `zstdDecompressSync` 只解第一帧。
  插件按 zstd 魔数逐帧解码（魔数出现在压缩数据内部时自动加宽边界重试），并且只把含事件标记的帧转成字符串、只对候选行做 `JSON.parse`。
- 首轮全量扫描约 **6 秒 / 520 MB 解压**（140 个日志）；结果按文件（size+mtime）缓存进状态文件，
  之后每轮只重新解压**变化的那几个文件**，且支持**从上次字节偏移续扫**（日志 append-only）。实测第二次刷新 ≈ 34 ms。
- 扫描是后台任务，不会阻塞对话：每 800 帧 / 每 3 个文件让出事件循环；面板在统计期间每 2.5 秒刷新进度。
- 统计口径：`成功加载 = 模型调用 - 失败 + 用户调用`；`尝试 = 模型 + 用户`。失败（例如 `disable-model-invocation: true`
  的技能被模型调用而被拒绝）单独计数，不计入加载次数。
- 日志是逐事件落盘的，所以刚用完技能就能在“刷新”后看到；日志被重写/截断时自动整篇重建该文件。

## 安全边界

- 只会移动**文件系统来源**的技能（`user-dsh` / `user-agents` / `project-*` / `custom`）。
- **绝不触碰 `node_modules` 里的技能**（例如随 `@deepseek-ai/dsh-agent-preset` 分发的 `dsh-doc`）：
  这类内置/插件技能在界面上标为「只读」，要移除应停用对应插件。
- 归档 = 同级 `rename`（Windows 上遇到 EPERM/EBUSY 会自动重试 5 次），不跨盘、不复制、不删除；恢复是反向 `rename`。
- 彻底删除只允许作用于 `<root>/_archived/` 下的路径（后端二次校验路径归属与确认名）。
- junction / 符号链接技能（例如 `data\skills\web-research-*` 指向 `skills-src`）：归档移动真实目录，链接暂时失效；
  「彻底删除」时会自动清理失效链接，恢复后链接重新生效。
- 单个技能的失败不会影响列表读取；状态文件损坏时面板照常列出技能，并在顶部给出提示。
- 归档/恢复/彻底删除对 `README.md` 的写入仅限 `## 技能一览` 小节内的清单行、停用名单与数量；没有该小节的 README 不会被改写，仍保留其它正文与格式。
- 归档、恢复、彻底删除的自动提交只暂存并提交本次变更涉及的技能路径（含 `_archived` 内路径）与 `README.md`，不 push、不 init、不改 Git 配置、不绕过 hooks。
- 「保存并提交」只提交目标指令文件本身：不 push、不 init、不改 Git 配置、不绕过 hooks、不代填 Git 身份；提交失败不会回滚已经成功写入磁盘的保存；同仓库其他文件保持原有暂存/未暂存状态。

## 分类（可编辑 + 智能分类）

类别不再由固定规则实时计算，而是保存在状态文件里的数据：`categories: [{ id, name, source, createdAt }]`
与 `assignments: { 技能名: 类别 id }`。`source` 为 `seed`（升级时由旧规则迁移）、`manual`（手动）或 `auto`（模型）。

- **手动管理**：标题栏「管理类别」打开弹窗——新建类别、行内改名保存、删除（删除前内联确认；只解除归类，其中技能回到「未分类」）。
- **移动技能**：点开任意技能详情，顶部「分类」下拉框可直接移入某个类别，或选「未分类」移出。
- **智能分类**：标题栏「智能分类」按钮。先弹出确认框，显示将使用的默认模型（`agentDefaultModel.currentSelection()`）、技能数与现有类别数，
  并说明会覆盖当前类别和手动归类；确认后 Host 通过 `ctx.llm.stream({ provider, model, system, messages, maxTokens, signal })` 发起一次独立调用
  （不挂 `sessionId`，90 秒超时），要求模型只返回 `{"groups":[{"name":"类别名","skills":["技能名", …]}]}`。
  - 解析很严格：剥掉代码块围栏后取 JSON；只接受当前真实存在的技能名，每个技能只归一个类别；丢弃「未分类/其他」类兜底名与空组；
    没有任何有效组就报错，不改动现有分类。
  - 成功后整体替换类别与归类：同名类别复用原 id（保持筛选状态），新名字生成新 id；模型没点到的技能进入「未分类」。
  - 没有默认模型或 `llm` 服务时按钮禁用并说明原因；模型报错/超时/输出不可解析都会原样提示，不写入半成品。

升级迁移：旧状态（v2，没有 `categories`）第一次读取时把原来的规则分组转成普通类别（`计算与仿真`、`解题与课程` 等，id 形如 `seed-compute`），
并按当时的规则给每个技能建立归属，随后 `categoriesSeeded` 置回 false——**之后新出现的技能默认落在「未分类」**，直到手动归类或重新智能分类。
规则本身（frontmatter `category:` 别名、名称关键词、描述兜底）只用于这次迁移，以及 `categoryOf` 的单元测试。

## 启停 / 删除时的 README 清单与 Git 自动提交

技能根目录的 `README.md` 若包含 `## 技能一览` 小节（摘要行 + 分类 Markdown 表 + `### 停用技能` 名单），归档、恢复与彻底删除会自动维护它：

| 操作 | README 变化 |
|---|---|
| 归档 | 从所属分类表移除该技能行（分类因此变空时连同小标题一起移除）；把技能名并入停用名单并按名称排序；按当前清单重算摘要行与标题里的「启用 N 个 / 另有 M 个停用」；更新停用名单的日期 |
| 恢复 | 按归档时记录的分类与原行位置把原行放回（该分类已移除时在原位置重建小标题与表）；从停用名单移出并重算数量；没有原行记录时（旧归档项）按技能描述生成一行放入「其他」分类 |
| 彻底删除 | 从停用名单移出并重算数量与日期 |

- README 其余正文、格式与换行符（CRLF/LF）原样保留；没有 `## 技能一览` 小节的 README 不会被改写；没有 `README.md` 的技能根跳过。归档记录的 `readme` 字段保存被移除行的分类、行号与原行文本，供恢复时原位放回。
- 归档完成并写入状态文件后，在该技能根所在的 Git 仓库自动提交：提交信息为 `chore: 归档技能 <技能名>（同步 README 清单）`，README 未更新时为 `chore: 归档技能 <技能名>`；恢复为 `chore: 恢复技能 <技能名>（同步 README 清单）`；彻底删除为 `chore: 彻底删除技能 <技能名>（同步 README 清单）`。暂存与提交只针对本次操作涉及的源路径、目标路径（归档的 `_archived` 新路径、恢复后的原技能路径）与 `README.md`，仓库里其它已暂存、未暂存或未跟踪文件不会被带入或清除；不 push、不改 Git 配置、不绕过 hooks；相对 HEAD 没有变化时不产生空提交。
- 归档目录被 `.gitignore` 忽略时不产生只记录删除旧路径的半提交，恢复目标被忽略时同样不产生半提交；不是 Git 仓库或没有可用 git 时归档、恢复、彻底删除照常完成。README 写入失败或 Git 提交失败不会回滚已经完成的操作。
- 归档、恢复、删除后的横幅在原有提示后追加 `README 已更新`、`已提交 <短哈希>`；README 更新失败或 Git 提交失败时以错误色调显示失败原因，非 Git 仓库不显示提交结果。

## 全文预览与编辑

- **入口**：详情弹窗底部按钮顺序为 `全文 | 归档 | 关闭`（只读技能为 `全文 | 关闭`，归档技能为 `全文 | 恢复 | 彻底删除 | 关闭`）。
  只有带独立指令文件的技能显示「全文」：目录包读 `<技能目录>/SKILL.md`，扁平技能读 `<根目录>/<name>.md`；运行时虚拟技能没有文件，不显示入口。
- **全文弹窗**：标题 `技能全文 · <技能名>`，元信息行有「预览 / 编辑」分段控件、未保存标记、字符数 / 行数 / 字节数，下一行显示指令文件路径。
  - **预览**：内置轻量 Markdown 渲染，支持标题、段落、有序/无序列表、引用、围栏代码、分隔线、GFM 表格、行内代码、`**粗体**` 与 `http(s)://` / `mailto:` 链接（其他链接按原文显示，不生成可点击的 `javascript:` 等地址）；原始 HTML 按字面文本显示。
  - **编辑**：等宽字体 textarea；有改动后出现「● 未保存」与「放弃修改」，「保存」为普通描边按钮、「保存并提交」为主按钮（强调色）；两个按钮在任一动作进行时都禁用，且只有正在执行的那个显示进行中文案（「保存中…」/「保存并提交中…」）。单独点「保存」成功回到预览并刷新清单（提示「已保存『技能名』」）；「保存并提交」的规则见下节。随后关闭全文弹窗回到详情时，创建/修改记录与来源信息重新读取。
  - **未保存保护**：有未保存修改时点关闭（或 `Esc`）不会直接丢弃，先在弹窗内询问「继续编辑 / 放弃并关闭」；只读技能的分段「编辑」按钮禁用，悬停提示原因（包内/内置只读，或已归档需先恢复）。
- **可写范围**：只有当前活动的、可归档的文件系统技能（用户技能根 / 自定义根，且不在 `node_modules` 内）。请求只携带技能名，服务端经实时技能清单解析出指令文件路径，并再次校验路径位于该技能根内、非 `node_modules`；已归档、`node_modules` 包内技能、虚拟技能一律拒绝写入。
- **版本校验保存**：读取时服务端返回内容与 `hash`（`sha256` 前 32 位十六进制）。保存必须带打开时的 `baseHash`；磁盘内容若已被别处改动则返回 `409 CONFLICT`，文件保持不变。界面在弹窗内显示冲突横幅：
  - 「重新载入」：丢弃当前草稿，重新读取磁盘上的最新内容；
  - 「强制覆盖」：带 `force: true` 再次提交，用当前编辑内容覆盖磁盘内容（需用户在横幅上明确点按）。
- **限制与写入**：单文件读写上限 512 KB（`MAX_CONTENT_BYTES`，读取超限返回 `413 TOO_LARGE`，编辑超限时保存按钮禁用并标红提示）；写入走「同目录临时文件 + rename」原子替换，rename 被占用时退回直接重写并清理临时文件；保存后清空历史缓存，重新扫描清单。
- **接口**：`GET /api/skill-manager/content?name=<技能名>` 返回 `{ ok, exists, editable, reason, archived, kind, path, root, content, hash, size, mtimeMs, maxBytes }`（`reason` 为 `''` / `readonly` / `archived` / `virtual` / `missing`）；保存通过既有动作路由 `POST /api/skill-manager/action` 的 `{ action: "skill.save", name, content, baseHash, force? }`，成功返回 `{ result: { name, path, size, mtimeMs, hash }, inventory }`。

### 保存并提交（Git）

编辑态动作区并列「保存」与「保存并提交」（主按钮），仅对可写技能（活动、可归档的文件系统技能）显示：

| 场景 | 行为 | 提示 |
|---|---|---|
| 有未保存修改且可提交 | 先 `skill.save`（版本校验 + 原子写），成功后立刻 `skill.commit` 同一文件 | `已保存并提交 <短哈希>` |
| 有未保存修改、保存后相对 HEAD 无差异 | 保存成功，不产生空提交 | `已保存 · 没有需要提交的更改` |
| 无未保存修改、文件相对 HEAD 有改动或未跟踪 | 直接 `skill.commit` | `已提交 <短哈希>` |
| 无未保存修改、相对 HEAD 无差异 | 不产生提交，HEAD 不变 | `没有需要提交的更改` |
| 保存时版本冲突（409 `CONFLICT`） | 不写盘、**不进入提交**，显示原有冲突横幅（重新载入 / 强制覆盖） | 冲突横幅 |
| 保存成功但不在 Git 仓库（409 `NOT_A_GIT_REPO`） | 文件保持已保存，弹窗保留在编辑态可重试 | `已保存，但提交失败：该文件不在 Git 仓库中` |
| 保存成功但未跟踪且被忽略（409 `GIT_IGNORED`） | 文件保持已保存 | `已保存，但提交失败：该文件被 .gitignore 忽略` |
| 其它提交失败（500 `GIT_FAILED` / 503 `GIT_UNAVAILABLE` / 409 `GIT_UNMERGED`） | 文件保持已保存，弹窗保留可重试 | `已保存，但提交失败：<原因>` / `提交失败：<原因>` |

- **接口**：`POST /api/skill-manager/action` 的 `{ action: "skill.commit", name }`。只带技能名，服务端经实时目录解析出指令文件路径，并沿用与保存相同的可写判定（活动、可归档、文件位于技能根内且非 `node_modules`）；归档、包内只读、虚拟技能分别返回 `409 READ_ONLY` / `403 READ_ONLY` / `409 NOT_EDITABLE`。
- **返回**：成功 `{ result: { committed: true, reason: "committed", hash, message, repoRoot, relativePath }, inventory }`；无改动 `{ result: { committed: false, reason: "clean", repoRoot, relativePath }, inventory }`；失败沿用 `{ ok:false, code, error }`：`404 NOT_FOUND`、`409 NOT_A_GIT_REPO`、`409 GIT_IGNORED`、`409 GIT_UNMERGED`、`503 GIT_UNAVAILABLE`、`500 GIT_FAILED`。客户端把 `NOT_A_GIT_REPO` / `GIT_IGNORED` / `GIT_UNAVAILABLE` 映射为固定文案，其他错误透传 git 摘要（首条非 `hint:` 行、去 `fatal:` 前缀、最多 300 字）。
- **只提交该文件**：`git -C <仓库> status --porcelain=v1 --untracked-files=all -- <相对路径>` 检测改动，`git add -- <相对路径>` / 已跟踪文件用 `git add -f -- <相对路径>`，再用 `git commit -m "docs: 更新 <相对路径>" -- <相对路径>`（未跟踪新文件为 `docs: 新增 <相对路径>`）执行**路径限定的 partial commit**；同仓库其它已暂存/未暂存的改动不会被带入，也不会被清掉。相对路径统一用正斜杠，相对于 git 仓库根目录。
- **已跟踪但位于被忽略目录**：先用 `git ls-files --error-unmatch -- <路径>` 以索引判定是否已跟踪；未跟踪的才做 `git check-ignore --quiet`（命中 → `GIT_IGNORED`，不写索引），已跟踪的跳过忽略检查并在 `add` 时加 `-f`（祖先目录被 `.gitignore` 忽略时普通 `add` 也会拒绝）。
- **不做的操作**：不 `git push`、不 `git init`、不改任何 Git 配置、不绕过 hooks；不代填 `user.name` / `user.email`，身份缺失就报 `GIT_FAILED`。hooks 正常执行，单次 git 调用超时 **60 秒**（`GIT_COMMIT_TIMEOUT_MS`）；超时、签名失败、索引锁冲突等以 `GIT_FAILED` 返回 git 摘要。仓库里没有 `.git` 时只提示「该文件不在 Git 仓库中」，不会自动初始化。
- **git 可执行文件与隔离**：按 `config.gitPath` → 环境变量 `DSH_GIT_PATH` → PATH 中的 `git` → 常见安装路径探测；用 `execFile` 直接传参数（不经过 shell），路径参数前加 `--`；环境设置 `GIT_TERMINAL_PROMPT=0`、`GIT_OPTIONAL_LOCKS=0`，并清除继承的 `GIT_DIR` / `GIT_WORK_TREE` / `GIT_INDEX_FILE` / `GIT_COMMON_DIR` / `GIT_OBJECT_DIRECTORY` / `GIT_ALTERNATE_OBJECT_DIRECTORIES` / `GIT_NAMESPACE` / `GIT_PREFIX`。
- **刷新**：保存或提交成功后通过父级回调刷新清单与弹窗条目；提交后历史/详情缓存清空，重新打开详情能看到新提交。

## 会话里的 `/` 菜单分组

DSH Web 的输入触发菜单（`ctx.inputTriggers`）按 source 分组显示。内置 `dsh-client-ui-skill` 注册了 `trigger:'/'`、`name:'skill'` 的 source，用 `skills/list` RPC 取当前会话可见的全部技能候选（每项 `{ name, description }`），整块只显示一个「技能」标题。本插件不改 DSH 源码，而是在客户端包装这个 source：

- **接入**：`package.json` 的 `dsh.client.inject` 增加 `@deepseek-ai/dsh-client-ui-input-trigger`，Client 本体 `inject` 增加 `inputTriggers`；`apply` 里调用 `installSlashGrouping(service, annotate)`。
- **包装方式**：对已注册的 `skill` source 直接替换其 `candidates`；若它在本插件之后才注册，则通过包装 `inputTriggers.registerSource` 在注册完成时接上（另有几次延迟重试兜底）。只改 `candidates` 的输出，原 source 的 `order`、`onPick`（选择后仍插入 `/name `）、`warm`、`lexicon`、`openReference`、`matchEnter` 等全部保持原样；其他 source（命令、`@` 文件/会话引用）不动；插件重载/卸载时把原 `candidates` 还原。
- **分组规则**：每次 `candidates` 先调用原函数（内置的名称模糊搜索与排序不变），随后用插件 store 里的 `categories` 顺序对命中项做**稳定**排序（同类别内保持原顺序），并给每项附加 `section: 类别名`。`section` 是 `InputTriggerCandidate` 的官方可选字段：菜单据此渲染小节标题并自动隐藏原来的「技能」组标题。技能未归属、类别 id 失效或不在 inventory 中的，统一落到最后的「未分类」小节。筛选后只保留命中项，因此空类别自动消失；类别顺序与「管理类别」弹窗中的显示顺序一致。
- **数据来源与刷新**：包装函数读取插件 store 的同一份 inventory（即 `GET /api/skill-manager/inventory` 返回的 `categories` 与每个技能的 `categoryId`）。面板还没打开过时，首次呼出 `/` 会等待一次 inventory 加载（失败则退回官方平铺列表，不抛错）；之后直接使用内存缓存，距上次更新超过 4 秒时在后台刷新（不阻塞本次候选）。在「管理类别」或详情弹窗里改名、删除、移动后 store 立即更新，下一次呼出或继续输入即按新分组显示。
- **复制指令**：技能行右侧的「复制指令」写入剪贴板的文本固定为 ` /<技能名> `——开头和结尾各一个空格，中间是 `/技能名`（如 ` /abaqus-compute `）；优先用 `navigator.clipboard.writeText`，不可用时退回隐藏 textarea + `execCommand('copy')`。按钮悬停 `title` 也保留同样的前后空格。
- **兼容边界**：依赖内置 source 的 `trigger:'/'`、`name:'skill'` 与候选 `section` 字段（DSH 0.3.x）。如果未来 DSH 改了 source 名称或不再支持 `section`，包装器找不到目标或菜单忽略该字段时会退回官方行为，不影响 `/` 的基本选择与发送。

## 创建与修改记录 / git 状态怎么取

- 详情弹窗打开时才请求 `GET /api/skill-manager/history?name=<技能名>`；列表与统计不受影响。
- 文件时间线：技能目录 birthtime + 最近修改时间；bundle 技能限制深度 4、最多 600 个文件，返回 mtime 最新的 8 个。
- git：优先用 PATH 里的 `git`，找不到再试 Git for Windows 的默认安装路径，
  `GIT_OPTIONAL_LOCKS=0`、`GIT_TERMINAL_PROMPT=0`、`core.fsmonitor=false`；
  `rev-parse --show-toplevel` 找仓库（缓存 60s）→ 分支/游离 HEAD → `status --porcelain=v1 -z -- <路径>`（技能级）+ 仓库级
  → `log -n 6 --format` 该路径的提交；仓库级状态缓存 15s，详情结果缓存 20s。
- 归档技能的 git 历史按**归档前路径**查，因此删除与提交仍可追溯。
- 每个技能的「最近记录」保留**近 3 个月**的加载（单文件最多 40 条、清单里最多 24 条），详情里不再画 14 天图表。
- **失败只标在加载记录里**：列表行、分组头、排行都不挂「失败」徽章；「使用情况」保留失败计数，单条记录保留失败标记。

## 详情弹窗的排版约定

- 字号比列表页大一档：正文 14px、标签 13.5–14px、统计数值 22px；标签用次级色而不是三级灰。
- 「创建与修改」用两列键值网格（`dt` 100px + `dd`），时间/文件/Git/提交/最近变动各占一行，提交与文件在其中对齐排列。
- 最近记录里调用方（模型/用户）弱化为灰色小字，会话标题与时间为主信息。
- 弹窗宽度 780px；内容过长时中间滚动，按钮固定在底部。

## 统计页布局

- 顶部 4×2 指标格；「加载排行」和「最近加载」左右两列并排（约 4:6，窄屏自动堆叠）。
- 排行只显示 名次 / 技能名 / 次数；最近加载里会话标题用次级色，和技能名区分开。
- 失败不挂在排行上：底部单开「失败记录（共 N 次）」列表，逐条列出技能、会话与时间（保留最近 30 条）；失败详情超窗口时给出说明。
- 失败徽章只出现在统计页（排行、单条加载记录）里，技能列表行不挂。
- 「按工作区」整行展示，字号与排行一致（13.5px）。

## 删除 / 归档按钮顺序

技能详情弹窗右下角固定为「先动作、后关闭」：`全文 | 归档 | 关闭`、`全文 | 关闭`（只读）、`全文 | 恢复 | 彻底删除 | 关闭`（已归档）。
关闭始终在最右（autofocus），避免把习惯性的关闭位置点成归档/删除。归档与删除确认弹窗仍是 `取消 | 确认`；全文弹窗中编辑态的按钮是 `放弃修改 | 保存 | 关闭`。

## 状态文件

`%LOCALAPPDATA%\dsh-skill-manager\state.json`（Windows），记录归档清单、技能根目录列表、**可编辑的分类（categories / assignments）**与**按文件的统计缓存**。
原子写入（临时文件 + rename）。文件丢失也不致命：`_archived` 目录会被重新扫描补登，统计缓存会重新构建；类别丢失时会在下次读取时重新种子化并据规则归类一次。

## 归档目录长这样

```
$DSH_HOME/skills/
├─ abaqus-compute\SKILL.md          ← 正常技能
├─ _archived\
│  └─ old-skill\SKILL.md            ← 已归档：不再被发现，可恢复/删除
└─ ...
```

## 配置（loader 行 config）

| 字段 | 默认 | 说明 |
|---|---|---|
| `catalogCacheTtlMs` | 1500 | 清单缓存时间，避免面板轮询重复扫描技能目录 |
| `maxAgents` | 8 | 最多按多少个会话目录读取技能目录 |
| `snapshotTimeoutMs` | 6000 | 单次技能目录快照超时 |
| `statsMaxAgeMs` | 15000 | 统计检查间隔：重新列出日志、只重扫变化的文件 |
| `statsScanBudgetMs` | 20000 | 单轮统计扫描的时间预算，超时下次继续 |
| `gitTimeoutMs` | 6000 | 单条 git 命令超时（详情里的创建/修改记录） |
| `historyCacheTtlMs` | 20000 | 单个技能的创建/修改记录缓存时间 |
| `gitPath` | `''` | 「保存并提交」使用的 git 可执行文件；留空则依次用 `DSH_GIT_PATH`、PATH 中的 `git` 与常见安装位置 |
| `rev` | — | 改大一个数即可让 loader 热重载本行（Host 重新 import、Client 重取 bundle） |

## 停用 / 卸载

- 停用：插件页关掉 `skill-manager`，或在 profile 的 `cordis.patch.yml` 里加 `- id: skill-manager` + `disabled: true`。
- 卸载后 `_archived` 目录与归档文件仍在原处，可手工移回；状态文件可手工删除。

## 改代码后如何让它生效

本插件以 `link:` 方式装进 profile（本地目录），所以**改文件不会自动生效**：

- **Host（`index.js`）**：改 profile 的 `cordis.patch.yml` 里这段的 `rev`，加一即可让 loader 重新 import 该行：

  ```yaml
  - id: skill-manager
    config:
      rev: 4
      catalogCacheTtlMs: 1500
      maxAgents: 8
  ```

  注意 patch 行会**整段替换** bundle 层同一行的 `config`，所以这些字段要写全。
- **Client（`client.js`）**：刷新浏览器页面，才会重新取 bundle。

## 已知边界

- 只能归档**文件系统来源**的技能；`node_modules` 内的内置/插件技能是「只读」。
- 全文预览/编辑只针对技能的指令文件（`SKILL.md` 或扁平 `.md`），不提供技能目录里其他脚本、参考文件的编辑；不重写 frontmatter，修改元数据（如 `description`）需自行保持 YAML 格式正确。
- `/` 菜单分组是纯客户端包装：只作用于 Web 会话输入框的技能候选，不改变宿主 `skills/list` 的返回顺序，也不影响 TUI/ACP 等其它入口；DSH 改动内置 source 约定时会自动退回官方平铺列表。
- 指令文件超过 512 KB 时不能预览或编辑；预览为轻量渲染，不执行 Markdown 内嵌 HTML，也不渲染 LaTeX 数学公式。
- 「保存并提交」只对当前活动的可写技能生效；提交信息固定为 `docs: 更新 <仓库内相对路径>` / `docs: 新增 <仓库内相对路径>`，不提供自定义提交信息输入；目标路径同时被多个 Git 仓库覆盖（嵌套仓库/子模块）时以 `git rev-parse --show-toplevel` 向上找到的第一个仓库为准；钩子运行时间计入 60 秒超时。
- 归档、恢复、彻底删除的自动提交仅在技能根位于 Git 仓库内且目标路径未被 `.gitignore` 忽略时执行；提交信息固定为 `chore: 归档技能 <技能名>` / `chore: 恢复技能 <技能名>` / `chore: 彻底删除技能 <技能名>`（README 更新时带 `（同步 README 清单）` 后缀），不提供自定义提交信息。README 同步只识别 `## 技能一览` 结构中的启用表行与停用名单，不自动维护「可执行脚本」「已装外部插件」等其它小节，也不会为缺失的技能行自动补写到启用表。
- 统计以会话日志为准；日志出现前的技能使用无法回溯（本来就没有记录）。
- 首次统计需要几秒（后台进行，不阻塞对话）；期间列表里的加载次数先显示旧的/空的。
- 统计会包含子智能体会话与已归档会话里的加载。
- 深色模式未实测（配色全部走 `--dsw-alias-*` 令牌，未硬编码主题色）。

## 开发自检

```powershell
node --check index.js
node --check client.js
node --test tests/host.test.mjs      # 分类、目录布局、归档→恢复→删除、README 清单同步、归档/恢复/删除自动提交、多帧 zstd 统计、增量追加、全文读取与版本校验保存、skill.commit 提交矩阵
node --test tests/client.test.mjs    # 真实 client bundle 的 React 服务端渲染冒烟测试（含全文弹窗、预览/编辑/保存并提交按钮、Markdown 预览渲染、归档结果通知）
```

`tests/client.test.mjs` 从 `..\dsh-native-memory-ui\tests\runtime` 借 React 18；没有它时该测试自动跳过。

## 许可

MIT，见 [LICENSE](LICENSE)。
