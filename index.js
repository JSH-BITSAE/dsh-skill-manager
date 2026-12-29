/**
 * dsh-skill-manager — host half.
 *
 * Two authenticated same-origin routes for the browser half:
 *
 *   GET  /api/skill-manager/inventory[?stats=1]
 *   POST /api/skill-manager/action
 *
 * Inventory is the live `ctx.skills` catalog, read for each live session cwd
 * (and its scope, so preset-layer skills such as `dsh-doc` are included) and
 * merged by skill name. Each summary is enriched with filesystem facts
 * (mtime/birthtime/size), its layout (bundle directory or flat file), whether it
 * is archivable, its functional category, and its usage statistics.
 *
 * Archive never deletes source content:
 *   - a filesystem skill moves into `<root>/_archived/<name>/` (bundle) or
 *     `<root>/_archived/<name>.md` (flat file);
 *   - `dsh-skill-filesystem` discovers only `<root>/<name>/SKILL.md` and
 *     `<root>/<name>.md` at depth one, so the moved skill is no longer listed,
 *     cannot be loaded by the `skill` tool, and is not advertised in the model
 *     catalog;
 *   - restore moves it back; permanent delete (offered only for archived
 *     entries) removes the archived copy.
 * Nothing inside `node_modules`, the DSH installation, or a bundled root is ever
 * moved: those skills are shown as read-only.
 *
 * Usage statistics are reconstructed from the durable session logs instead of
 * intercepting the skill registry: every `<DSH_HOME>/sessions/<ws>/<session>/
 * session*.jsonl[.zstd]` file is decoded frame by frame, and each
 * `tool/call` whose `data.name === 'skill'` counts as one model load; a
 * `user/message` whose `data.source.kind === 'skill-invocation'` counts as one
 * user load; a paired `tool/result` tells whether the load succeeded. The logs
 * are append-only and flushed per event, so a load is visible as soon as it is
 * committed. Per-file results are cached in the plugin state and only files
 * whose size/mtime changed are rescanned.
 *
 * DSH appends each event as its own Zstandard frame, so a log is a
 * concatenation of frames; Node's one-shot zstd decoder stops after the first
 * frame. Frames are therefore located by scanning for the zstd magic and
 * decoded one by one, with a fallback that widens the candidate boundary when
 * the magic occurs inside a frame body.
 */

import { lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { randomUUID, createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { zstdDecompressSync } from 'node:zlib'

const execFileAsync = promisify(execFile)

/** Cordis plugin name; must equal the package and loader row name. */
export const name = '@JSH-BITSAE/dsh-skill-manager'

/** Host routes plus the live skill registry the inventory uses. */
export const inject = ['connection', 'skills']

const INVENTORY_ROUTE = '/api/skill-manager/inventory'
const ACTION_ROUTE = '/api/skill-manager/action'
const HISTORY_ROUTE = '/api/skill-manager/history'
const CONTENT_ROUTE = '/api/skill-manager/content'
/** Upper bound for reading or saving one skill instruction file. */
const MAX_CONTENT_BYTES = 512 * 1024

/** Directory created beside a skill root to hold archived skills. */
const ARCHIVE_DIR = '_archived'
/** Upper bound for one frontmatter file read while scanning archived entries. */
const MAX_FRONTMATTER_BYTES = 262144
/** Version of the persisted per-file statistics cache. */
const STATS_CACHE_VERSION = 2
/** Zstandard frame magic; each appended session-log event starts a frame. */
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
/** Cheap byte-level markers; only matching frames are decoded as text. */
const STAT_MARKERS = [
  Buffer.from('"type":"tool/call"'),
  Buffer.from('"type":"tool/result"'),
  Buffer.from('"type":"user/message"'),
  Buffer.from('"type":"session/title"'),
  Buffer.from('"type":"session",'),
]
/** Session log filenames: session*.jsonl.zstd (or plain .jsonl). */
const SESSION_LOG_RE = /^session.*\.jsonl(\.zstd)?$/

const DEFAULT_CONFIG = Object.freeze({
  catalogCacheTtlMs: 1500,
  maxAgents: 8,
  snapshotTimeoutMs: 6000,
  statsMaxAgeMs: 15000,
  statsScanBudgetMs: 20000,
  gitTimeoutMs: 6000,
  historyCacheTtlMs: 20000,
  gitPath: '',
})

/** Filesystem sources whose skills this plugin may move. */
const FILESYSTEM_SOURCES = new Set([
  'project-dsh',
  'project-agents',
  'custom',
  'user-dsh',
  'user-agents',
])

/** Display labels per discovery source, mirrored by the browser half. */
const SOURCE_KEYS = [
  'user-dsh',
  'user-agents',
  'custom',
  'project-dsh',
  'project-agents',
  'bundled',
  'runtime',
]

/**
 * Functional categories, matched against the skill NAME first and then against
 * `description` + `whenToUse`. Names are matched in this order, so a tool word
 * (`matlab`) never steals a category from a function word (`plotting`).
 * A skill's frontmatter `category:` overrides all of this.
 */
const CATEGORY_RULES = [
  {
    key: 'visual',
    words: [
      'plotting', 'plot', 'chart', 'image', 'photo', 'video', 'bilibili',
      'drawing', '绘图', '图像', '图片', '视频', '可视化', '截帧', '配色', '插画',
    ],
  },
  {
    key: 'study',
    words: [
      'homework', 'problem-solving', 'problem', 'physics', 'math', 'formula',
      'teaching', 'concept', 'verification', '复习', '作业', '习题', '解题', '讲解',
      '教学', '公式', '物理', '力学', '推导',
    ],
  },
  {
    key: 'web',
    words: [
      'browser', 'web', 'search', 'fetch', 'crawl', 'http', 'url',
      '网页', '浏览器', '检索', '联网', '抓取', '爬虫',
    ],
  },
  {
    key: 'research',
    words: [
      'zotero', 'literature', 'research', 'experiment', 'citation',
      'noteexpress', '文献', '综述', '科研', '实验', '数据处理', '引用', '调研',
    ],
  },
  {
    key: 'compute',
    words: [
      'abaqus', 'matlab', 'sympy', 'computation', 'compute', 'solver', 'simulation',
      '有限元', '仿真', '数值', '符号', '计算', '求解', '建模',
    ],
  },
  {
    key: 'writing',
    words: [
      'office', 'docx', 'pptx', 'xlsx', 'document', 'word', 'excel',
      'powerpoint', 'presentation', 'report', 'wps', 'latex', 'typst', 'markdown',
      'writing', '文档', '报告', '演示', '汇报', '排版', '论文写作', '公式排版',
    ],
  },
  {
    key: 'system',
    words: [
      'dsh', 'plugin', 'skill', 'agent', 'sandbox', 'acl', 'worktree', 'vibe',
      'page', 'panel', 'extension', 'update', 'upgrade', 'diagnose',
      '插件', '技能', '版本', '升级', '配置', '系统', '界面', '面板', '页面', '扩展',
    ],
  },
  {
    key: 'files',
    words: [
      'file', 'folder', 'directory', 'organize', 'rename', 'dedupe', 'archive',
      '文件', '目录', '整理', '命名', '去重', '归档',
    ],
  },
]

const CATEGORY_KEYS = [...CATEGORY_RULES.map(rule => rule.key), 'other']

/** Names used only to seed editable categories when upgrading an old state file. */
const DEFAULT_CATEGORY_NAMES = {
  study: '解题与课程',
  research: '科研与文献',
  compute: '计算与仿真',
  writing: '写作与汇报',
  visual: '绘图与图像',
  web: '网页与检索',
  system: '系统与插件',
  files: '文件与整理',
  other: '其他',
}

/** Persisted state schema version. */
const STATE_VERSION = 3
/** Ids/names reserved for the implicit "unclassified" bucket. */
const RESERVED_CATEGORY_NAMES = new Set(['未分类', 'uncategorized'])

/** Aliases accepted from a skill's frontmatter `category:` field. */
const CATEGORY_ALIASES = new Map()
for (const rule of CATEGORY_RULES) {
  CATEGORY_ALIASES.set(rule.key, rule.key)
  for (const label of {
    visual: ['视觉', '绘图', '图像'],
    study: ['学习', '课程', '解题'],
    web: ['网络', '检索', '网页'],
    research: ['科研', '文献'],
    compute: ['计算', '仿真'],
    writing: ['写作', '文档', '办公'],
    system: ['系统', '插件'],
    files: ['文件', '整理'],
  }[rule.key] ?? []) CATEGORY_ALIASES.set(label, rule.key)
}
CATEGORY_ALIASES.set('other', 'other')
CATEGORY_ALIASES.set('其他', 'other')

/**
 * Compiled matchers. ASCII keywords match at a word start (`plot` matches
 * `plotting`, but `search` must not match the `search` inside `research`);
 * CJK keywords match anywhere.
 */
const CATEGORY_MATCHERS = CATEGORY_RULES.map((rule) => {
  const tests = rule.words.map((word) => {
    const lower = word.toLowerCase()
    if (/[^\x00-\x7F]/.test(lower)) return text => text.includes(lower)
    const escaped = lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = new RegExp(`(^|[^a-z0-9])${escaped}`)
    return text => pattern.test(text)
  })
  return { key: rule.key, tests }
})

const NO_STORE = { 'cache-control': 'no-store' }
const WINDOWS = process.platform === 'win32'

/** One user-facing request failure with a stable machine code. */
class ApiError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

/* ------------------------------------------------------------------------- */
/* configuration                                                             */
/* ------------------------------------------------------------------------- */

function positiveInteger(value, fallback, max = 1_000_000) {
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, max) : fallback
}

function normalizeConfig(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  return {
    catalogCacheTtlMs: positiveInteger(source.catalogCacheTtlMs, DEFAULT_CONFIG.catalogCacheTtlMs, 60000),
    maxAgents: positiveInteger(source.maxAgents, DEFAULT_CONFIG.maxAgents, 64),
    snapshotTimeoutMs: positiveInteger(source.snapshotTimeoutMs, DEFAULT_CONFIG.snapshotTimeoutMs, 60000),
    statsMaxAgeMs: positiveInteger(source.statsMaxAgeMs, DEFAULT_CONFIG.statsMaxAgeMs, 600000),
    statsScanBudgetMs: positiveInteger(source.statsScanBudgetMs, DEFAULT_CONFIG.statsScanBudgetMs, 300000),
    gitTimeoutMs: positiveInteger(source.gitTimeoutMs, DEFAULT_CONFIG.gitTimeoutMs, 60000),
    historyCacheTtlMs: positiveInteger(source.historyCacheTtlMs, DEFAULT_CONFIG.historyCacheTtlMs, 600000),
    gitPath: typeof source.gitPath === 'string' ? source.gitPath.trim() : '',
  }
}

/* ------------------------------------------------------------------------- */
/* small helpers                                                             */
/* ------------------------------------------------------------------------- */

function clip(value, max = 300) {
  const text = typeof value === 'string' ? value : String(value ?? '')
  return text.length <= max ? text : `${text.slice(0, max)}…`
}

function pathKey(value) {
  const text = String(value)
  if (WINDOWS) return text.split('/').join('\\').replace(/\\+$/, '').toLowerCase()
  return text.replace(/\/+$/, '')
}

function isSameOrInside(parent, child) {
  const left = pathKey(parent)
  const right = pathKey(child)
  if (left === '' || right === '') return false
  return right === left || right.startsWith(left.endsWith(sep) ? left : `${left}${sep}`)
}

function insideNodeModules(value) {
  const native = WINDOWS ? String(value).split('/').join('\\').toLowerCase() : String(value)
  return WINDOWS
    ? native.includes('\\node_modules\\') || native.endsWith('\\node_modules')
    : native.includes('/node_modules/') || native.endsWith('/node_modules')
}

function dshHome() {
  const configured = process.env.DSH_HOME
  if (typeof configured === 'string' && configured.trim() !== '') return configured
  return join(homedir(), '.dsh')
}

function agentsHome() {
  const configured = process.env.DSH_AGENTS_HOME
  if (typeof configured === 'string' && configured.trim() !== '') return configured
  return join(homedir(), '.agents')
}

function stateFile() {
  const base = process.env.LOCALAPPDATA
    ?? (WINDOWS ? join(homedir(), 'AppData', 'Local') : join(homedir(), '.local', 'share'))
  return join(base, 'dsh-skill-manager', 'state.json')
}

async function statSafe(path) {
  try {
    return await stat(path)
  } catch {
    return undefined
  }
}

async function lstatSafe(path) {
  try {
    return await lstat(path)
  } catch {
    return undefined
  }
}

async function exists(path) {
  return (await lstatSafe(path)) !== undefined
}

/** Let the event loop run between expensive synchronous chunks. */
function yieldLoop() {
  return new Promise((resolve) => { setImmediate(resolve) })
}

/**
 * Rename with a short retry. Windows returns EPERM/EBUSY for a directory that
 * another process (indexer, antivirus, an editor) still holds a handle on; the
 * lock usually clears within a few hundred milliseconds.
 */
async function renameWithRetry(from, to, attempts = 5) {
  let lastError
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      lastError = error
      if (error?.code !== 'EPERM' && error?.code !== 'EBUSY' && error?.code !== 'EACCES') throw error
      await new Promise(resolve => setTimeout(resolve, 60 * (attempt + 1)))
    }
  }
  throw lastError
}

/* ------------------------------------------------------------------------- */
/* frontmatter                                                               */
/* ------------------------------------------------------------------------- */

function unquote(value) {
  const text = value.trim()
  if (text.length >= 2) {
    const first = text[0]
    const last = text[text.length - 1]
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) return text.slice(1, -1)
  }
  return text
}

/** Tolerant `key: value` reader for skill frontmatter; never throws. */
function parseFrontmatter(text) {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text.replace(/\r\n/g, '\n'))
  if (match === null) return {}
  const result = {}
  let key
  let buffer = []
  const flush = () => {
    if (key === undefined) return
    result[key] = unquote(buffer.join('\n').replace(/\s+/g, ' ').trim())
    key = undefined
    buffer = []
  }
  for (const line of match[1].split('\n')) {
    const pair = /^([A-Za-z][A-Za-z0-9_-]*):(.*)$/.exec(line)
    if (pair !== null) {
      flush()
      key = pair[1]
      // A YAML block scalar indicator (|, >, |-, >-) contributes no text.
      buffer = /^\s*[|>][+-]?\s*$/.test(pair[2]) ? [] : [pair[2]]
      continue
    }
    if (key !== undefined && /^\s+\S/.test(line)) buffer.push(line.replace(/^\s+/, ''))
  }
  flush()
  return result
}

async function readSkillFrontmatter(file) {
  const info = await statSafe(file)
  if (info === undefined || !info.isFile()) return {}
  if (info.size > MAX_FRONTMATTER_BYTES) return {}
  try {
    return parseFrontmatter(await readFile(file, 'utf8'))
  } catch {
    return {}
  }
}

/* ------------------------------------------------------------------------- */
/* session-log statistics engine                                             */
/*                                                                           */
/* A session log is an append-only sequence of Zstandard frames, one event   */
/* per append. Node's one-shot decoder stops at the first frame, so frames   */
/* are located by their magic and decoded one at a time. Only frames whose   */
/* bytes contain an interesting event marker are turned into text, and only  */
/* the matching lines are JSON-parsed.                                       */
/* ------------------------------------------------------------------------- */

function emptyStatsCache() {
  return {
    version: STATS_CACHE_VERSION,
    root: '',
    scannedAt: 0,
    elapsedMs: 0,
    files: {},
  }
}

