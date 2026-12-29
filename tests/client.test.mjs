/**
 * Client-half render smoke tests for dsh-skill-manager.
 *
 * Run: node --test tests/client.test.mjs
 *
 * Loads the real client bundle through a stub module loader (the same entry
 * point the DSH Web client uses) and renders its components with React's
 * server renderer, so a broken hook or element tree fails here instead of in
 * the browser. React is borrowed from the native-memory-ui test runtime.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { join, dirname } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))

function loadRuntime() {
  const candidates = [
    join(here, '..', '..', 'dsh-native-memory-ui', 'tests', 'runtime', 'index.js'),
    join(here, 'runtime', 'index.js'),
  ]
  for (const anchor of candidates) {
    try {
      const runtimeRequire = createRequire(anchor)
      return {
        React: runtimeRequire('react'),
        renderToStaticMarkup: runtimeRequire('react-dom/server').renderToStaticMarkup,
        require: runtimeRequire,
      }
    } catch {
      // Try the next anchor.
    }
  }
  return undefined
}

const runtime = loadRuntime()
const skip = runtime === undefined ? 'a local React test runtime is unavailable' : false

let captured
globalThis.window = {
  __ModuleLoader__: {
    load(module) {
      captured = module
    },
  },
}
// The bundle reads document.documentElement.lang to pick its dictionary.
globalThis.document = {
  documentElement: { lang: 'zh-CN' },
  visibilityState: 'visible',
  addEventListener() {},
  removeEventListener() {},
}

const source = await readFile(join(here, '..', 'client.js'), 'utf8')
// eslint-disable-next-line no-new-func
new Function('window', 'document', source)(globalThis.window, globalThis.document)
assert.equal(captured?.id, '@JSH-BITSAE/dsh-skill-manager')

const client = captured.factory(runtime.require)
const {
  SkillManagerPage,
  SkillDetailDialog,
  ConfirmDeleteDialog,
  CategoryManagerDialog,
  SkillContentDialog,
  SkillContentActions,
  commitErrorText,
  actionNotice,
  renderSkillMarkdown,
  slashCommandFor,
  groupSkillCandidates,
  installSlashGrouping,
  SkillRow,
  CategoryGroup,
  StatsPanel,
  HistoryView,
  SkillHistorySection,
  store,
  CSS,
  dictionaries,
} = client.__test

/** A translator that resolves through the real Chinese dictionary. */
function translator(pack = dictionaries.zh) {
  return (key, params) => {
    const text = pack[key] ?? key
    if (params === undefined || params === null) return text
    return String(text).replace(/\{(\w+)\}/g, (match, name) => (
      params[name] === undefined || params[name] === null ? match : String(params[name])
    ))
  }
}
const t = translator()

function usage(overrides) {
  return {
    total: 3,
    attempts: 4,
    model: 3,
    user: 1,
    failed: 1,
    sessions: 2,
    firstAt: Date.now() - 259200000,
    lastAt: Date.now() - 600000,
    days: {},
    workspaces: [{ cwd: 'D:\\proj', count: 3 }],
    recent: [
      { name: 'abaqus-compute', time: Date.now() - 600000, source: 'model', failed: false, sessionId: 's1', title: '仿真会话', cwd: 'D:\\proj' },
      { name: 'abaqus-compute', time: Date.now() - 7200000, source: 'user', failed: true, sessionId: 's2', title: '旧会话', cwd: 'D:\\proj' },
    ],
    ...overrides,
  }
}

