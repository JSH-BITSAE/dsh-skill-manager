/**
 * Host-half tests for dsh-skill-manager.
 *
 * Run: node --test tests/host.test.mjs
 *
 * Covers the classification/layout helpers, the real archive → restore → delete
 * flow against a temporary skill root, and the session-log statistics engine
 * (multi-frame zstd, plain JSONL, failure pairing, cache aggregation).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, lstat, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'

const scratch = await mkdtemp(join(tmpdir(), 'skm-host-'))
process.env.LOCALAPPDATA = join(scratch, 'localappdata')
process.env.DSH_HOME = join(scratch, 'dsh')

const { __test, apply } = await import('../index.js')

const {
  categoryOf,
  describeLayout,
  isArchivable,
  parseFrontmatter,
  uniqueArchiveName,
  normalizeState,
  normalizeConfig,
  normalizeStats,
  listArchived,
  actionArchive,
  actionRestore,
  actionDelete,
  loadState,
  saveState,
  stateFile,
  listSessionLogs,
  scanSessionLog,
  aggregateStats,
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
  seedCategories,
  cleanCategoryName,
  actionCategoryCreate,
  actionCategoryRename,
  actionCategoryDelete,
  actionCategoryAssign,
  actionCategoryAuto,
  parseClassification,
  buildClassificationInput,
  describeAi,
  CONTENT_ROUTE,
  MAX_CONTENT_BYTES,
  hashText,
  handleContent,
  actionSkillSave,
  GIT_COMMIT_TIMEOUT_MS,
  resolveCommitGitBinary,
  gitCommitDetail,
  commitSkillFile,
  updateSkillsReadme,
  splitSkillsReadme,
  normalizeReadmePlacement,
  localDateStamp,
} = __test

/* ------------------------------------------------------------------------- */
/* categories                                                                */
/* ------------------------------------------------------------------------- */

/** The real catalog names on this machine, checked against the category rules. */
const EXPECTED_CATEGORIES = {
  'abaqus-compute': 'compute',
  'matlab-compute': 'compute',
  'sympy-compute': 'compute',
  'matlab-plotting': 'visual',
  'scientific-plotting': 'visual',
  'image-understanding': 'visual',
  'photo-knowledge-base': 'visual',
  'yanhekt-video-download': 'visual',
  'elasticity-homework': 'study',
  'mechmath-homework': 'study',
  'thermo-homework': 'study',
  'concept-teaching': 'study',
  'physics-math-solving': 'study',
  'physics-formula-reference': 'study',
  'problem-solving-discipline': 'study',
  'computation-verification': 'study',
  'zotero-cli': 'research',
  'zotero-library-hygiene': 'research',
  'zotero-noteexpress': 'research',
  'experiment-data-processing': 'research',
  'research-workspace-scaffold': 'research',
  'literature-research-writing': 'research',
  'academic-presentation': 'writing',
  'lab-report-writing': 'writing',
  'office': 'writing',
  'office-docx': 'writing',
  'office-pptx': 'writing',
  'office-xlsx': 'writing',
  'wps-office': 'writing',
  'agent-browser': 'web',
  'browser-skill': 'web',
  'dsh-browser': 'web',
  'web-research-discipline': 'web',
  'web-research-fanout': 'web',
  'dsh-web-search-pro': 'web',
  'dsh-doc': 'system',
  'dsh-extensions': 'system',
  'dsh-plugin-authoring': 'system',
  'dsh-version-update': 'system',
  'find-skills': 'system',
  'official-plugins': 'system',
  'personalized-pages': 'system',
  'vibe': 'system',
  'diagnose-windows-sandbox-acl': 'system',
  'file-organization': 'files',
}

test('categories cover the real skill names', () => {
  for (const [skillName, expected] of Object.entries(EXPECTED_CATEGORIES)) {
    const actual = categoryOf({ name: skillName, description: '', whenToUse: '' })
    assert.equal(actual, expected, `${skillName} should be ${expected}, got ${actual}`)
  }
})

test('frontmatter category overrides the heuristic', () => {
  assert.equal(categoryOf({ name: 'anything' }, { category: 'study' }), 'study')
  assert.equal(categoryOf({ name: 'anything' }, { category: '课程' }), 'study')
  assert.equal(categoryOf({ name: 'anything' }, { category: 'nonsense' }), 'other')
})

test('category falls back to description prose, then other', () => {
  assert.equal(categoryOf({ name: 'unknown-thing', description: '整理目录与批量命名', whenToUse: '' }), 'files')
  assert.equal(categoryOf({ name: 'unknown-thing', description: 'no keywords here', whenToUse: '' }), 'other')
})

/* ------------------------------------------------------------------------- */
/* layouts, frontmatter, state                                               */
/* ------------------------------------------------------------------------- */

test('layout detection: bundle, flat file, virtual', () => {
  const bundle = describeLayout('D:\\dsh\\skills\\abaqus-compute\\SKILL.md')
  assert.deepEqual(bundle, {
    kind: 'bundle',
    file: 'D:\\dsh\\skills\\abaqus-compute\\SKILL.md',
    directory: 'D:\\dsh\\skills\\abaqus-compute',
    root: 'D:\\dsh\\skills',
  })
  const flat = describeLayout('D:\\dsh\\skills\\flat-skill.md')
  assert.equal(flat.kind, 'flat')
  assert.equal(flat.root, 'D:\\dsh\\skills')
  assert.equal(describeLayout(''), undefined)
  assert.equal(describeLayout('relative/SKILL.md'), undefined)
})

test('archivable only for filesystem sources outside node_modules', () => {
  const userLayout = describeLayout('D:\\dsh\\skills\\demo\\SKILL.md')
  assert.equal(isArchivable({ source: 'user-dsh' }, userLayout), true)
  assert.equal(isArchivable({ source: 'project-dsh' }, userLayout), true)
  assert.equal(isArchivable({ source: 'runtime' }, userLayout), false)
  assert.equal(isArchivable({ source: 'bundled' }, userLayout), false)
  const packaged = describeLayout('D:\\dsh\\node_modules\\@deepseek-ai\\pkg\\skills\\dsh-doc\\SKILL.md')
  assert.equal(isArchivable({ source: 'custom' }, packaged), false)
  assert.equal(isArchivable({ source: 'user-dsh' }, undefined), false)
})

test('frontmatter reader tolerates real skill files', () => {
  const parsed = parseFrontmatter([
    '---',
    'name: demo-skill',
    'description: "A demo: with a colon"',
    'whenToUse: |',
    '  Use it when',
    '  testing.',
    'category: study',
    '---',
    '',
    '# Body',
  ].join('\n'))
  assert.equal(parsed.name, 'demo-skill')
  assert.equal(parsed.description, 'A demo: with a colon')
  assert.equal(parsed.whenToUse, 'Use it when testing.')
  assert.equal(parsed.category, 'study')
  assert.deepEqual(parseFrontmatter('no frontmatter'), {})
})

test('uniqueArchiveName keeps the .md extension', () => {
  assert.equal(uniqueArchiveName('demo', 0), 'demo')
  assert.match(uniqueArchiveName('demo.md', 1), /^demo--\d{8}\d{6}-1\.md$/)
  assert.match(uniqueArchiveName('demo', 2), /^demo--\d{8}\d{6}-2$/)
})

test('normalizeConfig clamps loader values', () => {
  const config = normalizeConfig({ catalogCacheTtlMs: -5, maxAgents: 999, snapshotTimeoutMs: 1000, statsMaxAgeMs: 0 })
  assert.equal(config.catalogCacheTtlMs, 1500)
  assert.equal(config.maxAgents, 64)
  assert.equal(config.snapshotTimeoutMs, 1000)
  assert.equal(config.statsMaxAgeMs, 15000)
})

test('state round-trips archive records and the statistics cache', async () => {
  const file = stateFile()
  const state = normalizeState({
    roots: [{ path: join(scratch, 'skills'), source: 'user-dsh' }],
    archive: [{
      id: 'a1',
      name: 'demo',
      description: 'Demo',
      source: 'user-dsh',
      kind: 'bundle',
      root: join(scratch, 'skills'),
      path: join(scratch, 'skills', 'demo', 'SKILL.md'),
      archivePath: join(scratch, 'skills', '_archived', 'demo'),
      restoreTo: join(scratch, 'skills', 'demo'),
      linkedFrom: [],
      archivedAt: 1000,
      size: 10,
    }],
    stats: {
      version: 2,
      root: 'D:\\sessions',
      scannedAt: 5000,
      elapsedMs: 12,
      files: {
        'D:\\sessions\\ws\\s\\session.v4.jsonl.zstd': {
          size: 100,
          mtimeMs: 200,
          bytes: 400,
          frames: 3,
          sessionId: 's-1',
          cwd: 'D:\\proj',
          title: 'Demo session',
          skills: {
            demo: { calls: 2, user: 1, failed: 0, firstAt: 10, lastAt: 20, days: { '2026-12-01': 3 } },
          },
          recent: [{ n: 'demo', t: 20, s: 'model', f: false }],
        },
      },
    },
  })
  await saveState(state)
  assert.ok(existsSync(file))
  const loaded = await loadState()
  assert.equal(loaded.error, null)
  assert.equal(loaded.state.archive.length, 1)
  assert.equal(loaded.state.archive[0].linkedFrom.length, 0)
  assert.equal(loaded.state.stats.scannedAt, 5000)
  const record = loaded.state.stats.files['D:\\sessions\\ws\\s\\session.v4.jsonl.zstd']
  assert.equal(record.skills.demo.calls, 2)
  assert.equal(record.skills.demo.user, 1)
  assert.equal(record.title, 'Demo session')
  assert.equal(normalizeStats({ version: 99 }).files !== undefined, true)
  // A cache from an older schema is dropped, forcing one full rescan.
  assert.deepEqual(normalizeStats({ version: 1, scannedAt: 9 }).files, {})
  assert.equal(normalizeStats({ version: 1, scannedAt: 9 }).scannedAt, 0)
})

/* ------------------------------------------------------------------------- */
/* session-log statistics                                                    */
/* ------------------------------------------------------------------------- */

function frames(events) {
  return Buffer.concat(events.map(event => zstdCompressSync(Buffer.from(`${JSON.stringify(event)}\n`, 'utf8'))))
}

const BASE_TIME = Date.UTC(2026, 11, 5, 10, 0, 0)

function sessionEvents() {
  return [
    { type: 'session', version: 4, id: 'session-test', createdAt: BASE_TIME, cwd: 'D:\\proj', agentPreset: 'standard' },
    { type: 'session/title', seq: 0, time: BASE_TIME + 10, data: { title: 'Demo session' } },
    { type: 'tool/call', seq: 1, time: BASE_TIME + 100, data: { turn: 1, step: 1, callId: 'call-a', name: 'skill', arguments: '{"name":"alpha"}' } },
    { type: 'tool/result', seq: 2, time: BASE_TIME + 200, data: { message: { role: 'tool', toolCallId: 'call-a', content: [{ type: 'text', text: '<skill_content name="alpha">…</skill_content>' }] } } },
    { type: 'tool/call', seq: 3, time: BASE_TIME + 300, data: { turn: 1, step: 2, callId: 'call-b', name: 'skill', arguments: '{"name":"beta"}' } },
    { type: 'tool/result', seq: 4, time: BASE_TIME + 400, data: { message: { role: 'tool', toolCallId: 'call-b', content: [{ type: 'text', text: 'No such skill: beta' }] } } },
    { type: 'tool/call', seq: 5, time: BASE_TIME + 500, data: { turn: 2, step: 1, callId: 'call-c', name: 'bash', arguments: '{"command":"ls"}' } },
    { type: 'user/message', seq: 6, time: BASE_TIME + 600, data: { source: { kind: 'skill-invocation', name: 'gamma', form: 'instructions' }, content: [{ type: 'text', text: '/gamma' }] } },
  ]
}