function statsFileRecord(raw) {
  if (raw === null || typeof raw !== 'object') return undefined
  const size = Number.isSafeInteger(raw.size) && raw.size >= 0 ? raw.size : -1
  const mtimeMs = Number.isSafeInteger(raw.mtimeMs) && raw.mtimeMs >= 0 ? raw.mtimeMs : -1
  if (size < 0 || mtimeMs < 0) return undefined
  const skills = {}
  if (raw.skills !== null && typeof raw.skills === 'object' && !Array.isArray(raw.skills)) {
    for (const [key, entry] of Object.entries(raw.skills)) {
      if (key === '' || entry === null || typeof entry !== 'object') continue
      const calls = Number.isSafeInteger(entry.calls) && entry.calls > 0 ? entry.calls : 0
      const user = Number.isSafeInteger(entry.user) && entry.user > 0 ? entry.user : 0
      const failed = Number.isSafeInteger(entry.failed) && entry.failed > 0 ? entry.failed : 0
      if (calls === 0 && user === 0) continue
      const days = {}
      if (entry.days !== null && typeof entry.days === 'object' && !Array.isArray(entry.days)) {
        for (const [day, count] of Object.entries(entry.days)) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isSafeInteger(count) && count > 0) days[day] = count
        }
      }
      skills[key] = {
        calls,
        user,
        failed,
        firstAt: Number.isSafeInteger(entry.firstAt) && entry.firstAt > 0 ? entry.firstAt : 0,
        lastAt: Number.isSafeInteger(entry.lastAt) && entry.lastAt > 0 ? entry.lastAt : 0,
        days,
      }
    }
  }
  const recent = Array.isArray(raw.recent)
    ? raw.recent.filter(item => (
        item !== null && typeof item === 'object'
        && typeof item.n === 'string' && item.n !== ''
        && Number.isSafeInteger(item.t) && item.t > 0
      )).slice(-8).map(item => ({
        n: item.n,
        t: item.t,
        s: item.s === 'user' ? 'user' : 'model',
        f: item.f === true,
      }))
    : []
  return {
    size,
    mtimeMs,
    bytes: Number.isSafeInteger(raw.bytes) && raw.bytes > 0 ? raw.bytes : 0,
    frames: Number.isSafeInteger(raw.frames) && raw.frames > 0 ? raw.frames : 0,
    offset: Number.isSafeInteger(raw.offset) && raw.offset > 0 ? raw.offset : 0,
    sessionId: typeof raw.sessionId === 'string' ? raw.sessionId : '',
    cwd: typeof raw.cwd === 'string' ? raw.cwd : '',
    title: typeof raw.title === 'string' ? raw.title : '',
    skills,
    recent,
  }
}

function normalizeStats(raw) {
  const stats = emptyStatsCache()
  if (raw === null || typeof raw !== 'object' || raw.version !== STATS_CACHE_VERSION) return stats
  if (typeof raw.root === 'string') stats.root = raw.root
  if (Number.isSafeInteger(raw.scannedAt) && raw.scannedAt > 0) stats.scannedAt = raw.scannedAt
  if (Number.isSafeInteger(raw.elapsedMs) && raw.elapsedMs > 0) stats.elapsedMs = raw.elapsedMs
  if (raw.files !== null && typeof raw.files === 'object' && !Array.isArray(raw.files)) {
    for (const [path, record] of Object.entries(raw.files)) {
      const normalized = statsFileRecord(record)
      if (normalized !== undefined) stats.files[path] = normalized
    }
  }
  return stats
}

/** Walk `<DSH_HOME>/sessions` and return every session log with size/mtime. */
async function listSessionLogs(root) {
  const found = []
  const pending = [root]
  while (pending.length > 0) {
    const directory = pending.pop()
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = join(directory, entry.name)
      if (entry.isDirectory()) {
        pending.push(full)
        continue
      }
      if (!SESSION_LOG_RE.test(entry.name)) continue
      const info = await statSafe(full)
      if (info === undefined || !info.isFile()) continue
      found.push({ path: full, size: info.size, mtimeMs: Math.round(info.mtimeMs) })
    }
  }
  return found
}

/**
 * Decode the frame starting at `cursor`. Candidate boundaries come from the
 * zstd magic; a magic occurring inside compressed data makes the first attempt
 * fail, so the boundary widens until the frame decodes.
 * @returns {{ bytes: Buffer, next: number }}
 */
function decodeFrameAt(buffer, cursor) {
  let boundary = buffer.indexOf(ZSTD_MAGIC, cursor + 1)
  let end = boundary === -1 ? buffer.length : boundary
  for (;;) {
    try {
      const bytes = zstdDecompressSync(buffer.subarray(cursor, end))
      return { bytes, next: end }
    } catch (error) {
      if (end === buffer.length) throw error
      boundary = buffer.indexOf(ZSTD_MAGIC, end + 1)
      end = boundary === -1 ? buffer.length : boundary
    }
  }
}

function localDay(time) {
  const date = new Date(time)
  const month = date.getMonth() + 1
  const day = date.getDate()
  return `${date.getFullYear()}-${month < 10 ? '0' : ''}${month}-${day < 10 ? '0' : ''}${day}`
}

function emptyFileRecord(file) {
  return {
    size: file.size,
    mtimeMs: file.mtimeMs,
    bytes: 0,
    frames: 0,
    offset: 0,
    sessionId: '',
    cwd: '',
    title: '',
    skills: {},
    recent: [],
  }
}

function touchSkill(record, name, source, time, failed) {
  const entry = record.skills[name] ?? (record.skills[name] = { calls: 0, user: 0, failed: 0, firstAt: 0, lastAt: 0, days: {} })
  if (source === 'user') entry.user += 1
  else entry.calls += 1
  if (failed === true) entry.failed += 1
  if (entry.firstAt === 0 || time < entry.firstAt) entry.firstAt = time
  if (time > entry.lastAt) entry.lastAt = time
  const day = localDay(time)
  entry.days[day] = (entry.days[day] ?? 0) + 1
  record.recent.push({ n: name, t: time, s: source, f: failed === true })
  if (record.recent.length > 40) record.recent.splice(0, record.recent.length - 40)
}

/**
 * Scan one session log. With `options.previous` the scan continues after the
 * bytes already counted (session logs are append-only), so a growing log only
 * costs the new tail. Work yields between chunks so a large history cannot block
 * the Host event loop.
 * @returns {{ record: object, bytes: number, frames: number }}
 */
async function scanSessionLog(file, options = {}) {
  const buffer = await readFile(file.path)
  if (buffer.length > 512 * 1024 * 1024) throw new Error('session log is larger than 512 MiB')
  const plain = file.path.endsWith('.jsonl') && !file.path.endsWith('.zstd')
  const previous = options.previous
  let record
  let from = 0
  if (previous !== undefined && previous !== null && previous.offset > 0 && buffer.length >= previous.offset) {
    const boundaryOk = previous.offset === buffer.length
      || plain
      || buffer.subarray(previous.offset, previous.offset + 4).equals(ZSTD_MAGIC)
    if (boundaryOk) {
      record = structuredClone(previous)
      record.size = file.size
      record.mtimeMs = file.mtimeMs
      from = previous.offset
    }
  }
  if (record === undefined) {
    record = emptyFileRecord(file)
    from = 0
  }
  const pending = new Map()
  let bytes = 0
  let frames = 0
  let carry = ''

  const consume = (text) => {
    const parts = (carry + text).split('\n')
    carry = parts.pop() ?? ''
    for (const line of parts) {
      if (line === '') continue
      if (!line.includes('"tool/call"') && !line.includes('skill-invocation')
        && !line.includes('"session/title"') && !line.includes('"type":"session",')
        && !line.includes('"tool/result"')) continue
      // Cheap pre-filters: a tool call only matters when it is the skill tool,
      // and a result only matters while a skill call is waiting for it.
      if (line.includes('"tool/call"') && !line.includes('"name":"skill"')) continue
      if (line.includes('"tool/result"')) {
        if (pending.size === 0) continue
        let relevant = false
        for (const callId of pending.keys()) {
          if (line.includes(callId)) {
            relevant = true
            break
          }
        }
        if (!relevant) continue
      }
      let event
      try {
        event = JSON.parse(line)
      } catch {
        continue
      }
      const data = event?.data
      if (event?.type === 'session') {
        if (record.sessionId === '' && typeof event.id === 'string') record.sessionId = event.id
        if (record.cwd === '' && typeof event.cwd === 'string') record.cwd = event.cwd
        continue
      }
      if (event?.type === 'session/title') {
        if (typeof data?.title === 'string' && data.title !== '') record.title = data.title
        continue
      }
      if (event?.type === 'tool/call') {
        if (data?.name !== 'skill') continue
        let args
        try {
          args = JSON.parse(data.arguments ?? '{}')
        } catch {
          args = undefined
        }
        const skillName = typeof args?.name === 'string' ? args.name : ''
        if (skillName === '') continue
        const time = Number.isSafeInteger(event.time) ? event.time : 0
        touchSkill(record, skillName, 'model', time, false)
        if (typeof data.callId === 'string') pending.set(data.callId, { skill: skillName, time })
        continue
      }
      if (event?.type === 'tool/result') {
        const callId = data?.message?.toolCallId ?? data?.message?.source?.callId
        if (typeof callId !== 'string') continue
        const call = pending.get(callId)
        if (call === undefined) continue
        pending.delete(callId)
        const content = JSON.stringify(data?.message?.content ?? '')
        if (!content.includes('<skill_content')) {
          const entry = record.skills[call.skill]
          if (entry !== undefined) {
            entry.failed += 1
            const recent = record.recent
            for (let index = recent.length - 1; index >= 0; index -= 1) {
              if (recent[index].n === call.skill && recent[index].t === call.time) {
                recent[index].f = true
                break
              }
            }
          }
        }
        continue
      }
      if (event?.type === 'user/message' && data?.source?.kind === 'skill-invocation') {
        const skillName = typeof data.source.name === 'string' ? data.source.name : ''
        if (skillName === '') continue
        const time = Number.isSafeInteger(event.time) ? event.time : 0
        touchSkill(record, skillName, 'user', time, false)
      }
    }
  }

  if (plain) {
    const tail = buffer.subarray(from)
    bytes += tail.length
    if (tail.length > 0) consume(tail.toString('utf8'))
  } else {
    let cursor = from
    while (cursor < buffer.length) {
      if (options?.signal?.aborted === true) throw new Error('aborted')
      const frame = decodeFrameAt(buffer, cursor)
      cursor = frame.next
      frames += 1
      bytes += frame.bytes.length
      if (STAT_MARKERS.some(marker => frame.bytes.includes(marker))) consume(frame.bytes.toString('utf8'))
      if (frames % 800 === 0) {
        await yieldLoop()
        if (options?.deadline !== undefined && Date.now() > options.deadline) {
          throw new Error('stats scan exceeded its time budget')
        }
      }
    }
  }
  if (carry.trim() !== '' && carry.includes('"type"')) consume('\n')

  // Skill calls without a paired result never resolved; nothing to undo.
  record.bytes += bytes
  record.frames += frames
  record.offset = buffer.length
  record.size = file.size
  record.mtimeMs = file.mtimeMs
  return { record, bytes, frames }
}

/**
 * Aggregate per-file records into the payload the browser half consumes.
 * Work is proportional to the number of files, not log size.
 */
function aggregateStats(cache) {
  const skills = new Map()
  const byDay = {}
  const workspaces = {}
  const recent = []
  const failures = []
  let modelCalls = 0
  let userCalls = 0
  let failed = 0
  let firstAt = 0
  let lastAt = 0
  let sessionsWithLoads = 0
  let sessionsTotal = 0
  let bytes = 0
  const keepDay = new Date()
  keepDay.setDate(keepDay.getDate() - 60)
  const oldestDay = `${keepDay.getFullYear()}-${String(keepDay.getMonth() + 1).padStart(2, '0')}-${String(keepDay.getDate()).padStart(2, '0')}`

  for (const record of Object.values(cache.files)) {
    sessionsTotal += 1
    bytes += record.bytes ?? 0
    let fileLoads = 0
    for (const [skillName, entry] of Object.entries(record.skills)) {
      let skill = skills.get(skillName)
      if (skill === undefined) {
        skill = {
          name: skillName,
          total: 0,
          attempts: 0,
          model: 0,
          user: 0,
          failed: 0,
          sessions: 0,
          firstAt: 0,
          lastAt: 0,
          days: {},
          workspaces: {},
          recent: [],
        }
        skills.set(skillName, skill)
      }
      const attempts = entry.calls + entry.user
      const count = Math.max(0, entry.calls - entry.failed) + entry.user
      skill.total += count
      skill.attempts += attempts
      skill.model += entry.calls
      skill.user += entry.user
      skill.failed += entry.failed
      skill.sessions += 1
      if (entry.firstAt > 0 && (skill.firstAt === 0 || entry.firstAt < skill.firstAt)) skill.firstAt = entry.firstAt
      if (entry.lastAt > skill.lastAt) skill.lastAt = entry.lastAt
      for (const [day, value] of Object.entries(entry.days)) {
        if (day >= oldestDay) skill.days[day] = (skill.days[day] ?? 0) + value
      }
      const workspace = record.cwd === '' ? '(unknown)' : record.cwd
      if (count > 0) {
        skill.workspaces[workspace] = (skill.workspaces[workspace] ?? 0) + count
        workspaces[workspace] = (workspaces[workspace] ?? 0) + count
      }
      fileLoads += count
      modelCalls += entry.calls
      userCalls += entry.user
      failed += entry.failed
      if (entry.firstAt > 0 && (firstAt === 0 || entry.firstAt < firstAt)) firstAt = entry.firstAt
      if (entry.lastAt > lastAt) lastAt = entry.lastAt
      for (const [day, value] of Object.entries(entry.days)) {
        if (day < oldestDay) continue
        byDay[day] = (byDay[day] ?? 0) + value
      }
    }
    if (fileLoads > 0) sessionsWithLoads += 1
    for (const item of record.recent) {
      const entry = {
        name: item.n,
        time: item.t,
        source: item.s === 'user' ? 'user' : 'model',
        failed: item.f === true,
        sessionId: record.sessionId,
        title: record.title,
        cwd: record.cwd,
      }
      recent.push(entry)
      if (entry.failed === true) failures.push(entry)
      const skill = skills.get(item.n)
      if (skill !== undefined) skill.recent.push(entry)
    }
  }

  recent.sort((left, right) => right.time - left.time)
  const trimmedRecent = recent.slice(0, 24)
  failures.sort((left, right) => right.time - left.time)
  const trimmedFailures = failures.slice(0, 30)

  const ordered = [...skills.values()]
    .map((skill) => {
      const workspaceList = Object.entries(skill.workspaces)
        .map(([cwd, count]) => ({ cwd, count }))
        .sort((left, right) => right.count - left.count)
        .slice(0, 5)
      skill.recent.sort((left, right) => right.time - left.time)
      return {
        ...skill,
        workspaces: workspaceList,
        recent: skill.recent.slice(0, 24),
      }
    })
    .sort((left, right) => right.total - left.total || right.lastAt - left.lastAt || left.name.localeCompare(right.name))

  const skillMap = {}
  for (const entry of ordered) skillMap[entry.name] = entry

  return {
    totals: {
      loads: modelCalls - failed + userCalls,
      attempts: modelCalls + userCalls,
      model: modelCalls,
      user: userCalls,
      failed,
      skillsUsed: ordered.filter(entry => entry.total > 0).length,
      skillsTried: ordered.length,
      sessionsWithLoads,
      sessionsTotal,
      firstAt,
      lastAt,
      bytes,
    },
    byDay,
    top: ordered.slice(0, 12),
    recent: trimmedRecent,
    failures: trimmedFailures,
    workspaces: Object.entries(workspaces)
      .map(([cwd, count]) => ({ cwd, count }))
      .sort((left, right) => right.count - left.count)
      .slice(0, 8),
    skills: skillMap,
  }
}

function zeroUsage() {
  return {
    total: 0,
    model: 0,
    user: 0,
    failed: 0,
    sessions: 0,
    firstAt: 0,
    lastAt: 0,
    days: {},
    workspaces: [],
    recent: [],
  }
}

/**
 * Statistics engine: refreshes the per-file cache on demand, never blocks a
 * request on a scan, and persists the cache so a restart starts warm.
 */