function inventory(overrides) {
  const now = Date.now()
  return {
    ok: true,
    generatedAt: now,
    stateFile: 'C:/Users/alice/AppData/Local/dsh-skill-manager/state.json',
    catalog: { complete: true, scope: 'agents', scopes: ['D:\\work\\project'], warnings: [] },
    skills: [
      {
        name: 'abaqus-compute',
        description: '调用本机 Abaqus 做有限元分析',
        whenToUse: '需要有限元仿真时',
        source: 'user-dsh',
        provider: 'filesystem',
        path: 'C:\\dsh\\data\\skills\\abaqus-compute\\SKILL.md',
        kind: 'bundle',
        root: 'C:\\dsh\\data\\skills',
        directory: 'C:\\dsh\\data\\skills\\abaqus-compute',
        archiveRoot: 'C:\\dsh\\data\\skills\\_archived',
        archivable: true,
        invocation: { model: true, user: true },
        category: 'compute',
        categoryId: 'compute',
        declaredCategory: '',
        mtimeMs: now - 3600000,
        birthtimeMs: now - 86400000,
        size: 4096,
        sourceInfo: {
          kind: 'user',
          root: 'C:\\dsh\\data\\skills',
          hint: 'data/skills',
          packageName: '',
          linkedFrom: [],
        },
        usage: usage(),
      },
      {
        name: 'dsh-doc',
        description: 'DeepSeek Harness documentation',
        whenToUse: '',
        source: 'custom',
        provider: 'filesystem',
        path: 'C:\\dsh\\npm-cache\\_npx\\x\\node_modules\\@deepseek-ai\\dsh-agent-preset\\skills\\dsh-doc\\SKILL.md',
        kind: 'bundle',
        root: 'C:\\dsh\\npm-cache\\_npx\\x\\node_modules\\@deepseek-ai\\dsh-agent-preset\\skills',
        directory: 'C:\\dsh\\npm-cache\\_npx\\x\\node_modules\\@deepseek-ai\\dsh-agent-preset\\skills\\dsh-doc',
        archiveRoot: '',
        archivable: false,
        invocation: { model: true, user: true },
        category: 'system',
        categoryId: 'system',
        declaredCategory: '',
        mtimeMs: now - 86400000,
        birthtimeMs: now - 86400000,
        size: 2048,
        sourceInfo: {
          kind: 'package',
          root: 'C:\\dsh\\npm-cache\\_npx\\x\\node_modules\\@deepseek-ai\\dsh-agent-preset\\skills',
          hint: 'dsh-agent-preset',
          packageName: '@deepseek-ai/dsh-agent-preset',
          linkedFrom: [],
        },
        usage: usage({ total: 0, attempts: 0, model: 0, user: 0, failed: 0, sessions: 0, lastAt: 0, firstAt: 0, recent: [], workspaces: [] }),
      },
      {
        name: 'file-organization',
        description: '整理电脑文件',
        whenToUse: '',
        source: 'user-dsh',
        provider: 'filesystem',
        path: 'C:\\dsh\\data\\skills\\file-organization\\SKILL.md',
        kind: 'bundle',
        root: 'C:\\dsh\\data\\skills',
        directory: 'C:\\dsh\\data\\skills\\file-organization',
        archiveRoot: 'C:\\dsh\\data\\skills\\_archived',
        archivable: true,
        invocation: { model: false, user: true },
        category: 'files',
        categoryId: 'files',
        declaredCategory: '',
        mtimeMs: now - 7200000,
        birthtimeMs: 0,
        size: 1024,
        sourceInfo: {
          kind: 'user',
          root: 'C:\\dsh\\data\\skills',
          hint: 'data/skills',
          packageName: '',
          linkedFrom: [],
        },
        usage: usage({ total: 0, attempts: 0, model: 0, user: 0, failed: 0, sessions: 0, lastAt: 0, firstAt: 0, recent: [], workspaces: [] }),
      },
    ],
    archived: [
      {
        id: 'arch-1',
        name: 'old-skill',
        description: '一个已归档的旧技能',
        whenToUse: '',
        source: 'user-dsh',
        provider: 'filesystem',
        kind: 'bundle',
        root: 'C:\\dsh\\data\\skills',
        path: 'C:\\dsh\\data\\skills\\old-skill\\SKILL.md',
        archivePath: 'C:\\dsh\\data\\skills\\_archived\\old-skill',
        restoreTo: 'C:\\dsh\\data\\skills\\old-skill',
        linkedFrom: [],
        archivedAt: now - 172800000,
        mtimeMs: now - 172800000,
        size: 512,
        category: 'other',
        categoryId: '',
        sourceInfo: {
          kind: 'user',
          root: 'C:\\dsh\\data\\skills',
          hint: 'data/skills',
          packageName: '',
          linkedFrom: [],
        },
        usage: usage({ total: 7, attempts: 7, model: 7, user: 0, failed: 0, sessions: 3 }),
      },
    ],
    roots: [{ path: 'C:\\dsh\\data\\skills', source: 'user-dsh' }],
    categories: [
      { id: 'compute', name: '计算与仿真', source: 'manual' },
      { id: 'system', name: '系统与插件', source: 'seed' },
      { id: 'files', name: '文件与整理', source: 'seed' },
    ],
    ai: { available: true, provider: 'fake', model: 'm1' },
    stats: {
      status: 'ready',
      progress: null,
      scan: {
        root: 'C:\\dsh\\data\\sessions',
        files: 140,
        scannedAt: now - 60000,
        elapsedMs: 5700,
        error: null,
        warnings: [],
      },
      totals: {
        loads: 165,
        attempts: 169,
        model: 163,
        user: 6,
        failed: 4,
        skillsUsed: 15,
        skillsTried: 39,
        sessionsWithLoads: 78,
        sessionsTotal: 140,
        firstAt: now - 2592000000,
        lastAt: now - 600000,
        bytes: 544042454,
      },
      byDay: { '2026-12-05': 2 },
      top: [
        { name: 'dsh-extensions', total: 24, attempts: 24, model: 21, user: 3, failed: 0, lastAt: now - 3600000 },
        { name: 'abaqus-compute', total: 3, attempts: 4, model: 3, user: 1, failed: 1, lastAt: now - 600000 },
      ],
      recent: [
        { name: 'abaqus-compute', time: now - 600000, source: 'model', failed: false, sessionId: 's1', title: '仿真会话', cwd: 'D:\\proj' },
        { name: 'dsh-extensions', time: now - 3600000, source: 'user', failed: false, sessionId: 's2', title: '插件会话', cwd: 'D:\\proj' },
      ],
      failures: [
        { name: 'computation-verification', time: now - 120000, source: 'model', failed: true, sessionId: 's3', title: 'DSH 本机技能重叠与保留价值排查', cwd: 'D:\\proj' },
      ],
      workspaces: [{ cwd: 'D:\\proj', count: 3 }],
    },
  }
}

function render(element) {
  return runtime.renderToStaticMarkup(element)
}

test('the client bundle registers a module factory', () => {
  assert.equal(captured.id, '@JSH-BITSAE/dsh-skill-manager')
  assert.equal(typeof client.apply, 'function')
  assert.deepEqual(client.inject, ['slots', 'locale', 'layout', 'inputTriggers'])
})