async function makeSessionLog(dir, name, buffer) {
  await mkdir(dir, { recursive: true })
  const path = join(dir, name)
  await writeFile(path, buffer)
  const info = await stat(path)
  return { path, size: info.size, mtimeMs: Math.round(info.mtimeMs) }
}

test('statistics: multi-frame zstd session log counts model, user and failed loads', async () => {
  const root = await mkdtemp(join(scratch, 'sessions-'))
  const dir = join(root, '--D-proj--', 'session-test')
  const file = await makeSessionLog(dir, 'session.v4.jsonl.zstd', frames(sessionEvents()))

  const logs = await listSessionLogs(root)
  assert.equal(logs.length, 1)
  assert.equal(logs[0].path, file.path)
  assert.ok(logs[0].size > 0)

  const { record, bytes } = await scanSessionLog(file)
  assert.equal(record.sessionId, 'session-test')
  assert.equal(record.cwd, 'D:\\proj')
  assert.equal(record.title, 'Demo session')
  assert.equal(record.skills.alpha.calls, 1)
  assert.equal(record.skills.alpha.failed, 0)
  assert.equal(record.skills.beta.calls, 1)
  assert.equal(record.skills.beta.failed, 1)
  assert.equal(record.skills.gamma.user, 1)
  assert.equal(record.skills.gamma.calls ?? 0, 0)
  assert.ok(bytes > 0)

  const cache = { version: 1, root, scannedAt: Date.now(), elapsedMs: 5, files: { [file.path]: record } }
  const stats = aggregateStats(cache)
  assert.equal(stats.totals.loads, 2)
  assert.equal(stats.totals.attempts, 3)
  assert.equal(stats.totals.model, 2)
  assert.equal(stats.totals.user, 1)
  assert.equal(stats.totals.failed, 1)
  assert.equal(stats.totals.skillsUsed, 2)
  assert.equal(stats.totals.skillsTried, 3)
  assert.equal(stats.totals.sessionsWithLoads, 1)
  assert.equal(stats.totals.sessionsTotal, 1)
  assert.equal(stats.skills.alpha.total, 1)
  assert.equal(stats.skills.alpha.attempts, 1)
  assert.equal(stats.skills.beta.total, 0)
  assert.equal(stats.skills.beta.attempts, 1)
  assert.equal(stats.skills.beta.failed, 1)
  assert.equal(stats.failures.length, 1)
  assert.equal(stats.failures[0].name, 'beta')
  assert.equal(stats.failures[0].failed, true)
  assert.equal(stats.recent[0].name, 'gamma')
  assert.equal(stats.recent[0].source, 'user')
  assert.equal(stats.recent[0].title, 'Demo session')
  assert.deepEqual(stats.skills.alpha.workspaces, [{ cwd: 'D:\\proj', count: 1 }])
  // A skill with attempts but no successful load must not claim a workspace.
  assert.deepEqual(stats.skills.beta.workspaces, [])
})

test('statistics: plain JSONL logs are supported', async () => {
  const root = await mkdtemp(join(scratch, 'sessions-plain-'))
  const dir = join(root, 'ws', 'session-plain')
  const text = sessionEvents().map(event => `${JSON.stringify(event)}\n`).join('')
  const file = await makeSessionLog(dir, 'session.v4.jsonl', Buffer.from(text, 'utf8'))
  const { record } = await scanSessionLog(file)
  assert.equal(record.skills.alpha.calls, 1)
  assert.equal(record.skills.gamma.user, 1)
})

test('statistics: appending a frame changes the recorded totals', async () => {
  const root = await mkdtemp(join(scratch, 'sessions-append-'))
  const dir = join(root, 'ws', 'session-append')
  const file = await makeSessionLog(dir, 'session.v4.jsonl.zstd', frames(sessionEvents()))
  const first = await scanSessionLog(file)
  const extra = frames([
    { type: 'tool/call', seq: 7, time: BASE_TIME + 900, data: { turn: 3, step: 1, callId: 'call-d', name: 'skill', arguments: '{"name":"alpha"}' } },
    { type: 'tool/result', seq: 8, time: BASE_TIME + 950, data: { message: { role: 'tool', toolCallId: 'call-d', content: [{ type: 'text', text: '<skill_content name="alpha">…</skill_content>' }] } } },
  ])
  const appended = join(dir, 'session.v4.jsonl.zstd')
  await writeFile(appended, Buffer.concat([await readFile(file.path), extra]))
  const info = await stat(appended)
  const second = await scanSessionLog({ path: appended, size: info.size, mtimeMs: Math.round(info.mtimeMs) })
  assert.equal(first.record.skills.alpha.calls, 1)
  assert.equal(second.record.skills.alpha.calls, 2)
  assert.ok(first.record.bytes < second.record.bytes)
})

/* ------------------------------------------------------------------------- */
/* creation / modification history and git state                             */
/* ------------------------------------------------------------------------- */

function gitBinary() {
  try {
    execFileSync('git', ['--version'], { encoding: 'utf8', windowsHide: true })
    return 'git'
  } catch {
    return GIT_CANDIDATES.find(candidate => existsSync(candidate))
  }
}

function gitRun(cwd, args) {
  const git = gitBinary()
  assert.ok(git, 'the local git executable is required for this test')
  return execFileSync(git, args, { cwd, encoding: 'utf8', windowsHide: true })
}

function normalizedPath(value) {
  return String(value).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

test('summarizeChanges and parseCommits read git output', () => {
  const changes = summarizeChanges(' M a.md\u0000?? b.md\u0000A  c.md\u0000')
  assert.equal(changes.total, 3)
  assert.equal(changes.staged, 1)
  assert.equal(changes.unstaged, 1)
  assert.equal(changes.untracked, 1)
  assert.deepEqual(changes.files.map(entry => entry.path), ['a.md', 'b.md', 'c.md'])

  const commits = parseCommits('0123456789abcdef\u001f2026-12-05T10:00:00+08:00\u001fAlice\u001ffeat: demo\nfedcba9876543210\u001f2026-12-04T09:00:00+08:00\u001fBob\u001finit')
  assert.equal(commits.length, 2)
  assert.equal(commits[0].short, '0123456')
  assert.equal(commits[0].author, 'Alice')
  assert.equal(commits[0].subject, 'feat: demo')
  assert.ok(commits[0].time > commits[1].time)
})

test('fsHistory and gitHistoryFor describe a skill inside a git repository', async () => {
  const repo = await mkdtemp(join(scratch, 'gitrepo-'))
  gitRun(repo, ['init', '-b', 'main'])
  const skillDir = join(repo, 'demo-skill')
  await mkdir(join(skillDir, 'references'), { recursive: true })
  await writeFile(join(skillDir, 'SKILL.md'), '---\nname: demo-skill\ndescription: Demo\n---\n', 'utf8')
  await writeFile(join(skillDir, 'references', 'a.md'), 'a', 'utf8')
  gitRun(repo, ['add', '-A'])
  gitRun(repo, ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'feat: add demo skill'])

  await writeFile(join(skillDir, 'SKILL.md'), '---\nname: demo-skill\ndescription: Demo v2\n---\n', 'utf8')
  await writeFile(join(skillDir, 'extra.md'), 'x', 'utf8')

  const layout = describeLayout(join(skillDir, 'SKILL.md'))
  const fs = await fsHistory(layout)
  assert.equal(fs.kind, 'bundle')
  assert.ok(fs.createdAt > 0)
  assert.ok(fs.modifiedAt >= fs.createdAt)
  assert.ok(fs.fileCount >= 3)
  assert.ok(fs.files.some(file => file.name === 'SKILL.md'))
  assert.ok(fs.files.some(file => file.name === 'a.md'))

  const toolkit = createGitToolkit(normalizeConfig({}))
  const info = await gitHistoryFor(toolkit, { probeDir: skillDir, targetPath: skillDir })
  assert.equal(normalizedPath(info.repo), normalizedPath(repo))
  assert.equal(info.branch, 'main')
  assert.equal(info.detached, false)
  assert.equal(info.relPath, 'demo-skill')
  assert.ok(info.commits.length >= 1)
  assert.match(info.commits[0].subject, /add demo skill/)
  assert.ok(info.dirty.total >= 2)
  assert.ok(info.dirty.files.some(file => file.path.endsWith('extra.md')))
  assert.ok(info.repository.total >= 2)
  assert.ok(info.head !== null)
  assert.notEqual(info.head.hash, undefined)
  assert.deepEqual(info.warnings, [])
})

test('gitHistoryFor reports a non-repository skill without throwing', async () => {
  const directory = await mkdtemp(join(scratch, 'plain-'))
  await writeFile(join(directory, 'SKILL.md'), '---\nname: plain\n---\n', 'utf8')
  const toolkit = createGitToolkit(normalizeConfig({}))
  const info = await gitHistoryFor(toolkit, { probeDir: directory, targetPath: directory })
  assert.equal(info.repo, null)
  assert.equal(info.reason, 'not-a-repo')
  assert.equal(info.branch, undefined)
})

test('buildSkillHistory follows a catalog skill and the archive fallback', async () => {
  const repo = await mkdtemp(join(scratch, 'histrepo-'))
  gitRun(repo, ['init', '-b', 'main'])
  const skillDir = join(repo, 'demo-skill')
  await mkdir(skillDir, { recursive: true })
  await writeFile(join(skillDir, 'SKILL.md'), '---\nname: demo-skill\ndescription: Demo\n---\n', 'utf8')
  gitRun(repo, ['add', '-A'])
  gitRun(repo, ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'feat: add demo'])

  const summary = {
    name: 'demo-skill',
    description: 'Demo',
    source: 'user-dsh',
    provider: 'filesystem',
    path: join(skillDir, 'SKILL.md'),
    invocation: { modelInvocable: true, userInvocable: true },
  }
  const config = normalizeConfig({})
  const state = normalizeState(undefined)
  state.roots.push({ path: repo, source: 'user-dsh' })
  const toolkit = createGitToolkit(config)
  const cache = new Map()

  const active = await buildSkillHistory(fakeContext(summary), config, state, toolkit, cache, 'demo-skill', true)
  assert.equal(active.ok, true)
  assert.equal(active.archived, false)
  assert.ok(active.fs.fileCount >= 1)
  assert.ok(active.git !== null)
  assert.equal(active.gitReason, null)
  assert.equal(normalizedPath(active.git.repo), normalizedPath(repo))

  await actionArchive(fakeContext(summary), config, state, { name: 'demo-skill' })
  const archived = await buildSkillHistory(fakeContext(undefined), config, state, toolkit, cache, 'demo-skill', true)
  assert.equal(archived.ok, true)
  assert.equal(archived.archived, true)
  assert.ok(archived.fs.files.length >= 1)
  assert.ok(archived.git !== null)
  // Archiving auto-commits the move into the skill root's repository.
  assert.equal(archived.git.dirty.total, 0)
  const committedFiles = gitRun(repo, ['show', '--no-renames', '--name-status', '--format=', 'HEAD'])
  assert.match(committedFiles, /D\tdemo-skill\/SKILL\.md/)
  assert.match(committedFiles, /A\t_archived\/demo-skill\/SKILL\.md/)
})