function createStatsEngine(config, ensureLoaded, getState, persist) {
  const run = {
    phase: 'idle',
    startedAt: 0,
    finishedAt: 0,
    done: 0,
    total: 0,
    scanned: 0,
    bytes: 0,
    error: null,
    warnings: [],
  }
  let aggregate = null
  let aggregateKey = ''
  let running = null
  let lastCheck = 0

  const root = () => join(dshHome(), 'sessions')

  const status = () => {
    if (run.phase === 'building') return 'building'
    if (run.phase === 'error') return 'error'
    return getState().stats.scannedAt > 0 ? 'ready' : 'empty'
  }

  const snapshot = () => {
    const cache = getState().stats
    const key = `${cache.scannedAt}|${cache.elapsedMs}|${Object.keys(cache.files).length}`
    if (aggregate === null || aggregateKey !== key) {
      aggregate = aggregateStats(cache)
      aggregateKey = key
    }
    return {
      status: status(),
      progress: run.phase === 'building'
        ? { done: run.done, total: run.total, startedAt: run.startedAt }
        : null,
      scan: {
        root: root(),
        files: Object.keys(cache.files).length,
        scannedAt: cache.scannedAt,
        elapsedMs: cache.elapsedMs,
        error: run.error,
        warnings: run.warnings.slice(0, 8),
      },
      ...aggregate,
    }
  }

  const schedule = () => {
    if (running !== null) return running
    const started = Date.now()
    running = (async () => {
      // The state file must be loaded before the cache is read or written.
      const state = await ensureLoaded()
      run.error = null
      run.warnings = []
      let files
      try {
        files = await listSessionLogs(root())
      } catch (error) {
        run.phase = 'error'
        run.error = `could not list session logs: ${clip(error, 200)}`
        return
      }
      const sessionRoot = root()
      const present = new Set(files.map(file => file.path))
      let changed = false
      for (const path of Object.keys(state.stats.files)) {
        if (!present.has(path)) {
          delete state.stats.files[path]
          changed = true
        }
      }
      const stale = files.filter((file) => {
        const known = state.stats.files[file.path]
        return known === undefined || known.size !== file.size || known.mtimeMs !== file.mtimeMs
      })
      run.done = 0
      run.total = stale.length
      run.scanned = 0
      run.bytes = 0
      if (stale.length === 0) {
        state.stats.root = sessionRoot
        if (state.stats.scannedAt === 0) state.stats.scannedAt = Date.now()
        run.phase = 'ready'
        run.finishedAt = Date.now()
        if (changed) {
          try {
            await persist()
          } catch (error) {
            run.warnings.push(`could not save the statistics cache: ${clip(error, 160)}`)
          }
        }
        return
      }
      run.phase = 'building'
      run.startedAt = started
      const deadline = started + config.statsScanBudgetMs
      for (let index = 0; index < stale.length; index += 1) {
        if (Date.now() > deadline) {
          run.warnings.push(`stopped after ${index}/${stale.length} changed logs (time budget)`)
          break
        }
        const file = stale[index]
        try {
          const previous = state.stats.files[file.path]
          let result
          try {
            result = await scanSessionLog(file, { previous })
          } catch (error) {
            // A rewritten or truncated log cannot be continued; rebuild it.
            if (previous === undefined) throw error
            result = await scanSessionLog(file)
          }
          state.stats.files[file.path] = result.record
          run.bytes += result.bytes
          run.scanned += 1
          changed = true
        } catch (error) {
          run.warnings.push(`skipped ${clip(basename(file.path), 120)}: ${clip(error, 160)}`)
        }
        run.done = index + 1
        if (index % 3 === 2) await yieldLoop()
      }
      state.stats.root = sessionRoot
      state.stats.scannedAt = Date.now()
      state.stats.elapsedMs = Date.now() - started
      run.phase = 'ready'
      run.finishedAt = Date.now()
      if (changed) {
        try {
          await persist()
        } catch (error) {
          run.warnings.push(`could not save the statistics cache: ${clip(error, 160)}`)
        }
      }
    })().catch((error) => {
      run.phase = 'error'
      run.error = clip(error, 300)
    }).finally(() => {
      running = null
      lastCheck = Date.now()
      aggregate = null
    })
    return running
  }

  /** Cheap staleness check: re-list logs and rescan only what changed. */
  const refresh = (options = {}) => {
    const force = options.force === true
    if (running !== null) return running
    if (!force && Date.now() - lastCheck < config.statsMaxAgeMs) return Promise.resolve()
    lastCheck = Date.now()
    return schedule()
  }

  /** Kick a refresh after boot without delaying plugin activation. */
  const warm = () => {
    const timer = setTimeout(() => { void refresh({ force: false }) }, 1200)
    if (typeof timer.unref === 'function') timer.unref()
    return () => clearTimeout(timer)
  }

  return { snapshot, refresh, warm, scanRoot: root }
}

/* ------------------------------------------------------------------------- */
/* persisted state (archive manifest + statistics cache)                     */
/* ------------------------------------------------------------------------- */

function seedCategories() {
  return CATEGORY_KEYS.map(key => ({
    id: `seed-${key}`,
    name: DEFAULT_CATEGORY_NAMES[key] ?? key,
    source: 'seed',
    createdAt: 0,
  }))
}

function emptyState() {
  return {
    version: STATE_VERSION,
    roots: [],
    archive: [],
    stats: emptyStatsCache(),
    categories: seedCategories(),
    assignments: {},
    /** True while a pre-v3 state still needs its rule categories applied once. */
    categoriesSeeded: true,
  }
}

function normalizeArchiveRecord(raw) {
  if (raw === null || typeof raw !== 'object') return undefined
  const archivePath = typeof raw.archivePath === 'string' ? raw.archivePath : ''
  const root = typeof raw.root === 'string' ? raw.root : ''
  if (archivePath === '' || root === '' || !isAbsolute(archivePath)) return undefined
  const kind = raw.kind === 'bundle' ? 'bundle' : (raw.kind === 'flat' ? 'flat' : undefined)
  if (kind === undefined) return undefined
  const readme = normalizeReadmePlacement(raw.readme)
  return {
    id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : randomUUID(),
    name: typeof raw.name === 'string' && raw.name !== '' ? raw.name : basename(archivePath),
    description: typeof raw.description === 'string' ? raw.description : '',
    whenToUse: typeof raw.whenToUse === 'string' ? raw.whenToUse : '',
    source: typeof raw.source === 'string' ? raw.source : 'custom',
    provider: typeof raw.provider === 'string' ? raw.provider : 'filesystem',
    kind,
    root,
    /** The instruction file path the skill had before archiving (for display). */
    path: typeof raw.path === 'string' ? raw.path : '',
    /** Where the archived copy lives now. */
    archivePath,
    /** Where a restore puts it back. */
    restoreTo: typeof raw.restoreTo === 'string' && raw.restoreTo !== '' ? raw.restoreTo : '',
    /** Junction/symlink entries that resolved to this skill when it was archived. */
    linkedFrom: Array.isArray(raw.linkedFrom)
      ? [...new Set(raw.linkedFrom.filter(entry => typeof entry === 'string' && entry !== '' && isAbsolute(entry)))]
      : [],
    archivedAt: Number.isSafeInteger(raw.archivedAt) && raw.archivedAt > 0 ? raw.archivedAt : 0,
    mtimeMs: Number.isSafeInteger(raw.mtimeMs) && raw.mtimeMs > 0 ? raw.mtimeMs : 0,
    size: Number.isSafeInteger(raw.size) && raw.size >= 0 ? raw.size : 0,
    ...(readme !== undefined ? { readme } : {}),
  }
}

function normalizeState(raw) {
  const state = emptyState()
  if (raw === null || typeof raw !== 'object') return state
  if (Array.isArray(raw.roots)) {
    const seen = new Set()
    for (const entry of raw.roots) {
      if (entry === null || typeof entry !== 'object') continue
      const path = typeof entry.path === 'string' ? entry.path : ''
      if (path === '' || !isAbsolute(path)) continue
      const key = pathKey(path)
      if (seen.has(key)) continue
      seen.add(key)
      state.roots.push({ path, source: typeof entry.source === 'string' ? entry.source : 'custom' })
    }
  }
  if (Array.isArray(raw.archive)) {
    const seen = new Set()
    for (const entry of raw.archive) {
      const record = normalizeArchiveRecord(entry)
      if (record === undefined) continue
      const key = pathKey(record.archivePath)
      if (seen.has(key)) continue
      seen.add(key)
      state.archive.push(record)
    }
  }
  state.stats = normalizeStats(raw.stats)
  if (Array.isArray(raw.categories)) {
    const seenIds = new Set()
    const seenNames = new Set()
    const categories = []
    for (const entry of raw.categories) {
      if (entry === null || typeof entry !== 'object') continue
      const id = typeof entry.id === 'string' ? entry.id.trim() : ''
      const name = typeof entry.name === 'string' ? entry.name.trim() : ''
      if (id === '' || name === '' || name.length > 40) continue
      const lower = name.toLowerCase()
      if (seenIds.has(id) || seenNames.has(lower) || RESERVED_CATEGORY_NAMES.has(lower)) continue
      seenIds.add(id)
      seenNames.add(lower)
      const source = entry.source === 'auto' || entry.source === 'seed' ? entry.source : 'manual'
      categories.push({
        id,
        name,
        source,
        createdAt: Number.isSafeInteger(entry.createdAt) && entry.createdAt > 0 ? entry.createdAt : 0,
      })
    }
    state.categories = categories
    state.assignments = {}
    if (raw.assignments !== null && typeof raw.assignments === 'object' && !Array.isArray(raw.assignments)) {
      for (const [skillName, categoryId] of Object.entries(raw.assignments)) {
        if (skillName !== '' && typeof categoryId === 'string' && seenIds.has(categoryId)) {
          state.assignments[skillName] = categoryId
        }
      }
    }
    state.categoriesSeeded = raw.categoriesSeeded === true && categories.some(category => category.source === 'seed')
  }
  return state
}

async function loadState() {
  const file = stateFile()
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { state: emptyState(), file, error: null, created: true }
    return { state: emptyState(), file, error: `state file is unreadable: ${clip(error)}`, created: false }
  }
  try {
    return { state: normalizeState(JSON.parse(text)), file, error: null, created: false }
  } catch (error) {
    return { state: emptyState(), file, error: `state file is not valid JSON: ${clip(error)}`, created: false }
  }
}

async function saveState(state) {
  const file = stateFile()
  await mkdir(dirname(file), { recursive: true })
  const body = {
    version: STATE_VERSION,
    roots: state.roots,
    archive: state.archive,
    stats: state.stats,
    categories: state.categories,
    assignments: state.assignments,
    categoriesSeeded: state.categoriesSeeded === true,
  }
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temporary, `${JSON.stringify(body)}\n`, 'utf8')
  await rename(temporary, file)
  return file
}

/* ------------------------------------------------------------------------- */
/* category                                                                  */
/* ------------------------------------------------------------------------- */

function matchCategory(haystack) {
  if (haystack === '') return undefined
  const text = haystack.toLowerCase()
  for (const rule of CATEGORY_MATCHERS) {
    for (const test of rule.tests) {
      if (test(text)) return rule.key
    }
  }
  return undefined
}

function categoryOf(summary, frontmatter) {
  const declared = typeof frontmatter?.category === 'string' ? frontmatter.category.trim().toLowerCase() : ''
  if (declared !== '') {
    const aliased = CATEGORY_ALIASES.get(declared)
    if (aliased !== undefined) return aliased
    if (CATEGORY_ALIASES.has(declared)) return CATEGORY_ALIASES.get(declared)
  }
  const byName = matchCategory(String(summary.name ?? ''))
  if (byName !== undefined) return byName
  const prose = `${summary.description ?? ''}\n${summary.whenToUse ?? ''}`
  return matchCategory(prose) ?? 'other'
}

/* ------------------------------------------------------------------------- */
/* editable categories                                                       */
/* ------------------------------------------------------------------------- */

function cleanCategoryName(value) {
  if (typeof value !== 'string') return ''
  const name = value.replace(/\s+/g, ' ').trim()
  if (name === '' || name.length > 24) return ''
  return name
}

function requireCategoryName(value) {
  const name = cleanCategoryName(value)
  if (name === '') throw new ApiError(422, 'INVALID_CATEGORY', '类别名称需要 1–24 个字符')
  if (RESERVED_CATEGORY_NAMES.has(name.toLowerCase())) {
    throw new ApiError(422, 'INVALID_CATEGORY', `“${name}”是保留给未分类技能的名称`)
  }
  return name
}

function assertUniqueCategoryName(state, name, exceptId) {
  const lower = name.toLowerCase()
  const clash = state.categories.find(category => category.id !== exceptId && category.name.toLowerCase() === lower)
  if (clash !== undefined) throw new ApiError(409, 'CATEGORY_EXISTS', `已经有名为“${clash.name}”的类别`)
}

function assignmentFor(state, skillName) {
  const id = state.assignments[skillName]
  if (typeof id !== 'string' || id === '') return ''
  return state.categories.some(category => category.id === id) ? id : ''
}

function actionCategoryCreate(state, body) {
  const name = requireCategoryName(body.name)
  assertUniqueCategoryName(state, name, '')
  const category = { id: `cat-${randomUUID().slice(0, 8)}`, name, source: 'manual', createdAt: Date.now() }
  state.categories.push(category)
  return { category }
}

function actionCategoryRename(state, body) {
  const id = typeof body.id === 'string' ? body.id : ''
  const category = state.categories.find(entry => entry.id === id)
  if (category === undefined) throw new ApiError(404, 'NOT_FOUND', '这个类别已经不存在了')
  const name = requireCategoryName(body.name)
  assertUniqueCategoryName(state, name, id)
  category.name = name
  category.source = 'manual'
  return { category }
}

function actionCategoryDelete(state, body) {
  const id = typeof body.id === 'string' ? body.id : ''
  const category = state.categories.find(entry => entry.id === id)
  if (category === undefined) throw new ApiError(404, 'NOT_FOUND', '这个类别已经不存在了')
  state.categories = state.categories.filter(entry => entry.id !== id)
  let unassigned = 0
  for (const [skillName, categoryId] of Object.entries(state.assignments)) {
    if (categoryId === id) {
      delete state.assignments[skillName]
      unassigned += 1
    }
  }
  return { id, unassigned }
}

function actionCategoryAssign(state, body) {
  const skillName = requireName(body.name)
  const categoryId = typeof body.categoryId === 'string' ? body.categoryId : ''
  if (categoryId === '') {
    delete state.assignments[skillName]
    return { name: skillName, categoryId: '' }
  }
  if (!state.categories.some(category => category.id === categoryId)) {
    throw new ApiError(404, 'NOT_FOUND', '这个类别已经不存在了')
  }
  state.assignments[skillName] = categoryId
  return { name: skillName, categoryId }
}

const CLASSIFY_SYSTEM_PROMPT = [
  '你是技能分类助手。输入是一组本机技能，每行格式为「- 技能名: 描述」。',
  '请按用途把这些技能分成若干互不重叠的类别，要求：',
  '1. 类别名用简体中文，2–8 个字，具体、有辨识度（例如「课程作业」「文档排版」「数据处理」「开发调试」）；',
  '2. 每个类别 2–10 个技能，同类技能聚在一起；',
  '3. 每个技能必须且只能出现在一个类别里，技能名逐字照抄；',
  '4. 不要创建「未分类」「其他」这类兜底类别；',
  '5. 只输出一个 JSON 对象，不要解释，不要 Markdown 代码块。格式：',
  '{"groups":[{"name":"类别名","skills":["技能名1","技能名2"]}]}',
].join('\n')

function buildClassificationInput(skills) {
  return skills.map((skill) => {
    const description = String(skill.description ?? '').replace(/\s+/g, ' ').trim()
    return `- ${skill.name}: ${clip(description, 110)}`
  }).join('\n')
}

/** One independent default-model call used only for reclassification. */
async function streamClassification(ctx, text) {
  const llm = ctx.get('llm')
  if (llm === null || llm === undefined || typeof llm.stream !== 'function') {
    throw new ApiError(503, 'NO_LLM', '当前环境没有可用的模型服务，无法智能分类')
  }
  let selection = {}
  try {
    selection = ctx.get('agentDefaultModel')?.currentSelection?.() ?? {}
  } catch {
    selection = {}
  }
  const provider = typeof selection.provider === 'string' ? selection.provider : ''
  const model = typeof selection.model === 'string' ? selection.model : ''
  if (provider === '' || model === '') {
    throw new ApiError(503, 'NO_MODEL', '还没有设置默认模型，无法智能分类')
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('classification timeout')), 90000)
  let output = ''
  let finish = null
  try {
    const stream = llm.stream({
      provider,
      model,
      system: CLASSIFY_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: [{ type: 'text', text }] }],
      maxTokens: 4000,
      signal: controller.signal,
    })
    for await (const chunk of stream) {
      if (chunk === null || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') output += chunk.text
      else if (chunk.type === 'finish') finish = chunk.reason ?? null
    }
  } catch (error) {
    if (controller.signal.aborted) throw new ApiError(504, 'MODEL_TIMEOUT', '模型响应超时，请稍后重试')
    throw new ApiError(502, 'MODEL_FAILED', `模型调用失败：${clip(error?.message ?? error, 200)}`)
  } finally {
    clearTimeout(timer)
  }
  if (finish !== null && (finish.kind === 'error' || finish.kind === 'aborted')) {
    const detail = finish.failure?.message ?? finish.failure?.code ?? '未知错误'
    throw new ApiError(502, 'MODEL_FAILED', `模型调用失败：${clip(detail, 200)}`)
  }
  return { text: output, provider, model }
}

/** Parse the model's JSON; keep only known skill names, one group per skill. */
function parseClassification(rawText, knownNames) {
  let raw = String(rawText ?? '').trim()
  raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim()
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) throw new ApiError(502, 'BAD_MODEL_OUTPUT', '模型没有返回可解析的分类结果，请重试')
  let parsed
  try {
    parsed = JSON.parse(raw.slice(start, end + 1))
  } catch {
    throw new ApiError(502, 'BAD_MODEL_OUTPUT', '模型返回的分类结果不是合法 JSON，请重试')
  }
  const groups = Array.isArray(parsed?.groups) ? parsed.groups : []
  const used = new Set()
  const result = []
  for (const entry of groups) {
    if (entry === null || typeof entry !== 'object') continue
    const name = cleanCategoryName(typeof entry.name === 'string' ? entry.name : '')
    if (name === '' || RESERVED_CATEGORY_NAMES.has(name.toLowerCase())) continue
    let existing = result.find(group => group.name.toLowerCase() === name.toLowerCase())
    const members = Array.isArray(entry.skills) ? entry.skills : []
    for (const candidate of members) {
      const skillName = typeof candidate === 'string' ? candidate.trim() : ''
      if (skillName === '' || !knownNames.has(skillName) || used.has(skillName)) continue
      used.add(skillName)
      if (existing === undefined) {
        existing = { name, skills: [] }
        result.push(existing)
      }
      existing.skills.push(skillName)
    }
    if (result.length >= 30) break
  }
  return result.filter(group => group.skills.length > 0)
}