test('skill names are rendered at the enlarged size and no subtitle is present', { skip }, () => {
  assert.match(CSS, /\.skm-name\{font-size:16px/)
  // Category headers are a quiet section label, not a second skill title.
  assert.match(CSS, /\.skm-group-name\{font-size:13px;font-weight:600;color:var\(--dsw-alias-label-secondary/)
  // Ranking gives the recent-loads column the wider share (4:6) and keeps a
  // generous gap between the columns; counts sit next to the skill names.
  assert.match(CSS, /\.skm-stats-columns\{display:grid;grid-template-columns:minmax\(0,4fr\) minmax\(0,6fr\);gap:18px 44px/)
  // Counts form one aligned column, shifted 40px left of the column edge.
  assert.match(CSS, /\.skm-rank-main\{flex:1/)
  assert.match(CSS, /\.skm-rank-count\{[^}]*margin-right:40px/)
  // Ranking rows drop the model/user split and last-load time entirely.
  assert.doesNotMatch(CSS, /\.skm-rank-meta\{/)
  assert.doesNotMatch(CSS, /\.skm-rank-time\{/)
  // Session titles are secondary on the stats list but emphasized in the dialog.
  assert.match(CSS, /\.skm-recent-session\{[^}]*color:var\(--dsw-alias-label-secondary/)
  assert.match(CSS, /\.skm-modal \.skm-recent-session\{[^}]*color:var\(--dsw-alias-label-primary/)
  store.applyInventory(inventory())
  const markup = render(runtime.React.createElement(SkillManagerPage, {}))
  assert.match(markup, /技能管理/)
  assert.doesNotMatch(markup, /本机技能清单/)
  assert.doesNotMatch(markup, /归档与加载统计/)
})

test('the page renders groups, rows and filters without summary or row meta', { skip }, () => {
  store.applyInventory(inventory())
  const markup = render(runtime.React.createElement(SkillManagerPage, {}))
  assert.match(markup, /全部技能/)
  assert.match(markup, /已归档/)
  assert.match(markup, /统计/)
  assert.match(markup, /计算与仿真/)
  assert.match(markup, /abaqus-compute/)
  assert.match(markup, /文件与整理/)
  assert.match(markup, /只读/)
  assert.match(markup, /仅用户可调用/)
  // Source chips carry the real root/package, not just a coarse class.
  assert.match(markup, /用户技能 · data\/skills/)
  assert.match(markup, /预设软件包 · dsh-agent-preset/)
  assert.match(markup, /data-skm-row/)
  assert.doesNotMatch(markup, /old-skill/)
  // The highlighted list-page bits are gone: no summary line, no group hint,
  // no per-row load badge, no row meta (mtime + path).
  assert.doesNotMatch(markup, /43 个技能 · 成功加载/)
  assert.doesNotMatch(markup, /可归档/)
  assert.doesNotMatch(markup, /加载 3 次/)
  assert.doesNotMatch(markup, /未加载过/)
  assert.doesNotMatch(markup, /skm-row-meta/)
  assert.doesNotMatch(markup, /skm-row-path/)
  assert.doesNotMatch(markup, /skm-usage"/)
})

test('the archived tab lists archived skills with restore and delete', { skip }, () => {
  store.applyInventory(inventory())
  const markup = render(runtime.React.createElement(SkillManagerPage, { skmInitialView: 'archived' }))
  assert.match(markup, /old-skill/)
  assert.match(markup, /一个已归档的旧技能/)
  assert.match(markup, /恢复/)
  assert.match(markup, /彻底删除/)
  assert.doesNotMatch(markup, /abaqus-compute/)
})

test('the statistics tab renders totals, ranking and recent loads without the trend block', { skip }, () => {
  store.applyInventory(inventory())
  const markup = render(runtime.React.createElement(SkillManagerPage, { skmInitialView: 'stats' }))
  assert.match(markup, /成功加载/)
  assert.match(markup, /165/)
  assert.match(markup, /169/)
  assert.match(markup, /78\/140/)
  assert.match(markup, /dsh-extensions/)
  assert.match(markup, /加载排行/)
  assert.match(markup, /最近加载/)
  assert.match(markup, /仿真会话/)
  assert.doesNotMatch(markup, /data-skm-row/)
  // The source/parse meta line and the 14-day chart are both gone.
  assert.doesNotMatch(markup, /近 14 天/)
  assert.doesNotMatch(markup, /140 个会话日志/)
  assert.doesNotMatch(markup, /skm-stats-meta/)
  assert.doesNotMatch(markup, /skm-trend/)
  // Ranking and recent loads share one two-column row; ranking has no badges.
  assert.match(markup, /skm-stats-columns/)
  assert.match(markup, /skm-rank-row/)
  assert.doesNotMatch(markup, /skm-badge-warn/)
  // Ranking rows show only rank, name and count now.
  assert.doesNotMatch(markup, /模型 21 · 用户 3/)
  // Failures get their own list at the bottom of the panel.
  assert.match(markup, /失败记录（共 4 次）/)
  assert.match(markup, /DSH 本机技能重叠与保留价值排查/)
  assert.match(markup, /skm-fail-row/)
  // The list keeps recent failures; older ones are reported as a remainder.
  assert.match(markup, /另有 3 次较早的失败未保留会话详情/)
})

test('the statistics tab shows a progress bar while building', { skip }, () => {
  const data = inventory()
  data.stats = { ...data.stats, status: 'building', progress: { done: 12, total: 140, startedAt: Date.now() } }
  store.applyInventory(data)
  const markup = render(runtime.React.createElement(StatsPanel, {
    stats: data.stats,
    t,
    onRefresh: () => {},
    refreshing: false,
  }))
  assert.match(markup, /已处理 12\/140/)
  assert.match(markup, /skm-progress/)
})

test('an empty inventory shows the empty state', { skip }, () => {
  const data = inventory()
  data.skills = []
  data.archived = []
  data.stats = { ...data.stats, totals: { ...data.stats.totals, sessionsTotal: 0, loads: 0, attempts: 0 } }
  store.applyInventory(data)
  const markup = render(runtime.React.createElement(SkillManagerPage, {}))
  assert.match(markup, /没有发现技能/)
})

test('a null inventory renders the loading state', { skip }, () => {
  store.applyInventory(null)
  const markup = render(runtime.React.createElement(SkillManagerPage, {}))
  assert.match(markup, /正在读取技能目录/)
})

test('detail dialog shows usage breakdown and metadata', { skip }, () => {
  const data = inventory()
  const markup = render(runtime.React.createElement(SkillDetailDialog, {
    item: data.skills[0],
    archived: false,
    t,
    busy: false,
    categories: data.categories,
    onClose: () => {},
    onArchive: () => {},
    onRestore: () => {},
    onDelete: () => {},
  }))
  assert.match(markup, /技能详情/)
  assert.match(markup, /使用情况/)
  assert.match(markup, /成功加载/)
  assert.match(markup, /尝试/)
  assert.match(markup, /失败/)
  assert.match(markup, /仿真会话/)
  assert.match(markup, /D:\\proj/)
  assert.match(markup, /C:\\dsh\\data\\skills\\abaqus-compute\\SKILL\.md/)
  assert.match(markup, /归档/)
  // The dialog spells out the precise source root.
  assert.match(markup, /来源根目录/)
  assert.match(markup, /用户技能 · data\/skills/)
  // Times belong to the history block only; the metadata grid must not repeat them.
  assert.doesNotMatch(markup, /创建时间/)
  assert.doesNotMatch(markup, /最近修改/)
  // The per-skill 14-day chart is gone; the recent list covers three months.
  assert.doesNotMatch(markup, /近 14 天/)
  assert.doesNotMatch(markup, /skm-trend/)
  assert.match(markup, /最近记录（近 3 个月）/)
  // The caller label is deliberately dim, the session title carries the row.
  assert.match(markup, /skm-recent-caller/)
  assert.match(markup, /skm-recent-session/)
})

test('delete confirmation requires the exact name', { skip }, () => {
  const data = inventory()
  const markup = render(runtime.React.createElement(ConfirmDeleteDialog, {
    item: data.archived[0],
    t,
    busy: false,
    error: null,
    onClose: () => {},
    onConfirm: () => {},
  }))
  assert.match(markup, /old-skill/)
  assert.match(markup, /输入技能名 old-skill 以确认/)
  assert.match(markup, /<button[^>]*disabled=""[^>]*>彻底删除<\/button>/)
})

test('category group renders a collapsed body when collapsed', { skip }, () => {
  const data = inventory()
  const markup = render(runtime.React.createElement(CategoryGroup, {
    groupKey: 'compute',
    name: '计算与仿真',
    items: [data.skills[0]],
    collapsed: true,
    onToggle: () => {},
    t,
    busy: false,
    onView: () => {},
    onArchive: () => {},
  }))
  assert.match(markup, /计算与仿真/)
  assert.doesNotMatch(markup, /abaqus-compute/)
  const open = render(runtime.React.createElement(CategoryGroup, {
    groupKey: 'compute',
    name: '计算与仿真',
    items: [data.skills[0]],
    collapsed: false,
    onToggle: () => {},
    t,
    busy: false,
    onView: () => {},
    onArchive: () => {},
  }))
  assert.match(open, /abaqus-compute/)
})

test('a single skill row renders only name, source and actions', { skip }, () => {
  const data = inventory()
  const markup = render(runtime.React.createElement(SkillRow, {
    skill: data.skills[0],
    t,
    busy: false,
    archived: false,
    onView: () => {},
    onArchive: () => {},
    onRestore: () => {},
    onDelete: () => {},
  }))
  assert.match(markup, /skm-name/)
  assert.match(markup, /用户技能 · data\/skills/)
  assert.match(markup, /归档/)
  // Load counts, mtime/path meta and failure badges are all off the row.
  assert.doesNotMatch(markup, /加载 3 次/)
  assert.doesNotMatch(markup, /尝试 4 次/)
  assert.doesNotMatch(markup, /skm-row-meta/)
  assert.doesNotMatch(markup, /skm-row-path/)
  assert.doesNotMatch(markup, /skm-usage"/)
  assert.doesNotMatch(markup, /skm-badge-warn/)
})

/* ------------------------------------------------------------------------- */
/* creation / modification history + dialog button order                      */
/* ------------------------------------------------------------------------- */

function historyData(overrides) {
  const now = Date.now()
  return {
    ok: true,
    name: 'abaqus-compute',
    archived: false,
    kind: 'bundle',
    root: 'C:\\dsh\\data\\skills',
    path: 'C:\\dsh\\data\\skills\\abaqus-compute\\SKILL.md',
    gitReason: null,
    fs: {
      kind: 'bundle',
      directory: 'C:\\dsh\\data\\skills\\abaqus-compute',
      file: 'C:\\dsh\\data\\skills\\abaqus-compute\\SKILL.md',
      createdAt: now - 86400000 * 8,
      modifiedAt: now - 3600000,
      fileCount: 2,
      totalSize: 12000,
      truncated: false,
      files: [
        { path: 'abaqus-compute/SKILL.md', name: 'SKILL.md', size: 10861, mtimeMs: now - 3600000, birthtimeMs: now - 86400000 * 8 },
        { path: 'abaqus-compute/references/a.md', name: 'a.md', size: 1200, mtimeMs: now - 7200000, birthtimeMs: now - 86400000 },
      ],
    },
    git: {
      repo: 'C:/dsh/data/skills',
      relPath: 'abaqus-compute',
      branch: 'main',
      detached: false,
      dirty: { total: 1, staged: 0, unstaged: 1, untracked: 0, files: [{ status: ' M', path: 'abaqus-compute/SKILL.md' }] },
      repository: { total: 21, staged: 0, unstaged: 19, untracked: 2, files: [] },
      commits: [{
        hash: '6837f46abcdef',
        short: '6837f46',
        time: now - 86400000 * 7,
        author: 'alice',
        subject: 'feat: 新增 abaqus-compute 技能',
      }],
      head: { hash: '1b0f30a', short: '1b0f30a', time: now - 3600000, author: 'alice', subject: 'docs: 更新插件技能' },
      warnings: [],
    },
    ...overrides,
  }
}

test('history view renders times, git state and commits', { skip }, () => {
  const markup = render(runtime.React.createElement(HistoryView, {
    state: { status: 'ready', data: historyData(), error: null },
    t,
  }))
  assert.match(markup, /创建时间/)
  assert.match(markup, /最近修改/)
  assert.match(markup, /2 个文件/)
  assert.match(markup, /分支 main/)
  assert.match(markup, /技能目录未提交 1 项/)
  assert.match(markup, /仓库未提交 21 项/)
  assert.match(markup, /修改记录/)
  assert.match(markup, /feat: 新增 abaqus-compute 技能/)
  assert.match(markup, /6837f46/)
  assert.match(markup, /最近变动/)
  assert.match(markup, /SKILL\.md/)
  assert.match(markup, /references\/a\.md/)
  assert.match(markup, /skm-history-grid/)
})

test('history view explains non-repository and bundled skills', { skip }, () => {
  const plain = historyData({ git: null, gitReason: 'not-a-repo' })
  const plainMarkup = render(runtime.React.createElement(HistoryView, {
    state: { status: 'ready', data: plain, error: null },
    t,
  }))
  assert.match(plainMarkup, /不在 git 仓库里/)
  assert.doesNotMatch(plainMarkup, /分支 main/)

  const bundled = historyData({ git: null, gitReason: 'package' })
  const bundledMarkup = render(runtime.React.createElement(HistoryView, {
    state: { status: 'ready', data: bundled, error: null },
    t,
  }))
  assert.match(bundledMarkup, /来自软件包，跳过 git 检查/)

  const virtual = historyData({ fs: null, git: null, gitReason: 'no-files', kind: 'virtual' })
  const virtualMarkup = render(runtime.React.createElement(HistoryView, {
    state: { status: 'ready', data: virtual, error: null },
    t,
  }))
  assert.match(virtualMarkup, /内置技能（没有指令文件）/)
})

test('history view shows loading and errors', { skip }, () => {
  const loading = render(runtime.React.createElement(HistoryView, {
    state: { status: 'loading', data: null, error: null },
    t,
  }))
  assert.match(loading, /正在读取创建 \/ 修改记录/)
  const failed = render(runtime.React.createElement(HistoryView, {
    state: { status: 'error', data: null, error: 'permission denied' },
    t,
  }))
  assert.match(failed, /读取失败/)
  assert.match(failed, /permission denied/)
})

test('the detail dialog renders the history section while loading', { skip }, () => {
  const data = inventory()
  const markup = render(runtime.React.createElement(SkillDetailDialog, {
    item: data.skills[0],
    archived: false,
    t,
    busy: false,
    categories: data.categories,
    onClose: () => {},
    onArchive: () => {},
    onRestore: () => {},
    onDelete: () => {},
  }))
  assert.match(markup, /创建与修改/)
  assert.match(markup, /正在读取创建 \/ 修改记录/)
})

test('detail dialog keeps close last, after archive', { skip }, () => {
  const data = inventory()
  const markup = render(runtime.React.createElement(SkillDetailDialog, {
    item: data.skills[0],
    archived: false,
    t,
    busy: false,
    categories: data.categories,
    onClose: () => {},
    onArchive: () => {},
    onRestore: () => {},
    onDelete: () => {},
  }))
  const archive = markup.indexOf('>归档<')
  const close = markup.indexOf('>关闭<')
  assert.ok(archive >= 0, 'archive button should exist')
  assert.ok(close >= 0, 'close button should exist')
  assert.ok(archive < close, 'close must be the rightmost action')
})

test('archived detail dialog keeps close last, after restore and delete', { skip }, () => {
  const data = inventory()
  const markup = render(runtime.React.createElement(SkillDetailDialog, {
    item: data.archived[0],
    archived: true,
    t,
    busy: false,
    categories: data.categories,
    onClose: () => {},
    onArchive: () => {},
    onRestore: () => {},
    onDelete: () => {},
  }))
  const restore = markup.indexOf('>恢复<')
  const remove = markup.indexOf('>彻底删除<')
  const close = markup.indexOf('>关闭<')
  assert.ok(restore >= 0 && remove >= 0 && close >= 0)
  assert.ok(restore < remove, 'restore before delete')
  assert.ok(remove < close, 'close must be the rightmost action')
})

test('SkillHistorySection starts in the loading state', { skip }, () => {
  const markup = render(runtime.React.createElement(SkillHistorySection, {
    name: 'abaqus-compute',
    archived: false,
    t,
  }))
  assert.match(markup, /创建与修改/)
  assert.match(markup, /正在读取创建 \/ 修改记录/)
})

/* ------------------------------------------------------------------------- */
/* editable categories + smart classification                                */
/* ------------------------------------------------------------------------- */

test('page renders category management and smart classify actions', { skip }, () => {
  store.applyInventory(inventory())
  const markup = render(runtime.React.createElement(SkillManagerPage, {}))
  assert.match(markup, />管理类别</)
  assert.match(markup, />智能分类</)
  const classifyButton = markup.match(/<button[^>]*title="智能分类 · m1"[^>]*>/)
  assert.ok(classifyButton !== null, 'classify button shows the default model in its tooltip')
  assert.doesNotMatch(classifyButton[0], /disabled/)
  // Filter chips come from data.categories, not a fixed list.
  assert.match(markup, /data-skm-filter="compute"[^>]*>计算与仿真</)
  assert.match(markup, /data-skm-filter="system"/)
  assert.match(markup, /data-skm-filter="files"/)
})

test('unassigned skills fall into an Uncategorized group and renamed categories show up', { skip }, () => {
  const data = inventory()
  data.categories = [
    { id: 'cat-lessons', name: '课程与作业', source: 'auto' },
    { id: 'cat-tools', name: '工具链', source: 'auto' },
  ]
  data.skills[0].categoryId = 'cat-lessons'
  data.skills[1].categoryId = ''
  data.skills[2].categoryId = 'cat-lessons'
  store.applyInventory(data)
  const markup = render(runtime.React.createElement(SkillManagerPage, {}))
  assert.match(markup, /课程与作业/)
  assert.match(markup, /未分类/)
  // An empty category shows neither a group nor a filter chip.
  assert.doesNotMatch(markup, /工具链/)
  assert.match(markup, /data-skm-filter="cat-lessons"[^>]*>课程与作业</)
  assert.match(markup, /data-skm-filter=""[^>]*>未分类</)
  // No skills are left in the old seeded categories, so those chips disappear.
  assert.doesNotMatch(markup, /data-skm-filter="compute"/)
  // Unclassified skills render under the Uncategorized header.
  assert.match(markup, /data-skm-group="__unclassified__"/)
})

test('smart classify is disabled when no default model is available', { skip }, () => {
  const data = inventory()
  data.ai = { available: false, provider: '', model: '' }
  store.applyInventory(data)
  const markup = render(runtime.React.createElement(SkillManagerPage, {}))
  const classifyButton = markup.match(/<button[^>]*title="还没有可用的默认模型，无法智能分类。"[^>]*>/)
  assert.ok(classifyButton !== null)
  assert.match(classifyButton[0], /disabled/)
})

test('detail dialog offers a category select to move the skill', { skip }, () => {
  const data = inventory()
  const markup = render(runtime.React.createElement(SkillDetailDialog, {
    item: data.skills[0],
    archived: false,
    t,
    busy: false,
    categories: data.categories,
    onClose: () => {},
    onArchive: () => {},
    onRestore: () => {},
    onDelete: () => {},
    onAssign: () => {},
  }))
  assert.match(markup, /<select[^>]*aria-label="分类"/)
  assert.match(markup, /<option value="">未分类<\/option>/)
  assert.match(markup, /<option value="compute"[^>]*>计算与仿真<\/option>/)
  assert.match(markup, /<option value="compute"[^>]*selected=""[^>]*>计算与仿真<\/option>/)
  assert.match(markup, /<option value="system"[^>]*>系统与插件<\/option>/)
})

test('category manager dialog lists categories with counts and a create row', { skip }, () => {
  const data = inventory()
  const markup = render(runtime.React.createElement(CategoryManagerDialog, {
    categories: data.categories,
    counts: { compute: 1, system: 1, files: 1 },
    t,
    busy: false,
    error: null,
    onClose: () => {},
    onCreate: () => {},
    onRename: () => {},
    onDelete: () => {},
  }))
  assert.match(markup, /管理类别/)
  assert.match(markup, /value="计算与仿真"/)
  assert.match(markup, /value="系统与插件"/)
  assert.match(markup, /1 个技能/)
  assert.match(markup, /新建类别/)
  assert.match(markup, /新类别名称（1–24 个字符）/)
  assert.match(markup, /data-skm-category="compute"/)
  // No category is being deleted in the initial state.
  assert.doesNotMatch(markup, /确认删除/)
})

/* ------------------------------------------------------------------------- */
/* full-text preview and editor                                              */
/* ------------------------------------------------------------------------- */

test('dictionaries cover the full-text editor keys in both languages', () => {
  const keys = [
    'action.fulltext', 'action.preview', 'action.edit', 'action.saving', 'action.discard',
    'action.reload', 'action.overwrite', 'action.retry', 'dialog.content.title', 'editor.loading',
    'editor.empty', 'editor.noFile', 'editor.readonly', 'editor.readonlyHint', 'editor.readonlyArchived',
    'editor.unsaved', 'editor.chars', 'editor.lines', 'editor.tooLarge', 'editor.discardBody',
    'editor.keepEditing', 'editor.discardAndClose', 'conflict.title', 'conflict.body',
    'conflict.reloadHint', 'notice.saved',
    'action.saveCommit', 'action.savingCommit', 'notice.savedCommitted', 'notice.committed',
    'notice.savedNothingToCommit', 'notice.nothingToCommit', 'error.commit', 'error.commitAfterSave',
    'error.commitNotRepo', 'error.commitIgnored', 'error.commitNoGit',
    'notice.readmeSuffix', 'notice.readmeFailedSuffix', 'notice.gitSuffix', 'notice.gitFailedSuffix',
  ]
  for (const key of keys) {
    assert.equal(typeof dictionaries.zh[key], 'string', `zh: ${key}`)
    assert.equal(typeof dictionaries.en[key], 'string', `en: ${key}`)
  }
  assert.match(CSS, /\.skm-editor-textarea\{/)
  assert.match(CSS, /\.skm-preview\{/)
  assert.match(CSS, /\.skm-md-table\{/)
  assert.match(CSS, /\.skm-conflict\{/)
})

test('detail dialog offers the full-text entry before archive and close', { skip }, () => {
  const data = inventory()
  const markup = render(runtime.React.createElement(SkillDetailDialog, {
    item: data.skills[0],
    archived: false,
    t,
    busy: false,
    categories: data.categories,
    onClose: () => {},
    onArchive: () => {},
    onRestore: () => {},
    onDelete: () => {},
    onAssign: () => {},
    onFullText: () => {},
  }))
  const full = markup.indexOf('>全文<')
  const archive = markup.indexOf('>归档<')
  const close = markup.indexOf('>关闭<')
  assert.ok(full >= 0, 'full-text button should exist')
  assert.ok(full < archive && archive < close, 'full text, then archive, then close')

  const virtualMarkup = render(runtime.React.createElement(SkillDetailDialog, {
    item: { ...data.skills[0], kind: 'virtual', path: '', archivable: false },
    archived: false,
    t,
    busy: false,
    categories: data.categories,
    onClose: () => {},
    onArchive: () => {},
    onRestore: () => {},
    onDelete: () => {},
  }))
  assert.doesNotMatch(virtualMarkup, />全文</)
})

test('markdown preview renders headings, lists, tables, code and safe links only', () => {
  const markdown = [
    '# 标题',
    '',
    '段落 **粗体** 与 `code` 与 [链接](https://example.com) 和 [坏](javascript:alert(1))',
    '',
    '- 项目一',
    '- 项目二',
    '',
    '1. 第一',
    '2. 第二',
    '',
    '| 列A | 列B |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '> 引用',
    '',
    '```js',
    'const x = 1',
    '```',
  ].join('\n')
  const markup = render(runtime.React.createElement('div', null, renderSkillMarkdown(markdown)))
  assert.match(markup, /<h2[^>]*>标题<\/h2>/)
  assert.match(markup, /<strong>粗体<\/strong>/)
  assert.match(markup, /<code[^>]*>code<\/code>/)
  assert.match(markup, /<a[^>]*href="https:\/\/example\.com"[^>]*>链接<\/a>/)
  assert.doesNotMatch(markup, /href="javascript:/)
  assert.match(markup, /<ul[^>]*>.*项目一.*项目二.*<\/ul>/s)
  assert.match(markup, /<ol[^>]*>.*第一.*第二.*<\/ol>/s)
  assert.match(markup, /<table[^>]*>.*<th[^>]*>列A<\/th>/s)
  assert.match(markup, /<blockquote[^>]*>引用<\/blockquote>/)
  assert.match(markup, /<pre[^>]*><code>const x = 1<\/code><\/pre>/)
})

test('full-text dialog opens in loading state with preview and edit modes', { skip }, () => {
  const data = inventory()
  const markup = render(runtime.React.createElement(SkillContentDialog, {
    item: data.skills[0],
    t,
    onClose: () => {},
    onSaved: () => {},
  }))
  assert.match(markup, /技能全文/)
  assert.match(markup, /abaqus-compute/)
  assert.match(markup, /正在读取全文…/)
  assert.match(markup, />预览</)
  const edit = markup.match(/<button[^>]*>编辑<\/button>/)
  assert.ok(edit !== null)
  // While loading, the file is not known to be editable yet.
  const before = markup.slice(0, markup.indexOf('>编辑<'))
  const lastButton = before.lastIndexOf('<button')
  assert.match(before.slice(lastButton), /disabled/)
  assert.match(markup, />关闭</)
})

/* ------------------------------------------------------------------------- */
/* "/" menu grouping by panel categories                                     */
/* ------------------------------------------------------------------------- */

test('slash candidates are regrouped by panel category order with section headings', () => {
  const data = {
    categories: [
      { id: 'c1', name: '计算与仿真' },
      { id: 'c2', name: '文档办公' },
      { id: 'c3', name: '空类别' },
    ],
    skills: [
      { name: 'alpha', categoryId: 'c2' },
      { name: 'beta', categoryId: 'c1' },
      { name: 'gamma', categoryId: 'missing' },
      { name: 'delta', categoryId: 'c1' },
      { name: 'epsilon' },
    ],
  }
  const candidates = [
    { name: 'alpha', description: 'A' },
    { name: 'beta', description: 'B' },
    { name: 'gamma', description: 'G' },
    { name: 'delta', description: 'D' },
    { name: 'epsilon', description: 'E' },
    { name: 'unknown', description: 'U' },
  ]
  const result = groupSkillCandidates(candidates, data, t)
  assert.deepEqual(result.map(item => [item.name, item.section]), [
    ['beta', '计算与仿真'],
    ['delta', '计算与仿真'],
    ['alpha', '文档办公'],
    ['gamma', '未分类'],
    ['epsilon', '未分类'],
    ['unknown', '未分类'],
  ])
  assert.deepEqual(result.map(item => item.description), ['B', 'D', 'A', 'G', 'E', 'U'])
  // The input array and its items are not mutated.
  assert.deepEqual(candidates.map(item => item.name), ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'unknown'])
  assert.equal(candidates[0].section, undefined)
  // Empty input passes through; a panel without categories yields one unclassified section.
  assert.deepEqual(groupSkillCandidates([], data, t), [])
  const noCategories = groupSkillCandidates([{ name: 'a' }, { name: 'b' }], { categories: [], skills: [] }, t)
  assert.deepEqual(noCategories.map(item => item.section), ['未分类', '未分类'])
  // Non-array data degrades to the original candidates.
  const plain = groupSkillCandidates([{ name: 'alpha' }], null, t)
  assert.deepEqual(plain, [{ name: 'alpha', section: '未分类' }])
})

test('slash grouping wraps the built-in skill source, late registrations and restores cleanly', async () => {
  const annotate = async (items) => items.map((item, index) => ({ ...item, section: index === 0 ? 'A' : 'B' }))
  const originalCandidates = async () => [{ name: 'alpha' }, { name: 'beta' }]
  const skillSource = { trigger: '/', name: 'skill', order: 2, candidates: originalCandidates, onPick: () => ({}) }
  const otherSource = { trigger: '/', name: 'commands', candidates: async () => [{ name: 'x' }] }
  const service = {
    live: { sources: [skillSource, otherSource] },
    registerSource(src) {
      this.live.sources.push(src)
      return () => {
        const at = this.live.sources.indexOf(src)
        if (at >= 0) this.live.sources.splice(at, 1)
      }
    },
  }
  const calls = []
  const dispose = installSlashGrouping(service, async (items, request, session) => {
    calls.push({ request, session })
    return annotate(items)
  })
  const signal = new AbortController().signal
  const grouped = await skillSource.candidates({ sessionId: 's1' }, { query: '', signal })
  assert.deepEqual(grouped.map(item => [item.name, item.section]), [['alpha', 'A'], ['beta', 'B']])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].session.sessionId, 's1')
  assert.equal(calls[0].request.signal, signal)
  assert.equal(skillSource.order, 2)
  assert.deepEqual(skillSource.onPick(), {})
  // Other sources are untouched.
  assert.deepEqual(await otherSource.candidates({}, {}), [{ name: 'x' }])

  // A skill source registered after installation is wrapped too.
  const lateOriginal = async () => [{ name: 'gamma' }]
  const lateSource = { trigger: '/', name: 'skill', candidates: lateOriginal }
  const lateDispose = service.registerSource(lateSource)
  assert.deepEqual((await lateSource.candidates({ sessionId: 's2' }, { query: '', signal })).map(item => [item.name, item.section]), [['gamma', 'A']])
  // Non-skill late registrations stay untouched.
  const otherLate = { trigger: '/', name: 'other', candidates: async () => [{ name: 'z' }] }
  service.registerSource(otherLate)
  assert.deepEqual(await otherLate.candidates({}, {}), [{ name: 'z' }])
  // Registering a trigger with a non-function candidates does not throw.
  service.registerSource({ trigger: '/', name: 'weird' })

  // A second installation must not double-wrap the existing source.
  const disposeSecond = installSlashGrouping(service, async (items) => items.map(item => ({ ...item, section: 'WRONG' })))
  assert.deepEqual((await skillSource.candidates({}, {})).map(item => item.section), ['A', 'B'])
  disposeSecond()
  dispose()
  assert.equal(skillSource.candidates, originalCandidates)
  assert.equal(lateSource.candidates, lateOriginal)
  lateDispose()
  assert.equal(service.live.sources.includes(lateSource), false)
  assert.equal(service.live.sources.includes(skillSource), true)
})

test('slash grouping falls back to the original candidates when annotating fails', async () => {
  const original = async () => [{ name: 'delta' }]
  const source = { trigger: '/', name: 'skill', candidates: original }
  const service = { live: { sources: [source] }, registerSource() {} }
  const dispose = installSlashGrouping(service, async () => { throw new Error('boom') })
  assert.deepEqual(await source.candidates({}, {}), [{ name: 'delta' }])
  const disposeNonArray = installSlashGrouping({ live: { sources: [{ trigger: '/', name: 'skill', candidates: original }] } }, async () => 'nope')
  assert.deepEqual(await source.candidates({}, {}), [{ name: 'delta' }])
  disposeNonArray()
  dispose()
  assert.equal(source.candidates, original)
})

test('slash grouping tolerates missing services and preserves handler fallbacks', () => {
  assert.equal(typeof installSlashGrouping(null, async x => x), 'function')
  const dispose = installSlashGrouping(null, async x => x)
  assert.equal(typeof dispose, 'function')
  dispose()
})

/* ------------------------------------------------------------------------- */
/* copy command button                                                       */
/* ------------------------------------------------------------------------- */

test('slash command payload keeps exactly one space before and after /name', () => {
  assert.equal(slashCommandFor('abaqus-compute'), ' /abaqus-compute ')
  const value = slashCommandFor('abaqus-compute')
  assert.equal(value.length, 'abaqus-compute'.length + 3)
  assert.equal(value[0], ' ')
  assert.equal(value[value.length - 1], ' ')
  assert.equal(value.slice(1, -1), '/abaqus-compute')
  assert.equal(value.indexOf('/'), 1)
  assert.equal(value.lastIndexOf(' '), value.length - 1)
  assert.equal(slashCommandFor('dsh-doc'), ' /dsh-doc ')
  assert.deepEqual(dictionaries.zh['action.copyCommand'], '复制指令')
  assert.equal(dictionaries.zh['action.copied'], '已复制')
  assert.equal(typeof dictionaries.en['action.copyCommand'], 'string')
})

function renderRow(data, overrides) {
  return render(runtime.React.createElement(SkillRow, {
    skill: data.skills[0],
    t,
    busy: false,
    archived: false,
    onView: () => {},
    onArchive: () => {},
    onRestore: () => {},
    onDelete: () => {},
    ...overrides,
  }))
}

test('active skill row offers 复制指令 before 归档 and carries the spaced command', { skip }, () => {
  const data = inventory()
  const markup = renderRow(data)
  const copy = markup.indexOf('data-skm-copy="abaqus-compute"')
  const copyLabel = markup.indexOf('>复制指令<')
  const archive = markup.indexOf('>归档<')
  assert.ok(copy >= 0 && copyLabel >= 0 && archive >= 0)
  assert.ok(copy < archive && copyLabel < archive, 'copy command sits left of archive')
  assert.match(markup, /title=" \/abaqus-compute "/)
  assert.match(markup, /<button[^>]*data-skm-copy="abaqus-compute"[^>]*>复制指令<\/button>/)
  assert.match(markup, /skm-copy-btn/)
})

test('copy command is shown for readonly and user-only skills, hidden when unusable', { skip }, () => {
  const data = inventory()
  // Read-only skill (archivable false, still user-invocable): copy before the readonly badge.
  const readOnly = renderRow(data, { skill: { ...data.skills[0], archivable: false } })
  assert.match(readOnly, /<button[^>]*data-skm-copy="abaqus-compute"[^>]*>复制指令<\/button>/)
  assert.ok(readOnly.indexOf('data-skm-copy=') < readOnly.indexOf('skm-readonly'))
  // User-only skill: still invocable via /name.
  const userOnly = renderRow(data, { skill: { ...data.skills[0], invocation: { model: false, user: true } } })
  assert.match(userOnly, /data-skm-copy="abaqus-compute"/)
  assert.match(userOnly, /仅用户可调用/)
  // Model-only skill: /name is not a user invocation, so no copy command.
  const modelOnly = renderRow(data, { skill: { ...data.skills[0], invocation: { model: true, user: false } } })
  assert.doesNotMatch(modelOnly, /data-skm-copy=/)
  assert.doesNotMatch(modelOnly, /复制指令/)
  // Archived skill: not invocable from the catalog, restore/delete only.
  const archived = renderRow(data, { skill: { ...data.archived[0] }, archived: true })
  assert.doesNotMatch(archived, /data-skm-copy=/)
  assert.doesNotMatch(archived, /复制指令/)
  assert.match(archived, />恢复</)
  assert.match(archived, />彻底删除</)
})

test('row archive action carries the orange warning colour class', { skip }, () => {
  const markup = renderRow(inventory())
  assert.match(markup, /<button[^>]*class="skm-link-btn skm-archive-action"[^>]*>归档<\/button>/)
  assert.match(CSS, /\.skm-archive-action\{color:var\(--dsw-alias-state-warn-label,var\(--dsw-alias-state-warn-primary,#d97706\)\)\}/)
  assert.match(CSS, /\.skm-archive-action:hover:not\(:disabled\)\{[^}]*#d97706/)
  // Other link actions keep the default link colour class only.
  assert.match(CSS, /\.skm-link-btn\{appearance:none;border:0;background:transparent;color:var\(--dsw-alias-link/)
})

/* ------------------------------------------------------------------------- */
/* save and save-with-commit footer actions                                  */
/* ------------------------------------------------------------------------- */

function renderContentActions(overrides) {
  return render(runtime.React.createElement(SkillContentActions, {
    t,
    mode: 'edit',
    editable: true,
    dirty: false,
    busy: false,
    busyKind: null,
    tooLarge: false,
    phase: 'ready',
    onDiscard: () => {},
    onSave: () => {},
    onSaveCommit: () => {},
    onEdit: () => {},
    onClose: () => {},
    ...overrides,
  }))
}

function buttonFor(markup, action) {
  const match = markup.match(new RegExp(`<button[^>]*data-skm-action="${action}"[^>]*>[^<]*</button>`))
  assert.ok(match !== null, `button ${action} should exist in ${markup}`)
  return match[0]
}

test('content footer offers save and save-with-commit as separate buttons with correct priority', () => {
  const clean = renderContentActions({ dirty: false })
  const saveClean = buttonFor(clean, 'save')
  const commitClean = buttonFor(clean, 'save-commit')
  assert.match(saveClean, /disabled=""/)
  assert.doesNotMatch(saveClean, /skm-btn-primary/)
  assert.match(saveClean, />保存</)
  assert.doesNotMatch(commitClean, /disabled=""/)
  assert.match(commitClean, /class="skm-btn skm-btn-primary"/)
  assert.match(commitClean, />保存并提交</)
  assert.ok(clean.indexOf('data-skm-action="save"') < clean.indexOf('data-skm-action="save-commit"'))
  assert.ok(clean.indexOf('data-skm-action="save-commit"') < clean.indexOf('>关闭<'))
  // Clean existing files have no discard button and still allow commit retry.
  assert.doesNotMatch(clean, />放弃修改</)

  const dirty = renderContentActions({ dirty: true })
  assert.doesNotMatch(buttonFor(dirty, 'save'), /disabled=""/)
  assert.doesNotMatch(buttonFor(dirty, 'save-commit'), /disabled=""/)
  assert.match(dirty, />放弃修改</)
  assert.ok(dirty.indexOf('>放弃修改<') < dirty.indexOf('data-skm-action="save"'))

  const huge = renderContentActions({ dirty: true, tooLarge: true })
  assert.match(buttonFor(huge, 'save'), /disabled=""/)
  assert.match(buttonFor(huge, 'save-commit'), /disabled=""/)

  const preview = renderContentActions({ mode: 'preview' })
  assert.match(preview, />编辑</)
  assert.doesNotMatch(preview, /data-skm-action="save"/)
  assert.match(preview, />关闭</)

  const readOnly = renderContentActions({ editable: false, mode: 'preview' })
  assert.doesNotMatch(readOnly, />编辑</)
  assert.match(readOnly, />关闭</)
})

test('running save and save-with-commit show their own progress label and disable both', () => {
  const saving = renderContentActions({ dirty: true, busy: true, busyKind: 'save' })
  const saveBtn = buttonFor(saving, 'save')
  const commitBtn = buttonFor(saving, 'save-commit')
  assert.match(saveBtn, /disabled=""/)
  assert.match(saveBtn, />保存中…</)
  assert.match(commitBtn, /disabled=""/)
  assert.match(commitBtn, />保存并提交</)
  assert.doesNotMatch(commitBtn, /保存并提交中/)

  const committing = renderContentActions({ dirty: true, busy: true, busyKind: 'commit' })
  const saveBtn2 = buttonFor(committing, 'save')
  const commitBtn2 = buttonFor(committing, 'save-commit')
  assert.match(saveBtn2, /disabled=""/)
  assert.match(saveBtn2, />保存</)
  assert.match(commitBtn2, /disabled=""/)
  assert.match(commitBtn2, />保存并提交中…</)
  assert.match(commitBtn2, /class="skm-btn skm-btn-primary"/)
})

test('commit error text maps known codes and passes other messages through', () => {
  assert.equal(commitErrorText({ code: 'NOT_A_GIT_REPO', message: 'x' }, t), '该文件不在 Git 仓库中')
  assert.equal(commitErrorText({ code: 'GIT_IGNORED' }, t), '该文件被 .gitignore 忽略')
  assert.equal(commitErrorText({ code: 'GIT_UNAVAILABLE' }, t), '未找到可用的 git')
  assert.equal(commitErrorText(Object.assign(new Error('boom'), { code: 'GIT_FAILED' }), t), 'boom')
  assert.equal(commitErrorText(new Error('hook failed'), t), 'hook failed')
  assert.equal(t('error.commit', { error: 'boom' }), '提交失败：boom')
  assert.equal(t('error.commitAfterSave', { error: 'boom' }), '已保存，但提交失败：boom')
  assert.equal(t('notice.savedCommitted', { hash: 'abc1234' }), '已保存并提交 abc1234')
  assert.equal(dictionaries.en['action.saveCommit'], 'Save & commit')
})

test('archive / restore / delete notices report README sync and Git commit results', () => {
  const zh = translator(dictionaries.zh)
  const en = translator(dictionaries.en)

  const archived = actionNotice(zh, 'notice.archived', { name: 'demo' }, {
    readme: { updated: true },
    git: { committed: true, reason: 'committed', hash: 'abc1234' },
  })
  assert.equal(archived.text, '已归档「demo」，可在「已归档」中恢复，README 已更新，已提交 abc1234')
  assert.equal(archived.tone, 'success')

  const restored = actionNotice(en, 'notice.restored', { name: 'demo' }, { readme: { updated: true } })
  assert.equal(restored.text, 'Restored "demo", README updated')
  assert.equal(restored.tone, 'success')

  const gitFailed = actionNotice(zh, 'notice.archived', { name: 'demo' }, {
    readme: { updated: true },
    git: { committed: false, reason: 'failed', error: 'boom' },
  })
  assert.equal(gitFailed.text, '已归档「demo」，可在「已归档」中恢复，README 已更新，Git 提交失败：boom')
  assert.equal(gitFailed.tone, 'error')

  const readmeFailed = actionNotice(zh, 'notice.restored', { name: 'demo' }, {
    readme: { updated: false, reason: 'error', error: 'EACCES' },
  })
  assert.equal(readmeFailed.text, '已恢复「demo」，README 更新失败：EACCES')
  assert.equal(readmeFailed.tone, 'error')

  const skipped = actionNotice(zh, 'notice.archived', { name: 'demo' }, {
    readme: { updated: false, reason: 'missing' },
    git: { committed: false, reason: 'not-a-repo' },
  })
  assert.equal(skipped.text, '已归档「demo」，可在「已归档」中恢复')
  assert.equal(skipped.tone, 'success')

  const deleted = actionNotice(zh, 'notice.deleted', { name: 'demo' }, { readme: { updated: true } })
  assert.equal(deleted.text, '已彻底删除「demo」，README 已更新')
  assert.equal(deleted.tone, 'success')
})