test('buildSkillHistory skips git for a bundled skill and rejects unknown names', async () => {
  const config = normalizeConfig({})
  const state = normalizeState(undefined)
  const toolkit = createGitToolkit(config)
  const packaged = join(scratch, 'node_modules', '@deepseek-ai', 'pkg', 'skills', 'packaged', 'SKILL.md')
  const summary = {
    name: 'packaged',
    description: 'Packaged',
    source: 'custom',
    provider: 'filesystem',
    path: packaged,
    invocation: { modelInvocable: true, userInvocable: true },
  }
  const bundled = await buildSkillHistory(fakeContext(summary), config, state, toolkit, new Map(), 'packaged', true)
  assert.equal(bundled.ok, true)
  assert.equal(bundled.git, null)
  assert.equal(bundled.gitReason, 'package')

  await assert.rejects(
    () => buildSkillHistory(fakeContext(undefined), config, state, toolkit, new Map(), 'missing-skill', true),
    /not in the catalog or the archive/,
  )
})

/* ------------------------------------------------------------------------- */
/* source detail                                                             */
/* ------------------------------------------------------------------------- */

test('source detail: helpers classify packages, roots and kinds', () => {
  assert.equal(rootHint('C:\\dsh\\data\\skills'), 'data/skills')
  assert.equal(rootHint('C:\\Users\\alice\\.agents\\skills'), '.agents/skills')
  assert.equal(rootHint('D:\\work\\project\\skills-src'), 'skills-src')
  assert.equal(
    packageNameFromPath('D:\\x\\node_modules\\@deepseek-ai\\dsh-agent-preset\\skills\\a\\SKILL.md'),
    '@deepseek-ai/dsh-agent-preset',
  )
  assert.equal(packageNameFromPath('D:\\x\\node_modules\\dsh-office\\skills\\a.md'), 'dsh-office')
  assert.equal(packageNameFromPath('D:\\skills\\a\\SKILL.md'), '')
  assert.equal(sourceKindOf('user-dsh'), 'user')
  assert.equal(sourceKindOf('user-agents'), 'shared')
  assert.equal(sourceKindOf('bundled'), 'bundled')
  assert.equal(sourceKindOf('weird'), 'unknown')

  const archived = sourceInfoForArchive({
    source: 'user-dsh',
    provider: 'filesystem',
    root: 'C:\\dsh\\data\\skills',
    path: 'C:\\dsh\\data\\skills\\demo\\SKILL.md',
    linkedFrom: ['D:\\links\\demo'],
  })
  assert.equal(archived.kind, 'user')
  assert.equal(archived.hint, 'data/skills')
  assert.deepEqual(archived.linkedFrom, ['D:\\links\\demo'])
})

test('source detail: a junctioned skill reports the real root and its link', async () => {
  const base = await mkdtemp(join(scratch, 'srcinfo-'))
  const realRoot = join(base, 'skills-src')
  const linkRoot = join(base, 'links')
  await mkdir(join(realRoot, 'demo-skill'), { recursive: true })
  await writeFile(join(realRoot, 'demo-skill', 'SKILL.md'), '---\nname: demo-skill\n---\n', 'utf8')
  await mkdir(linkRoot, { recursive: true })
  await symlink(join(realRoot, 'demo-skill'), join(linkRoot, 'demo-skill'), process.platform === 'win32' ? 'junction' : 'dir')

  const state = normalizeState(undefined)
  state.roots.push({ path: linkRoot, source: 'user-dsh' })
  const layout = describeLayout(join(realRoot, 'demo-skill', 'SKILL.md'))
  const info = await describeSourceInfo(state, {
    name: 'demo-skill',
    source: 'user-dsh',
    provider: 'filesystem',
    path: layout.file,
  }, layout)
  assert.equal(info.kind, 'user')
  assert.equal(info.root, realRoot)
  assert.equal(info.hint, 'skills-src')
  assert.equal(info.linkedFrom.length, 1)
  assert.equal(normalizedPath(info.linkedFrom[0]), normalizedPath(join(linkRoot, 'demo-skill')))
})

test('source detail: a packaged preset skill is labeled by its package', async () => {
  const state = normalizeState(undefined)
  const file = join(scratch, 'node_modules', '@deepseek-ai', 'dsh-agent-preset', 'skills', 'dsh-doc', 'SKILL.md')
  const layout = describeLayout(file)
  const info = await describeSourceInfo(state, {
    name: 'dsh-doc',
    source: 'custom',
    provider: 'filesystem',
    path: file,
  }, layout)
  assert.equal(info.kind, 'package')
  assert.equal(info.packageName, '@deepseek-ai/dsh-agent-preset')
  assert.equal(info.hint, 'dsh-agent-preset')
  assert.equal(info.root, layout.root)
  assert.deepEqual(info.linkedFrom, [])
})

test('source detail: a virtual skill with a packaged resourceBase names its owning plugin', async () => {
  const state = normalizeState(undefined)
  const resourceDir = join(scratch, 'profile', 'node_modules', '@wxg-prc-cpg', 'browser-skill-dsh-plugin', 'skill')
  const info = await describeSourceInfo(state, {
    name: 'browser-skill',
    source: 'bundled',
    provider: 'runtime',
    resourceBase: { kind: 'directory', path: resourceDir },
  }, undefined)
  assert.equal(info.kind, 'plugin')
  assert.equal(info.hint, 'browser-skill-dsh-plugin')
  assert.equal(info.packageName, '@wxg-prc-cpg/browser-skill-dsh-plugin')
  assert.equal(info.root, resourceDir)
  assert.deepEqual(info.linkedFrom, [])

  // A runtime virtual skill without a packaged base still uses its directory name.
  const plainDir = join(scratch, 'some-owner', 'skill-dir')
  const plain = await describeSourceInfo(state, {
    name: 'plain-skill', source: 'bundled', provider: 'runtime',
    resourceBase: { kind: 'directory', path: plainDir },
  }, undefined)
  assert.equal(plain.kind, 'bundled')
  assert.equal(plain.hint, 'skill-dir')
  assert.equal(plain.root, plainDir)
  assert.equal(plain.packageName, '')

  // Explicit providers and bare runtime registrations keep their existing mapping.
  const office = await describeSourceInfo(state, { name: 'office', source: 'bundled', provider: 'dsh-office' }, undefined)
  assert.equal(office.kind, 'plugin')
  assert.equal(office.hint, 'dsh-office')
  const bare = await describeSourceInfo(state, { name: 'bare', source: 'bundled', provider: 'runtime' }, undefined)
  assert.deepEqual(bare, { kind: 'bundled', root: '', hint: '', packageName: '', linkedFrom: [] })
  // Non-directory resource bases do not invent a package.
  const urlBase = await describeSourceInfo(state, {
    name: 'remote', source: 'bundled', provider: 'runtime', resourceBase: { kind: 'url', url: 'https://example.com/skills/x' },
  }, undefined)
  assert.equal(urlBase.hint, '')
  assert.equal(urlBase.packageName, '')
})

/* ------------------------------------------------------------------------- */
/* editable categories + model-assisted reclassification                     */
/* ------------------------------------------------------------------------- */

test('categories: old state seeds editable categories, explicit empty list stays empty', () => {
  assert.equal(STATE_VERSION, 3)
  const legacy = normalizeState({ version: 2, roots: [], archive: [] })
  assert.equal(legacy.categoriesSeeded, true)
  assert.deepEqual(legacy.assignments, {})
  assert.ok(legacy.categories.some(category => category.id === 'seed-compute' && category.name === '计算与仿真'))
  assert.equal(legacy.categories.length, seedCategories().length)

  const cleared = normalizeState({ version: 3, categories: [], assignments: {} })
  assert.equal(cleared.categoriesSeeded, false)
  assert.deepEqual(cleared.categories, [])

  const restored = normalizeState({
    version: 3,
    categories: [{ id: 'c1', name: '课程作业', source: 'manual', createdAt: 10 }],
    assignments: { alpha: 'c1', beta: 'missing' },
  })
  assert.deepEqual(restored.categories.map(c => c.name), ['课程作业'])
  assert.deepEqual(restored.assignments, { alpha: 'c1' })
  assert.equal(restored.categoriesSeeded, false)
})

test('categories: create, rename, delete and assign enforce validation', () => {
  const state = normalizeState({
    version: 3,
    categories: [{ id: 'seed-compute', name: '计算与仿真', source: 'seed', createdAt: 1 }],
    assignments: { alpha: 'seed-compute' },
  })
  const created = actionCategoryCreate(state, { name: '  课程作业  ' })
  assert.equal(created.category.name, '课程作业')
  assert.match(created.category.id, /^cat-/)
  assert.equal(created.category.source, 'manual')
  assert.throws(() => actionCategoryCreate(state, { name: '计算与仿真' }), /已经有名为/)
  assert.throws(() => actionCategoryCreate(state, { name: '课程作业' }), /已经有名为/)
  assert.throws(() => actionCategoryCreate(state, { name: '   ' }), /1–24/)
  assert.throws(() => actionCategoryCreate(state, { name: 'x'.repeat(25) }), /1–24/)
  assert.throws(() => actionCategoryCreate(state, { name: '未分类' }), /保留/)
  assert.equal(cleanCategoryName('  a   b  '), 'a b')

  const renamed = actionCategoryRename(state, { id: created.category.id, name: '作业与课程' })
  assert.equal(renamed.category.name, '作业与课程')
  assert.throws(() => actionCategoryRename(state, { id: 'missing', name: 'x' }), /不存在/)
  assert.throws(() => actionCategoryRename(state, { id: created.category.id, name: '计算与仿真' }), /已经有名为/)

  actionCategoryAssign(state, { name: 'beta', categoryId: created.category.id })
  assert.equal(state.assignments.beta, created.category.id)
  actionCategoryAssign(state, { name: 'alpha', categoryId: created.category.id })
  assert.equal(state.assignments.alpha, created.category.id)
  assert.throws(() => actionCategoryAssign(state, { name: 'alpha', categoryId: 'nope' }), /不存在/)
  actionCategoryAssign(state, { name: 'beta', categoryId: '' })
  assert.equal(state.assignments.beta, undefined)

  const deleted = actionCategoryDelete(state, { id: created.category.id })
  assert.equal(deleted.unassigned, 1)
  assert.equal(state.assignments.alpha, undefined)
  assert.equal(state.categories.some(category => category.id === created.category.id), false)
  assert.throws(() => actionCategoryDelete(state, { id: created.category.id }), /不存在/)
})

test('categories: classification output is parsed strictly', () => {
  const known = new Set(['alpha', 'beta', 'gamma'])
  const fenced = '```json\n{"groups":[{"name":"计算类","skills":["alpha","ghost","alpha"]},{"name":"未分类","skills":["gamma"]},{"name":"整理类","skills":["beta"]},{"name":"空类","skills":["ghost"]}]}\n```'
  assert.deepEqual(parseClassification(fenced, known), [
    { name: '计算类', skills: ['alpha'] },
    { name: '整理类', skills: ['beta'] },
  ])
  assert.throws(() => parseClassification('no json here', known), /没有返回可解析/)
  assert.throws(() => parseClassification('{bad json}', known), /不是合法 JSON/)
  assert.deepEqual(parseClassification('{"groups":[]}', known), [])

  const input = buildClassificationInput([{ name: 'alpha', description: '数学  计算\n与推导' }])
  assert.match(input, /- alpha: 数学 计算 与推导/)
})