async function actionCategoryAuto(ctx, config, state) {
  const catalog = await collectCatalog(ctx, config)
  const skills = catalog.skills.map(summary => ({
    name: String(summary.name),
    description: typeof summary.description === 'string' ? summary.description : '',
  }))
  if (skills.length === 0) throw new ApiError(409, 'NO_SKILLS', '当前没有可分类的技能')
  const call = await streamClassification(ctx, `共 ${skills.length} 个技能：\n${buildClassificationInput(skills)}`)
  const groups = parseClassification(call.text, new Set(skills.map(skill => skill.name)))
  if (groups.length === 0) throw new ApiError(502, 'BAD_MODEL_OUTPUT', '模型没有给出有效的分类，请重试')
  const now = Date.now()
  const previous = new Map(state.categories.map(category => [category.name.trim().toLowerCase(), category]))
  const reused = new Set()
  const categories = []
  const assignments = {}
  for (const group of groups) {
    let category = previous.get(group.name.toLowerCase())
    if (category !== undefined && !reused.has(category.id)) {
      reused.add(category.id)
      category = { id: category.id, name: group.name, source: 'auto', createdAt: category.createdAt }
    } else {
      category = { id: `cat-${randomUUID().slice(0, 8)}`, name: group.name, source: 'auto', createdAt: now }
    }
    categories.push(category)
    for (const skillName of group.skills) assignments[skillName] = category.id
  }
  state.categories = categories
  state.assignments = assignments
  state.categoriesSeeded = false
  return { groups: categories.length, assigned: Object.keys(assignments).length, model: `${call.provider}/${call.model}` }
}

/* ------------------------------------------------------------------------- */
/* full-text preview and editing of a skill's instruction file               */
/* ------------------------------------------------------------------------- */

function hashText(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex').slice(0, 32)
}

/**
 * Resolve the instruction file for one skill. Active skills are always looked
 * up through the live catalog — the browser only sends a skill name, never a
 * path — and archived skills resolve to their archived copy (read-only).
 */
async function resolveContentTarget(ctx, config, state, skillName) {
  const name = requireName(skillName)
  const catalog = await collectCatalog(ctx, config)
  const summary = catalog.skills.find(skill => String(skill.name) === name)
  if (summary !== undefined) {
    const path = typeof summary.path === 'string' ? summary.path : ''
    const layout = describeLayout(path)
    if (layout === undefined) {
      return { name, exists: false, editable: false, reason: 'virtual', kind: 'virtual', path: '', root: '', archived: false }
    }
    const editable = isArchivable(summary, layout)
    return {
      name,
      exists: true,
      editable,
      reason: editable ? '' : 'readonly',
      kind: layout.kind,
      path: layout.file,
      root: layout.root,
      archived: false,
    }
  }
  const record = state.archive.find(entry => entry.name === name)
  if (record !== undefined) {
    return {
      name,
      exists: true,
      editable: false,
      reason: 'archived',
      kind: record.kind,
      path: record.kind === 'bundle' ? join(record.archivePath, 'SKILL.md') : record.archivePath,
      root: record.root,
      archived: true,
    }
  }
  throw new ApiError(404, 'NOT_FOUND', '技能不存在或已被移走')
}

async function handleContent(ctx, config, state, request) {
  if (request.method !== 'GET') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'GET is required')
  const url = new URL(request.url, 'http://localhost')
  const target = await resolveContentTarget(ctx, config, state, url.searchParams.get('name') ?? '')
  const summary = { ok: true, name: target.name, editable: target.editable, reason: target.reason, archived: target.archived, kind: target.kind, path: target.path, root: target.root, maxBytes: MAX_CONTENT_BYTES }
  if (target.exists === false) return json({ ...summary, exists: false })
  let info
  try {
    info = await stat(target.path)
  } catch (error) {
    if (error?.code === 'ENOENT') return json({ ...summary, exists: false, reason: target.reason === '' ? 'missing' : target.reason })
    throw new ApiError(500, 'READ_FAILED', `读取文件信息失败：${clip(error?.message ?? error, 200)}`)
  }
  if (!info.isFile()) return json({ ...summary, exists: false, editable: false, reason: 'missing' })
  if (info.size > MAX_CONTENT_BYTES) {
    throw new ApiError(413, 'TOO_LARGE', `文件有 ${info.size} 字节，超过预览与编辑上限 ${MAX_CONTENT_BYTES} 字节`)
  }
  let content
  try {
    content = await readFile(target.path, 'utf8')
  } catch (error) {
    throw new ApiError(500, 'READ_FAILED', `读取文件失败：${clip(error?.message ?? error, 200)}`)
  }
  return json({
    ...summary,
    exists: true,
    content,
    size: info.size,
    mtimeMs: Math.round(info.mtimeMs),
    hash: hashText(content),
  })
}

/** Temp file + rename, falling back to a direct rewrite when rename is blocked. */
async function writeFileTextAtomic(file, content) {
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    await writeFile(temporary, content, 'utf8')
  } catch (error) {
    throw new ApiError(500, 'WRITE_FAILED', `无法写入临时文件：${clip(error?.message ?? error, 200)}`)
  }
  try {
    await renameWithRetry(temporary, file)
  } catch {
    try {
      await writeFile(file, content, 'utf8')
    } catch (error) {
      await unlink(temporary).catch(() => {})
      throw new ApiError(500, 'WRITE_FAILED', `写入文件失败：${clip(error?.message ?? error, 200)}`)
    }
    await unlink(temporary).catch(() => {})
  }
}

async function actionSkillSave(ctx, config, state, body) {
  const target = await resolveContentTarget(ctx, config, state, body.name)
  if (target.exists === false) {
    if (target.reason === 'virtual') throw new ApiError(409, 'NOT_EDITABLE', '这个技能没有独立的指令文件，无法编辑')
    throw new ApiError(404, 'NOT_FOUND', '技能的指令文件已不存在')
  }
  if (target.archived === true) throw new ApiError(409, 'READ_ONLY', '已归档的技能不能直接编辑，请先恢复')
  if (target.editable !== true) throw new ApiError(403, 'READ_ONLY', '只读技能（来自已安装的包或内置目录）不能编辑')
  // Defense in depth: only the instruction file directly inside its own skill
  // root may be written, and never anything under node_modules.
  const rel = relative(target.root, target.path)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel) || insideNodeModules(target.path) || insideNodeModules(target.root)) {
    throw new ApiError(403, 'READ_ONLY', '拒绝写入技能目录之外的文件')
  }
  if (typeof body.content !== 'string') throw new ApiError(400, 'MISSING_CONTENT', 'content must be a string')
  const bytes = Buffer.byteLength(body.content, 'utf8')
  if (bytes > MAX_CONTENT_BYTES) throw new ApiError(413, 'TOO_LARGE', `内容有 ${bytes} 字节，超过编辑上限 ${MAX_CONTENT_BYTES} 字节`)
  let before
  try {
    before = await readFile(target.path, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') throw new ApiError(404, 'NOT_FOUND', '技能的指令文件已不存在')
    throw new ApiError(500, 'READ_FAILED', `读取文件失败：${clip(error?.message ?? error, 200)}`)
  }
  if (body.force !== true && (typeof body.baseHash !== 'string' || body.baseHash !== hashText(before))) {
    throw new ApiError(409, 'CONFLICT', '磁盘上的文件在打开后已被修改，请重新载入最新内容或确认覆盖')
  }
  await writeFileTextAtomic(target.path, body.content)
  let after
  try {
    after = await stat(target.path)
  } catch {
    after = undefined
  }
  return {
    name: target.name,
    path: target.path,
    size: after === undefined ? bytes : after.size,
    mtimeMs: after === undefined ? Date.now() : Math.round(after.mtimeMs),
    hash: hashText(body.content),
  }
}

/* ------------------------------------------------------------------------- */
/* save-and-commit: commit one skill's instruction file to its Git repository */
/* ------------------------------------------------------------------------- */

/** Upper bound for one commit invocation; pre-commit hooks can take a while. */
const GIT_COMMIT_TIMEOUT_MS = 60000

/** Pick the git executable: config.gitPath, then $DSH_GIT_PATH, then git on PATH / known locations. */
async function resolveCommitGitBinary(config) {
  const configured = typeof config?.gitPath === 'string' ? config.gitPath.trim() : ''
  if (configured !== '') return configured
  const fromEnv = typeof process.env.DSH_GIT_PATH === 'string' ? process.env.DSH_GIT_PATH.trim() : ''
  if (fromEnv !== '') return fromEnv
  for (const candidate of ['git', ...GIT_CANDIDATES]) {
    try {
      await execFileAsync(candidate, ['--version'], { timeout: 5000, windowsHide: true })
      return candidate
    } catch {
      // try the next candidate
    }
  }
  return 'git'
}

/** Environment for commit git commands: never prompt, no inherited repository overrides. */
function gitCommitEnvironment() {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }
  for (const key of [
    'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR',
    'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_PREFIX',
  ]) delete env[key]
  return env
}

/** Run one git command without a shell and resolve with its exit information. */
function runCommitGit(binary, args, cwd) {
  return new Promise((done) => {
    execFile(binary, args, {
      cwd,
      env: gitCommitEnvironment(),
      windowsHide: true,
      timeout: GIT_COMMIT_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024,
      encoding: 'utf8',
    }, (error, stdout, stderr) => {
      if (error === null || error === undefined) {
        done({ ok: true, code: 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), spawnError: null, failure: '' })
        return
      }
      const spawnError = error.code === 'ENOENT' || error.code === 'EACCES' ? error : null
      const code = typeof error.code === 'number' ? error.code : -1
      done({
        ok: false,
        code,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
        spawnError,
        failure: String(error.message ?? ''),
      })
    })
  })
}

/** One readable line from a git result, for an error message. */
function gitCommitDetail(result) {
  const text = (result.stderr || result.stdout || result.spawnError?.message || result.failure || '').trim()
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(line => line !== '')
  const meaningful = lines.find(line => !/^hint:/i.test(line)) ?? lines[0] ?? ''
  return meaningful.replace(/^fatal:\s*/i, '').slice(0, 300)
}

/** Whether git refused a path because an ignore rule matches it. */
function isIgnoredPathError(result) {
  return /ignored by one of your \.gitignore files/i.test(`${result.stderr}\n${result.stdout}`)
}

/**
 * Commit only the skill's instruction file to the Git repository that contains
 * it. The path is resolved from the live catalog by skill name (never supplied
 * by the browser), and only active, user-owned filesystem skills are allowed —
 * the same writable rule as skill.save. Never pushes, inits, changes config,
 * bypasses hooks, or touches other pending changes in the repository.
 */
async function commitSkillFile(ctx, config, state, body) {
  const target = await resolveContentTarget(ctx, config, state, body.name)
  if (target.exists === false) {
    if (target.reason === 'virtual') throw new ApiError(409, 'NOT_EDITABLE', '这个技能没有独立的指令文件，无法提交')
    throw new ApiError(404, 'NOT_FOUND', '技能的指令文件已不存在')
  }
  if (target.archived === true) throw new ApiError(409, 'READ_ONLY', '已归档的技能不能直接提交，请先恢复')
  if (target.editable !== true) throw new ApiError(403, 'READ_ONLY', '只读技能（来自已安装的包或内置目录）不能提交')
  const guardRel = relative(target.root, target.path)
  if (guardRel === '' || guardRel.startsWith('..') || isAbsolute(guardRel) || insideNodeModules(target.path) || insideNodeModules(target.root)) {
    throw new ApiError(403, 'READ_ONLY', '拒绝提交技能目录之外的文件')
  }
  const file = target.path
  const info = await statSafe(file)
  if (info === undefined || !info.isFile()) throw new ApiError(404, 'NOT_FOUND', '技能的指令文件已不存在')
  const git = await resolveCommitGitBinary(config)
  const dir = dirname(file)

  const top = await runCommitGit(git, ['-C', dir, 'rev-parse', '--show-toplevel'], dir)
  if (!top.ok) {
    if (top.spawnError) throw new ApiError(503, 'GIT_UNAVAILABLE', `未找到可用的 git：${gitCommitDetail(top) || git}`)
    if (!/not a git repository/i.test(`${top.stderr}\n${top.stdout}`) && top.code !== 128) {
      throw new ApiError(500, 'GIT_FAILED', gitCommitDetail(top) || 'git rev-parse failed')
    }
    throw new ApiError(409, 'NOT_A_GIT_REPO', '该文件不在 Git 仓库中')
  }
  const topLine = top.stdout.trim().split(/\r?\n/)[0] ?? ''
  const repoRoot = topLine === '' ? '' : resolve(topLine)
  const rel = repoRoot === '' ? '' : relative(repoRoot, file).split('\\').join('/')
  if (repoRoot === '' || rel === '' || rel === '..' || rel.startsWith('../') || pathKey(resolve(repoRoot, rel)) !== pathKey(file)) {
    throw new ApiError(409, 'NOT_A_GIT_REPO', '该文件不在 Git 仓库中')
  }
  const inRepo = (args) => runCommitGit(git, ['-C', repoRoot, ...args], dir)

  // Decide by the index, not by `check-ignore`: that command never reports a
  // tracked path, yet `git add` still refuses an ignored ancestor directory
  // unless forced.
  const trackedResult = await inRepo(['ls-files', '--error-unmatch', '--', rel])
  const tracked = trackedResult.ok
  if (!tracked) {
    const ignored = await inRepo(['check-ignore', '--quiet', '--', rel])
    if (ignored.ok) throw new ApiError(409, 'GIT_IGNORED', '该文件被 .gitignore 忽略')
    if (ignored.code !== 1) throw new ApiError(500, 'GIT_FAILED', gitCommitDetail(ignored) || 'git check-ignore failed')
  }

  const status = await inRepo(['-c', 'core.quotepath=false', 'status', '--porcelain=v1', '--untracked-files=all', '--', rel])
  if (!status.ok) throw new ApiError(500, 'GIT_FAILED', gitCommitDetail(status) || 'git status failed')
  const changes = status.stdout.split(/\r?\n/).filter(line => line !== '')
  if (changes.length === 0) return { committed: false, reason: 'clean', repoRoot, relativePath: rel }
  if (changes.some(line => /^(DD|AU|UD|UA|DU|AA|UU) /.test(line))) {
    throw new ApiError(409, 'GIT_UNMERGED', '该文件有未解决的合并冲突')
  }

  // `-f` only overrides the ignore refusal for an already tracked path; an
  // untracked ignored file was rejected above and can never be added here.
  const added = await inRepo(tracked ? ['add', '-f', '--', rel] : ['add', '--', rel])
  if (!added.ok) {
    if (isIgnoredPathError(added)) throw new ApiError(409, 'GIT_IGNORED', '该文件被 .gitignore 忽略')
    throw new ApiError(500, 'GIT_FAILED', gitCommitDetail(added) || 'git add failed')
  }

  const message = `docs: ${tracked ? '更新' : '新增'} ${rel}`
  const committed = await inRepo(['commit', '-m', message, '--', rel])
  if (!committed.ok) {
    const detail = gitCommitDetail(committed)
    if (/nothing (added )?to commit|no changes added to commit/i.test(`${detail} ${committed.stdout}`)) {
      return { committed: false, reason: 'clean', repoRoot, relativePath: rel }
    }
    if (isIgnoredPathError(committed)) throw new ApiError(409, 'GIT_IGNORED', '该文件被 .gitignore 忽略')
    if (committed.spawnError) throw new ApiError(503, 'GIT_UNAVAILABLE', `未找到可用的 git：${detail}`)
    throw new ApiError(500, 'GIT_FAILED', detail || 'git commit failed')
  }
  const head = await inRepo(['rev-parse', '--short', 'HEAD'])
  return {
    committed: true,
    reason: 'committed',
    hash: head.ok ? head.stdout.trim() : '',
    message,
    repoRoot,
    relativePath: rel,
  }
}

/** Default-model availability surfaced to the browser for the classify button. */
function describeAi(ctx) {
  const info = { available: false, provider: '', model: '' }
  try {
    const llm = ctx.get('llm')
    const selection = ctx.get('agentDefaultModel')?.currentSelection?.() ?? {}
    info.provider = typeof selection.provider === 'string' ? selection.provider : ''
    info.model = typeof selection.model === 'string' ? selection.model : ''
    info.available = llm !== null && llm !== undefined && typeof llm.stream === 'function'
      && info.provider !== '' && info.model !== ''
  } catch {
    // Optional services: the button stays disabled.
  }
  return info
}

/* ------------------------------------------------------------------------- */
/* catalog                                                                   */
/* ------------------------------------------------------------------------- */

/** Live agents with a session cwd, de-duplicated by cwd (first agent wins). */
function agentScopes(ctx) {
  const scopes = []
  try {
    const registry = ctx.get('agents')
    if (registry === null || typeof registry !== 'object' || typeof registry.list !== 'function') return scopes
    const seen = new Set()
    for (const agent of registry.list()) {
      const cwd = typeof agent?.session?.header?.cwd === 'string' ? agent.session.header.cwd : ''
      if (cwd === '') continue
      const key = pathKey(cwd)
      if (seen.has(key)) continue
      seen.add(key)
      scopes.push({ agent, cwd })
    }
  } catch {
    return scopes
  }
  return scopes
}

function summarizeSource(summary) {
  const source = typeof summary.source === 'string' && summary.source !== '' ? summary.source : 'custom'
  return source
}

/** Coarse source classes understood by the browser half. */
const SOURCE_KINDS = {
  'user-dsh': 'user',
  'user-agents': 'shared',
  'project-dsh': 'project',
  'project-agents': 'projectShared',
  custom: 'custom',
  bundled: 'bundled',
  runtime: 'plugin',
}

function sourceKindOf(source) {
  return SOURCE_KINDS[source] ?? 'unknown'
}

/** `…/node_modules/@scope/pkg/...` -> `@scope/pkg`; empty when not packaged. */
function packageNameFromPath(path) {
  if (typeof path !== 'string' || path === '') return ''
  const parts = path.split(/[\\/]+/)
  const index = parts.lastIndexOf('node_modules')
  if (index === -1 || index >= parts.length - 1) return ''
  const first = parts[index + 1]
  if (first.startsWith('@') && index + 2 < parts.length) return `${first}/${parts[index + 2]}`
  return first
}

/** Short human label for a skill root: `data/skills`, `skills-src`, … */
function rootHint(root) {
  if (typeof root !== 'string' || root === '') return ''
  const parts = root.split(/[\\/]+/).filter(part => part !== '')
  if (parts.length === 0) return root
  const base = parts[parts.length - 1]
  const parent = parts[parts.length - 2]
  if (base.toLowerCase() === 'skills' && parent !== undefined && parent !== '') return `${parent}/skills`
  return base
}

/**
 * Where a skill actually lives: raw source class, real root, a short root or
 * package label, and (for junctioned skills) the links pointing at it. The
 * registry reports resolved paths, so a skill inside a junctioned directory
 * would otherwise look like it comes from somewhere else.
 */
async function describeSourceInfo(state, summary, layout) {
  const source = summarizeSource(summary)
  let kind = sourceKindOf(source)
  const provider = typeof summary.provider === 'string' ? summary.provider : ''
  if (layout === undefined) {
    // Virtual skills have no instruction-file path, but runtime registrations
    // may still carry a resourceBase directory (for example a plugin package
    // in node_modules). Use it to name the real owner instead of a bare label.
    const base = summary.resourceBase
    const baseDir = base !== null && typeof base === 'object' && base.kind === 'directory'
      && typeof base.path === 'string' && base.path !== ''
      ? base.path
      : ''
    const packageName = packageNameFromPath(baseDir)
    if (packageName !== '') {
      return {
        kind: 'plugin',
        root: baseDir,
        hint: packageName.split('/').pop(),
        packageName,
        linkedFrom: [],
      }
    }
    const named = provider !== '' && provider !== 'runtime'
    return {
      kind: named ? 'plugin' : 'bundled',
      root: baseDir,
      hint: named ? provider : (baseDir === '' ? '' : rootHint(baseDir)),
      packageName: '',
      linkedFrom: [],
    }
  }
  const packageName = packageNameFromPath(layout.root)
  let linkedFrom = []
  if (packageName !== '') {
    kind = 'package'
  } else {
    linkedFrom = await findSourceLinks(state, String(summary.name), layout)
    if (kind === 'bundled') kind = 'plugin'
  }
  return {
    kind,
    root: layout.root,
    hint: packageName !== '' ? packageName.split('/').pop() : rootHint(layout.root),
    packageName,
    linkedFrom,
  }
}

/** Same descriptor for an archived record (its files now live in `_archived`). */
function sourceInfoForArchive(record) {
  const source = typeof record.source === 'string' ? record.source : ''
  let kind = sourceKindOf(source)
  const packageName = packageNameFromPath(record.path ?? '')
  if (packageName !== '') kind = 'package'
  const provider = typeof record.provider === 'string' ? record.provider : ''
  if (kind === 'bundled') kind = provider !== '' && provider !== 'runtime' ? 'plugin' : 'bundled'
  return {
    kind,
    root: typeof record.root === 'string' ? record.root : '',
    hint: packageName !== '' ? packageName.split('/').pop() : rootHint(record.root ?? ''),
    packageName,
    linkedFrom: Array.isArray(record.linkedFrom) ? record.linkedFrom.slice() : [],
  }
}

/** Junction/symlink entries in other known roots that resolve to this skill. */
async function findSourceLinks(state, name, layout) {
  const target = layout.kind === 'bundle' ? layout.directory : layout.file
  let targetKey
  try {
    targetKey = pathKey(await realpath(target))
  } catch {
    return []
  }
  const roots = new Map()
  for (const root of [...state.roots, ...defaultRoots()]) roots.set(pathKey(root.path), root.path)
  const links = []
  for (const root of roots.values()) {
    if (pathKey(root) === pathKey(layout.root)) continue
    const candidate = join(root, layout.kind === 'bundle' ? name : `${name}.md`)
    const info = await lstatSafe(candidate)
    if (info === undefined || !info.isSymbolicLink()) continue
    try {
      if (pathKey(await realpath(candidate)) === targetKey) links.push(candidate)
    } catch {
      // Dangling link: not a route to this skill.
    }
  }
  return links
}

function mergeSnapshot(index, snapshot) {
  for (const summary of snapshot?.skills ?? []) {
    if (summary === null || typeof summary !== 'object') continue
    const skillName = typeof summary.name === 'string' ? summary.name : ''
    if (skillName === '' || index.has(skillName)) continue
    index.set(skillName, summary)
  }
}

/**
 * Read the live catalog. With live agents the snapshot is scoped per agent so
 * preset-layer skills are included; without one the global layer is read.
 */
async function collectCatalog(ctx, config, signal) {
  const index = new Map()
  const warnings = []
  const scopes = agentScopes(ctx).slice(0, config.maxAgents)
  let complete = true
  let scopeKind = 'global'

  const readOne = async (cwd, scope) => {
    const timeout = AbortSignal.timeout(config.snapshotTimeoutMs)
    const options = { cwd, scope, signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]) }
    try {
      const snapshot = await ctx.skills.snapshot(options)
      if (snapshot === null || typeof snapshot !== 'object') {
        warnings.push(`snapshot for ${clip(cwd ?? '(global)', 160)} returned no observation`)
        complete = false
        return
      }
      if (snapshot.complete === false) complete = false
      mergeSnapshot(index, snapshot)
    } catch (error) {
      complete = false
      warnings.push(`skill discovery failed for ${clip(cwd ?? '(global)', 160)}: ${clip(error, 200)}`)
    }
  }

  if (scopes.length > 0) {
    scopeKind = 'agents'
    for (const scope of scopes) await readOne(scope.cwd, scope.agent)
  } else {
    await readOne(undefined, undefined)
  }

  return { skills: [...index.values()], complete, warnings, scopeKind, scopes: scopes.map(scope => scope.cwd) }
}

/** Whether this plugin may move the skill's files. */
function isArchivable(summary, layout) {
  if (layout === undefined) return false
  if (!FILESYSTEM_SOURCES.has(summarizeSource(summary))) return false
  if (!isAbsolute(layout.root)) return false
  if (insideNodeModules(layout.root)) return false
  return true
}

/**
 * Derive the on-disk layout of a discovered skill:
 *   bundle -> <root>/<name>/SKILL.md
 *   flat   -> <root>/<name>.md
 */
function describeLayout(path) {
  if (typeof path !== 'string' || path === '' || !isAbsolute(path)) return undefined
  const file = basename(path)
  const lower = file.toLowerCase()
  if (lower === 'skill.md') {
    const directory = dirname(path)
    return { kind: 'bundle', file: path, directory, root: dirname(directory) }
  }
  if (lower.endsWith('.md')) {
    return { kind: 'flat', file: path, directory: dirname(path), root: dirname(path) }
  }
  return undefined
}

/**
 * Find junction/symlink entries under known skill roots that resolve to the
 * same real path as `targetPath`. The registry reports resolved paths, so a
 * junctioned skill is archived by moving the REAL directory; these links are
 * recorded so that a permanent delete can clean up the dangling link afterwards,
 * and so the panel can explain where else the skill is reachable from.
 */
async function findLinkEntries(targetPath, entryName, state) {
  let resolved
  try {
    resolved = pathKey(await realpath(targetPath))
  } catch {
    return []
  }
  const roots = new Set()
  for (const root of state.roots) roots.add(root.path)
  for (const root of defaultRoots()) roots.add(root.path)
  const found = []
  for (const root of roots) {
    const linkPath = join(root, entryName)
    const info = await lstatSafe(linkPath)
    if (info === undefined || !info.isSymbolicLink()) continue
    let linkReal
    try {
      linkReal = pathKey(await realpath(linkPath))
    } catch {
      continue
    }
    if (linkReal === resolved) found.push({ root, linkPath })
  }
  return found
}

/** Remove a link left dangling by a permanent delete. */
async function pruneDanglingLinks(paths) {
  const removed = []
  for (const path of paths) {
    if (typeof path !== 'string' || path === '' || !isAbsolute(path)) continue
    const info = await lstatSafe(path)
    if (info === undefined || !info.isSymbolicLink()) continue
    try {
      await stat(path)
      continue
    } catch {
      // Dangling: fall through and unlink.
    }
    try {
      await unlink(path)
      removed.push(path)
    } catch {
      // A locked link is left for the user to handle.
    }
  }
  return removed
}

/* ------------------------------------------------------------------------- */
/* archive scanning                                                          */
/* ------------------------------------------------------------------------- */

function defaultRoots() {
  return [
    { path: join(dshHome(), 'skills'), source: 'user-dsh' },
    { path: join(agentsHome(), 'skills'), source: 'user-agents' },
  ]
}

function rememberRoot(state, path, source) {
  if (typeof path !== 'string' || path === '' || !isAbsolute(path)) return false
  const key = pathKey(path)
  if (state.roots.some(root => pathKey(root.path) === key)) return false
  state.roots.push({ path, source: typeof source === 'string' ? source : 'custom' })
  return true
}

/**
 * List archived entries under every known root, then reconcile them with the
 * manifest. A scan-only entry (manifest lost, files moved by hand) is kept so
 * the Archived view stays truthful and can restore or delete it.
 */
async function listArchived(state) {
  const records = new Map()
  for (const record of state.archive) records.set(pathKey(record.archivePath), record)
  const missing = new Set()

  const roots = new Map()
  for (const root of [...state.roots, ...defaultRoots()]) {
    const key = pathKey(root.path)
    if (!roots.has(key)) roots.set(key, { path: root.path, source: root.source })
  }

  for (const root of roots.values()) {
    const directory = join(root.path, ARCHIVE_DIR)
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = join(directory, entry.name)
      let layout
      if (entry.isDirectory()) {
        layout = { kind: 'bundle', file: join(full, 'SKILL.md'), root: root.path }
      } else if (entry.isSymbolicLink()) {
        // An archived junction/symlink still counts as a bundle when it points at a directory.
        const target = await statSafe(full)
        if (target !== undefined && target.isDirectory()) {
          layout = { kind: 'bundle', file: join(full, 'SKILL.md'), root: root.path }
        } else if (entry.name.toLowerCase().endsWith('.md')) {
          layout = { kind: 'flat', file: full, root: root.path }
        }
      } else if (entry.name.toLowerCase().endsWith('.md')) {
        layout = { kind: 'flat', file: full, root: root.path }
      }
      if (layout === undefined) continue
      const info = await statSafe(layout.file)
      const key = pathKey(full)
      const known = records.get(key)
      if (known !== undefined) {
        if (info === undefined) missing.add(key)
        else known.size = info.size
        continue
      }
      const frontmatter = info === undefined ? {} : await readSkillFrontmatter(layout.file)
      const recordName = typeof frontmatter.name === 'string' && frontmatter.name !== ''
        ? frontmatter.name
        : (layout.kind === 'bundle' ? entry.name : entry.name.replace(/\.md$/i, ''))
      const originalPath = layout.kind === 'bundle'
        ? join(root.path, entry.name, 'SKILL.md')
        : join(root.path, entry.name)
      records.set(key, {
        id: randomUUID(),
        name: recordName,
        description: typeof frontmatter.description === 'string' ? frontmatter.description : '',
        whenToUse: typeof frontmatter.whenToUse === 'string' ? frontmatter.whenToUse : '',
        source: root.source,
        provider: 'filesystem',
        kind: layout.kind,
        root: root.path,
        path: originalPath,
        archivePath: full,
        restoreTo: layout.kind === 'bundle' ? join(root.path, entry.name) : originalPath,
        linkedFrom: [],
        archivedAt: info === undefined ? 0 : Math.round(info.mtimeMs),
        mtimeMs: info === undefined ? 0 : Math.round(info.mtimeMs),
        size: info === undefined ? 0 : info.size,
        scanned: true,
      })
    }
  }

  for (const [key, record] of records) {
    if (missing.has(key)) record.missing = true
  }

  // Adopt scan-only discoveries into the manifest so restore/delete can address
  // them, and drop the transient scan/missing markers from the persisted shape.
  const before = JSON.stringify(state.archive)
  state.archive = [...records.values()].map((record) => {
    const copy = { ...record }
    delete copy.scanned
    delete copy.missing
    return copy
  })
  const changed = JSON.stringify(state.archive) !== before
  return { records: [...records.values()], changed }
}

/* ------------------------------------------------------------------------- */
/* inventory                                                                 */
/* ------------------------------------------------------------------------- */

async function enrichSkill(state, summary, usage, frontmatter) {
  const path = typeof summary.path === 'string' ? summary.path : ''
  const layout = describeLayout(path)
  const info = layout === undefined ? undefined : await statSafe(layout.file)
  const skillName = String(summary.name)
  const sourceInfo = await describeSourceInfo(state, summary, layout)
  return {
    name: skillName,
    description: typeof summary.description === 'string' ? summary.description : '',
    whenToUse: typeof summary.whenToUse === 'string' ? summary.whenToUse : '',
    source: summarizeSource(summary),
    sourceInfo,
    provider: typeof summary.provider === 'string' ? summary.provider : '',
    path,
    kind: layout?.kind ?? 'virtual',
    root: layout?.root ?? '',
    directory: layout?.directory ?? '',
    archiveRoot: layout === undefined ? '' : join(layout.root, ARCHIVE_DIR),
    archivable: isArchivable(summary, layout),
    invocation: {
      model: summary.invocation?.modelInvocable !== false,
      user: summary.invocation?.userInvocable !== false,
    },
    category: categoryOf(summary, frontmatter),
    declaredCategory: typeof frontmatter?.category === 'string' ? frontmatter.category : '',
    mtimeMs: info === undefined ? 0 : Math.round(info.mtimeMs),
    birthtimeMs: info === undefined ? 0 : Math.round(info.birthtimeMs ?? 0),
    size: info === undefined ? 0 : info.size,
    usage,
  }
}

function countByCategory(skills) {
  const counts = Object.fromEntries(CATEGORY_KEYS.map(key => [key, 0]))
  for (const skill of skills) counts[skill.category] = (counts[skill.category] ?? 0) + 1
  return counts
}

function countBySource(skills) {
  const counts = {}
  for (const key of SOURCE_KEYS) counts[key] = 0
  for (const skill of skills) counts[skill.source] = (counts[skill.source] ?? 0) + 1
  return counts
}