test('categories: model reclassification replaces groups and reuses matching ids', async () => {
  const calls = []
  const ctx = {
    get(service) {
      if (service === 'llm') {
        return {
          stream(options) {
            calls.push(options)
            return (async function* () {
              yield { type: 'text-delta', text: '```json\n{"groups":[{"name":"计算类","skills":["alpha"]},{"name":"整理类","skills":["beta","ghost"]},{"name":"未分类","skills":[]}]}' }
              yield { type: 'finish', reason: { kind: 'completed' } }
            })()
          },
        }
      }
      if (service === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'm1' }) }
      return undefined
    },
    skills: {
      snapshot: async () => ({
        skills: [
          { name: 'alpha', description: '数学计算', source: 'user-dsh', provider: 'filesystem', path: '/nope/a/SKILL.md', invocation: {} },
          { name: 'beta', description: '文件整理', source: 'user-dsh', provider: 'filesystem', path: '/nope/b/SKILL.md', invocation: {} },
          { name: 'gamma', description: '写作', source: 'user-dsh', provider: 'filesystem', path: '/nope/c/SKILL.md', invocation: {} },
        ],
        complete: true,
      }),
    },
  }
  const state = normalizeState({
    version: 3,
    categories: [
      { id: 'old-calc', name: '计算类', source: 'manual', createdAt: 5 },
      { id: 'old-other', name: '旧类', source: 'manual', createdAt: 6 },
    ],
    assignments: { alpha: 'old-other', gamma: 'old-other' },
  })
  const result = await actionCategoryAuto(ctx, normalizeConfig({}), state)
  assert.equal(result.groups, 2)
  assert.equal(result.assigned, 2)
  assert.equal(result.model, 'fake/m1')
  assert.equal(state.categories.length, 2)
  assert.equal(state.categories[0].id, 'old-calc')
  assert.equal(state.categories[0].source, 'auto')
  assert.equal(state.categories[1].name, '整理类')
  assert.equal(state.assignments.alpha, 'old-calc')
  assert.equal(state.assignments.beta, state.categories[1].id)
  assert.equal(state.assignments.gamma, undefined)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].provider, 'fake')
  assert.equal(calls[0].model, 'm1')
  assert.equal(calls[0].sessionId, undefined)
  assert.match(calls[0].messages[0].content[0].text, /- alpha: 数学计算/)

  assert.equal(describeAi(ctx).available, true)
  assert.equal(describeAi(ctx).model, 'm1')
  assert.equal(describeAi({ get: () => undefined }).available, false)
})

test('categories: model-assisted classification reports missing LLM or model', async () => {
  const snapshotCtx = {
    get: () => undefined,
    skills: {
      snapshot: async () => ({
        skills: [{ name: 'alpha', description: 'x', source: 'user-dsh', provider: 'filesystem', path: '/nope/a/SKILL.md', invocation: {} }],
        complete: true,
      }),
    },
  }
  const state = normalizeState({ version: 3, categories: [], assignments: {} })
  await assert.rejects(() => actionCategoryAuto(snapshotCtx, normalizeConfig({}), state), /没有可用的模型服务/)

  const noModelCtx = {
    ...snapshotCtx,
    get(service) {
      if (service === 'llm') return { stream() {} }
      if (service === 'agentDefaultModel') return { currentSelection: () => ({}) }
      return undefined
    },
  }
  await assert.rejects(() => actionCategoryAuto(noModelCtx, normalizeConfig({}), state), /还没有设置默认模型/)
})

test('categories: model output with no valid group is rejected', async () => {
  const ctx = {
    get(service) {
      if (service === 'llm') {
        return {
          stream() {
            return (async function* () {
              yield { type: 'text-delta', text: '{"groups":[{"name":"空","skills":["ghost"]}]}' }
            })()
          },
        }
      }
      if (service === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'm1' }) }
      return undefined
    },
    skills: {
      snapshot: async () => ({
        skills: [{ name: 'alpha', description: 'x', source: 'user-dsh', provider: 'filesystem', path: '/nope/a/SKILL.md', invocation: {} }],
        complete: true,
      }),
    },
  }
  const state = normalizeState({ version: 3, categories: [{ id: 'keep', name: '保留', source: 'manual', createdAt: 1 }], assignments: { alpha: 'keep' } })
  await assert.rejects(() => actionCategoryAuto(ctx, normalizeConfig({}), state), /没有给出有效的分类/)
  assert.deepEqual(state.assignments, { alpha: 'keep' })
})

/* ------------------------------------------------------------------------- */
/* real archive → restore → delete flow                                      */
/* ------------------------------------------------------------------------- */

function fakeContext(summary) {
  return {
    get(skillName) {
      if (skillName === 'agents') return { list: () => [] }
      return undefined
    },
    skills: {
      snapshot: async () => ({ skills: summary === undefined ? [] : [summary], complete: true }),
    },
  }
}

async function makeRoot() {
  const root = await mkdtemp(join(scratch, 'skills-'))
  const dir = join(root, 'demo-skill')
  await mkdir(join(dir, 'references'), { recursive: true })
  await writeFile(join(dir, 'SKILL.md'), '---\nname: demo-skill\ndescription: A demo skill\n---\n\n# Demo\n', 'utf8')
  await writeFile(join(dir, 'references', 'note.md'), 'kept', 'utf8')
  return { root, dir }
}

/** Windows can hold a directory handle briefly; retry the test's own moves. */
async function moveWithRetry(from, to) {
  const { rename } = await import('node:fs/promises')
  let lastError
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      lastError = error
      await new Promise(resolve => setTimeout(resolve, 50 * (attempt + 1)))
    }
  }
  throw lastError
}

test('archive moves the bundle into _archived, restore puts it back, delete removes it', async () => {
  const { root, dir } = await makeRoot()
  const summary = {
    name: 'demo-skill',
    description: 'A demo skill',
    source: 'user-dsh',
    provider: 'filesystem',
    path: join(dir, 'SKILL.md'),
    invocation: { modelInvocable: true, userInvocable: true },
  }
  const ctx = fakeContext(summary)
  const config = normalizeConfig({})
  const state = normalizeState(undefined)
  state.roots.push({ path: root, source: 'user-dsh' })

  const archivedResult = await actionArchive(ctx, config, state, { name: 'demo-skill' })
  assert.equal(state.archive.length, 1)
  assert.equal(archivedResult.archivePath, join(root, '_archived', 'demo-skill'))
  assert.equal(archivedResult.readme.reason, 'missing')
  assert.equal(archivedResult.git.reason, 'not-a-repo')
  assert.equal(existsSync(dir), false)
  assert.equal(existsSync(join(root, '_archived', 'demo-skill', 'SKILL.md')), true)
  assert.equal(existsSync(join(root, '_archived', 'demo-skill', 'references', 'note.md')), true)

  const scanned = await listArchived(state)
  assert.equal(scanned.records.length, 1)
  assert.equal(scanned.records[0].name, 'demo-skill')
  assert.equal(scanned.records[0].kind, 'bundle')

  await actionRestore(state, { archivePath: archivedResult.archivePath })
  assert.equal(state.archive.length, 0)
  assert.equal(existsSync(join(dir, 'SKILL.md')), true)

  const rearchived = await actionArchive(ctx, config, state, { name: 'demo-skill' })
  await assert.rejects(
    () => actionDelete(state, { archivePath: rearchived.archivePath, confirmName: 'wrong-name' }),
    /type the skill name/,
  )
  await actionDelete(state, { archivePath: rearchived.archivePath, confirmName: 'demo-skill' })
  assert.equal(existsSync(rearchived.archivePath), false)
  assert.equal(state.archive.length, 0)
})

test('archive refuses a skill inside node_modules', async () => {
  const root = await mkdtemp(join(scratch, 'nm-'))
  const dir = join(root, 'node_modules', 'pkg', 'skills', 'packaged')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'SKILL.md'), '---\nname: packaged\ndescription: Packaged\n---\n', 'utf8')
  const summary = {
    name: 'packaged',
    description: 'Packaged',
    source: 'custom',
    provider: 'filesystem',
    path: join(dir, 'SKILL.md'),
    invocation: { modelInvocable: true, userInvocable: true },
  }
  const state = normalizeState(undefined)
  await assert.rejects(
    () => actionArchive(fakeContext(summary), normalizeConfig({}), state, { name: 'packaged' }),
    /installed package or a bundled root/,
  )
  assert.equal(state.archive.length, 0)
  assert.equal(existsSync(join(dir, 'SKILL.md')), true)
})

test('delete refuses a path outside the archive folder', async () => {
  const { dir } = await makeRoot()
  const state = normalizeState(undefined)
  // A corrupted/hostile manifest pointing at real skill files must not delete them.
  state.archive.push({
    id: 'x',
    name: 'demo-skill',
    description: '',
    whenToUse: '',
    source: 'user-dsh',
    provider: 'filesystem',
    kind: 'bundle',
    root: join(scratch, 'elsewhere'),
    path: join(dir, 'SKILL.md'),
    archivePath: dir,
    restoreTo: join(scratch, 'elsewhere', 'demo-skill'),
    linkedFrom: [],
    archivedAt: Date.now(),
    mtimeMs: 0,
    size: 0,
  })
  await assert.rejects(
    () => actionDelete(state, { archivePath: dir, confirmName: 'demo-skill' }),
    /outside the archive folder/,
  )
  const info = await stat(join(dir, 'SKILL.md'))
  assert.ok(info.isFile())
})

test('a scan-only archive entry is adopted into the manifest', async () => {
  const { root, dir } = await makeRoot()
  const archiveDir = join(root, '_archived')
  await mkdir(archiveDir, { recursive: true })
  await moveWithRetry(dir, join(archiveDir, 'demo-skill'))
  const state = normalizeState(undefined)
  state.roots.push({ path: root, source: 'user-dsh' })
  const scanned = await listArchived(state)
  assert.equal(scanned.changed, true)
  assert.equal(state.archive.length, 1)
  assert.equal(state.archive[0].name, 'demo-skill')
  assert.equal(state.archive[0].restoreTo, join(root, 'demo-skill'))
  const restored = await actionRestore(state, { archivePath: state.archive[0].archivePath })
  assert.equal(restored.restoredTo, join(root, 'demo-skill'))
  const body = await readFile(join(root, 'demo-skill', 'SKILL.md'), 'utf8')
  assert.match(body, /name: demo-skill/)
})

test('a junctioned skill archives its real directory and delete prunes the dangling link', async () => {
  const { symlink } = await import('node:fs/promises')
  const root = await mkdtemp(join(scratch, 'linkroot-'))
  const targetParent = await mkdtemp(join(scratch, 'target-'))
  const target = join(targetParent, 'linked-skill')
  await mkdir(target, { recursive: true })
  await writeFile(join(target, 'SKILL.md'), '---\nname: linked-skill\ndescription: Linked\n---\n', 'utf8')
  const link = join(root, 'linked-skill')
  await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir')

  // The registry reports the resolved path, exactly as dsh-skill-filesystem does.
  const summary = {
    name: 'linked-skill',
    description: 'Linked',
    source: 'user-dsh',
    provider: 'filesystem',
    path: join(target, 'SKILL.md'),
    invocation: { modelInvocable: true, userInvocable: true },
  }
  const state = normalizeState(undefined)
  state.roots.push({ path: root, source: 'user-dsh' })

  const archived = await actionArchive(fakeContext(summary), normalizeConfig({}), state, { name: 'linked-skill' })
  assert.equal(archived.archivePath, join(targetParent, '_archived', 'linked-skill'))
  assert.deepEqual(state.archive[0].linkedFrom, [link])
  assert.equal(existsSync(target), false)
  // The junction still exists, now dangling, so the skill is not discoverable.
  assert.ok((await lstat(link)).isSymbolicLink())

  await actionRestore(state, { archivePath: archived.archivePath })
  const restored = await stat(join(link, 'SKILL.md'))
  assert.ok(restored.isFile())

  const rearchived = await actionArchive(fakeContext(summary), normalizeConfig({}), state, { name: 'linked-skill' })
  const deleted = await actionDelete(state, { archivePath: rearchived.archivePath, confirmName: 'linked-skill' })
  assert.equal(deleted.removed, true)
  assert.deepEqual(deleted.prunedLinks, [link])
  assert.equal(existsSync(link), false)
  assert.equal(existsSync(target), false)
})