async function buildInventory(ctx, config, state, stats, options) {
  const catalog = await collectCatalog(ctx, config, options?.signal)
  const skills = []
  let rootsChanged = false
  const usageMap = stats.skills ?? {}

  for (const summary of catalog.skills) {
    const skillName = String(summary.name)
    const frontmatter = typeof summary.path === 'string' && summary.path !== ''
      ? await readSkillFrontmatter(summary.path)
      : {}
    const usage = usageMap[skillName] ?? zeroUsage()
    const skill = await enrichSkill(state, summary, usage, frontmatter)
    if (skill.root !== '') rootsChanged = rememberRoot(state, skill.root, skill.source) || rootsChanged
    skills.push(skill)
  }

  const archivedScan = await listArchived(state)
  const archived = archivedScan.records
  if (archivedScan.changed) rootsChanged = true
  for (const record of archived) {
    record.category = categoryOf(record)
    record.usage = usageMap[record.name] ?? zeroUsage()
    record.sourceInfo = sourceInfoForArchive(record)
    rootsChanged = rememberRoot(state, record.root, record.source) || rootsChanged
  }

  // One-time migration: a pre-v3 state keeps the rule-based groups by turning
  // them into ordinary editable categories and assignments, then never
  // recomputes them again.
  let categoriesChanged = false
  if (state.categoriesSeeded === true) {
    const known = new Set(state.categories.map(category => category.id))
    for (const skill of skills) {
      if (state.assignments[skill.name] === undefined) {
        const seedId = `seed-${skill.category}`
        if (known.has(seedId)) state.assignments[skill.name] = seedId
      }
    }
    state.categoriesSeeded = false
    categoriesChanged = true
  }
  for (const skill of skills) skill.categoryId = assignmentFor(state, skill.name)
  for (const record of archived) record.categoryId = assignmentFor(state, record.name)

  if (rootsChanged || categoriesChanged) {
    try {
      await saveState(state)
    } catch {
      // Persisting the root list is an optimization; the inventory stays valid.
    }
  }

  return {
    ok: true,
    generatedAt: Date.now(),
    stateFile: stateFile(),
    catalog: {
      complete: catalog.complete,
      scope: catalog.scopeKind,
      scopes: catalog.scopes,
      warnings: catalog.warnings,
    },
    categories: state.categories.map(category => ({ id: category.id, name: category.name, source: category.source })),
    ai: describeAi(ctx),
    skills: skills.sort((left, right) => left.name.localeCompare(right.name)),
    archived: archived.sort((left, right) => right.archivedAt - left.archivedAt),
    roots: state.roots,
    stats: {
      ...stats,
      // The per-skill map is already attached to each row; keep the payload small.
      skills: undefined,
    },
    files: {
      stateFile: stateFile(),
    },
  }
}

/* ------------------------------------------------------------------------- */
/* action handling                                                           */
/* ------------------------------------------------------------------------- */

function json(body, status = 200) {
  return Response.json(body, { status, headers: NO_STORE })
}

function fail(error) {
  if (error instanceof ApiError) {
    return json({ ok: false, code: error.code, error: error.message }, error.status)
  }
  const message = clip(error instanceof Error ? error.message : String(error))
  return json({ ok: false, code: 'INTERNAL', error: message }, 500)
}

async function readBody(request) {
  let body
  try {
    body = await request.json()
  } catch {
    throw new ApiError(400, 'BAD_JSON', 'request body must be a JSON object')
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(400, 'BAD_JSON', 'request body must be a JSON object')
  }
  return body
}

function requireName(value) {
  if (typeof value !== 'string' || value.trim() === '' || value.length > 200) {
    throw new ApiError(422, 'INVALID_NAME', 'a skill name is required')
  }
  return value.trim()
}

function uniqueArchiveName(name, attempt) {
  if (attempt === 0) return name
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
  const suffix = `--${stamp}-${attempt}`
  const lower = name.toLowerCase()
  if (lower.endsWith('.md')) return `${name.slice(0, -3)}${suffix}.md`
  return `${name}${suffix}`
}

/* ------------------------------------------------------------------------- */
/* skill-root README sync                                                    */
/*                                                                           */
/* A skill root may carry a README with a `## 技能一览` section: a summary    */
/* line with enabled/archived counts, one markdown table per curated group,  */
/* and a `### 停用技能` paragraph listing archived names. Archive, restore and */
/* delete keep that list in sync without touching any other prose.           */
/* ------------------------------------------------------------------------- */

const README_ENABLED_HEADING_RE = /^##\s+技能一览/
const README_ARCHIVED_HEADING_RE = /^###\s*停用技能/
const README_SKILL_ROW_RE = /^\|\s*`([^`]+)`\s*\|/
const README_ARCHIVED_LINE_RE = /（\d{4}-\d{2}-\d{2}：\d+\s*个）/

/** Local calendar day used in the README snapshot notes. */
function localDateStamp(now = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** Placement of a README table row, kept on the archive record for restore. */
function normalizeReadmePlacement(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const section = typeof raw.section === 'string' ? raw.section.trim() : ''
  const row = typeof raw.row === 'string' ? raw.row : ''
  if (section === '' || row === '' || !Number.isInteger(raw.sectionIndex) || raw.sectionIndex < 0
    || !Number.isInteger(raw.rowIndex) || raw.rowIndex < 0) return undefined
  return { section, sectionIndex: raw.sectionIndex, rowIndex: raw.rowIndex, row }
}

function looksLikeArchivedListLine(line) {
  const match = README_ARCHIVED_LINE_RE.exec(line)
  if (match !== null) return line.slice(match.index + match[0].length).trim() === '。'
  return /^`[^`]+`(?:、`[^`]+`)*。?$/.test(line.trim())
}

function parseArchivedNames(line) {
  const match = README_ARCHIVED_LINE_RE.exec(line)
  const head = match === null ? line : line.slice(0, match.index)
  return [...head.matchAll(/`([^`]+)`/g)]
    .map(found => found[1])
    .filter(name => name !== '' && !name.includes('/'))
}

function archivedListLine(names, date) {
  const list = names.map(name => `\`${name}\``).join('、')
  return `${list}（${date}：${names.length} 个）。`
}

/** Locate the managed parts of a skill README (line indices in normalized LF text). */
function splitSkillsReadme(lines) {
  const h2 = lines.findIndex(line => README_ENABLED_HEADING_RE.test(line))
  if (h2 === -1) return undefined
  let h2End = lines.findIndex((line, index) => index > h2 && /^##\s+/.test(line))
  if (h2End === -1) h2End = lines.length
  const archHeading = lines.findIndex((line, index) => index > h2 && index < h2End && README_ARCHIVED_HEADING_RE.test(line))
  const enabledEnd = archHeading === -1 ? h2End : archHeading
  const starts = []
  for (let index = h2 + 1; index < enabledEnd; index += 1) {
    const heading = /^###\s+(.+?)\s*$/.exec(lines[index])
    if (heading !== null) starts.push({ title: heading[1], headingIndex: index })
  }
  const sections = starts.map((entry, position) => {
    const nextIndex = position + 1 < starts.length ? starts[position + 1].headingIndex : enabledEnd
    const rows = []
    for (let index = entry.headingIndex + 1; index < nextIndex; index += 1) {
      const row = README_SKILL_ROW_RE.exec(lines[index])
      if (row !== null) rows.push({ name: row[1], index, line: lines[index] })
    }
    return { title: entry.title, headingIndex: entry.headingIndex, nextIndex, rows }
  })
  let archivedLine = -1
  if (archHeading !== -1) {
    for (let index = archHeading + 1; index < h2End; index += 1) {
      if (lines[index].trim() === '') continue
      if (looksLikeArchivedListLine(lines[index])) archivedLine = index
      break
    }
  }
  return {
    h2,
    h2End,
    archHeading,
    enabledEnd,
    sections,
    archivedLine,
    archivedNames: archivedLine === -1 ? [] : parseArchivedNames(lines[archivedLine]),
  }
}

/** Index just before the trailing blank lines / `---` separator of a region. */
function readmeInsertionIndexBefore(lines, boundary, floor) {
  let at = boundary
  while (at > floor && (lines[at - 1].trim() === '' || lines[at - 1].trim() === '---')) at -= 1
  return at
}

/** A new `### <section>` block with blank-line separation from its neighbours. */
function readmeSectionBlock(lines, at, title, rowLine) {
  const block = [`### ${title}`, '', '| 技能 | 用途 |', '|---|---|', rowLine]
  if (at > 0 && lines[at - 1].trim() !== '') block.unshift('')
  if (at >= lines.length || lines[at].trim() !== '') block.push('')
  return block
}

/** Write the archived-names paragraph (or create the section when absent). */
function writeReadmeArchivedList(lines, state, names, date) {
  const line = archivedListLine(names, date)
  if (state.archHeading !== -1) {
    if (state.archivedLine !== -1) {
      const changed = lines[state.archivedLine] !== line
      lines[state.archivedLine] = line
      return changed
    }
    let at = state.archHeading + 1
    while (at < state.h2End && lines[at].trim() === '') at += 1
    if (at === state.archHeading + 1) lines.splice(at, 0, '', line)
    else lines.splice(at, 0, line)
    return true
  }
  const at = readmeInsertionIndexBefore(lines, state.h2End, state.h2 + 1)
  const block = ['', '### 停用技能（`_archived/`，不加载）', '', line]
  if (at < lines.length && lines[at].trim() !== '') block.push('')
  lines.splice(at, 0, ...block)
  return true
}

function updateReadmeCounts(lines, enabled, archived) {
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (/^>\s*\*\*/.test(line) && line.includes('个本地技能') && line.includes('个停用技能')) {
      lines[index] = line
        .replace(/启用\s*\d+\s*个本地技能/, `启用 ${enabled} 个本地技能`)
        .replace(/另有\s*\d+\s*个停用技能/, `另有 ${archived} 个停用技能`)
    }
    if (README_ENABLED_HEADING_RE.test(line)) {
      lines[index] = line.replace(/启用\s*\d+\s*个/, `启用 ${enabled} 个`)
    }
  }
}

function readmeCellText(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|')
  if (text === '') return '—'
  return text.length > 120 ? `${text.slice(0, 119)}…` : text
}

/** The table row a restored skill gets: the original row, else one from its description. */
function readmeRowLineFor(name, placement, description) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (placement !== undefined && placement !== null
    && typeof placement.section === 'string' && placement.section.trim() !== ''
    && typeof placement.row === 'string' && new RegExp(`^\\|\\s*\`${escaped}\`\\s*\\|`).test(placement.row)) {
    return {
      section: placement.section.trim(),
      rowIndex: Number.isInteger(placement.rowIndex) && placement.rowIndex > 0 ? placement.rowIndex : 0,
      sectionIndex: Number.isInteger(placement.sectionIndex) && placement.sectionIndex >= 0 ? placement.sectionIndex : undefined,
      row: placement.row,
    }
  }
  return { section: '其他', rowIndex: Number.MAX_SAFE_INTEGER, sectionIndex: undefined, row: `| \`${name}\` | ${readmeCellText(description)} |` }
}

/**
 * Update one skill root's README for an archive / restore / delete change.
 * Returns the new text plus the enabled/archived counts; untouched prose,
 * line endings and encoding markers are preserved.
 */
function updateSkillsReadme(text, change) {
  const kind = change?.kind
  const name = typeof change?.name === 'string' ? change.name.trim() : ''
  if ((kind !== 'archive' && kind !== 'restore' && kind !== 'delete') || name === '') {
    return { text: typeof text === 'string' ? text : '', changed: false, reason: 'unmanaged' }
  }
  const date = typeof change.date === 'string' && change.date !== '' ? change.date : localDateStamp()
  const source = typeof text === 'string' ? text : ''
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : ''
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  const lines = source.slice(bom.length).replace(/\r\n/g, '\n').split('\n')
  const state = splitSkillsReadme(lines)
  if (state === undefined) return { text: source, changed: false, reason: 'unmanaged' }
  let enabled = state.sections.reduce((total, section) => total + section.rows.length, 0)
  let archived = state.archivedNames.length
  let changed = false
  let placement

  if (kind === 'archive') {
    // Find the row before touching the archived list; those edits always land
    // after the enabled area, so the row indices stay valid.
    let found
    for (let sectionIndex = 0; sectionIndex < state.sections.length && found === undefined; sectionIndex += 1) {
      const section = state.sections[sectionIndex]
      const rowIndex = section.rows.findIndex(row => row.name === name)
      if (rowIndex !== -1) found = { section, sectionIndex, rowIndex, row: section.rows[rowIndex] }
    }
    const nextNames = state.archivedNames.includes(name)
      ? state.archivedNames
      : [...state.archivedNames, name].sort((a, b) => a.localeCompare(b))
    if (writeReadmeArchivedList(lines, state, nextNames, date)) changed = true
    archived = nextNames.length
    if (found !== undefined) {
      placement = {
        section: found.section.title,
        sectionIndex: found.sectionIndex,
        rowIndex: found.rowIndex,
        row: found.row.line,
      }
      if (found.section.rows.length === 1) {
        let last = found.section.headingIndex
        for (let index = found.section.headingIndex; index < found.section.nextIndex; index += 1) {
          if (lines[index] !== undefined && lines[index].trim() !== '') last = index
        }
        lines.splice(found.section.headingIndex, last - found.section.headingIndex + 1)
        const at = found.section.headingIndex
        if (at > 0 && lines[at - 1] === '' && lines[at] === '') lines.splice(at, 1)
      } else {
        lines.splice(found.row.index, 1)
      }
      enabled -= 1
      changed = true
    }
  } else if (kind === 'restore') {
    if (state.archivedNames.includes(name)) {
      const nextNames = state.archivedNames.filter(entry => entry !== name)
      writeReadmeArchivedList(lines, state, nextNames, date)
      archived = nextNames.length
      changed = true
    } else {
      archived = state.archivedNames.length
    }
    const existing = state.sections.some(section => section.rows.some(row => row.name === name))
    if (!existing) {
      const plan = readmeRowLineFor(name, change.placement, change.description)
      const target = state.sections.find(section => section.title === plan.section)
      if (target !== undefined) {
        if (target.rows.length > 0) {
          const index = Number.isInteger(plan.rowIndex) && plan.rowIndex < target.rows.length
            ? plan.rowIndex
            : target.rows.length
          const insertAt = index < target.rows.length ? target.rows[index].index : target.rows[target.rows.length - 1].index + 1
          lines.splice(insertAt, 0, plan.row)
        } else {
          let lastTable = -1
          for (let index = target.headingIndex + 1; index < target.nextIndex; index += 1) {
            if ((lines[index] ?? '').trim().startsWith('|')) lastTable = index
          }
          if (lastTable !== -1) lines.splice(lastTable + 1, 0, plan.row)
          else lines.splice(target.headingIndex + 1, 0, '', '| 技能 | 用途 |', '|---|---|', plan.row)
        }
      } else {
        let boundary = state.archHeading !== -1 ? state.archHeading : state.h2End
        if (plan.sectionIndex !== undefined && plan.sectionIndex < state.sections.length) {
          boundary = state.sections[plan.sectionIndex].headingIndex
        }
        const at = readmeInsertionIndexBefore(lines, boundary, state.h2 + 1)
        lines.splice(at, 0, ...readmeSectionBlock(lines, at, plan.section, plan.row))
      }
      enabled += 1
      changed = true
    }
  } else if (kind === 'delete') {
    if (state.archivedNames.includes(name)) {
      const nextNames = state.archivedNames.filter(entry => entry !== name)
      writeReadmeArchivedList(lines, state, nextNames, date)
      archived = nextNames.length
      changed = true
    }
  }

  if (!changed) {
    return { text: source, changed: false, reason: 'unchanged', placement, enabled, archived }
  }
  updateReadmeCounts(lines, enabled, archived)
  return {
    text: bom + lines.join('\n').replace(/\n/g, eol),
    changed: true,
    placement,
    enabled,
    archived,
  }
}

/**
 * Commit one archive / restore / permanent-delete change (the moved paths and
 * the README update) to the Git repository that contains the skill root. Only
 * these paths are staged, so unrelated pending changes stay untouched.
 * Failures are reported in the result instead of undoing the completed change.
 */
async function commitSkillRootChange(config, options) {
  const { kind, skillRoot, fromPath, toPath, readmePath, name, readmeUpdated } = options
  const labels = { archive: '归档技能', restore: '恢复技能', delete: '彻底删除技能' }
  const label = labels[kind] ?? '更新技能'
  const ignoredMessage = kind === 'restore' ? '恢复目标被 .gitignore 忽略' : '归档目录被 .gitignore 忽略'
  const git = await resolveCommitGitBinary(config)
  const top = await runCommitGit(git, ['-C', skillRoot, 'rev-parse', '--show-toplevel'], skillRoot)
  if (!top.ok) {
    if (top.spawnError) return { committed: false, reason: 'unavailable', error: gitCommitDetail(top) || git }
    return { committed: false, reason: 'not-a-repo' }
  }
  const topLine = top.stdout.trim().split(/\r?\n/)[0] ?? ''
  const repoRoot = topLine === '' ? '' : resolve(topLine)
  if (repoRoot === '') return { committed: false, reason: 'not-a-repo' }
  const relOf = (path) => {
    const rel = relative(repoRoot, path).split('\\').join('/')
    if (rel === '' || rel === '..' || rel.startsWith('../') || isAbsolute(rel)) return ''
    if (pathKey(resolve(repoRoot, rel)) !== pathKey(path)) return ''
    return rel
  }
  const fromRel = fromPath === undefined || fromPath === null || fromPath === '' ? '' : relOf(fromPath)
  const toRel = toPath === undefined || toPath === null || toPath === '' ? '' : relOf(toPath)
  const candidates = [fromRel, toRel].filter((rel, index, list) => rel !== '' && list.indexOf(rel) === index)
  const readmeRel = readmePath !== undefined && readmePath !== null && readmePath !== '' ? relOf(readmePath) : ''
  if (readmeUpdated === true && readmeRel !== '' && !candidates.includes(readmeRel)) candidates.push(readmeRel)
  if (candidates.length === 0) return { committed: false, reason: 'outside-repo', repoRoot }
  const inRepo = (args) => runCommitGit(git, ['-C', repoRoot, ...args], skillRoot)

  // Keep only paths that exist on disk or are still in the index. A moved-away
  // path that was never tracked (for example a skill restored uncommitted and
  // archived again) would otherwise make `git add` fail as an unmatched pathspec.
  const paths = []
  for (const rel of candidates) {
    const info = await statSafe(resolve(repoRoot, rel))
    if (info !== undefined) {
      paths.push(rel)
      continue
    }
    const tracked = await inRepo(['ls-files', '--', rel])
    if (tracked.ok && tracked.stdout.trim() !== '') paths.push(rel)
  }
  if (paths.length === 0) return { committed: false, reason: 'outside-repo', repoRoot }

  // If the destination is ignored, refuse to record a half move (source removed
  // from the index, destination untracked) and leave everything for the user.
  if (kind !== 'delete' && toRel !== '' && toRel !== fromRel) {
    const ignored = await inRepo(['check-ignore', '--quiet', '--', toRel])
    if (ignored.ok) return { committed: false, reason: 'ignored', error: ignoredMessage, repoRoot, files: paths }
    if (ignored.code !== 1) return { committed: false, reason: 'failed', error: gitCommitDetail(ignored) || 'git check-ignore failed', repoRoot, files: paths }
  }

  const added = await inRepo(['add', '-A', '--', ...paths])
  if (!added.ok) {
    if (isIgnoredPathError(added)) return { committed: false, reason: 'ignored', error: ignoredMessage, repoRoot, files: paths }
    return {
      committed: false,
      reason: added.spawnError ? 'unavailable' : 'failed',
      error: gitCommitDetail(added) || 'git add failed',
      repoRoot,
      files: paths,
    }
  }
  const status = await inRepo(['-c', 'core.quotepath=false', 'status', '--porcelain=v1', '--untracked-files=all', '--', ...paths])
  if (!status.ok) return { committed: false, reason: 'failed', error: gitCommitDetail(status) || 'git status failed', repoRoot, files: paths }
  const changes = status.stdout.split(/\r?\n/).filter(line => line !== '')
  if (changes.length === 0) return { committed: false, reason: 'clean', repoRoot, files: paths }
  if (changes.some(line => /^(DD|AU|UD|UA|DU|AA|UU) /.test(line))) {
    return { committed: false, reason: 'unmerged', error: '变更涉及的路径有未解决的合并冲突', repoRoot, files: paths }
  }
  const message = `chore: ${label} ${name}${readmeUpdated === true ? '（同步 README 清单）' : ''}`
  const committed = await inRepo(['commit', '-m', message, '--', ...paths])
  if (!committed.ok) {
    if (isIgnoredPathError(committed)) return { committed: false, reason: 'ignored', error: ignoredMessage, repoRoot, files: paths }
    return {
      committed: false,
      reason: committed.spawnError ? 'unavailable' : 'failed',
      error: gitCommitDetail(committed) || 'git commit failed',
      repoRoot,
      files: paths,
    }
  }
  const head = await inRepo(['rev-parse', '--short', 'HEAD'])
  return {
    committed: true,
    reason: 'committed',
    hash: head.ok ? head.stdout.trim() : '',
    message,
    repoRoot,
    files: paths,
  }
}

/** commitSkillRootChange that never throws: errors become a failed git status. */
async function autoCommitSkillRootChange(config, options) {
  try {
    return await commitSkillRootChange(config, options)
  } catch (error) {
    return {
      committed: false,
      reason: 'failed',
      error: clip(error instanceof Error ? error.message : String(error), 200),
    }
  }
}

/** Read, update and atomically write `<root>/README.md`; failures never throw. */
async function syncSkillReadme(root, change) {
  const readmePath = join(root, 'README.md')
  let text
  try {
    text = await readFile(readmePath, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { updated: false, reason: 'missing' }
    return { updated: false, path: readmePath, reason: 'error', error: clip(error instanceof Error ? error.message : String(error), 200) }
  }
  const update = updateSkillsReadme(text, change)
  if (!update.changed) {
    return { updated: false, path: readmePath, reason: update.reason ?? 'unchanged', placement: update.placement }
  }
  try {
    await writeFileTextAtomic(readmePath, update.text)
  } catch (error) {
    return { updated: false, path: readmePath, reason: 'error', error: clip(error instanceof Error ? error.message : String(error), 200) }
  }
  return {
    updated: true,
    path: readmePath,
    enabled: update.enabled,
    archived: update.archived,
    placement: update.placement,
  }
}

/**
 * Archive one skill: validate it against a fresh catalog, then move only its
 * own directory (bundle) or flat file into `<root>/_archived/`.
 */
async function actionArchive(ctx, config, state, body) {
  const skillName = requireName(body.name)
  const catalog = await collectCatalog(ctx, config)
  const summary = catalog.skills.find(entry => entry.name === skillName)
  if (summary === undefined) {
    throw new ApiError(404, 'NOT_FOUND', `skill '${skillName}' is not in the current catalog; refresh the panel and retry`)
  }
  const layout = describeLayout(summary.path)
  if (layout === undefined) {
    throw new ApiError(422, 'NO_FILES', 'this skill has no filesystem instruction file, so it cannot be archived')
  }
  if (!isArchivable(summary, layout)) {
    throw new ApiError(
      409,
      'NOT_ARCHIVABLE',
      'this skill comes from an installed package or a bundled root; disabling its plugin is the supported way to remove it',
    )
  }
  const info = await statSafe(layout.file)
  if (info === undefined) {
    throw new ApiError(404, 'NO_FILES', 'the skill instruction file is missing on disk')
  }

  // A junctioned skill is reached through a link under a scanned root, but the
  // registry reports the resolved directory. The real directory is what gets
  // archived; any links that pointed at it are recorded so a later permanent
  // delete can prune them once they dangle.
  const entryPath = layout.kind === 'bundle' ? layout.directory : layout.file
  const linkedFrom = (await findLinkEntries(entryPath, basename(entryPath), state)).map(link => link.linkPath)

  const archiveRoot = join(layout.root, ARCHIVE_DIR)
  const movedName = basename(entryPath)
  let target = join(archiveRoot, movedName)
  for (let attempt = 0; attempt < 50 && await exists(target); attempt += 1) {
    target = join(archiveRoot, uniqueArchiveName(movedName, attempt + 1))
  }
  if (await exists(target)) {
    throw new ApiError(409, 'ARCHIVE_NAME_TAKEN', 'no free name inside the archive folder')
  }

  try {
    await mkdir(archiveRoot, { recursive: true })
    await renameWithRetry(entryPath, target)
  } catch (error) {
    throw new ApiError(
      409,
      'MOVE_FAILED',
      `could not move the skill into ${clip(archiveRoot, 200)}: ${clip(error, 200)}`,
    )
  }

  const size = layout.kind === 'bundle'
    ? await directorySize(target)
    : (await statSafe(target))?.size ?? info.size

  // Keep the skill root's README list in sync and remember where the row was
  // so a later restore can put the same row back in place.
  const readmeSync = await syncSkillReadme(layout.root, { kind: 'archive', name: skillName })
  const readme = { ...readmeSync }
  delete readme.placement
  const placement = readmeSync.placement

  state.archive = state.archive.filter(record => pathKey(record.archivePath) !== pathKey(target))
  state.archive.push({
    id: randomUUID(),
    name: skillName,
    description: typeof summary.description === 'string' ? summary.description : '',
    whenToUse: typeof summary.whenToUse === 'string' ? summary.whenToUse : '',
    source: summarizeSource(summary),
    provider: typeof summary.provider === 'string' ? summary.provider : 'filesystem',
    kind: layout.kind,
    root: layout.root,
    path: layout.file,
    archivePath: target,
    restoreTo: layout.kind === 'bundle' ? layout.directory : layout.file,
    linkedFrom,
    archivedAt: Date.now(),
    mtimeMs: Math.round(info.mtimeMs),
    size,
    ...(placement !== undefined ? { readme: placement } : {}),
  })
  rememberRoot(state, layout.root, summary.source)
  const saved = await saveState(state)
  const git = await autoCommitSkillRootChange(config, {
    kind: 'archive',
    skillRoot: layout.root,
    fromPath: entryPath,
    toPath: target,
    readmePath: readme.path ?? '',
    name: skillName,
    readmeUpdated: readme.updated === true,
  })
  return {
    name: skillName,
    archivePath: target,
    restoredTo: null,
    stateFile: saved,
    readme,
    git,
    note: 'the skill is no longer discovered; the session catalog refreshes on the next model step',
  }
}

function findArchiveRecord(state, body) {
  const archivePath = typeof body.archivePath === 'string' ? body.archivePath : ''
  if (archivePath === '' || !isAbsolute(archivePath)) {
    throw new ApiError(422, 'INVALID_PATH', 'archivePath must be an absolute path')
  }
  const record = state.archive.find(entry => pathKey(entry.archivePath) === pathKey(archivePath))
  if (record === undefined) {
    throw new ApiError(404, 'NOT_FOUND', 'this archived entry is not in the manifest; refresh the panel and retry')
  }
  if (!isSameOrInside(join(record.root, ARCHIVE_DIR), record.archivePath)) {
    throw new ApiError(409, 'UNSAFE_PATH', 'the archive path is outside the archive folder; refusing to touch it')
  }
  return record
}

async function actionRestore(state, body, config) {
  const record = findArchiveRecord(state, body)
  const archivedInfo = await lstatSafe(record.archivePath)
  if (archivedInfo === undefined) {
    throw new ApiError(404, 'MISSING', 'the archived copy is missing on disk; use delete to drop the record')
  }
  const restoreTo = record.restoreTo
  if (restoreTo === '' || !isSameOrInside(record.root, restoreTo)) {
    throw new ApiError(409, 'UNSAFE_PATH', 'the restore target is outside the skill root; refusing to write it')
  }
  if (await exists(restoreTo)) {
    throw new ApiError(409, 'TARGET_EXISTS', `'${clip(restoreTo, 240)}' already exists; remove or rename it first`)
  }
  try {
    await mkdir(dirname(restoreTo), { recursive: true })
    await renameWithRetry(record.archivePath, restoreTo)
  } catch (error) {
    throw new ApiError(409, 'RESTORE_FAILED', `could not restore the skill: ${clip(error, 200)}`)
  }
  state.archive = state.archive.filter(entry => entry.id !== record.id)
  const saved = await saveState(state)
  const readmeSync = await syncSkillReadme(record.root, {
    kind: 'restore',
    name: record.name,
    placement: record.readme,
    description: record.description,
  })
  const readme = { ...readmeSync }
  delete readme.placement
  const git = await autoCommitSkillRootChange(config, {
    kind: 'restore',
    skillRoot: record.root,
    fromPath: record.archivePath,
    toPath: restoreTo,
    readmePath: readme.path ?? '',
    name: record.name,
    readmeUpdated: readme.updated === true,
  })
  return { name: record.name, restoredTo: restoreTo, stateFile: saved, readme, git }
}

async function actionDelete(state, body, config) {
  const record = findArchiveRecord(state, body)
  const confirm = typeof body.confirmName === 'string' ? body.confirmName.trim() : ''
  if (confirm !== record.name) {
    throw new ApiError(422, 'CONFIRM_MISMATCH', `type the skill name '${record.name}' to confirm permanent deletion`)
  }
  const info = await lstatSafe(record.archivePath)
  let removed = false
  if (info !== undefined) {
    try {
      if (info.isSymbolicLink()) await unlink(record.archivePath)
      else if (info.isDirectory()) await rm(record.archivePath, { recursive: true, force: false })
      else await unlink(record.archivePath)
      removed = true
    } catch (error) {
      throw new ApiError(409, 'DELETE_FAILED', `could not delete the archived copy: ${clip(error, 200)}`)
    }
  }
  const prunedLinks = removed ? await pruneDanglingLinks(record.linkedFrom ?? []) : []
  state.archive = state.archive.filter(entry => entry.id !== record.id)
  const saved = await saveState(state)
  const readme = await syncSkillReadme(record.root, { kind: 'delete', name: record.name })
  const git = await autoCommitSkillRootChange(config, {
    kind: 'delete',
    skillRoot: record.root,
    fromPath: record.archivePath,
    toPath: undefined,
    readmePath: readme.path ?? '',
    name: record.name,
    readmeUpdated: readme.updated === true,
  })
  return { name: record.name, removed, prunedLinks, stateFile: saved, readme, git }
}

/** Total size of a bundled skill directory, bounded so a huge tree cannot stall a request. */
async function directorySize(directory) {
  let total = 0
  let budget = 2000
  const walk = async (path) => {
    if (budget <= 0) return
    let entries
    try {
      entries = await readdir(path, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (budget <= 0) return
      budget -= 1
      const full = join(path, entry.name)
      if (entry.isDirectory()) await walk(full)
      else {
        const info = await statSafe(full)
        if (info !== undefined) total += info.size
      }
    }
  }
  await walk(directory)
  return total
}

async function handleAction(ctx, config, state, stats, request, serialize) {
  try {
    if (request.method !== 'POST') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'POST is required')
    const body = await readBody(request)
    const action = typeof body.action === 'string' ? body.action : ''
    let result
    await serialize(async () => {
      if (action === 'skill.archive') result = await actionArchive(ctx, config, state, body)
      else if (action === 'skill.restore') result = await actionRestore(state, body, config)
      else if (action === 'skill.delete') result = await actionDelete(state, body, config)
      else if (action === 'category.create') result = actionCategoryCreate(state, body)
      else if (action === 'category.rename') result = actionCategoryRename(state, body)
      else if (action === 'category.delete') result = actionCategoryDelete(state, body)
      else if (action === 'category.assign') result = actionCategoryAssign(state, body)
      else if (action === 'category.auto') result = await actionCategoryAuto(ctx, config, state)
      else if (action === 'skill.save') result = await actionSkillSave(ctx, config, state, body)
      else if (action === 'skill.commit') result = await commitSkillFile(ctx, config, state, body)
      else if (action === 'stats.refresh') result = { refreshed: true }
      else throw new ApiError(400, 'UNKNOWN_ACTION', `unknown action '${clip(action, 80)}'`)
      if (action.startsWith('category.')) await saveState(state)
    })
    if (action === 'stats.refresh') await stats.refresh({ force: true })
    const inventory = await buildInventory(ctx, config, state, stats.snapshot()).catch(error => ({ ok: false, error: clip(error) }))
    if (inventory?.ok === false) {
      return json({ ok: true, result, inventory: null, warning: 'the change landed but the refreshed inventory failed' })
    }
    return json({ ok: true, result, inventory })
  } catch (error) {
    return fail(error)
  }
}

/* ------------------------------------------------------------------------- */
/* creation / modification history and git state                              */
/*                                                                           */
/* Loaded lazily from the detail dialog: walking a skill directory and asking  */
/* git costs far more than the list itself, so the inventory never waits for   */
/* it. Results are cached briefly (a dirty working tree changes constantly).   */
/* ------------------------------------------------------------------------- */

const GIT_CANDIDATES = [
  'C:\\Program Files\\Git\\cmd\\git.exe',
  'C:\\Program Files (x86)\\Git\\cmd\\git.exe',
  '/usr/bin/git',
  '/usr/local/bin/git',
  '/opt/homebrew/bin/git',
]

/** Resolve the git executable once per plugin instance. */
function createGitToolkit(config) {
  let executablePromise = null
  const repoCache = new Map()
  const repoStatusCache = new Map()

  const executable = () => {
    if (executablePromise === null) {
      executablePromise = (async () => {
        try {
          await execFileAsync('git', ['--version'], { timeout: config.gitTimeoutMs, windowsHide: true })
          return 'git'
        } catch {
          // fall through to the well-known install locations
        }
        for (const candidate of GIT_CANDIDATES) {
          if (await exists(candidate)) return candidate
        }
        return null
      })()
    }
    return executablePromise
  }

  const run = async (cwd, args) => {
    const git = await executable()
    if (git === null) return { ok: false, code: 'NO_GIT', stdout: '', stderr: 'git executable not found' }
    try {
      const result = await execFileAsync(git, [
        '-c', 'core.fsmonitor=false',
        '-c', 'core.quotepath=false',
        '-c', 'color.ui=false',
        ...args,
      ], {
        cwd,
        timeout: config.gitTimeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        env: {
          ...process.env,
          GIT_OPTIONAL_LOCKS: '0',
          GIT_TERMINAL_PROMPT: '0',
          GIT_PAGER: 'cat',
        },
      })
      return { ok: true, code: 0, stdout: String(result.stdout ?? ''), stderr: String(result.stderr ?? '') }
    } catch (error) {
      return {
        ok: false,
        code: typeof error?.code === 'number' ? error.code : (typeof error?.code === 'string' ? error.code : 'GIT_FAILED'),
        stdout: String(error?.stdout ?? ''),
        stderr: clip(String(error?.stderr ?? error?.message ?? error), 400),
      }
    }
  }

  /** Nearest repository top-level for a directory, cached for a minute. */
  const topLevel = async (directory) => {
    const key = pathKey(directory)
    const cached = repoCache.get(key)
    if (cached !== undefined && Date.now() - cached.at < 60000) return cached.top
    const result = await run(directory, ['rev-parse', '--show-toplevel'])
    const top = result.ok && result.stdout.trim() !== '' ? result.stdout.trim().split(/\r?\n/)[0] : null
    repoCache.set(key, { top, at: Date.now() })
    return top
  }

  /** Working-tree summary for a whole repository, cached. */
  const repoStatus = async (top) => {
    const key = pathKey(top)
    const cached = repoStatusCache.get(key)
    if (cached !== undefined && Date.now() - cached.at < 15000) return cached.value
    const result = await run(top, ['status', '--porcelain=v1', '-z'])
    const value = summarizeChanges(result.ok ? result.stdout : '')
    repoStatusCache.set(key, { value, at: Date.now() })
    return value
  }

  return { run, topLevel, repoStatus }
}

/** Parse `git status --porcelain=v1 -z` into change counts and a short list. */
function summarizeChanges(stdout) {
  const entries = []
  const parts = String(stdout).split('\u0000')
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]
    if (typeof part !== 'string' || part.length < 4) continue
    const x = part[0]
    const y = part[1]
    if (!/^[ MADRCU?!]$/.test(x) || !/^[ MADRCU?!]$/.test(y)) continue
    const path = part.slice(3)
    if (path === '') continue
    entries.push({ x, y, path, untracked: x === '?' && y === '?' })
    if (x === 'R' || x === 'C') index += 1
  }
  const untracked = entries.filter(entry => entry.untracked).length
  const staged = entries.filter(entry => !entry.untracked && entry.x !== ' ' && entry.x !== '?').length
  const unstaged = entries.filter(entry => !entry.untracked && entry.y !== ' ').length
  return {
    total: entries.length,
    staged,
    unstaged,
    untracked,
    files: entries.slice(0, 8).map(entry => ({
      status: `${entry.x}${entry.y}`,
      path: entry.path,
    })),
  }
}