/* ------------------------------------------------------------------------- */
/* end-to-end routes with a fake Cordis context                              */
/* ------------------------------------------------------------------------- */

test('the host routes serve catalog, statistics and refresh end to end', async () => {
  const sessionsRoot = join(scratch, 'dsh', 'sessions')
  await makeSessionLog(
    join(sessionsRoot, '--D-proj--', 'session-e2e'),
    'session.v4.jsonl.zstd',
    frames(sessionEvents()),
  )
  const skillRoot = await mkdtemp(join(scratch, 'e2e-skills-'))
  const skillDir = join(skillRoot, 'alpha')
  await mkdir(skillDir, { recursive: true })
  await writeFile(join(skillDir, 'SKILL.md'), '---\nname: alpha\ndescription: Alpha skill\ncategory: study\n---\n', 'utf8')

  const routes = new Map()
  const context = {
    connection: {
      fetch: {
        register(spec) {
          routes.set(spec.path, spec.fetch)
          return async () => {}
        },
      },
    },
    skills: {
      snapshot: async () => ({
        skills: [{
          name: 'alpha',
          description: 'Alpha skill',
          source: 'user-dsh',
          provider: 'filesystem',
          path: join(skillDir, 'SKILL.md'),
          invocation: { modelInvocable: true, userInvocable: true },
        }],
        complete: true,
      }),
    },
    get(service) {
      if (service === 'agents') return { list: () => [] }
      return undefined
    },
    effect(run) {
      const cleanup = run()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
    logger: () => ({ warn() {} }),
  }
  const cleanups = []
  apply(context, { catalogCacheTtlMs: 1, statsMaxAgeMs: 1, statsScanBudgetMs: 20000 })

  const inventory = routes.get('/api/skill-manager/inventory')
  const action = routes.get('/api/skill-manager/action')
  const history = routes.get('/api/skill-manager/history')
  const content = routes.get(CONTENT_ROUTE)
  assert.equal(typeof inventory, 'function')
  assert.equal(typeof action, 'function')
  assert.equal(typeof history, 'function')
  assert.equal(typeof content, 'function')

  let body
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const response = await inventory(new Request('http://localhost/api/skill-manager/inventory?stats=1'))
    body = await response.json()
    if (body.stats?.status === 'ready' && (body.stats?.totals?.sessionsTotal ?? 0) > 0) break
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  assert.equal(body.ok, true)
  assert.equal(body.stats.status, 'ready')
  assert.equal(body.stats.totals.sessionsTotal, 1)
  assert.equal(body.stats.totals.loads, 2)
  assert.equal(body.stats.totals.failed, 1)
  assert.equal(body.stats.failures.length, 1)
  assert.equal(body.stats.failures[0].name, 'beta')
  const alpha = body.skills.find(skill => skill.name === 'alpha')
  assert.equal(alpha.category, 'study')
  assert.equal(alpha.usage.total, 1)
  assert.equal(alpha.sourceInfo.kind, 'user')
  assert.equal(alpha.sourceInfo.root, skillRoot)
  assert.equal(alpha.sourceInfo.hint, basename(skillRoot))
  // Pre-v3 state seeds editable categories once and assigns by the old rules.
  assert.ok(Array.isArray(body.categories))
  assert.ok(body.categories.some(category => category.id === 'seed-study' && category.name === '解题与课程'))
  assert.equal(alpha.categoryId, 'seed-study')
  assert.equal(body.ai.available, false)

  const postAction = async (payload) => (await action(new Request('http://localhost/api/skill-manager/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  }))).json()

  const created = await postAction({ action: 'category.create', name: '我的自定义类' })
  assert.equal(created.ok, true)
  const customId = created.result.category.id
  assert.ok(created.inventory.categories.some(category => category.id === customId && category.name === '我的自定义类'))
  const assigned = await postAction({ action: 'category.assign', name: 'alpha', categoryId: customId })
  assert.equal(assigned.ok, true)
  assert.equal(assigned.inventory.skills.find(skill => skill.name === 'alpha').categoryId, customId)
  const renamed = await postAction({ action: 'category.rename', id: customId, name: '改名后的类' })
  assert.equal(renamed.result.category.name, '改名后的类')
  const removed = await postAction({ action: 'category.delete', id: customId })
  assert.equal(removed.result.unassigned, 1)
  assert.equal(removed.inventory.skills.find(skill => skill.name === 'alpha').categoryId, '')
  const noLlm = await postAction({ action: 'category.auto' })
  assert.equal(noLlm.ok, false)
  assert.equal(noLlm.code, 'NO_LLM')

  // Full-text read and version-guarded save through the real routes.
  const readContent = async (name) => (await content(new Request(`http://localhost${CONTENT_ROUTE}?name=${encodeURIComponent(name)}`))).json()
  const originalContent = await readFile(join(skillDir, 'SKILL.md'), 'utf8')
  const read = await readContent('alpha')
  assert.equal(read.ok, true)
  assert.equal(read.exists, true)
  assert.equal(read.editable, true)
  assert.equal(read.reason, '')
  assert.equal(read.content, originalContent)
  assert.equal(read.hash, hashText(originalContent))
  assert.equal(read.maxBytes, MAX_CONTENT_BYTES)

  const updated = '---\nname: alpha\ndescription: Alpha skill (edited)\ncategory: study\n---\n\n# Alpha\n\nNew body.\n'
  const saved = await postAction({ action: 'skill.save', name: 'alpha', content: updated, baseHash: read.hash })
  assert.equal(saved.ok, true)
  assert.equal(saved.result.hash, hashText(updated))
  assert.equal(await readFile(join(skillDir, 'SKILL.md'), 'utf8'), updated)
  assert.equal(saved.inventory.skills.find(skill => skill.name === 'alpha') !== undefined, true)
  const leftovers = (await readdir(skillDir)).filter(entry => entry.includes('.tmp'))
  assert.deepEqual(leftovers, [])

  const fresh = await readContent('alpha')
  assert.equal(fresh.hash, saved.result.hash)
  assert.equal(fresh.content, updated)
  // A stale base hash is rejected and leaves the file untouched.
  const conflict = await postAction({ action: 'skill.save', name: 'alpha', content: 'stale write', baseHash: read.hash })
  assert.equal(conflict.ok, false)
  assert.equal(conflict.code, 'CONFLICT')
  assert.equal(await readFile(join(skillDir, 'SKILL.md'), 'utf8'), updated)
  // Forced overwrite is accepted when the user confirms the conflict.
  const forced = await postAction({ action: 'skill.save', name: 'alpha', content: updated, baseHash: read.hash, force: true })
  assert.equal(forced.ok, true)
  // Save-and-commit goes through the same action route; a skill outside any
  // Git repository reports NOT_A_GIT_REPO without touching the file.
  const commitNoRepo = await postAction({ action: 'skill.commit', name: 'alpha' })
  assert.equal(commitNoRepo.ok, false)
  assert.equal(commitNoRepo.code, 'NOT_A_GIT_REPO')
  assert.equal(await readFile(join(skillDir, 'SKILL.md'), 'utf8'), updated)
  const missingContent = await content(new Request(`http://localhost${CONTENT_ROUTE}?name=nope`))
  assert.equal(missingContent.status, 404)
  const missingContentBody = await missingContent.json()
  assert.equal(missingContentBody.code, 'NOT_FOUND')

  const refreshResponse = await action(new Request('http://localhost/api/skill-manager/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'stats.refresh' }),
  }))
  const refreshed = await refreshResponse.json()
  assert.equal(refreshed.ok, true)
  assert.equal(refreshed.inventory.stats.totals.loads, 2)

  const missing = await action(new Request('http://localhost/api/skill-manager/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'skill.restore', archivePath: join(skillRoot, '_archived', 'nope') }),
  }))
  const missingBody = await missing.json()
  assert.equal(missingBody.ok, false)
  assert.equal(missingBody.code, 'NOT_FOUND')

  const historyResponse = await history(new Request(`http://localhost/api/skill-manager/history?name=alpha&force=1`))
  const historyBody = await historyResponse.json()
  assert.equal(historyBody.ok, true)
  assert.equal(historyBody.name, 'alpha')
  assert.equal(historyBody.archived, false)
  assert.ok(historyBody.fs.fileCount >= 1)
  assert.ok(historyBody.fs.files.some(file => file.name === 'SKILL.md'))
  assert.equal(historyBody.git, null)
  assert.equal(historyBody.gitReason, 'not-a-repo')

  const unknownHistory = await history(new Request('http://localhost/api/skill-manager/history?name=missing-skill'))
  const unknownHistoryBody = await unknownHistory.json()
  assert.equal(unknownHistoryBody.ok, false)
  assert.equal(unknownHistoryBody.code, 'NOT_FOUND')

  for (const cleanup of cleanups.splice(0)) {
    try {
      await cleanup()
    } catch {
      // Effects are best-effort here.
    }
  }
})

/* ------------------------------------------------------------------------- */
/* full-text preview and editing                                             */
/* ------------------------------------------------------------------------- */

test('full text: package, archived, virtual and oversized skills follow the read/edit rules', async () => {
  const root = await mkdtemp(join(scratch, 'content-'))
  const archivedDir = join(root, 'skills', '_archived', 'oldie')
  await mkdir(archivedDir, { recursive: true })
  const archivedFile = join(archivedDir, 'SKILL.md')
  await writeFile(archivedFile, '# Archived body\n', 'utf8')
  const pkgFile = join(root, 'node_modules', 'demo-pkg', 'skills', 'packaged', 'SKILL.md')
  await mkdir(dirname(pkgFile), { recursive: true })
  await writeFile(pkgFile, '# Packaged\n', 'utf8')
  const flatRoot = join(root, 'flat-skills')
  await mkdir(flatRoot, { recursive: true })
  const flatFile = join(flatRoot, 'note.md')
  await writeFile(flatFile, '# Flat note\n', 'utf8')
  const bigFile = join(root, 'big-skills', 'huge', 'SKILL.md')
  await mkdir(dirname(bigFile), { recursive: true })
  await writeFile(bigFile, `# Big\n${'x'.repeat(MAX_CONTENT_BYTES + 10)}`, 'utf8')

  const skills = [
    { name: 'packaged', description: 'pkg', source: 'bundled', provider: 'filesystem', path: pkgFile, invocation: {} },
    { name: 'note', description: 'flat', source: 'user-dsh', provider: 'filesystem', path: flatFile, invocation: {} },
    { name: 'huge', description: 'big', source: 'user-dsh', provider: 'filesystem', path: bigFile, invocation: {} },
    { name: 'synthetic', description: 'runtime', source: 'runtime', provider: 'runtime', invocation: {} },
  ]
  const ctx = {
    skills: { snapshot: async () => ({ skills, complete: true }) },
    get(service) {
      if (service === 'agents') return { list: () => [] }
      return undefined
    },
  }
  const state = normalizeState({
    version: 3,
    categories: [],
    assignments: {},
    archive: [{
      id: 'a1',
      name: 'oldie',
      kind: 'bundle',
      root: join(root, 'skills'),
      path: join(root, 'skills', 'oldie', 'SKILL.md'),
      archivePath: archivedDir,
      description: '',
      whenToUse: '',
      source: 'user-dsh',
      provider: 'filesystem',
      restoreTo: join(root, 'skills', 'oldie'),
      linkedFrom: [],
      archivedAt: 1,
      mtimeMs: 1,
      size: 16,
    }],
  })
  const config = normalizeConfig({})
  const read = async (name) => {
    const response = await handleContent(ctx, config, state, new Request(`http://localhost/api/skill-manager/content?name=${name}`))
    return { status: response.status, body: await response.json() }
  }

  const readOnly = await read('packaged')
  assert.equal(readOnly.status, 200)
  assert.equal(readOnly.body.editable, false)
  assert.equal(readOnly.body.reason, 'readonly')
  assert.equal(readOnly.body.content, '# Packaged\n')
  await assert.rejects(
    () => actionSkillSave(ctx, config, state, { name: 'packaged', content: 'hack', baseHash: readOnly.body.hash }),
    /只读技能/,
  )
  assert.equal(await readFile(pkgFile, 'utf8'), '# Packaged\n')

  const archived = await read('oldie')
  assert.equal(archived.status, 200)
  assert.equal(archived.body.editable, false)
  assert.equal(archived.body.reason, 'archived')
  assert.equal(archived.body.archived, true)
  assert.equal(archived.body.content, '# Archived body\n')
  await assert.rejects(
    () => actionSkillSave(ctx, config, state, { name: 'oldie', content: 'changed', baseHash: archived.body.hash, force: true }),
    /已归档/,
  )
  assert.equal(await readFile(archivedFile, 'utf8'), '# Archived body\n')

  const virtual = await read('synthetic')
  assert.equal(virtual.status, 200)
  assert.equal(virtual.body.exists, false)
  assert.equal(virtual.body.reason, 'virtual')
  await assert.rejects(
    () => actionSkillSave(ctx, config, state, { name: 'synthetic', content: 'x' }),
    /没有独立的指令文件/,
  )

  await assert.rejects(() => read('huge'), /超过预览与编辑上限/)
  await assert.rejects(
    () => actionSkillSave(ctx, config, state, { name: 'note', content: 'x'.repeat(MAX_CONTENT_BYTES + 1), baseHash: hashText('# Flat note\n') }),
    /超过编辑上限/,
  )
  await assert.rejects(
    () => actionSkillSave(ctx, config, state, { name: 'note', content: 123 }),
    /content must be a string/,
  )
  await assert.rejects(
    () => actionSkillSave(ctx, config, state, { name: 'ghost', content: 'x' }),
    /不存在或已被移走/,
  )

  // Flat skill: a matching hash saves; a missing or stale hash is rejected.
  const next = '# Flat note\n\nMore.\n'
  const saved = await actionSkillSave(ctx, config, state, { name: 'note', content: next, baseHash: hashText('# Flat note\n') })
  assert.equal(saved.hash, hashText(next))
  assert.equal(await readFile(flatFile, 'utf8'), next)
  await assert.rejects(
    () => actionSkillSave(ctx, config, state, { name: 'note', content: 'no hash' }),
    /已被修改/,
  )
  await assert.rejects(
    () => actionSkillSave(ctx, config, state, { name: 'note', content: 'stale', baseHash: hashText('# Flat note\n') }),
    /已被修改/,
  )
  assert.equal(await readFile(flatFile, 'utf8'), next)
  assert.deepEqual((await readdir(flatRoot)).filter(entry => entry.includes('.tmp')), [])
})

/* ------------------------------------------------------------------------- */
/* save-and-commit: skill.commit                                             */
/* ------------------------------------------------------------------------- */

function repoGit(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
}

function initTestRepo(repo) {
  repoGit(repo, ['init', '-q', '-b', 'main'])
  repoGit(repo, ['config', 'user.name', 'tester'])
  repoGit(repo, ['config', 'user.email', 'tester@example.com'])
  repoGit(repo, ['config', 'commit.gpgsign', 'false'])
  repoGit(repo, ['config', 'core.autocrlf', 'false'])
}

function commitCtx(skills) {
  return {
    skills: { snapshot: async () => ({ skills, complete: true }) },
    get(service) {
      if (service === 'agents') return { list: () => [] }
      return undefined
    },
  }
}

async function rejectedCommit(promise) {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('expected the commit to be rejected')
}

test('commit stages and commits only the target skill file and preserves other pending changes', async () => {
  const repo = await mkdtemp(join(scratch, 'commit-repo-'))
  initTestRepo(repo)
  await writeFile(join(repo, '.gitignore'), 'skills/ignored/\n', 'utf8')
  await writeFile(join(repo, 'other.txt'), 'one\n', 'utf8')
  repoGit(repo, ['add', '.gitignore', 'other.txt'])
  repoGit(repo, ['commit', '-qm', 'init'])
  const alphaDir = join(repo, 'skills', 'alpha')
  const ignoredDir = join(repo, 'skills', 'ignored')
  await mkdir(alphaDir, { recursive: true })
  await mkdir(ignoredDir, { recursive: true })
  const alphaFile = join(alphaDir, 'SKILL.md')
  const ignoredFile = join(ignoredDir, 'SKILL.md')
  await writeFile(alphaFile, '# Alpha v1\n', 'utf8')
  repoGit(repo, ['add', 'skills/alpha/SKILL.md'])
  repoGit(repo, ['commit', '-qm', 'add alpha'])
  // v2 of the tracked skill file, another staged file and an untracked file.
  await writeFile(alphaFile, '# Alpha v2\n', 'utf8')
  await writeFile(ignoredFile, '# Ignored\n', 'utf8')
  await writeFile(join(repo, 'other.txt'), 'two\n', 'utf8')
  await writeFile(join(repo, 'untracked.txt'), 'loose\n', 'utf8')
  repoGit(repo, ['add', 'other.txt'])
  const headBefore = repoGit(repo, ['rev-parse', 'HEAD'])

  const ctx = commitCtx([
    { name: 'alpha', description: 'a', source: 'user-dsh', provider: 'filesystem', path: alphaFile, invocation: {} },
    { name: 'ignored', description: 'i', source: 'user-dsh', provider: 'filesystem', path: ignoredFile, invocation: {} },
  ])
  const config = normalizeConfig({})
  const state = normalizeState({ version: 3, categories: [], assignments: {} })
  const result = await commitSkillFile(ctx, config, state, { name: 'alpha' })
  assert.equal(result.committed, true)
  assert.equal(result.reason, 'committed')
  assert.equal(result.relativePath, 'skills/alpha/SKILL.md')
  assert.equal(result.repoRoot, repo)
  assert.equal(result.message, 'docs: 更新 skills/alpha/SKILL.md')
  assert.match(result.hash, /^[0-9a-f]{4,}$/)
  assert.notEqual(repoGit(repo, ['rev-parse', 'HEAD']), headBefore)
  assert.equal(repoGit(repo, ['show', '--name-only', '--format=', 'HEAD']), 'skills/alpha/SKILL.md')
  assert.equal(repoGit(repo, ['show', 'HEAD:skills/alpha/SKILL.md']), '# Alpha v2')
  // Other pending changes are untouched: other.txt stays staged, untracked.txt stays untracked.
  const status = repoGit(repo, ['status', '--porcelain'])
  assert.ok(status.includes('M  other.txt'), status)
  assert.ok(status.includes('?? untracked.txt'), status)
  // The ignored untracked file is not committed and stays out of the index.
  assert.equal(repoGit(repo, ['ls-files', '--', 'skills/ignored/SKILL.md']), '')

  const headAfter = repoGit(repo, ['rev-parse', 'HEAD'])
  const clean = await commitSkillFile(ctx, config, state, { name: 'alpha' })
  assert.deepEqual(clean, { committed: false, reason: 'clean', repoRoot: repo, relativePath: 'skills/alpha/SKILL.md' })
  assert.equal(repoGit(repo, ['rev-parse', 'HEAD']), headAfter)
})

test('commit adds untracked skill files (also in an empty repository) and handles ignored, missing and non-repository files', async () => {
  const repo = await mkdtemp(join(scratch, 'commit-new-'))
  initTestRepo(repo)
  await writeFile(join(repo, '.gitignore'), 'skills/ignored/\n', 'utf8')
  const freshDir = join(repo, 'skills', 'fresh')
  const ignoredDir = join(repo, 'skills', 'ignored')
  await mkdir(freshDir, { recursive: true })
  await mkdir(ignoredDir, { recursive: true })
  const freshFile = join(freshDir, 'SKILL.md')
  const ignoredFile = join(ignoredDir, 'SKILL.md')
  await writeFile(freshFile, '# Fresh\n', 'utf8')
  await writeFile(ignoredFile, '# Nope\n', 'utf8')
  const skills = [
    { name: 'fresh', description: 'f', source: 'user-dsh', provider: 'filesystem', path: freshFile, invocation: {} },
    { name: 'ignored', description: 'i', source: 'user-dsh', provider: 'filesystem', path: ignoredFile, invocation: {} },
  ]
  const ctx = commitCtx(skills)
  const config = normalizeConfig({})
  const state = normalizeState({ version: 3, categories: [], assignments: {} })

  // Unborn HEAD (no commits yet) + untracked, non-ignored skill file.
  const first = await commitSkillFile(ctx, config, state, { name: 'fresh' })
  assert.equal(first.committed, true)
  assert.equal(first.message, 'docs: 新增 skills/fresh/SKILL.md')
  assert.equal(repoGit(repo, ['show', '--name-only', '--format=', 'HEAD']), 'skills/fresh/SKILL.md')
  assert.equal(repoGit(repo, ['show', 'HEAD:skills/fresh/SKILL.md']), '# Fresh')

  // Updating that now tracked file produces an update commit.
  await writeFile(freshFile, '# Fresh v2\n', 'utf8')
  const second = await commitSkillFile(ctx, config, state, { name: 'fresh' })
  assert.equal(second.committed, true)
  assert.equal(second.message, 'docs: 更新 skills/fresh/SKILL.md')
  assert.equal(repoGit(repo, ['show', 'HEAD:skills/fresh/SKILL.md']), '# Fresh v2')

  // Untracked + ignored is refused; the file stays on disk and out of the index.
  const ignoredError = await rejectedCommit(commitSkillFile(ctx, config, state, { name: 'ignored' }))
  assert.equal(ignoredError.status, 409)
  assert.equal(ignoredError.code, 'GIT_IGNORED')
  assert.equal(await readFile(ignoredFile, 'utf8'), '# Nope\n')
  assert.equal(repoGit(repo, ['ls-files', '--', 'skills/ignored/SKILL.md']), '')

  // File outside any repository.
  const loose = await mkdtemp(join(scratch, 'commit-loose-'))
  const looseFile = join(loose, 'SKILL.md')
  await writeFile(looseFile, '# Loose\n', 'utf8')
  const looseCtx = commitCtx([{ name: 'loose', description: 'l', source: 'user-dsh', provider: 'filesystem', path: looseFile, invocation: {} }])
  const looseError = await rejectedCommit(commitSkillFile(looseCtx, config, state, { name: 'loose' }))
  assert.equal(looseError.status, 409)
  assert.equal(looseError.code, 'NOT_A_GIT_REPO')

  // Missing instruction file.
  const missingCtx = commitCtx([{ name: 'gone', description: 'g', source: 'user-dsh', provider: 'filesystem', path: join(repo, 'gone', 'SKILL.md'), invocation: {} }])
  const missingError = await rejectedCommit(commitSkillFile(missingCtx, config, state, { name: 'gone' }))
  assert.equal(missingError.status, 404)
  assert.equal(missingError.code, 'NOT_FOUND')
})

test('commit keeps tracked skill files inside ignored directories committable and enforces read-only targets', async () => {
  const repo = await mkdtemp(join(scratch, 'commit-ignored-tracked-'))
  initTestRepo(repo)
  // Both the directory and a file-level rule ignore the target; it is tracked via add -f.
  await writeFile(join(repo, '.gitignore'), 'skills/hidden/\nskills/ignored/\n', 'utf8')
  const hiddenDir = join(repo, 'skills', 'hidden')
  const ignoredDir = join(repo, 'skills', 'ignored')
  await mkdir(hiddenDir, { recursive: true })
  await mkdir(ignoredDir, { recursive: true })
  const hiddenFile = join(hiddenDir, 'SKILL.md')
  const ignoredFile = join(ignoredDir, 'SKILL.md')
  await writeFile(hiddenFile, '# Hidden v1\n', 'utf8')
  await writeFile(ignoredFile, '# Ignored untracked\n', 'utf8')
  await writeFile(join(repo, 'seed.txt'), 'seed\n', 'utf8')
  repoGit(repo, ['add', '.gitignore', 'seed.txt'])
  repoGit(repo, ['add', '-f', 'skills/hidden/SKILL.md'])
  repoGit(repo, ['commit', '-qm', 'track ignored-dir skill'])
  await writeFile(hiddenFile, '# Hidden v2\n', 'utf8')

  // Also create a read-only package skill inside node_modules and an archived skill.
  const pkgFile = join(repo, 'node_modules', 'demo-pkg', 'skills', 'packaged', 'SKILL.md')
  await mkdir(dirname(pkgFile), { recursive: true })
  await writeFile(pkgFile, '# Packaged\n', 'utf8')
  const archivedDir = join(repo, 'skills', '_archived', 'oldie')
  await mkdir(archivedDir, { recursive: true })
  const archivedFile = join(archivedDir, 'SKILL.md')
  await writeFile(archivedFile, '# Old\n', 'utf8')
  const ctx = commitCtx([
    { name: 'hidden', description: 'h', source: 'user-dsh', provider: 'filesystem', path: hiddenFile, invocation: {} },
    { name: 'ignored', description: 'i', source: 'user-dsh', provider: 'filesystem', path: ignoredFile, invocation: {} },
    { name: 'packaged', description: 'p', source: 'bundled', provider: 'filesystem', path: pkgFile, invocation: {} },
    { name: 'synthetic', description: 's', source: 'runtime', provider: 'runtime', invocation: {} },
  ])
  const config = normalizeConfig({})
  const state = normalizeState({
    version: 3,
    categories: [],
    assignments: {},
    archive: [{
      id: 'a1', name: 'oldie', kind: 'bundle', root: join(repo, 'skills'),
      path: join(repo, 'skills', 'oldie', 'SKILL.md'), archivePath: archivedDir,
      description: '', whenToUse: '', source: 'user-dsh', provider: 'filesystem',
      restoreTo: join(repo, 'skills', 'oldie'), linkedFrom: [], archivedAt: 1, mtimeMs: 1, size: 8,
    }],
  })

  const result = await commitSkillFile(ctx, config, state, { name: 'hidden' })
  assert.equal(result.committed, true)
  assert.equal(result.message, 'docs: 更新 skills/hidden/SKILL.md')
  assert.equal(repoGit(repo, ['show', 'HEAD:skills/hidden/SKILL.md']), '# Hidden v2')
  // The untracked ignored sibling is still refused.
  const ignoredError = await rejectedCommit(commitSkillFile(ctx, config, state, { name: 'ignored' }))
  assert.equal(ignoredError.code, 'GIT_IGNORED')
  // Read-only / archived / virtual targets are rejected before touching git.
  const roError = await rejectedCommit(commitSkillFile(ctx, config, state, { name: 'packaged' }))
  assert.equal(roError.status, 403)
  assert.equal(roError.code, 'READ_ONLY')
  const archiveError = await rejectedCommit(commitSkillFile(ctx, config, state, { name: 'oldie' }))
  assert.equal(archiveError.status, 409)
  assert.equal(archiveError.code, 'READ_ONLY')
  const virtualError = await rejectedCommit(commitSkillFile(ctx, config, state, { name: 'synthetic' }))
  assert.equal(virtualError.status, 409)
  assert.equal(virtualError.code, 'NOT_EDITABLE')
})

test('commit reports unresolved merge conflicts and resolves the git binary from config or environment', async () => {
  const repo = await mkdtemp(join(scratch, 'commit-conflict-'))
  initTestRepo(repo)
  await writeFile(join(repo, 'seed.txt'), 'seed\n', 'utf8')
  const skillDir = join(repo, 'skills', 'alpha')
  await mkdir(skillDir, { recursive: true })
  const skillFile = join(skillDir, 'SKILL.md')
  await writeFile(skillFile, '# Base\n', 'utf8')
  repoGit(repo, ['add', 'seed.txt', 'skills/alpha/SKILL.md'])
  repoGit(repo, ['commit', '-qm', 'base'])
  repoGit(repo, ['checkout', '-qb', 'side'])
  await writeFile(skillFile, '# Side\n', 'utf8')
  repoGit(repo, ['commit', '-qam', 'side'])
  repoGit(repo, ['checkout', '-q', 'main'])
  await writeFile(skillFile, '# Main\n', 'utf8')
  repoGit(repo, ['commit', '-qam', 'main'])
  try {
    repoGit(repo, ['merge', 'side'])
  } catch {
    // expected merge conflict
  }
  const ctx = commitCtx([{ name: 'alpha', description: 'a', source: 'user-dsh', provider: 'filesystem', path: skillFile, invocation: {} }])
  const state = normalizeState({ version: 3, categories: [], assignments: {} })
  const error = await rejectedCommit(commitSkillFile(ctx, normalizeConfig({}), state, { name: 'alpha' }))
  assert.equal(error.status, 409)
  assert.equal(error.code, 'GIT_UNMERGED')

  assert.equal(await resolveCommitGitBinary({ gitPath: 'D:/custom/git.exe' }), 'D:/custom/git.exe')
  const previous = process.env.DSH_GIT_PATH
  try {
    process.env.DSH_GIT_PATH = 'D:/env/git.exe'
    assert.equal(await resolveCommitGitBinary({}), 'D:/env/git.exe')
  } finally {
    if (previous === undefined) delete process.env.DSH_GIT_PATH
    else process.env.DSH_GIT_PATH = previous
  }
  assert.equal(GIT_COMMIT_TIMEOUT_MS, 60000)
  assert.equal(gitCommitDetail({ stderr: 'hint: ignore me\nfatal: boom happened\n', stdout: '', spawnError: null, failure: '' }), 'boom happened')
})

/* ------------------------------------------------------------------------- */
/* skill-root README sync + archive auto-commit                              */
/* ------------------------------------------------------------------------- */

function readmeFixture() {
  return [
    '# 技能库',
    '',
    '> **启用 3 个本地技能；另有 1 个停用技能在 `_archived/`，不参与加载。**',
    '',
    '## 技能一览（启用 3 个）',
    '',
    '### 唯一分区',
    '',
    '| 技能 | 用途 |',
    '|---|---|',
    '| `solo` | Solo 用途 |',
    '',
    '### 数值',
    '',
    '| 技能 | 用途 |',
    '|---|---|',
    '| `alpha` | Alpha 用途 |',
    '| `beta` | Beta 用途 |',
    '',
    '### 停用技能（`_archived/`，不加载）',
    '',
    '`old-one`（2026-12-29：1 个）。',
    '`old-one` 的说明保留。',
    '',
    '---',
    '',
    '## 其他',
    '',
    '不要动这里。',
    '',
  ].join('\r\n')
}

test('README sync: archive, restore and delete keep the managed skill list in sync', () => {
  const fixture = readmeFixture()
  const parsed = splitSkillsReadme(fixture.replace(/\r\n/g, '\n').split('\n'))
  assert.deepEqual(parsed.sections.map(section => section.title), ['唯一分区', '数值'])
  assert.deepEqual(parsed.sections.map(section => section.rows.length), [1, 2])
  assert.deepEqual(parsed.archivedNames, ['old-one'])

  const archived = updateSkillsReadme(fixture, { kind: 'archive', name: 'alpha', date: '2026-12-29' })
  assert.equal(archived.changed, true)
  assert.equal(archived.enabled, 2)
  assert.equal(archived.archived, 2)
  assert.deepEqual(archived.placement, {
    section: '数值',
    sectionIndex: 1,
    rowIndex: 0,
    row: '| `alpha` | Alpha 用途 |',
  })
  assert.equal(archived.text.replace(/\r\n/g, '').includes('\n'), false, 'CRLF line endings are preserved')
  assert.ok(archived.text.includes('启用 2 个本地技能；另有 2 个停用技能'))
  assert.ok(archived.text.includes('## 技能一览（启用 2 个）'))
  assert.ok(archived.text.includes('`alpha`、`old-one`（2026-12-29：2 个）。'))
  assert.ok(archived.text.includes('| `beta` | Beta 用途 |'))
  assert.ok(!archived.text.includes('| `alpha` | Alpha 用途 |'))
  assert.ok(archived.text.includes('`old-one` 的说明保留。'))
  assert.ok(archived.text.includes('不要动这里。'))

  const restored = updateSkillsReadme(archived.text, {
    kind: 'restore', name: 'alpha', placement: archived.placement, date: '2026-12-29',
  })
  assert.equal(restored.changed, true)
  assert.equal(restored.enabled, 3)
  assert.equal(restored.archived, 1)
  assert.equal(restored.text, fixture, 'archive → restore round-trips byte for byte')

  // A section that loses its only row disappears; restore recreates it in place.
  const soloArchived = updateSkillsReadme(fixture, { kind: 'archive', name: 'solo', date: '2026-12-29' })
  assert.equal(soloArchived.enabled, 2)
  assert.equal(soloArchived.placement.section, '唯一分区')
  assert.ok(!soloArchived.text.includes('### 唯一分区'))
  assert.ok(!soloArchived.text.includes('| `solo` |'))
  assert.ok(soloArchived.text.includes('### 数值'))
  const soloRestored = updateSkillsReadme(soloArchived.text, {
    kind: 'restore', name: 'solo', placement: soloArchived.placement, date: '2026-12-29',
  })
  assert.equal(soloRestored.text, fixture, 'an emptied section is recreated at its original position')

  const deleted = updateSkillsReadme(fixture, { kind: 'delete', name: 'old-one', date: '2026-12-29' })
  assert.equal(deleted.changed, true)
  assert.equal(deleted.enabled, 3)
  assert.equal(deleted.archived, 0)
  assert.ok(deleted.text.includes('启用 3 个本地技能；另有 0 个停用技能'))
  assert.ok(deleted.text.includes('（2026-12-29：0 个）。'))
  assert.ok(deleted.text.includes('`old-one` 的说明保留。'))

  // Restoring a skill without a saved row and placement falls back to its description.
  const fallback = updateSkillsReadme(
    fixture.replace(/\r\n/g, '\n').replace('`old-one`（2026-12-29：1 个）。', '`old-one`、`restored-skill`（2026-12-29：2 个）。'),
    { kind: 'restore', name: 'restored-skill', description: '一个 | 新技能', date: '2026-12-30' },
  )
  assert.equal(fallback.changed, true)
  assert.equal(fallback.enabled, 4)
  assert.equal(fallback.archived, 1)
  assert.ok(fallback.text.includes('### 其他'))
  assert.ok(fallback.text.includes('| `restored-skill` | 一个 \\| 新技能 |'))
  assert.ok(fallback.text.includes('启用 4 个本地技能；另有 1 个停用技能'))

  const unmanaged = updateSkillsReadme('# 普通 README\n\n没有任何清单。\n', { kind: 'archive', name: 'x' })
  assert.equal(unmanaged.changed, false)
  assert.equal(unmanaged.reason, 'unmanaged')
  assert.equal(unmanaged.text, '# 普通 README\n\n没有任何清单。\n')
  assert.equal(localDateStamp(new Date(2026, 11, 29)), '2026-12-29')
  assert.equal(normalizeReadmePlacement({ section: '数值', rowIndex: 0 }), undefined)
})

test('archive, restore and permanent delete auto-commit their README sync without touching unrelated changes', async () => {
  const repo = await mkdtemp(join(scratch, 'archive-git-'))
  initTestRepo(repo)
  for (const name of ['alpha', 'beta']) {
    const dir = join(repo, name)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} 描述\n---\n\n# ${name}\n`, 'utf8')
  }
  const readme = [
    '# 技能库',
    '',
    '> **启用 2 个本地技能；另有 1 个停用技能在 `_archived/`，不参与加载。**',
    '',
    '## 技能一览（启用 2 个）',
    '',
    '### 数值',
    '',
    '| 技能 | 用途 |',
    '|---|---|',
    '| `alpha` | Alpha 描述 |',
    '| `beta` | Beta 描述 |',
    '',
    '### 停用技能（`_archived/`，不加载）',
    '',
    '`old-one`（2026-12-29：1 个）。',
    '',
    '---',
    '',
    '## 其他',
    '',
    '不要动这里。',
    '',
  ].join('\n')
  await writeFile(join(repo, 'README.md'), readme, 'utf8')
  await writeFile(join(repo, 'other-staged.txt'), 'base\n', 'utf8')
  await writeFile(join(repo, 'other-unstaged.txt'), 'base\n', 'utf8')
  repoGit(repo, ['add', '-A'])
  repoGit(repo, ['commit', '-qm', 'base'])

  // Unrelated pending work: one staged edit, one unstaged edit, one untracked file.
  await writeFile(join(repo, 'other-staged.txt'), 'staged change\n', 'utf8')
  repoGit(repo, ['add', 'other-staged.txt'])
  await writeFile(join(repo, 'other-unstaged.txt'), 'unstaged change\n', 'utf8')
  await writeFile(join(repo, 'pending.txt'), 'pending\n', 'utf8')

  const summary = {
    name: 'alpha',
    description: 'Alpha 描述',
    source: 'user-dsh',
    provider: 'filesystem',
    path: join(repo, 'alpha', 'SKILL.md'),
    invocation: { modelInvocable: true, userInvocable: true },
  }
  const config = normalizeConfig({})
  const state = normalizeState(undefined)
  state.roots.push({ path: repo, source: 'user-dsh' })

  const result = await actionArchive(fakeContext(summary), config, state, { name: 'alpha' })
  assert.equal(result.readme.updated, true)
  assert.equal(result.readme.enabled, 1)
  assert.equal(result.readme.archived, 2)
  assert.equal(result.git.committed, true)
  assert.match(result.git.hash, /^[0-9a-f]{7,}$/)
  assert.equal(result.git.message, 'chore: 归档技能 alpha（同步 README 清单）')
  assert.equal(existsSync(join(repo, 'alpha')), false)
  assert.equal(existsSync(join(repo, '_archived', 'alpha', 'SKILL.md')), true)

  // The placement survives state persistence, so restore can put the row back.
  const reloaded = normalizeState(JSON.parse(JSON.stringify(state)))
  assert.deepEqual(reloaded.archive[0].readme, {
    section: '数值', sectionIndex: 0, rowIndex: 0, row: '| `alpha` | Alpha 描述 |',
  })

  assert.equal(gitRun(repo, ['log', '-1', '--format=%s']).trim(), 'chore: 归档技能 alpha（同步 README 清单）')
  const changed = gitRun(repo, ['show', '--no-renames', '--name-status', '--format=', 'HEAD']).trim().split(/\r?\n/).map(line => line.split('\t'))
  assert.ok(changed.some(([status, file]) => status === 'D' && file === 'alpha/SKILL.md'))
  assert.ok(changed.some(([status, file]) => status === 'A' && file === '_archived/alpha/SKILL.md'))
  assert.ok(changed.some(([status, file]) => status === 'M' && file === 'README.md'))
  assert.ok(!changed.some(([, file]) => ['other-staged.txt', 'other-unstaged.txt', 'pending.txt'].includes(file)))
  const status = gitRun(repo, ['status', '--porcelain=v1']).trim().split(/\r?\n/)
  assert.ok(status.includes('M  other-staged.txt'), 'staged unrelated change stays staged')
  assert.ok(status.includes(' M other-unstaged.txt'), 'unstaged unrelated change stays unstaged')
  assert.ok(status.includes('?? pending.txt'), 'untracked unrelated file stays untracked')

  const readmeAfterArchive = (await readFile(join(repo, 'README.md'), 'utf8')).replace(/\r\n/g, '\n')
  assert.ok(readmeAfterArchive.includes('启用 1 个本地技能；另有 2 个停用技能'))
  assert.ok(readmeAfterArchive.includes('| `beta` | Beta 描述 |'))
  assert.ok(!readmeAfterArchive.includes('| `alpha` |'))
  assert.ok(readmeAfterArchive.includes('`alpha`、`old-one`'))
  assert.ok(readmeAfterArchive.includes('不要动这里。'))

  const headBeforeRestore = gitRun(repo, ['rev-parse', 'HEAD']).trim()
  const restored = await actionRestore(reloaded, { archivePath: result.archivePath }, config)
  assert.equal(restored.readme.updated, true)
  assert.equal(restored.readme.enabled, 2)
  assert.equal(restored.readme.archived, 1)
  assert.equal(existsSync(join(repo, 'alpha', 'SKILL.md')), true)
  assert.equal(restored.git.committed, true, JSON.stringify(restored.git))
  assert.match(restored.git.hash, /^[0-9a-f]{7,}$/)
  assert.equal(restored.git.message, 'chore: 恢复技能 alpha（同步 README 清单）')
  assert.notEqual(gitRun(repo, ['rev-parse', 'HEAD']).trim(), headBeforeRestore, 'restore auto-commits')
  assert.equal(gitRun(repo, ['log', '-1', '--format=%s']).trim(), 'chore: 恢复技能 alpha（同步 README 清单）')
  const restoredFiles = gitRun(repo, ['show', '--no-renames', '--name-status', '--format=', 'HEAD']).trim().split(/\r?\n/).map(line => line.split('\t'))
  assert.ok(restoredFiles.some(([status, file]) => status === 'D' && file === '_archived/alpha/SKILL.md'))
  assert.ok(restoredFiles.some(([status, file]) => status === 'A' && file === 'alpha/SKILL.md'))
  assert.ok(restoredFiles.some(([status, file]) => status === 'M' && file === 'README.md'))
  assert.ok(!restoredFiles.some(([, file]) => ['other-staged.txt', 'other-unstaged.txt', 'pending.txt'].includes(file)))
  const readmeAfterRestore = (await readFile(join(repo, 'README.md'), 'utf8')).replace(/\r\n/g, '\n')
  assert.ok(readmeAfterRestore.includes('启用 2 个本地技能；另有 1 个停用技能'))
  const alphaRow = readmeAfterRestore.indexOf('| `alpha` |')
  assert.ok(alphaRow !== -1)
  assert.ok(alphaRow < readmeAfterRestore.indexOf('| `beta` |'), 'alpha returns above beta in the same table')
  assert.ok(readmeAfterRestore.includes('| `alpha` | Alpha 描述 |'))
  assert.ok(readmeAfterRestore.includes('`old-one`（') && !readmeAfterRestore.includes('`alpha`、`old-one`'))

  // A second archive followed by permanent delete also drops the name from the archived list.
  const secondArchive = await actionArchive(fakeContext(summary), config, reloaded, { name: 'alpha' })
  assert.equal(secondArchive.git.committed, true, JSON.stringify(secondArchive.git))
  assert.equal(secondArchive.git.message, 'chore: 归档技能 alpha（同步 README 清单）')
  const headBeforeDelete = gitRun(repo, ['rev-parse', 'HEAD']).trim()
  const deleted = await actionDelete(reloaded, { archivePath: secondArchive.archivePath, confirmName: 'alpha' }, config)
  assert.equal(deleted.readme.updated, true)
  assert.equal(deleted.readme.archived, 1)
  assert.equal(deleted.git.committed, true, JSON.stringify(deleted.git))
  assert.match(deleted.git.hash, /^[0-9a-f]{7,}$/)
  assert.equal(deleted.git.message, 'chore: 彻底删除技能 alpha（同步 README 清单）')
  assert.notEqual(gitRun(repo, ['rev-parse', 'HEAD']).trim(), headBeforeDelete, 'delete auto-commits')
  assert.equal(gitRun(repo, ['log', '-1', '--format=%s']).trim(), 'chore: 彻底删除技能 alpha（同步 README 清单）')
  const deletedFiles = gitRun(repo, ['show', '--no-renames', '--name-status', '--format=', 'HEAD']).trim().split(/\r?\n/).map(line => line.split('\t'))
  assert.ok(deletedFiles.some(([status, file]) => status === 'D' && file === '_archived/alpha/SKILL.md'))
  assert.ok(deletedFiles.some(([status, file]) => status === 'M' && file === 'README.md'))
  assert.ok(!deletedFiles.some(([, file]) => ['other-staged.txt', 'other-unstaged.txt', 'pending.txt'].includes(file)))
  const readmeAfterDelete = (await readFile(join(repo, 'README.md'), 'utf8')).replace(/\r\n/g, '\n')
  assert.ok(!readmeAfterDelete.includes('`alpha`'))
  assert.ok(readmeAfterDelete.includes('`old-one`（'))
  assert.ok(readmeAfterDelete.includes('启用 1 个本地技能；另有 1 个停用技能'))
  const finalStatus = gitRun(repo, ['status', '--porcelain=v1']).trim().split(/\r?\n/)
  assert.ok(finalStatus.includes('M  other-staged.txt'))
  assert.ok(finalStatus.includes(' M other-unstaged.txt'))
  assert.ok(finalStatus.includes('?? pending.txt'))
})

test('archive skips the Git commit when the archive folder is ignored', async () => {
  const repo = await mkdtemp(join(scratch, 'archive-git-ignored-'))
  initTestRepo(repo)
  const dir = join(repo, 'alpha')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'SKILL.md'), '---\nname: alpha\ndescription: Alpha\n---\n', 'utf8')
  await writeFile(join(repo, '.gitignore'), '_archived/\n', 'utf8')
  repoGit(repo, ['add', '-A'])
  repoGit(repo, ['commit', '-qm', 'base'])
  const headBefore = gitRun(repo, ['rev-parse', 'HEAD']).trim()
  const summary = {
    name: 'alpha',
    description: 'Alpha',
    source: 'user-dsh',
    provider: 'filesystem',
    path: join(dir, 'SKILL.md'),
    invocation: { modelInvocable: true, userInvocable: true },
  }
  const state = normalizeState(undefined)
  state.roots.push({ path: repo, source: 'user-dsh' })
  const result = await actionArchive(fakeContext(summary), normalizeConfig({}), state, { name: 'alpha' })
  assert.equal(result.git.committed, false)
  assert.equal(result.git.reason, 'ignored')
  assert.equal(existsSync(join(repo, '_archived', 'alpha', 'SKILL.md')), true)
  assert.equal(gitRun(repo, ['rev-parse', 'HEAD']).trim(), headBefore)
  assert.equal(gitRun(repo, ['diff', '--cached', '--name-only']).trim(), '')
})