/** Parse `git log --format=%H%x1f%cI%x1f%an%x1f%s` output. */
function parseCommits(stdout) {
  const commits = []
  for (const line of String(stdout).split(/\r?\n/)) {
    if (line === '') continue
    const [hash, time, author, subject] = line.split('\u001f')
    if (typeof hash !== 'string' || hash.length < 7) continue
    commits.push({
      hash,
      short: hash.slice(0, 7),
      time: Date.parse(time) || 0,
      author: typeof author === 'string' ? author : '',
      subject: typeof subject === 'string' ? subject : '',
    })
  }
  return commits
}

function repoRelative(root, target) {
  const value = relative(root, target).split(sep).join('/')
  if (value === '' || value.startsWith('..')) return null
  return value
}

/**
 * Creation/modification facts for one skill on disk: its own timestamps, the
 * directory's birth time, and the most recently changed files inside it.
 */
async function fsHistory(layout) {
  const directory = layout.kind === 'bundle' ? layout.directory : dirname(layout.file)
  const fileInfo = await statSafe(layout.file)
  const directoryInfo = layout.kind === 'bundle' ? await statSafe(layout.directory) : undefined
  const files = []
  let totalSize = 0
  let budget = 600

  if (layout.kind === 'bundle') {
    const walk = async (dir, depth) => {
      if (depth > 4 || budget <= 0) return
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (budget <= 0) return
        if (entry.name === '.git' || entry.name === 'node_modules') continue
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          await walk(full, depth + 1)
          continue
        }
        if (!entry.isFile()) continue
        const info = await statSafe(full)
        if (info === undefined) continue
        budget -= 1
        totalSize += info.size
        files.push({
          path: repoRelative(layout.root, full) ?? entry.name,
          name: entry.name,
          size: info.size,
          mtimeMs: Math.round(info.mtimeMs),
          birthtimeMs: Math.round(info.birthtimeMs ?? 0),
        })
      }
    }
    await walk(layout.directory, 0)
  } else if (fileInfo !== undefined) {
    totalSize = fileInfo.size
    files.push({
      path: basename(layout.file),
      name: basename(layout.file),
      size: fileInfo.size,
      mtimeMs: Math.round(fileInfo.mtimeMs),
      birthtimeMs: Math.round(fileInfo.birthtimeMs ?? 0),
    })
  }

  files.sort((left, right) => right.mtimeMs - left.mtimeMs)
  const newest = files[0]
  return {
    kind: layout.kind,
    directory,
    file: layout.file,
    createdAt: Math.round(directoryInfo?.birthtimeMs ?? fileInfo?.birthtimeMs ?? 0),
    modifiedAt: Math.round(Math.max(fileInfo?.mtimeMs ?? 0, newest?.mtimeMs ?? 0)),
    fileCount: files.length,
    totalSize,
    truncated: budget <= 0,
    files: files.slice(0, 8),
  }
}

/**
 * Git facts for one skill: repository, branch, working-tree state scoped to the
 * skill, and the commits that touched it.
 * @param {{ probeDir: string, targetPath: string }} request
 */
async function gitHistoryFor(toolkit, request) {
  const top = await toolkit.topLevel(request.probeDir)
  if (top === null) return { repo: null, reason: 'not-a-repo' }
  const rel = repoRelative(top, request.targetPath)
  if (rel === null) return { repo: null, reason: 'outside-repo' }

  const head = await toolkit.run(top, ['log', '-n', '1', '--format=%H%x1f%cI%x1f%an%x1f%s'])
  const headCommits = head.ok ? parseCommits(head.stdout) : []

  const branchResult = await toolkit.run(top, ['rev-parse', '--abbrev-ref', 'HEAD'])
  let branch = branchResult.ok ? branchResult.stdout.trim() : ''
  const detached = branch === '' || branch === 'HEAD'
  if (detached) {
    const short = await toolkit.run(top, ['rev-parse', '--short', 'HEAD'])
    branch = short.ok ? short.stdout.trim() : ''
  }

  const statusArgs = ['status', '--porcelain=v1', '-z']
  if (rel !== '') statusArgs.push('--', rel)
  const scoped = await toolkit.run(top, statusArgs)
  const changes = summarizeChanges(scoped.ok ? scoped.stdout : '')
  const repository = await toolkit.repoStatus(top)

  const logArgs = ['log', '-n', '6', '--format=%H%x1f%cI%x1f%an%x1f%s']
  if (rel !== '') logArgs.push('--', rel)
  const log = await toolkit.run(top, logArgs)
  const commits = log.ok ? parseCommits(log.stdout) : []
  const warnings = []
  if (!scoped.ok) warnings.push(`status: ${clip(scoped.stderr, 180)}`)
  if (!log.ok) warnings.push(`log: ${clip(log.stderr, 180)}`)

  return {
    repo: top,
    relPath: rel,
    branch,
    detached,
    dirty: changes,
    repository,
    commits,
    head: headCommits[0] ?? null,
    warnings,
  }
}

function historyCacheKey(name, layout, archived) {
  return `${name}\u001f${archived === true ? 'archived' : 'active'}\u001f${layout.file}`
}

/**
 * Resolve a skill by name (live catalog first, then the archive manifest) and
 * return its filesystem timeline plus git state.
 */
async function buildSkillHistory(ctx, config, state, toolkit, cache, name, force) {
  const skillName = requireName(name)
  const catalog = await collectCatalog(ctx, config)
  const summary = catalog.skills.find(entry => entry.name === skillName)
  let layout
  let archived = false
  let archiveRecord

  if (summary !== undefined) {
    layout = describeLayout(summary.path)
    if (layout === undefined) {
      return { ok: true, name: skillName, kind: 'virtual', fs: null, git: null, gitReason: 'no-files', generatedAt: Date.now() }
    }
  } else {
    archiveRecord = state.archive.find(entry => entry.name === skillName)
    if (archiveRecord === undefined) throw new ApiError(404, 'NOT_FOUND', `skill '${skillName}' is not in the catalog or the archive`)
    archived = true
    const archivedInfo = await lstatSafe(archiveRecord.archivePath)
    if (archivedInfo === undefined) {
      return {
        ok: true,
        name: skillName,
        archived,
        kind: archiveRecord.kind,
        fs: null,
        git: null,
        gitReason: 'archived-files-missing',
        generatedAt: Date.now(),
      }
    }
    layout = {
      kind: archiveRecord.kind,
      file: archiveRecord.kind === 'bundle' ? join(archiveRecord.archivePath, 'SKILL.md') : archiveRecord.archivePath,
      directory: archiveRecord.kind === 'bundle' ? archiveRecord.archivePath : dirname(archiveRecord.archivePath),
      root: archiveRecord.root,
    }
  }

  const key = `${historyCacheKey(skillName, layout, archived)}|${layout.kind}`
  const cached = cache.get(key)
  if (force !== true && cached !== undefined && Date.now() - cached.at < config.historyCacheTtlMs) {
    return cached.value
  }

  const fileSystem = await fsHistory(layout)
  let git = null
  let gitReason = null
  const rootPath = summary !== undefined ? (layout.kind === 'bundle' ? layout.directory : layout.file) : (archiveRecord.root)
  if (insideNodeModules(layout.root) || insideNodeModules(layout.file)) {
    gitReason = 'package'
  } else {
    try {
      const request = archived === true
        // History follows the pre-archive path so deletions and commits still
        // resolve; the probe directory is the skill root, which exists.
        ? { probeDir: archiveRecord.root, targetPath: archiveRecord.path !== '' ? archiveRecord.path : join(archiveRecord.root, archiveRecord.name) }
        : { probeDir: layout.kind === 'bundle' ? layout.directory : dirname(layout.file), targetPath: rootPath }
      git = await gitHistoryFor(toolkit, request)
      if (git.repo === null) {
        gitReason = git.reason ?? 'not-a-repo'
        git = null
      }
    } catch (error) {
      git = null
      gitReason = `git-error: ${clip(error, 200)}`
    }
  }

  const value = {
    ok: true,
    name: skillName,
    archived,
    kind: layout.kind,
    root: layout.root,
    path: summary !== undefined ? layout.file : archiveRecord.path,
    gitReason,
    fs: fileSystem,
    git,
    generatedAt: Date.now(),
  }
  cache.set(key, { at: Date.now(), value })
  if (cache.size > 120) {
    for (const [oldKey] of cache) {
      if (cache.size <= 80) break
      cache.delete(oldKey)
    }
  }
  return value
}

/* ------------------------------------------------------------------------- */
/* plugin entry                                                              */
/* ------------------------------------------------------------------------- */

/**
 * Register the two authenticated routes and the statistics engine.
 * @param ctx - host plugin context.
 * @param rawConfig - loader row config.
 */
export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)
  const fetchRegistry = ctx.connection?.fetch
  if (fetchRegistry === null || typeof fetchRegistry !== 'object' || typeof fetchRegistry.register !== 'function') {
    try {
      ctx.logger('skill-manager').warn('connection.fetch is unavailable; the skill manager routes are not mounted')
    } catch {
      // Logging is best effort.
    }
    return
  }

  let state = emptyState()
  let loaded = false
  let loadError = null
  let actionQueue = Promise.resolve()

  const serialize = (job) => {
    const next = actionQueue.then(job, job)
    actionQueue = next.then(() => undefined, () => undefined)
    return next
  }

  const persist = () => saveState(state)

  const ensureState = async () => {
    if (loaded) return state
    const result = await loadState()
    state = result.state
    loadError = result.error
    loaded = true
    if (result.created) {
      try {
        await saveState(state)
      } catch (error) {
        loadError = `state file could not be created: ${clip(error)}`
      }
    }
    return state
  }

  const stats = createStatsEngine(config, ensureState, () => state, persist)
  const toolkit = createGitToolkit(config)
  const historyCache = new Map()
  const cache = { at: 0, value: null }

  const inventoryFor = async (options) => {
    await ensureState()
    const force = options?.force === true
    if (!force && cache.value !== null && Date.now() - cache.at < config.catalogCacheTtlMs) {
      return cache.value
    }
    const value = await buildInventory(ctx, config, state, stats.snapshot(), options)
    if (loadError !== null) value.stateError = loadError
    cache.at = Date.now()
    cache.value = value
    return value
  }

  ctx.effect(() => {
    const inventoryDispose = fetchRegistry.register({
      path: INVENTORY_ROUTE,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          let statsForce = false
          try {
            const url = new URL(request.url, 'http://localhost')
            statsForce = url.searchParams.get('stats') === '1'
          } catch {
            statsForce = false
          }
          await ensureState()
          void stats.refresh({ force: statsForce })
          return json(await inventoryFor({ force: statsForce }))
        } catch (error) {
          return fail(error)
        }
      },
    })
    const actionDispose = fetchRegistry.register({
      path: ACTION_ROUTE,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          await ensureState()
          const response = await handleAction(ctx, config, state, stats, request, serialize)
          cache.at = 0
          historyCache.clear()
          return response
        } catch (error) {
          return fail(error)
        }
      },
    })
    const historyDispose = fetchRegistry.register({
      path: HISTORY_ROUTE,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const url = new URL(request.url, 'http://localhost')
          const skillName = url.searchParams.get('name') ?? ''
          const force = url.searchParams.get('force') === '1'
          await ensureState()
          return json(await buildSkillHistory(ctx, config, state, toolkit, historyCache, skillName, force))
        } catch (error) {
          return fail(error)
        }
      },
    })
    const contentDispose = fetchRegistry.register({
      path: CONTENT_ROUTE,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          await ensureState()
          return await handleContent(ctx, config, state, request)
        } catch (error) {
          return fail(error)
        }
      },
    })
    return async () => {
      await inventoryDispose()
      await actionDispose()
      await historyDispose()
      await contentDispose()
    }
  }, 'skill-manager: routes')

  ctx.effect(() => {
    const cancel = stats.warm()
    return () => cancel()
  }, 'skill-manager: statistics')
}

/**
 * Pure helpers and the file-moving actions, exported for this package's own
 * tests. The loader ignores extra exports; nothing in the running harness reads
 * this binding.
 */
export const __test = {
  CATEGORY_KEYS,
  FILESYSTEM_SOURCES,
  categoryOf,
  describeLayout,
  isArchivable,
  parseFrontmatter,
  uniqueArchiveName,
  normalizeState,
  normalizeConfig,
  normalizeStats,
  defaultRoots,
  findLinkEntries,
  pruneDanglingLinks,
  listArchived,
  actionArchive,
  actionRestore,
  actionDelete,
  saveState,
  loadState,
  stateFile,
  listSessionLogs,
  decodeFrameAt,
  scanSessionLog,
  aggregateStats,
  emptyStatsCache,
  GIT_CANDIDATES,
  createGitToolkit,
  summarizeChanges,
  parseCommits,
  fsHistory,
  gitHistoryFor,
  buildSkillHistory,
  sourceKindOf,
  packageNameFromPath,
  rootHint,
  describeSourceInfo,
  sourceInfoForArchive,
  STATE_VERSION,
  DEFAULT_CATEGORY_NAMES,
  seedCategories,
  cleanCategoryName,
  actionCategoryCreate,
  actionCategoryRename,
  actionCategoryDelete,
  actionCategoryAssign,
  actionCategoryAuto,
  parseClassification,
  buildClassificationInput,
  streamClassification,
  describeAi,
  assignmentFor,
  localDateStamp,
  normalizeReadmePlacement,
  splitSkillsReadme,
  updateSkillsReadme,
  commitSkillRootChange,
  autoCommitSkillRootChange,
  syncSkillReadme,
  CONTENT_ROUTE,
  MAX_CONTENT_BYTES,
  hashText,
  resolveContentTarget,
  handleContent,
  actionSkillSave,
  writeFileTextAtomic,
  GIT_COMMIT_TIMEOUT_MS,
  resolveCommitGitBinary,
  gitCommitEnvironment,
  runCommitGit,
  gitCommitDetail,
  isIgnoredPathError,
  commitSkillFile,
}
