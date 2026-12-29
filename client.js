/**
 * dsh-skill-manager — Client half.
 *
 * Sidebar entry ("技能管理") opening a main-column panel:
 *   - 全部技能: every skill the harness knows, grouped by function, with source,
 *     timestamps, path and load counts;
 *   - 已归档: archived skills, restorable or permanently deletable;
 *   - 统计: load statistics reconstructed from the session logs (successful
 *     loads, attempts, failures, per-day trend, rankings, recent loads).
 *
 * Data comes from two authenticated same-origin routes owned by the host half.
 * The sidebar seat reuses DSH's own "skill" outline glyph (same paths as the
 * official client icon set) so the entry reads like a native one.
 */

window.__ModuleLoader__.load({
  id: '@JSH-BITSAE/dsh-skill-manager',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const {
      useCallback,
      useEffect,
      useMemo,
      useRef,
      useState,
      useSyncExternalStore,
    } = React

    /* --------------------------------------------------------------------- */
    /* identity, routes, dictionaries                                         */
    /* --------------------------------------------------------------------- */

    const ID = '@JSH-BITSAE/dsh-skill-manager'
    const NS = 'skillManager'
    const PANEL_ID = 'skill-manager'
    const ROUTE_INVENTORY = 'api/skill-manager/inventory'
    const ROUTE_ACTION = 'api/skill-manager/action'
    const ROUTE_HISTORY = 'api/skill-manager/history'
    const ROUTE_CONTENT = 'api/skill-manager/content'
    /** How often a visible panel re-reads the inventory. */
    const POLL_MS = 30000
    /** Faster poll while the first statistics build is running. */
    const BUILD_POLL_MS = 2500
    /** Reuse a snapshot younger than this when the panel remounts. */
    const FRESH_MS = 4000
    /** Display order of the functional categories. */
    const CATEGORY_ORDER = ['compute', 'study', 'research', 'writing', 'visual', 'web', 'system', 'files', 'other']
    /** How far back the per-skill recent-loads list looks. */
    const RECENT_WINDOW_DAYS = 90

    const ZH = {
      'panel.skills': '技能管理',
      'page.title': '技能管理',
      'tab.active': '全部技能',
      'tab.archived': '已归档',
      'tab.stats': '统计',
      'search.placeholder': '搜索名称、描述、分类或路径…',
      'refresh': '刷新',
      'refreshing': '刷新中…',
      'filter.label': '类别',
      'filter.all': '全部',
      'sort.label': '排序',
      'sort.name': '名称',
      'sort.mtime': '最近修改',
      'sort.usage': '加载次数',
      'summary.skills': '{n} 个技能',
      'summary.loads': '成功加载 {n} 次',
      'summary.combined': '{skills} 个技能 · 成功加载 {loads} 次',
      'summary.attempts': '尝试 {n} 次',
      'summary.building': '正在解析会话日志 {done}/{total}…',
      'stats.building': '正在解析会话日志…',
      'stats.buildingProgress': '已处理 {done}/{total} 个有变化的日志',
      'stats.empty': '还没有可统计的加载记录',
      'stats.emptyBody': '统计来自会话日志里的 skill 工具调用与用户技能调用；用一次技能后再回来看看。',
      'stats.noSessions': '没有找到会话日志',
      'stats.noSessionsBody': '会话日志目录不存在或为空：{dir}',
      'stats.source': '{files} 个会话日志 · 解压后 {size}',
      'stats.elapsed': '本轮解析 {time}',
      'stats.scannedAt': '统计于 {time}',
      'stats.error': '统计失败：{error}',
      'stats.warnings': '{n} 条告警（悬停查看）',
      'stats.loads': '成功加载',
      'stats.attempts': '尝试',
      'stats.failed': '失败',
      'stats.model': '模型调用',
      'stats.user': '用户调用',
      'stats.skillsUsed': '用过的技能',
      'stats.sessions': '涉及会话',
      'stats.last': '最近加载',
      'stats.first': '最早加载',
      'stats.trend': '近 {n} 天加载趋势',
      'stats.top': '加载排行',
      'stats.recent': '最近加载',
      'stats.workspaces': '按工作区',
      'stats.failuresTitle': '失败记录（共 {n} 次）',
      'stats.failuresOlder': '共 {n} 次失败，较早的记录不在保留窗口内',
      'stats.failuresPartial': '另有 {n} 次较早的失败未保留会话详情',
      'source.user-dsh': '用户技能',
      'source.user-agents': '共享技能',
      'source.custom': '自定义目录',
      'source.project-dsh': '项目技能',
      'source.project-agents': '项目共享',
      'source.bundled': '内置技能包',
      'source.runtime': '插件内置',
      'source.unknown': '未知来源',
      'source.kind.user': '用户技能',
      'source.kind.shared': '共享技能',
      'source.kind.project': '项目技能',
      'source.kind.projectShared': '项目共享',
      'source.kind.custom': '自定义目录',
      'source.kind.package': '预设软件包',
      'source.kind.plugin': '插件',
      'source.kind.bundled': '内置技能',
      'source.kind.unknown': '未知来源',
      'cat.compute': '计算与仿真',
      'cat.study': '解题与课程',
      'cat.research': '科研与文献',
      'cat.writing': '写作与汇报',
      'cat.visual': '绘图与图像',
      'cat.web': '网页与检索',
      'cat.system': '系统与插件',
      'cat.files': '文件与整理',
      'cat.other': '其他',
      'cat.unclassified': '未分类',
      'group.hint': '可归档 {n} 个',
      'group.count': '{n} 个',
      'badge.userOnly': '仅用户可调用',
      'badge.readonly': '只读',
      'badge.readonlyHint': '来自已安装的包或内置目录，不能归档；停用对应插件才是正确做法',
      'badge.model': '模型',
      'badge.user': '用户',
      'row.updated': '修改 {time}',
      'row.usage': '加载 {n} 次',
      'row.neverUsed': '未加载过',
      'row.failedOnly': '仅失败',
      'row.usageTitle': '尝试 {attempts} 次 · 模型 {model} · 用户 {user}',
      'row.usageTitleFailed': '尝试 {attempts} 次 · 模型 {model} · 用户 {user} · 失败 {failed}',
      'row.lastUsed': '最近加载 {time}',
      'archived.at': '归档于 {time}',
      'archived.missing': '归档文件已不存在',
      'action.view': '查看',
      'action.copyCommand': '复制指令',
      'action.copied': '已复制',
      'action.copyFailed': '复制失败',
      'action.archive': '归档',
      'action.restore': '恢复',
      'action.delete': '彻底删除',
      'action.close': '关闭',
      'action.cancel': '取消',
      'action.categories': '管理类别',
      'action.autoClassify': '智能分类',
      'action.classifying': '分类中…',
      'action.save': '保存',
      'action.saveCommit': '保存并提交',
      'action.savingCommit': '保存并提交中…',
      'notice.savedCommitted': '已保存并提交 {hash}',
      'notice.committed': '已提交 {hash}',
      'notice.savedNothingToCommit': '已保存 · 没有需要提交的更改',
      'notice.nothingToCommit': '没有需要提交的更改',
      'error.commit': '提交失败：{error}',
      'error.commitAfterSave': '已保存，但提交失败：{error}',
      'error.commitNotRepo': '该文件不在 Git 仓库中',
      'error.commitIgnored': '该文件被 .gitignore 忽略',
      'error.commitNoGit': '未找到可用的 git',
      'action.remove': '删除',
      'action.confirmRemove': '确认删除',
      'categories.title': '管理类别',
      'categories.newPlaceholder': '新类别名称（1–24 个字符）',
      'categories.newButton': '新建类别',
      'categories.count': '{n} 个技能',
      'categories.empty': '还没有类别。新建一个，或点「智能分类」让模型生成。',
      'categories.deleteHint': '其中的 {n} 个技能会回到「未分类」',
      'dialog.auto.title': '智能分类',
      'dialog.auto.body': '将调用默认模型 {model}，为 {n} 个技能重新分组，并覆盖现有的 {m} 个类别和手动归类。',
      'dialog.auto.noModel': '还没有可用的默认模型，无法智能分类。',
      'dialog.auto.confirm': '开始分类',
      'dialog.auto.busy': '模型正在分类…',
      'notice.category.created': '已新建类别「{name}」',
      'notice.category.renamed': '已重命名为「{name}」',
      'notice.category.deleted': '已删除类别「{name}」',
      'notice.assigned': '已把「{name}」移到「{category}」',
      'notice.autoDone': '已重新分类：{groups} 个类别，{assigned} 个技能',
      'action.fulltext': '全文',
      'action.preview': '预览',
      'action.edit': '编辑',
      'action.saving': '保存中…',
      'action.discard': '放弃修改',
      'action.reload': '重新载入',
      'action.overwrite': '强制覆盖',
      'action.retry': '重试',
      'dialog.content.title': '技能全文',
      'editor.loading': '正在读取全文…',
      'editor.empty': '文件为空。',
      'editor.noFile': '这个技能没有独立的指令文件。',
      'editor.readonly': '只读',
      'editor.readonlyHint': '只读技能（来自已安装的包或内置目录）不能编辑',
      'editor.readonlyArchived': '已归档的技能不能编辑，恢复后才能修改',
      'editor.unsaved': '未保存',
      'editor.chars': '{n} 字符',
      'editor.lines': '{n} 行',
      'editor.tooLarge': '超过 {max} 上限，无法保存',
      'editor.discardBody': '有未保存的修改，关闭后将丢失。',
      'editor.keepEditing': '继续编辑',
      'editor.discardAndClose': '放弃并关闭',
      'conflict.title': '磁盘上的文件已被改动',
      'conflict.body': '为避免覆盖别处的修改，本次保存已停止。重新载入最新内容，或确认覆盖。',
      'conflict.reloadHint': '重新载入会丢弃当前修改。',
      'notice.saved': '已保存「{name}」',
      'dialog.detail.title': '技能详情',
      'dialog.detail.description': '描述',
      'dialog.detail.whenToUse': '何时使用',
      'dialog.detail.usage': '使用情况',
      'dialog.detail.loads': '成功加载',
      'dialog.detail.attempts': '尝试',
      'dialog.detail.failed': '失败',
      'dialog.detail.sessions': '涉及会话',
      'dialog.detail.first': '首次加载',
      'dialog.detail.last': '最近加载',
      'dialog.detail.trend': '近 {n} 天',
      'dialog.detail.recent': '最近记录',
      'dialog.detail.recentWindow': '最近记录（近 {n} 个月）',
      'dialog.detail.workspaces': '使用它的工作区',
      'dialog.detail.noUsage': '还没有加载记录',
      'history.title': '创建与修改',
      'history.rowCreated': '创建时间',
      'history.rowModified': '最近修改',
      'history.rowFiles': '文件',
      'history.rowRecentFiles': '最近变动',
      'history.loading': '正在读取创建 / 修改记录…',
      'history.error': '读取失败：{error}',
      'history.created': '创建',
      'history.modified': '最近修改',
      'history.files': '最近变动的文件',
      'history.filesCount': '{n} 个文件',
      'history.noFiles': '没有可显示的文件',
      'history.gitLabel': 'Git',
      'history.branch': '分支 {branch}',
      'history.detached': '游离 HEAD',
      'history.clean': '技能目录干净',
      'history.dirty': '技能目录未提交 {n} 项',
      'history.repoClean': '仓库干净',
      'history.repoDirty': '仓库未提交 {n} 项',
      'history.commits': '修改记录',
      'history.noCommits': '这个技能还没有 git 提交',
      'history.head': '最近提交',
      'history.notRepo': '不在 git 仓库里，只显示文件时间',
      'history.bundled': '内置技能，跳过 git 检查',
      'history.package': '来自软件包，跳过 git 检查',
      'history.noFilesAvailable': '内置技能（没有指令文件），没有文件时间与 git 记录',
      'history.missing': '归档文件不存在，只有历史位置信息',
      'history.gitError': 'git 读取失败：{error}',
      'dialog.archive.title': '归档这个技能？',
      'dialog.archive.body': '归档只移动文件，不删除内容：技能目录会移到技能根目录下的 _archived 文件夹，DSH 下一次刷新技能目录后就不再检索、加载它；随时可以在「已归档」里恢复。',
      'dialog.archive.pathLabel': '移动目标',
      'dialog.delete.title': '彻底删除这个技能？',
      'dialog.delete.body': '将从磁盘删除已归档的源文件，无法恢复。',
      'dialog.delete.pathLabel': '将被删除',
      'dialog.delete.ackHint': '输入技能名 {name} 以确认',
      'dialog.delete.ackPlaceholder': '技能名',
      'dialog.delete.links': '另外会清理 {n} 个指向它、删除后失效的 junction/符号链接。',
      'dialog.busy': '处理中…',
      'notice.archived': '已归档「{name}」，可在「已归档」中恢复',
      'notice.restored': '已恢复「{name}」',
      'notice.deleted': '已彻底删除「{name}」',
      'notice.readmeSuffix': '，README 已更新',
      'notice.readmeFailedSuffix': '，README 更新失败：{error}',
      'notice.gitSuffix': '，已提交 {hash}',
      'notice.gitFailedSuffix': '，Git 提交失败：{error}',
      'meta.source': '来源',
      'meta.sourceRoot': '来源根目录',
      'meta.package': '软件包',
      'meta.category': '分类',
      'meta.categoryDeclared': '分类（frontmatter）',
      'meta.kind': '形态',
      'meta.kind.bundle': '目录包（SKILL.md）',
      'meta.kind.flat': '单文件（.md）',
      'meta.kind.virtual': '内置（无文件）',
      'meta.path': '指令文件',
      'meta.root': '技能根目录',
      'meta.archivePath': '归档位置',
      'meta.restoreTo': '恢复位置',
      'meta.linkedFrom': '链接来源',
      'meta.size': '大小',
      'meta.updated': '最近修改',
      'meta.created': '创建时间',
      'meta.invocation': '调用方式',
      'meta.model': '模型可见',
      'meta.user': '用户可调用',
      'meta.provider': '提供者',
      'meta.yes': '是',
      'meta.no': '否',
      'meta.none': '—',
      'empty.filtered.title': '没有匹配的技能',
      'empty.filtered.body': '换个关键词，或把类别切回「全部」。',
      'empty.archived.title': '还没有已归档的技能',
      'empty.archived.body': '在「全部技能」里点「归档」，技能会移到对应技能根目录下的 _archived 文件夹，并从 DSH 技能目录中消失。',
      'empty.none.title': '没有发现技能',
      'empty.none.body': '当前读取范围内没有可见技能。确认技能目录里存在 SKILL.md，然后点「刷新」。',
      'loading.text': '正在读取技能目录…',
      'error.title': '读取技能失败',
      'error.retry': '重试',
      'error.unknown': '未知错误',
      'banner.error': '读取技能失败：{error}',
      'banner.refreshError': '后台刷新失败：{error}',
      'banner.incomplete': '部分技能来源没有读取完整，列表可能缺少条目。',
      'banner.warnings': '有 {n} 条读取告警（鼠标悬停查看）。',
      'banner.stateError': '状态文件异常：{error}',
      'banner.actionError': '操作失败：{error}',
      'footer.scope.agents': '读取范围：{n} 个会话目录',
      'footer.scope.global': '读取范围：全局技能层',
      'footer.state': '状态文件 {path}',
      'footer.generated': '更新于 {time}',
    }

    const EN = {
      'panel.skills': 'Skill manager',
      'page.title': 'Skill manager',
      'tab.active': 'All skills',
      'tab.archived': 'Archived',
      'tab.stats': 'Statistics',
      'search.placeholder': 'Search name, description, category or path…',
      'refresh': 'Refresh',
      'refreshing': 'Refreshing…',
      'filter.label': 'Category',
      'filter.all': 'All',
      'sort.label': 'Sort',
      'sort.name': 'Name',
      'sort.mtime': 'Recently changed',
      'sort.usage': 'Load count',
      'summary.skills': '{n} skills',
      'summary.loads': '{n} successful loads',
      'summary.combined': '{skills} skills · {loads} successful loads',
      'summary.attempts': '{n} attempts',
      'summary.building': 'Reading session logs {done}/{total}…',
      'stats.building': 'Reading session logs…',
      'stats.buildingProgress': 'Processed {done}/{total} changed logs',
      'stats.empty': 'No load history yet',
      'stats.emptyBody': 'Loads are reconstructed from skill tool calls and user skill invocations in the session logs. Use a skill, then come back.',
      'stats.noSessions': 'No session logs found',
      'stats.noSessionsBody': 'The session log directory is missing or empty: {dir}',
      'stats.source': '{files} session logs · {size} decompressed',
      'stats.elapsed': 'last pass {time}',
      'stats.scannedAt': 'Scanned {time}',
      'stats.error': 'Statistics failed: {error}',
      'stats.warnings': '{n} warnings (hover to read)',
      'stats.loads': 'Successful loads',
      'stats.attempts': 'Attempts',
      'stats.failed': 'Failed',
      'stats.model': 'Model calls',
      'stats.user': 'User calls',
      'stats.skillsUsed': 'Skills used',
      'stats.sessions': 'Sessions with loads',
      'stats.last': 'Last load',
      'stats.first': 'First load',
      'stats.trend': 'Loads over the last {n} days',
      'stats.top': 'Most loaded',
      'stats.recent': 'Recent loads',
      'stats.workspaces': 'By workspace',
      'stats.failuresTitle': 'Failed loads ({n} total)',
      'stats.failuresOlder': '{n} failed loads; older records are outside the kept window',
      'stats.failuresPartial': '{n} older failures have no session details kept',
      'source.user-dsh': 'User skills',
      'source.user-agents': 'Shared skills',
      'source.custom': 'Custom root',
      'source.project-dsh': 'Project skills',
      'source.project-agents': 'Project shared',
      'source.bundled': 'Bundled pack',
      'source.runtime': 'Plugin built-in',
      'source.unknown': 'Unknown source',
      'source.kind.user': 'User skills',
      'source.kind.shared': 'Shared skills',
      'source.kind.project': 'Project skills',
      'source.kind.projectShared': 'Project shared',
      'source.kind.custom': 'Custom root',
      'source.kind.package': 'Preset package',
      'source.kind.plugin': 'Plugin',
      'source.kind.bundled': 'Bundled skill',
      'source.kind.unknown': 'Unknown source',
      'cat.compute': 'Compute & simulation',
      'cat.study': 'Problem solving & courses',
      'cat.research': 'Research & literature',
      'cat.writing': 'Writing & presentation',
      'cat.visual': 'Plotting & media',
      'cat.web': 'Web & retrieval',
      'cat.system': 'System & plugins',
      'cat.files': 'Files & organization',
      'cat.other': 'Other',
      'cat.unclassified': 'Uncategorized',
      'group.hint': '{n} archivable',
      'group.count': '{n}',
      'badge.userOnly': 'User only',
      'badge.readonly': 'Read-only',
      'badge.readonlyHint': 'Comes from an installed package or a bundled root; disable that plugin instead',
      'badge.model': 'Model',
      'badge.user': 'User',
      'row.updated': 'Changed {time}',
      'row.usage': '{n} loads',
      'row.neverUsed': 'Never loaded',
      'row.failedOnly': 'Only failures',
      'row.usageTitle': '{attempts} attempts · model {model} · user {user}',
      'row.usageTitleFailed': '{attempts} attempts · model {model} · user {user} · failed {failed}',
      'row.lastUsed': 'Last loaded {time}',
      'archived.at': 'Archived {time}',
      'archived.missing': 'Archived files are missing',
      'action.view': 'View',
      'action.copyCommand': 'Copy command',
      'action.copied': 'Copied',
      'action.copyFailed': 'Copy failed',
      'action.archive': 'Archive',
      'action.restore': 'Restore',
      'action.delete': 'Delete permanently',
      'action.close': 'Close',
      'action.cancel': 'Cancel',
      'action.categories': 'Manage categories',
      'action.autoClassify': 'Smart classify',
      'action.classifying': 'Classifying…',
      'action.save': 'Save',
      'action.saveCommit': 'Save & commit',
      'action.savingCommit': 'Saving & committing…',
      'notice.savedCommitted': 'Saved and committed {hash}',
      'notice.committed': 'Committed {hash}',
      'notice.savedNothingToCommit': 'Saved · nothing to commit',
      'notice.nothingToCommit': 'Nothing to commit',
      'error.commit': 'Commit failed: {error}',
      'error.commitAfterSave': 'Saved, but the commit failed: {error}',
      'error.commitNotRepo': 'this file is not inside a Git repository',
      'error.commitIgnored': 'this file is ignored by .gitignore',
      'error.commitNoGit': 'no usable git executable was found',
      'action.remove': 'Remove',
      'action.confirmRemove': 'Confirm removal',
      'categories.title': 'Manage categories',
      'categories.newPlaceholder': 'New category name (1–24 characters)',
      'categories.newButton': 'Add category',
      'categories.count': '{n} skills',
      'categories.empty': 'No categories yet. Create one, or use Smart classify.',
      'categories.deleteHint': 'Its {n} skills move to Uncategorized',
      'dialog.auto.title': 'Smart classification',
      'dialog.auto.body': 'Uses the default model {model} to regroup {n} skills, replacing the current {m} categories and manual assignments.',
      'dialog.auto.noModel': 'No default model is available; smart classification cannot run.',
      'dialog.auto.confirm': 'Start',
      'dialog.auto.busy': 'The model is classifying…',
      'notice.category.created': 'Created category “{name}”',
      'notice.category.renamed': 'Renamed to “{name}”',
      'notice.category.deleted': 'Removed category “{name}”',
      'notice.assigned': 'Moved “{name}” to “{category}”',
      'notice.autoDone': 'Regrouped into {groups} categories ({assigned} skills)',
      'action.fulltext': 'Full text',
      'action.preview': 'Preview',
      'action.edit': 'Edit',
      'action.saving': 'Saving…',
      'action.discard': 'Discard changes',
      'action.reload': 'Reload',
      'action.overwrite': 'Overwrite',
      'action.retry': 'Retry',
      'dialog.content.title': 'Skill full text',
      'editor.loading': 'Reading the full text…',
      'editor.empty': 'The file is empty.',
      'editor.noFile': 'This skill has no instruction file of its own.',
      'editor.readonly': 'Read-only',
      'editor.readonlyHint': 'Read-only skills (from installed packages or bundled roots) cannot be edited',
      'editor.readonlyArchived': 'Archived skills cannot be edited; restore the skill first',
      'editor.unsaved': 'Unsaved',
      'editor.chars': '{n} chars',
      'editor.lines': '{n} lines',
      'editor.tooLarge': 'Over the {max} limit; cannot save',
      'editor.discardBody': 'There are unsaved changes; closing now discards them.',
      'editor.keepEditing': 'Keep editing',
      'editor.discardAndClose': 'Discard and close',
      'conflict.title': 'The file changed on disk',
      'conflict.body': 'The save was stopped so the other edit is not overwritten. Reload the latest content, or overwrite it deliberately.',
      'conflict.reloadHint': 'Reloading discards the current edits.',
      'notice.saved': 'Saved “{name}”',
      'dialog.detail.title': 'Skill details',
      'dialog.detail.description': 'Description',
      'dialog.detail.whenToUse': 'When to use',
      'dialog.detail.usage': 'Usage',
      'dialog.detail.loads': 'Successful',
      'dialog.detail.attempts': 'Attempts',
      'dialog.detail.failed': 'Failed',
      'dialog.detail.sessions': 'Sessions',
      'dialog.detail.first': 'First load',
      'dialog.detail.last': 'Last load',
      'dialog.detail.trend': 'Last {n} days',
      'dialog.detail.recent': 'Recent loads',
      'dialog.detail.recentWindow': 'Recent loads (last {n} months)',
      'dialog.detail.workspaces': 'Workspaces using it',
      'dialog.detail.noUsage': 'No loads recorded',
      'history.title': 'Created & modified',
      'history.rowCreated': 'Created',
      'history.rowModified': 'Last modified',
      'history.rowFiles': 'Files',
      'history.rowRecentFiles': 'Recently changed',
      'history.loading': 'Reading creation / modification records…',
      'history.error': 'Could not read history: {error}',
      'history.created': 'Created',
      'history.modified': 'Last modified',
      'history.files': 'Recently changed files',
      'history.filesCount': '{n} files',
      'history.noFiles': 'No files to show',
      'history.gitLabel': 'Git',
      'history.branch': 'branch {branch}',
      'history.detached': 'detached HEAD',
      'history.clean': 'skill directory clean',
      'history.dirty': '{n} uncommitted in the skill directory',
      'history.repoClean': 'repository clean',
      'history.repoDirty': '{n} uncommitted in the repository',
      'history.commits': 'Change history',
      'history.noCommits': 'No git commits for this skill yet',
      'history.head': 'Latest commit',
      'history.notRepo': 'Not inside a git repository; file times only',
      'history.bundled': 'Bundled skill; git is skipped',
      'history.package': 'Installed package; git is skipped',
      'history.noFilesAvailable': 'Built-in skill with no instruction file; no file times or git record',
      'history.missing': 'Archived files are gone; only the historical location remains',
      'history.gitError': 'Git failed: {error}',
      'dialog.archive.title': 'Archive this skill?',
      'dialog.archive.body': 'Archiving only moves files: the skill directory moves into the _archived folder beside its skill root, the harness stops listing and loading it at the next catalog refresh, and you can restore it from the Archived tab at any time.',
      'dialog.archive.pathLabel': 'Moves to',
      'dialog.delete.title': 'Delete this skill permanently?',
      'dialog.delete.body': 'The archived source files are removed from disk. This cannot be undone.',
      'dialog.delete.pathLabel': 'Deletes',
      'dialog.delete.ackHint': 'Type the skill name {name} to confirm',
      'dialog.delete.ackPlaceholder': 'Skill name',
      'dialog.delete.links': 'It also removes {n} junction/symlink entries that would be left dangling.',
      'dialog.busy': 'Working…',
      'notice.archived': 'Archived "{name}"; restore it from the Archived tab',
      'notice.restored': 'Restored "{name}"',
      'notice.deleted': 'Deleted "{name}" permanently',
      'notice.readmeSuffix': ', README updated',
      'notice.readmeFailedSuffix': ', README update failed: {error}',
      'notice.gitSuffix': ', committed {hash}',
      'notice.gitFailedSuffix': ', Git commit failed: {error}',
      'meta.source': 'Source',
      'meta.sourceRoot': 'Source root',
      'meta.package': 'Package',
      'meta.category': 'Category',
      'meta.categoryDeclared': 'Category (frontmatter)',
      'meta.kind': 'Layout',
      'meta.kind.bundle': 'Directory bundle (SKILL.md)',
      'meta.kind.flat': 'Single file (.md)',
      'meta.kind.virtual': 'Built-in (no file)',
      'meta.path': 'Instruction file',
      'meta.root': 'Skill root',
      'meta.archivePath': 'Archive location',
      'meta.restoreTo': 'Restore location',
      'meta.linkedFrom': 'Linked from',
      'meta.size': 'Size',
      'meta.updated': 'Last modified',
      'meta.created': 'Created',
      'meta.invocation': 'Invocation',
      'meta.model': 'Model-visible',
      'meta.user': 'User-invocable',
      'meta.provider': 'Provider',
      'meta.yes': 'Yes',
      'meta.no': 'No',
      'meta.none': '—',
      'empty.filtered.title': 'No matching skills',
      'empty.filtered.body': 'Try another keyword, or switch the category back to All.',
      'empty.archived.title': 'Nothing archived yet',
      'empty.archived.body': 'Use Archive on a skill; it moves into the _archived folder beside its skill root and disappears from the harness catalog.',
      'empty.none.title': 'No skills found',
      'empty.none.body': 'Nothing is visible in the current read scope. Check that skill directories contain SKILL.md, then refresh.',
      'loading.text': 'Reading the skill catalog…',
      'error.title': 'Could not read skills',
      'error.retry': 'Retry',
      'error.unknown': 'Unknown error',
      'banner.error': 'Could not read skills: {error}',
      'banner.refreshError': 'Background refresh failed: {error}',
      'banner.incomplete': 'Some skill sources could not be read completely; entries may be missing.',
      'banner.warnings': '{n} discovery warnings (hover to read).',
      'banner.stateError': 'State file problem: {error}',
      'banner.actionError': 'Action failed: {error}',
      'footer.scope.agents': 'Read scope: {n} session directories',
      'footer.scope.global': 'Read scope: global skill layer',
      'footer.state': 'State file {path}',
      'footer.generated': 'Updated {time}',
    }

    /* --------------------------------------------------------------------- */
    /* translator                                                            */
    /* --------------------------------------------------------------------- */

    function interpolate(text, params) {
      if (params === undefined || params === null) return String(text)
      return String(text).replace(/\{(\w+)\}/g, (match, name) => (
        params[name] === undefined || params[name] === null ? match : String(params[name])
      ))
    }

    function documentLanguage() {
      const fromDocument = typeof document !== 'undefined' ? document.documentElement?.lang : ''
      const fromNavigator = typeof navigator !== 'undefined' ? navigator.language : ''
      return String(fromDocument || fromNavigator || 'en')
    }

    function dictionaryText(key) {
      const pack = documentLanguage().toLowerCase().startsWith('zh') ? ZH : EN
      return pack[key] ?? EN[key] ?? key
    }

    function createTranslator(ctx) {
      let bound = null
      try {
        bound = typeof ctx.locale?.bind === 'function' ? ctx.locale.bind(NS) : null
      } catch {
        bound = null
      }
      return (key, params) => {
        let value
        if (bound !== null) {
          try {
            value = bound(key)
          } catch {
            value = undefined
          }
        }
        if (value === undefined || value === null || value === key) value = dictionaryText(key)
        return interpolate(value, params)
      }
    }

    function useTranslator(props) {
      const bound = typeof props.t === 'function' ? props.t : null
      const injected = typeof props.skmTranslate === 'function' ? props.skmTranslate : null
      return useCallback((key, params) => {
        let value
        if (bound !== null) {
          try {
            value = bound(key)
          } catch {
            value = undefined
          }
        }
        if (value === undefined || value === null || value === key) {
          if (injected !== null) {
            try {
              value = injected(key)
            } catch {
              value = undefined
            }
          }
        }
        if (value === undefined || value === null || value === key) value = dictionaryText(key)
        return interpolate(value, params)
      }, [bound, injected])
    }

    function sourceLabel(t, source) {
      const key = `source.${source}`
      const text = t(key)
      return text === key ? t('source.unknown') : text
    }

    function categoryLabel(t, category) {
      const key = `cat.${category}`
      const text = t(key)
      return text === key ? t('cat.other') : text
    }

    /** Display name of a skill's assigned category ('' means unclassified). */
    function categoryNameFor(item, categories, t) {
      const id = item?.categoryId ?? ''
      if (id === '') return t('cat.unclassified')
      const found = Array.isArray(categories) ? categories.find(category => category.id === id) : undefined
      return found === undefined ? t('cat.unclassified') : found.name
    }

    function categoryIdFor(item, categories) {
      const id = item?.categoryId ?? ''
      if (id === '') return ''
      return categories.some(category => category.id === id) ? id : ''
    }

    /* --------------------------------------------------------------------- */
    /* formatting                                                            */
    /* --------------------------------------------------------------------- */

    function formatDate(milliseconds) {
      if (!Number.isFinite(milliseconds) || milliseconds <= 0) return '—'
      try {
        return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(milliseconds))
      } catch {
        return new Date(milliseconds).toLocaleString()
      }
    }

    function formatShort(milliseconds) {
      if (!Number.isFinite(milliseconds) || milliseconds <= 0) return '—'
      try {
        return new Intl.DateTimeFormat(undefined, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(milliseconds))
      } catch {
        return new Date(milliseconds).toLocaleString()
      }
    }

    function formatBytes(size) {
      if (!Number.isFinite(size) || size <= 0) return '—'
      if (size < 1024) return `${size} B`
      if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
      if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`
      return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`
    }

    function basenameOf(path) {
      const text = String(path ?? '')
      const cut = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'))
      return cut === -1 ? text : text.slice(cut + 1)
    }

    function clampText(text, max) {
      const value = String(text ?? '')
      return value.length <= max ? value : `${value.slice(0, max)}…`
    }

    /* --------------------------------------------------------------------- */
    /* API client + inventory store                                          */
    /* --------------------------------------------------------------------- */

    class ClientApiError extends Error {
      constructor(message, code, status) {
        super(message)
        this.name = 'ClientApiError'
        this.code = code
        this.status = status
      }
    }

    async function readApiResponse(response) {
      let body
      try {
        body = await response.json()
      } catch {
        body = undefined
      }
      if (!response.ok || body === null || typeof body !== 'object' || body.ok === false) {
        const message = typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`
        const code = typeof body?.code === 'string' ? body.code : 'HTTP_ERROR'
        throw new ClientApiError(message, code, response.status)
      }
      return body
    }

    async function fetchInventory(forceStats) {
      const response = await fetch(forceStats === true ? `${ROUTE_INVENTORY}?stats=1` : ROUTE_INVENTORY, {
        cache: 'no-store',
        headers: { accept: 'application/json' },
      })
      return readApiResponse(response)
    }

    async function fetchHistory(name) {
      const response = await fetch(`${ROUTE_HISTORY}?name=${encodeURIComponent(name)}`, {
        cache: 'no-store',
        headers: { accept: 'application/json' },
      })
      return readApiResponse(response)
    }

    async function fetchContent(name) {
      const response = await fetch(`${ROUTE_CONTENT}?name=${encodeURIComponent(name)}`, {
        cache: 'no-store',
        headers: { accept: 'application/json' },
      })
      return readApiResponse(response)
    }

    async function postAction(payload) {
      const response = await fetch(ROUTE_ACTION, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
      })
      return readApiResponse(response)
    }

    const store = {
      state: { status: 'idle', data: null, error: null, at: 0 },
      listeners: new Set(),
      inflight: null,
      revision: 0,
      subscribe(listener) {
        store.listeners.add(listener)
        return () => {
          store.listeners.delete(listener)
        }
      },
      getSnapshot() {
        return store.state
      },
      emit() {
        for (const listener of [...store.listeners]) {
          try {
            listener()
          } catch {
            // A broken listener must not stop the rest of the panel.
          }
        }
      },
      setState(next) {
        store.state = next
        store.emit()
      },
      applyInventory(data) {
        store.revision += 1
        store.setState({ status: 'ready', data, error: null, at: Date.now() })
      },
      load(force, forceStats) {
        if (store.inflight !== null) return store.inflight
        if (!force && store.state.data !== null && Date.now() - store.state.at < FRESH_MS) {
          return Promise.resolve(store.state.data)
        }
        const revision = store.revision
        store.setState({ ...store.state, status: 'loading', error: null })
        store.inflight = fetchInventory(forceStats).then((body) => {
          if (store.revision !== revision) return store.state.data
          if (body?.inventory !== undefined) store.applyInventory(body.inventory)
          else if (body?.ok === true) store.applyInventory(body)
          else throw new ClientApiError('inventory response has no payload', 'BAD_RESPONSE', 0)
          return store.state.data
        }).catch((error) => {
          if (store.revision !== revision) return store.state.data
          store.setState({
            status: store.state.data === null ? 'error' : 'ready',
            data: store.state.data,
            error: error instanceof Error ? error : new Error(String(error)),
            at: store.state.at,
          })
          throw error
        }).finally(() => {
          store.inflight = null
        })
        // A background refresh must not surface an unhandled rejection.
        store.inflight.catch(() => {})
        return store.inflight
      },
    }

    function useInventory() {
      return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
    }

    /* --------------------------------------------------------------------- */
    /* "/" menu grouping: reuse the panel categories on the built-in skill   */
    /* trigger source                                                        */
    /* --------------------------------------------------------------------- */

    const SKILL_GROUPING_FLAG = '__skmSkillGrouping'

    /**
     * Reorder "/" skill candidates by the panel's category order and attach a
     * section heading to each group. Order is stable inside a category; skills
     * without a valid assignment fall into the trailing "Uncategorized" section.
     */
    function groupSkillCandidates(candidates, data, t) {
      if (!Array.isArray(candidates) || candidates.length === 0) return candidates
      const allCategories = Array.isArray(data?.categories) ? data.categories : []
      const categories = allCategories.filter(category => category !== null && typeof category === 'object' && typeof category.id === 'string')
      const order = new Map(categories.map((category, index) => [category.id, index]))
      const names = new Map(categories.map(category => [category.id, typeof category.name === 'string' ? category.name : '']))
      const assignment = new Map()
      for (const skill of Array.isArray(data?.skills) ? data.skills : []) {
        if (skill !== null && typeof skill === 'object' && typeof skill.name === 'string') {
          const categoryId = typeof skill.categoryId === 'string' ? skill.categoryId : ''
          if (order.has(categoryId)) assignment.set(skill.name, categoryId)
        }
      }
      const unclassified = typeof t === 'function' ? t('cat.unclassified') : '未分类'
      const ranked = candidates.map((item, index) => {
        const categoryId = assignment.get(item?.name)
        const known = categoryId !== undefined
        return {
          item,
          index,
          rank: known ? order.get(categoryId) : categories.length,
          section: known ? names.get(categoryId) : unclassified,
        }
      })
      ranked.sort((left, right) => left.rank - right.rank || left.index - right.index)
      return ranked.map(({ item, section }) => ({ ...item, section }))
    }

    /**
     * Augment the built-in skill trigger source (trigger '/', name 'skill'):
     * its candidates are regrouped by panel categories while its fetching,
     * caching, warm-up, lexicon, openReference and pick behavior stay intact.
     * Works whether that source registered before or after this call; the
     * returned disposer restores the original source.
     */
    function installSlashGrouping(service, annotate) {
      if (service === null || typeof service !== 'object') return () => {}
      const listSources = () => {
        try {
          const sources = service.live?.sources
          return Array.isArray(sources) ? sources : []
        } catch {
          return []
        }
      }
      const unwrap = (source) => {
        if (source === null || typeof source !== 'object') return
        const wrapped = source[SKILL_GROUPING_FLAG]
        if (typeof wrapped === 'function' && typeof wrapped.__skmOriginal === 'function' && source.candidates === wrapped) {
          source.candidates = wrapped.__skmOriginal
          delete source[SKILL_GROUPING_FLAG]
        }
      }
      const wrap = (source) => {
        if (source === null || typeof source !== 'object') return
        if (source.trigger !== '/' || source.name !== 'skill') return
        if (typeof source[SKILL_GROUPING_FLAG] === 'function') return
        const original = source.candidates
        if (typeof original !== 'function') return
        const wrapped = async function skillGroupingCandidates(session, request) {
          const items = await original.call(this, session, request)
          try {
            const next = await annotate(items, request, session)
            return Array.isArray(next) ? next : items
          } catch {
            return items
          }
        }
        wrapped.__skmOriginal = original
        try {
          source.candidates = wrapped
          Object.defineProperty(source, SKILL_GROUPING_FLAG, { value: wrapped, configurable: true, writable: true, enumerable: false })
        } catch {
          try {
            source.candidates = original
          } catch {
            // Leave the source untouched when it cannot be augmented.
          }
          return
        }
      }
      let restoreRegister = () => {}
      try {
        const originalRegister = service.registerSource
        if (typeof originalRegister === 'function') {
          const patched = function registerGroupedSkillSource(source) {
            const dispose = originalRegister.call(this, source)
            wrap(source)
            if (typeof dispose !== 'function') return dispose
            return () => {
              unwrap(source)
              return dispose()
            }
          }
          service.registerSource = patched
          if (service.registerSource === patched) {
            restoreRegister = () => {
              if (service.registerSource === patched) service.registerSource = originalRegister
            }
          }
        }
      } catch {
        restoreRegister = () => {}
      }
      for (const source of listSources()) wrap(source)
      // Late registration through an unpatchable service still gets picked up.
      const timers = [120, 450, 1200, 3000].map(delay => setTimeout(() => {
        for (const source of listSources()) wrap(source)
      }, delay))
      return () => {
        for (const timer of timers) clearTimeout(timer)
        restoreRegister()
        for (const source of listSources()) unwrap(source)
      }
    }

    /* --------------------------------------------------------------------- */
    /* primitives                                                            */
    /* --------------------------------------------------------------------- */

    function Button({ children, onClick, variant, disabled, title, type, autofocus, className, dataAction }) {
      const classes = ['skm-btn']
      if (variant === 'primary') classes.push('skm-btn-primary')
      if (variant === 'danger') classes.push('skm-btn-danger')
      if (typeof className === 'string' && className !== '') classes.push(className)
      return h('button', {
        type: type ?? 'button',
        className: classes.join(' '),
        onClick,
        disabled: disabled === true,
        title,
        'data-skm-action': dataAction,
        'data-autofocus': autofocus === true ? '' : undefined,
      }, children)
    }

    function LinkButton({ children, onClick, danger, disabled, title, className }) {
      return h('button', {
        type: 'button',
        className: `skm-link-btn${danger === true ? ' skm-link-danger' : ''}${typeof className === 'string' && className !== '' ? ` ${className}` : ''}`,
        onClick,
        disabled: disabled === true,
        title,
      }, children)
    }

    function Spinner() {
      return h('span', { className: 'skm-spinner', 'aria-hidden': 'true' })
    }

    function EmptyState({ title, body }) {
      return h('div', { className: 'skm-empty' },
        h('div', { className: 'skm-empty-mark', 'aria-hidden': 'true' }, '◇'),
        h('h2', null, title),
        h('p', null, body),
      )
    }

    function Banner({ tone, children, action, title }) {
      return h('div', { className: `skm-banner skm-banner-${tone}`, role: tone === 'error' ? 'alert' : 'status', title },
        h('span', { className: 'skm-banner-icon', 'aria-hidden': 'true' }, tone === 'error' ? '!' : 'i'),
        h('div', { className: 'skm-banner-text' }, children),
        action === undefined ? null : h('div', { className: 'skm-banner-action' }, action),
      )
    }

    function ErrorNote({ text }) {
      if (text === null || text === undefined || text === '') return null
      return h('div', { className: 'skm-form-error', role: 'alert' }, text)
    }

    /** Resolve the precise source descriptor for a skill or archived record. */
    function sourceDescriptor(t, item) {
      const info = item?.sourceInfo
      const raw = typeof item?.source === 'string' ? item.source : 'unknown'
      if (info === undefined || info === null) {
        return { label: sourceLabel(t, raw), hint: '', root: '', packageName: '', linkedFrom: [] }
      }
      const key = `source.kind.${info.kind}`
      const text = t(key)
      return {
        label: text === key ? sourceLabel(t, raw) : text,
        hint: typeof info.hint === 'string' ? info.hint : '',
        root: typeof info.root === 'string' ? info.root : '',
        packageName: typeof info.packageName === 'string' ? info.packageName : '',
        linkedFrom: Array.isArray(info.linkedFrom) ? info.linkedFrom : [],
      }
    }

    function SourceChip({ item, t }) {
      const source = typeof item?.source === 'string' ? item.source : 'unknown'
      const descriptor = sourceDescriptor(t, item)
      const title = [
        descriptor.label,
        descriptor.root === '' ? '' : `${t('meta.sourceRoot')}: ${descriptor.root}`,
        descriptor.packageName === '' ? '' : descriptor.packageName,
        ...descriptor.linkedFrom.map(link => `${t('meta.linkedFrom')}: ${link}`),
      ].filter(part => part !== '').join('\n')
      return h('span', {
        className: `skm-source skm-source-${source}`,
        title: title === '' ? undefined : title,
      },
        h('i', { className: 'skm-dot', 'aria-hidden': 'true' }),
        h('span', null, descriptor.hint === '' ? descriptor.label : `${descriptor.label} · ${descriptor.hint}`),
      )
    }

    /* --------------------------------------------------------------------- */
    /* usage helpers                                                         */
    /* --------------------------------------------------------------------- */

    const EMPTY_USAGE = Object.freeze({
      total: 0,
      attempts: 0,
      model: 0,
      user: 0,
      failed: 0,
      sessions: 0,
      firstAt: 0,
      lastAt: 0,
      days: {},
      workspaces: [],
      recent: [],
    })

    function usageOf(skill) {
      return skill?.usage ?? EMPTY_USAGE
    }

    function usageBadgeText(t, usage) {
      if (usage.total > 0) return t('row.usage', { n: usage.total })
      if (usage.attempts > 0) return t('row.failedOnly')
      return t('row.neverUsed')
    }

    function usageTitle(t, usage) {
      if (usage.attempts === 0) return t('row.neverUsed')
      const base = usage.failed > 0 ? 'row.usageTitleFailed' : 'row.usageTitle'
      const text = t(base, {
        attempts: usage.attempts,
        model: usage.model,
        user: usage.user,
        failed: usage.failed,
      })
      return usage.lastAt > 0 ? `${text} · ${t('row.lastUsed', { time: formatDate(usage.lastAt) })}` : text
    }

    /* --------------------------------------------------------------------- */
    /* dialog shell                                                          */
    /* --------------------------------------------------------------------- */

    function Modal({ title, onClose, children, footer, wide, danger, closeLabel, dismissible = true }) {
      const rootRef = useRef(null)
      const closeRef = useRef(onClose)
      closeRef.current = onClose
      const dismissibleRef = useRef(dismissible)
      dismissibleRef.current = dismissible

      useEffect(() => {
        const previous = document.activeElement
        const root = rootRef.current
        const page = root?.closest?.('.skm-page') ?? null
        const previousPageOverflow = page === null ? undefined : page.style.overflow
        if (page !== null) page.style.overflow = 'hidden'
        const focusables = () => {
          if (root === null) return []
          return [...root.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
            .filter(element => !element.disabled && element.getClientRects().length > 0)
        }
        const first = root?.querySelector('[data-autofocus]') ?? focusables()[0]
        if (first !== undefined && first !== null && typeof first.focus === 'function') first.focus()
        const onKeyDown = (event) => {
          if (event.key === 'Escape' && dismissibleRef.current) {
            event.preventDefault()
            event.stopPropagation()
            closeRef.current()
            return
          }
          if (event.key !== 'Tab') return
          const list = focusables()
          if (list.length === 0) return
          const firstElement = list[0]
          const lastElement = list[list.length - 1]
          if (!root.contains(document.activeElement)) {
            event.preventDefault()
            ;(event.shiftKey ? lastElement : firstElement).focus()
          } else if (event.shiftKey && document.activeElement === firstElement) {
            event.preventDefault()
            lastElement.focus()
          } else if (!event.shiftKey && document.activeElement === lastElement) {
            event.preventDefault()
            firstElement.focus()
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        const previousOverflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => {
          document.removeEventListener('keydown', onKeyDown, true)
          document.body.style.overflow = previousOverflow
          if (page !== null) page.style.overflow = previousPageOverflow ?? ''
          try {
            if (previous !== null && typeof previous.focus === 'function') previous.focus()
          } catch {
            // The opener may have unmounted.
          }
        }
      }, [])

      return h('div', {
        className: 'skm-overlay',
        onMouseDown: (event) => {
          if (dismissible === true && event.target === event.currentTarget) onClose()
        },
      }, h('div', {
        ref: rootRef,
        className: `skm-modal${wide === true ? ' skm-modal-wide' : ''}${danger === true ? ' skm-modal-danger' : ''}`,
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': title,
      },
      h('div', { className: 'skm-modal-head' },
        h('h2', { className: 'skm-modal-title' }, title),
        h('button', {
          type: 'button',
          className: 'skm-icon-btn',
          onClick: onClose,
          'aria-label': closeLabel,
          title: closeLabel,
        }, '×'),
      ),
      h('div', { className: 'skm-modal-body' }, children),
      footer === undefined || footer === null ? null : h('div', { className: 'skm-modal-actions' }, footer),
      ))
    }

    /* --------------------------------------------------------------------- */
    /* confirm dialog                                                        */
    /* --------------------------------------------------------------------- */

    function ConfirmDialog({ title, body, detail, confirmLabel, confirmDisabled, danger, busy, error, busyLabel, t, onClose, onConfirm }) {
      const footer = [
        h(Button, { key: 'cancel', onClick: onClose, disabled: busy, autofocus: true }, t('action.cancel')),
        h(Button, {
          key: 'confirm',
          variant: danger === true ? 'danger' : 'primary',
          disabled: busy || confirmDisabled === true,
          onClick: onConfirm,
        }, busy ? (busyLabel ?? t('dialog.busy')) : confirmLabel),
      ]
      return h(Modal, { title, onClose, danger: danger === true, footer, closeLabel: t('action.close'), dismissible: !busy },
        h(ErrorNote, { text: error }),
        detail === undefined || detail === null ? null : h('div', { className: 'skm-confirm-target' }, detail),
        h('p', { className: 'skm-confirm-body' }, body),
      )
    }

    /* --------------------------------------------------------------------- */
    /* rows and groups                                                       */
    /* --------------------------------------------------------------------- */

    /* --------------------------------------------------------------------- */
    /* copy a "/name" invocation command to the clipboard                    */
    /* --------------------------------------------------------------------- */

    /** Clipboard payload: one leading and one trailing space around "/<name>". */
    function slashCommandFor(name) {
      return ` /${name} `
    }

    /** Copy plain text: async clipboard API first, hidden-textarea fallback. */
    async function copyTextToClipboard(text) {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard !== undefined
          && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text)
          return true
        }
      } catch {
        // Permission denied or unavailable: try the legacy path.
      }
      try {
        if (typeof document === 'undefined' || typeof document.createElement !== 'function') return false
        const area = document.createElement('textarea')
        area.value = text
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.top = '0'
        area.style.left = '0'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.focus()
        area.select()
        const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false
        area.remove()
        return ok === true
      } catch {
        return false
      }
    }

    function SkillRow({ skill, t, busy, archived, onView, onArchive, onRestore, onDelete }) {
      const [copyState, setCopyState] = useState('idle')
      const copyTimer = useRef(null)
      useEffect(() => () => {
        if (copyTimer.current !== null) clearTimeout(copyTimer.current)
      }, [])
      const copyCommand = useCallback(() => {
        if (copyTimer.current !== null) clearTimeout(copyTimer.current)
        void copyTextToClipboard(slashCommandFor(skill.name)).then((ok) => {
          setCopyState(ok ? 'copied' : 'failed')
          copyTimer.current = setTimeout(() => {
            setCopyState('idle')
            copyTimer.current = null
          }, 1600)
        })
      }, [skill.name])
      const main = h('button', {
        type: 'button',
        className: 'skm-row-main',
        'data-skm-row': '',
        'data-skm-name': skill.name,
        onClick: () => onView(skill),
        'aria-label': `${skill.name} · ${t('action.view')}`,
      },
      h('span', { className: 'skm-row-title' },
        h('span', { className: 'skm-name' }, skill.name),
        h(SourceChip, { item: skill, t }),
        skill.invocation !== undefined && skill.invocation.model === false
          ? h('span', { className: 'skm-badge' }, t('badge.userOnly'))
          : null,
      ),
      skill.description === '' || skill.description === undefined
        ? null
        : h('span', { className: 'skm-row-desc' }, skill.description),
      )

      // A "/name" command only resolves for active, user-invocable skills;
      // archived and model-only skills do not offer the copy action.
      const canCopy = archived !== true && !(skill.invocation !== undefined && skill.invocation.user === false)
      const actionItems = []
      if (canCopy) {
        actionItems.push(h('button', {
          key: 'copy',
          type: 'button',
          className: `skm-link-btn skm-copy-btn${copyState === 'copied' ? ' skm-copy-done' : ''}${copyState === 'failed' ? ' skm-copy-failed' : ''}`,
          'data-skm-copy': skill.name,
          'aria-label': `${t('action.copyCommand')} ${skill.name}`,
          title: slashCommandFor(skill.name),
          disabled: busy === true,
          onClick: copyCommand,
        }, copyState === 'copied' ? t('action.copied') : copyState === 'failed' ? t('action.copyFailed') : t('action.copyCommand')))
      }
      if (archived === true) {
        actionItems.push(
          h(LinkButton, { key: 'restore', onClick: () => onRestore(skill), disabled: busy }, t('action.restore')),
          h(LinkButton, { key: 'delete', danger: true, onClick: () => onDelete(skill), disabled: busy }, t('action.delete')),
        )
      } else if (skill.archivable === true) {
        actionItems.push(h(LinkButton, { key: 'archive', className: 'skm-archive-action', onClick: () => onArchive(skill), disabled: busy }, t('action.archive')))
      } else {
        actionItems.push(h('span', { key: 'readonly', className: 'skm-readonly', title: t('badge.readonlyHint') }, t('badge.readonly')))
      }
      const actions = h('div', { className: 'skm-row-actions' }, actionItems)

      return h('div', { className: `skm-row${archived === true ? ' skm-row-archived' : ''}` }, main, actions)
    }

    function CategoryGroup({ groupKey, name, items, collapsed, onToggle, t, busy, onView, onArchive }) {
      return h('section', { className: 'skm-group', 'data-skm-group': groupKey },
        h('button', {
          type: 'button',
          className: 'skm-group-head',
          onClick: onToggle,
          'aria-expanded': collapsed ? 'false' : 'true',
        },
        h('span', { className: `skm-caret${collapsed ? '' : ' skm-caret-open'}`, 'aria-hidden': 'true' }),
        h('span', { className: 'skm-group-title' },
          h('span', { className: 'skm-group-name' }, name),
        ),
        h('span', { className: 'skm-group-count' }, t('group.count', { n: items.length })),
        ),
        collapsed
          ? null
          : h('div', { className: 'skm-group-body' }, items.map(item => h(SkillRow, {
              key: item.name,
              skill: item,
              t,
              busy,
              archived: false,
              onView,
              onArchive,
            }))),
      )
    }

    /* --------------------------------------------------------------------- */
    /* statistics panel                                                      */
    /* --------------------------------------------------------------------- */

    function StatCell({ label, value, tone }) {
      return h('div', { className: `skm-stat-cell${tone === undefined ? '' : ` skm-stat-${tone}`}` },
        h('span', { className: 'skm-stat-value' }, String(value)),
        h('span', { className: 'skm-stat-label' }, label),
      )
    }

    function StatsPanel({ stats, t, onRefresh, refreshing }) {
      if (stats === undefined || stats === null) {
        return h(EmptyState, { title: t('stats.empty'), body: t('stats.emptyBody') })
      }
      const totals = stats.totals ?? {}
      const building = stats.status === 'building'
      const hasData = (totals.sessionsTotal ?? 0) > 0
      const warnings = stats.scan?.warnings ?? []

      const header = h('div', { className: 'skm-stats-head' },
        h('div', { className: 'skm-stats-title-row' },
          h('h2', { className: 'skm-stats-title' }, t('tab.stats')),
          building
            ? h('span', { className: 'skm-stats-building' }, t('stats.building'))
            : null,
          h('button', {
            type: 'button',
            className: 'skm-link-btn skm-stats-refresh',
            onClick: onRefresh,
            disabled: refreshing === true,
          }, refreshing === true ? t('refreshing') : t('refresh')),
        ),
        building
          ? h('div', { className: 'skm-progress' },
            h('div', {
              className: 'skm-progress-fill',
              style: { width: `${stats.progress?.total > 0 ? Math.round((stats.progress.done / stats.progress.total) * 100) : 4}%` },
            }),
            h('span', { className: 'skm-progress-text' },
              t('stats.buildingProgress', { done: stats.progress?.done ?? 0, total: stats.progress?.total ?? 0 })),
            )
          : null,
        stats.scan?.error !== null && stats.scan?.error !== undefined
          ? h(Banner, { tone: 'error' }, t('stats.error', { error: stats.scan.error }))
          : null,
        warnings.length > 0
          ? h(Banner, { tone: 'muted', title: warnings.join('\n') }, t('stats.warnings', { n: warnings.length }))
          : null,
      )

      if (!hasData && !building) {
        return h('div', { className: 'skm-stats-panel' }, header,
          h(EmptyState, {
            title: t('stats.empty'),
            body: t('stats.emptyBody'),
          }),
        )
      }

      const cells = h('div', { className: 'skm-stat-grid' },
        h(StatCell, { label: t('stats.loads'), value: totals.loads ?? 0 }),
        h(StatCell, { label: t('stats.attempts'), value: totals.attempts ?? 0, tone: 'muted' }),
        h(StatCell, { label: t('stats.failed'), value: totals.failed ?? 0, tone: (totals.failed ?? 0) > 0 ? 'warn' : 'muted' }),
        h(StatCell, { label: t('stats.model'), value: totals.model ?? 0, tone: 'muted' }),
        h(StatCell, { label: t('stats.user'), value: totals.user ?? 0, tone: 'muted' }),
        h(StatCell, { label: t('stats.skillsUsed'), value: totals.skillsUsed ?? 0, tone: 'muted' }),
        h(StatCell, { label: t('stats.sessions'), value: `${totals.sessionsWithLoads ?? 0}/${totals.sessionsTotal ?? 0}`, tone: 'muted' }),
        h(StatCell, { label: t('stats.last'), value: formatShort(totals.lastAt ?? 0), tone: 'muted' }),
      )

      const top = (stats.top ?? []).slice(0, 12)
      const topRows = top.map((entry, index) => h('div', { key: entry.name, className: 'skm-rank-row' },
        h('span', { className: 'skm-rank-index' }, String(index + 1)),
        h('div', { className: 'skm-rank-main' },
          h('span', { className: 'skm-rank-name' }, entry.name),
        ),
        h('span', { className: 'skm-rank-count' }, String(entry.total)),
      ))

      const recent = (stats.recent ?? []).slice(0, 12)
      const recentRows = recent.map((entry, index) => h('div', {
        key: `${entry.name}:${entry.time}:${index}`,
        className: 'skm-recent-row',
      },
      h('span', { className: `skm-source-dot skm-source-dot-${entry.source}`, 'aria-hidden': 'true' }),
      h('span', { className: 'skm-recent-name' }, entry.name),
      h('span', { className: 'skm-recent-session', title: entry.cwd },
        entry.title !== '' ? entry.title : (entry.cwd !== '' ? entry.cwd : '—')),
      entry.failed === true ? h('span', { className: 'skm-badge skm-badge-warn' }, t('stats.failed')) : null,
      h('span', { className: 'skm-recent-time' }, formatShort(entry.time)),
      ))

      const workspaces = (stats.workspaces ?? []).slice(0, 5)
      const workspaceRows = workspaces.map(entry => h('div', { key: entry.cwd, className: 'skm-ws-row' },
        h('span', { className: 'skm-ws-name', title: entry.cwd }, entry.cwd),
        h('span', { className: 'skm-ws-count' }, String(entry.count)),
      ))

      const failedTotal = totals.failed ?? 0
      const failureRows = (stats.failures ?? []).slice(0, 20).map((entry, index) => h('div', {
        key: `${entry.name}:${entry.time}:${index}`,
        className: 'skm-fail-row',
      },
      h('span', { className: 'skm-fail-dot', 'aria-hidden': 'true' }),
      h('span', { className: 'skm-fail-skill' }, entry.name),
      h('span', { className: 'skm-fail-session', title: entry.cwd },
        entry.title !== '' ? entry.title : (entry.cwd !== '' ? entry.cwd : '—')),
      h('span', { className: 'skm-fail-time' }, formatShort(entry.time)),
      ))

      return h('div', { className: 'skm-stats-panel' },
        header,
        cells,
        h('div', { className: 'skm-stats-columns' },
          h('section', { className: 'skm-stats-section' },
            h('h3', { className: 'skm-section-title' }, t('stats.top')),
            h('div', { className: 'skm-rank-list' }, topRows),
          ),
          h('section', { className: 'skm-stats-section' },
            h('h3', { className: 'skm-section-title' }, t('stats.recent')),
            h('div', { className: 'skm-recent-list' }, recentRows.length > 0 ? recentRows : [h('p', {
              key: 'none',
              className: 'skm-stats-empty',
            }, t('dialog.detail.noUsage'))]),
          ),
        ),
        workspaces.length > 0
          ? h('section', { className: 'skm-stats-section' },
            h('h3', { className: 'skm-section-title' }, t('stats.workspaces')),
            h('div', { className: 'skm-ws-list' }, workspaceRows),
          )
          : null,
        failedTotal > 0
          ? h('section', { className: 'skm-stats-section' },
            h('h3', { className: 'skm-section-title' }, t('stats.failuresTitle', { n: failedTotal })),
            failureRows.length > 0
              ? h('div', { className: 'skm-fail-list' }, failureRows)
              : h('p', { className: 'skm-stats-empty' }, t('stats.failuresOlder', { n: failedTotal })),
            failureRows.length > 0 && failedTotal > failureRows.length
              ? h('p', { className: 'skm-stats-empty' }, t('stats.failuresPartial', { n: failedTotal - failureRows.length }))
              : null,
          )
          : null,
      )
    }

    /* --------------------------------------------------------------------- */
    /* detail dialog                                                         */
    /* --------------------------------------------------------------------- */

    function MetaGrid({ entries }) {
      return h('dl', { className: 'skm-meta-grid' }, entries.map((entry, index) => [
        h('dt', { key: `t${index}` }, entry.label),
        h('dd', { key: `d${index}`, className: entry.mono === true ? 'skm-path-value' : undefined }, entry.value),
      ]))
    }

    function UsageBlock({ usage, t }) {
      const recentCutoff = Date.now() - RECENT_WINDOW_DAYS * 86400000
      const recentLoads = (usage.recent ?? [])
        .filter(entry => Number.isFinite(entry.time) && entry.time >= recentCutoff)
        .slice(0, 30)
      return h('section', { className: 'skm-usage-block' },
        h('h3', { className: 'skm-section-title' }, t('dialog.detail.usage')),
        usage.attempts === 0
          ? h('p', { className: 'skm-stats-empty' }, t('dialog.detail.noUsage'))
          : h(React.Fragment, null,
            h('div', { className: 'skm-usage-grid' },
              h(StatCell, { label: t('dialog.detail.loads'), value: usage.total }),
              h(StatCell, { label: t('dialog.detail.attempts'), value: usage.attempts, tone: 'muted' }),
              h(StatCell, { label: t('dialog.detail.failed'), value: usage.failed, tone: usage.failed > 0 ? 'warn' : 'muted' }),
              h(StatCell, { label: t('dialog.detail.sessions'), value: usage.sessions, tone: 'muted' }),
            ),
            h('div', { className: 'skm-usage-times' },
              h('span', null, `${t('dialog.detail.first')}: ${formatShort(usage.firstAt)}`),
              h('span', null, `${t('dialog.detail.last')}: ${formatShort(usage.lastAt)}`),
            ),
            (usage.workspaces ?? []).length > 0
              ? h('div', { className: 'skm-usage-section' },
                h('div', { className: 'skm-usage-label' }, t('dialog.detail.workspaces')),
                h('div', { className: 'skm-ws-list' }, usage.workspaces.map(entry => h('div', {
                  key: entry.cwd,
                  className: 'skm-ws-row',
                },
                h('span', { className: 'skm-ws-name', title: entry.cwd }, entry.cwd),
                h('span', { className: 'skm-ws-count' }, String(entry.count)),
                ))),
              )
              : null,
            recentLoads.length > 0
              ? h('div', { className: 'skm-usage-section' },
                h('div', { className: 'skm-usage-label' },
                  t('dialog.detail.recentWindow', { n: RECENT_WINDOW_DAYS / 30 })),
                h('div', { className: 'skm-recent-list' }, recentLoads.map((entry, index) => h('div', {
                  key: `${entry.time}:${index}`,
                  className: 'skm-recent-row',
                },
                h('span', { className: `skm-source-dot skm-source-dot-${entry.source}`, 'aria-hidden': 'true' }),
                h('span', { className: 'skm-recent-caller' }, entry.source === 'user' ? t('badge.user') : t('badge.model')),
                h('span', { className: 'skm-recent-session' }, entry.title !== '' ? entry.title : (entry.cwd ?? '—')),
                entry.failed === true ? h('span', { className: 'skm-badge skm-badge-warn' }, t('stats.failed')) : null,
                h('span', { className: 'skm-recent-time' }, formatShort(entry.time)),
                ))),
              )
              : null,
          ),
      )
    }

    /* --------------------------------------------------------------------- */
    /* creation / modification history                                       */
    /* --------------------------------------------------------------------- */

    /**
     * Presentational history block: file times, the most recently changed files,
     * and git branch/state/commits for this skill. `state` is
     * `{ status: 'loading'|'ready'|'error', data, error }`.
     */
    function HistoryView({ state, t }) {
      const data = state?.data
      const heading = h('h3', { className: 'skm-section-title' }, t('history.title'))

      if (state?.status === 'loading') {
        return h('section', { className: 'skm-history' }, heading,
          h('p', { className: 'skm-history-note' }, t('history.loading')))
      }
      if (state?.status === 'error' || data === null || data === undefined) {
        return h('section', { className: 'skm-history' }, heading,
          h('p', { className: 'skm-history-note skm-history-error' },
            t('history.error', { error: state?.error ?? t('error.unknown') })))
      }

      const fs = data.fs ?? null
      const git = data.git ?? null
      const notes = []
      const reason = data.gitReason
      if (reason === 'no-files' && fs === null && git === null) {
        notes.push(h('p', { key: 'nofiles', className: 'skm-history-note' }, t('history.noFilesAvailable')))
      } else if (reason === 'bundled') {
        notes.push(h('p', { key: 'bundled', className: 'skm-history-note' }, t('history.bundled')))
      } else if (reason === 'package') {
        notes.push(h('p', { key: 'package', className: 'skm-history-note' }, t('history.package')))
      } else if (reason === 'not-a-repo' || reason === 'outside-repo') {
        notes.push(h('p', { key: 'norepo', className: 'skm-history-note' }, t('history.notRepo')))
      } else if (reason === 'archived-files-missing') {
        notes.push(h('p', { key: 'missing', className: 'skm-history-note' }, t('history.missing')))
      } else if (typeof reason === 'string' && reason.startsWith('git-error')) {
        notes.push(h('p', { key: 'giterror', className: 'skm-history-note skm-history-error' },
          t('history.gitError', { error: clampText(reason.replace(/^git-error:\s*/, ''), 300) })))
      }

      const rows = []
      if (fs !== null) {
        rows.push(h('dt', { key: 'created' }, t('history.rowCreated')))
        rows.push(h('dd', { key: 'created-v' }, formatDate(fs.createdAt)))
        rows.push(h('dt', { key: 'modified' }, t('history.rowModified')))
        rows.push(h('dd', { key: 'modified-v' }, formatDate(fs.modifiedAt)))
        rows.push(h('dt', { key: 'files' }, t('history.rowFiles')))
        rows.push(h('dd', { key: 'files-v' }, t('history.filesCount', { n: fs.fileCount })))
      }

      if (git !== null) {
        const dirty = git.dirty ?? { total: 0 }
        const repository = git.repository ?? { total: 0 }
        const skillState = dirty.total > 0 ? t('history.dirty', { n: dirty.total }) : t('history.clean')
        const repositoryState = repository.total > 0
          ? t('history.repoDirty', { n: repository.total })
          : t('history.repoClean')
        rows.push(h('dt', { key: 'git' }, t('history.gitLabel')))
        rows.push(h('dd', { key: 'git-v' },
          h('div', { className: 'skm-git-line' },
            h('span', { className: 'skm-git-repo', title: git.repo }, basenameOf(git.repo)),
            h('span', { className: 'skm-badge' },
              git.detached === true
                ? `${t('history.detached')} ${git.branch}`
                : t('history.branch', { branch: git.branch })),
            h('span', { className: `skm-git-state ${dirty.total > 0 ? 'skm-git-state-dirty' : 'skm-git-state-clean'}` }, skillState),
            h('span', { className: 'skm-git-repo-state' }, repositoryState),
          ),
        ))
        const commits = git.commits ?? []
        rows.push(h('dt', { key: 'commits' }, t('history.commits')))
        rows.push(h('dd', { key: 'commits-v' },
          commits.length > 0
            ? h('div', { className: 'skm-commit-list' }, commits.map(commit => h('div', {
              key: commit.hash,
              className: 'skm-commit-row',
            },
            h('span', { className: 'skm-commit-time' }, formatShort(commit.time)),
            h('span', { className: 'skm-commit-subject', title: commit.subject }, commit.subject === '' ? '—' : commit.subject),
            h('span', { className: 'skm-commit-hash' }, commit.short),
            )))
            : h('p', { className: 'skm-history-note' },
              git.head !== null && git.head !== undefined
                ? `${t('history.noCommits')} · ${t('history.head')}: ${git.head.short} ${git.head.subject}`
                : t('history.noCommits')),
        ))
      }

      if (fs !== null) {
        rows.push(h('dt', { key: 'recent-files' }, t('history.rowRecentFiles')))
        rows.push(h('dd', { key: 'recent-files-v' },
          (fs.files ?? []).length > 0
            ? h('div', { className: 'skm-file-list' }, fs.files.map(file => h('div', {
              key: file.path,
              className: 'skm-file-row',
            },
            h('span', { className: 'skm-file-path', title: file.path }, file.path),
            h('span', { className: 'skm-file-size' }, formatBytes(file.size)),
            h('span', { className: 'skm-file-time' }, formatShort(file.mtimeMs)),
            )))
            : h('p', { className: 'skm-history-note' }, t('history.noFiles')),
        ))
      }

      return h('section', { className: 'skm-history' }, heading,
        notes,
        rows.length > 0 ? h('dl', { className: 'skm-history-grid' }, rows) : null,
      )
    }

    function SkillHistorySection({ name, archived, t }) {
      const [state, setState] = useState({ status: 'loading', data: null, error: null })
      useEffect(() => {
        let alive = true
        setState({ status: 'loading', data: null, error: null })
        fetchHistory(name).then((body) => {
          if (!alive) return
          setState({ status: 'ready', data: body, error: null })
        }).catch((error) => {
          if (!alive) return
          setState({
            status: 'error',
            data: null,
            error: error instanceof Error ? error.message : String(error),
          })
        })
        return () => {
          alive = false
        }
      }, [name, archived])
      return h(HistoryView, { state, t })
    }

    function SkillDetailDialog({ item, archived, t, busy, categories = [], error, onClose, onArchive, onRestore, onDelete, onAssign = () => {}, onFullText = () => {} }) {
      const usage = usageOf(item)
      const source = sourceDescriptor(t, item)
      const entries = [
        {
          label: t('meta.source'),
          value: source.hint === '' ? source.label : `${source.label} · ${source.hint}`,
        },
        { label: t('meta.kind'), value: t(`meta.kind.${item.kind ?? 'virtual'}`) },
      ]
      if (source.root !== '') entries.push({ label: t('meta.sourceRoot'), value: source.root, mono: true })
      if (source.packageName !== '') entries.push({ label: t('meta.package'), value: source.packageName, mono: true })
      if (source.linkedFrom.length > 0) {
        entries.push({ label: t('meta.linkedFrom'), value: source.linkedFrom.join('  ·  '), mono: true })
      }
      if (item.declaredCategory !== undefined && item.declaredCategory !== '') {
        entries.push({ label: t('meta.categoryDeclared'), value: item.declaredCategory })
      }
      if (item.provider !== undefined && item.provider !== '') {
        entries.push({ label: t('meta.provider'), value: item.provider })
      }
      if (archived === true) {
        entries.push({ label: t('meta.archivePath'), value: item.archivePath, mono: true })
        entries.push({ label: t('meta.restoreTo'), value: item.restoreTo === '' ? t('meta.none') : item.restoreTo, mono: true })
      } else {
        entries.push({ label: t('meta.path'), value: item.path === '' ? t('meta.none') : item.path, mono: true })
        if (item.root !== '' && item.root !== source.root) {
          entries.push({ label: t('meta.root'), value: item.root, mono: true })
        }
        entries.push({ label: t('meta.size'), value: formatBytes(item.size) })
        entries.push({
          label: t('meta.invocation'),
          value: `${t('meta.model')}: ${item.invocation.model ? t('meta.yes') : t('meta.no')} · ${t('meta.user')}: ${item.invocation.user ? t('meta.yes') : t('meta.no')}`,
        })
      }

      // Actions first, close last (rightmost): the habitual close corner must
      // never be the position of a consequential action.
      const footer = []
      if (item.kind !== 'virtual') {
        footer.push(h(Button, { key: 'fulltext', disabled: busy, onClick: () => onFullText(item) }, t('action.fulltext')))
      }
      if (archived === true) {
        footer.push(h(Button, { key: 'restore', variant: 'primary', disabled: busy, onClick: () => onRestore(item) }, t('action.restore')))
        footer.push(h(Button, { key: 'delete', variant: 'danger', disabled: busy, onClick: () => onDelete(item) }, t('action.delete')))
      } else if (item.archivable === true) {
        footer.push(h(Button, { key: 'archive', variant: 'primary', disabled: busy, onClick: () => onArchive(item) }, t('action.archive')))
      }
      footer.push(h(Button, { key: 'close', onClick: onClose, autofocus: true }, t('action.close')))

      return h(Modal, { title: `${t('dialog.detail.title')} · ${item.name}`, onClose, footer, wide: true, closeLabel: t('action.close'), dismissible: !busy },
        h('div', { className: 'skm-detail-head' },
          h('span', { className: 'skm-detail-name' }, item.name),
          h(SourceChip, { item, t }),
          item.archivable === false && archived !== true
            ? h('span', { className: 'skm-badge' }, t('badge.readonly'))
            : null,
          archived === true ? h('span', { className: 'skm-badge' }, t('tab.archived')) : null,
          usage.total > 0
            ? h('span', { className: 'skm-badge' }, usageBadgeText(t, usage))
            : null,
        ),
        h('label', { className: 'skm-cat-field' },
          h('span', { className: 'skm-label' }, t('meta.category')),
          h('select', {
            className: 'skm-select skm-cat-select',
            value: categoryIdFor(item, categories),
            disabled: busy,
            'aria-label': t('meta.category'),
            onChange: event => onAssign(item, event.target.value),
          },
          h('option', { value: '' }, t('cat.unclassified')),
          categories.map(category => h('option', { key: category.id, value: category.id }, category.name)),
          ),
        ),
        h(ErrorNote, { text: error }),
        item.description === '' || item.description === undefined
          ? null
          : h('div', { className: 'skm-field' },
            h('div', { className: 'skm-label' }, t('dialog.detail.description')),
            h('div', { className: 'skm-fulltext' }, item.description),
          ),
        item.whenToUse === '' || item.whenToUse === undefined
          ? null
          : h('div', { className: 'skm-field' },
            h('div', { className: 'skm-label' }, t('dialog.detail.whenToUse')),
            h('div', { className: 'skm-fulltext' }, item.whenToUse),
          ),
        h(UsageBlock, { usage, t }),
        h(SkillHistorySection, { name: item.name, archived, t }),
        h(MetaGrid, { entries }),
        archived === true && item.missing === true
          ? h(Banner, { tone: 'warn' }, t('archived.missing'))
          : null,
      )
    }

    /**
     * Category management: create, rename, delete. Deleting only unassigns
     * skills (they fall back to "Uncategorized"), so it is confirmed inline.
     */
    function CategoryManagerDialog({ categories, counts, t, busy, error, onClose, onCreate, onRename, onDelete }) {
      const [drafts, setDrafts] = useState(() => Object.fromEntries(categories.map(category => [category.id, category.name])))
      const [fresh, setFresh] = useState('')
      const [confirming, setConfirming] = useState(null)
      const signature = categories.map(category => `${category.id}\u001f${category.name}`).join('\u001e')
      useEffect(() => {
        setDrafts(Object.fromEntries(categories.map(category => [category.id, category.name])))
      }, [signature])
      useEffect(() => {
        if (confirming !== null && !categories.some(category => category.id === confirming)) setConfirming(null)
      }, [categories, confirming])
      const submitCreate = () => {
        const name = fresh.trim()
        if (name === '' || busy) return
        Promise.resolve(onCreate(name)).then((ok) => { if (ok) setFresh('') }, () => {})
      }
      const rows = categories.map((category) => {
        const count = counts[category.id] ?? 0
        const draft = drafts[category.id] ?? category.name
        const changed = draft.trim() !== '' && draft.trim() !== category.name
        const isConfirming = confirming === category.id
        const submitRename = () => {
          if (changed && !busy) Promise.resolve(onRename(category.id, draft.trim())).catch(() => {})
        }
        return h('div', { key: category.id, className: 'skm-cat-row', 'data-skm-category': category.id },
          h('div', { className: 'skm-cat-main' },
            h('input', {
              type: 'text',
              className: 'skm-input skm-cat-input',
              value: draft,
              maxLength: 24,
              disabled: busy || isConfirming,
              'aria-label': t('meta.category'),
              onChange: event => setDrafts(previous => ({ ...previous, [category.id]: event.target.value })),
              onKeyDown: (event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  submitRename()
                }
              },
            }),
            h('span', { className: 'skm-cat-count' }, t('categories.count', { n: count })),
          ),
          h('div', { className: 'skm-cat-actions' },
            changed ? h(Button, { key: 'save', disabled: busy, onClick: submitRename }, t('action.save')) : null,
            !isConfirming
              ? h(LinkButton, { key: 'remove', danger: true, disabled: busy, onClick: () => setConfirming(category.id) }, t('action.remove'))
              : [
                  h('span', { key: 'hint', className: 'skm-cat-hint' }, t('categories.deleteHint', { n: count })),
                  h(Button, {
                    key: 'confirm',
                    variant: 'danger',
                    disabled: busy,
                    onClick: () => {
                      setConfirming(null)
                      Promise.resolve(onDelete(category.id, category.name)).catch(() => {})
                    },
                  }, t('action.confirmRemove')),
                  h(Button, { key: 'cancel', disabled: busy, onClick: () => setConfirming(null) }, t('action.cancel')),
                ],
          ),
        )
      })
      return h(Modal, {
        title: t('categories.title'),
        onClose,
        footer: [h(Button, { key: 'close', onClick: onClose, disabled: busy, autofocus: true }, t('action.close'))],
        closeLabel: t('action.close'),
        dismissible: !busy,
      },
        h(ErrorNote, { text: error }),
        h('div', { className: 'skm-cat-new' },
          h('input', {
            type: 'text',
            className: 'skm-input',
            value: fresh,
            maxLength: 24,
            placeholder: t('categories.newPlaceholder'),
            'aria-label': t('categories.newPlaceholder'),
            disabled: busy,
            onChange: event => setFresh(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                submitCreate()
              }
            },
          }),
          h(Button, { variant: 'primary', disabled: busy || fresh.trim() === '', onClick: submitCreate }, t('categories.newButton')),
        ),
        categories.length === 0
          ? h('p', { className: 'skm-stats-empty' }, t('categories.empty'))
          : h('div', { className: 'skm-cat-list' }, rows),
      )
    }

    /* --------------------------------------------------------------------- */
    /* full-text preview and editor                                          */
    /* --------------------------------------------------------------------- */

    const MD_INLINE = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\))/g
    const MD_LIST = /^\s*(?:[-*+]|\d+\.)\s+/
    const MD_HEADING = /^(#{1,6})\s+(.*)$/
    const MD_FENCE = /^\s*```/
    const MD_TABLE_ROW = /^\s*\|.*\|\s*$/
    const MD_TABLE_SEP = /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/

    function mdInline(text, keyPrefix) {
      const nodes = []
      let last = 0
      let index = 0
      MD_INLINE.lastIndex = 0
      let match = MD_INLINE.exec(text)
      while (match !== null) {
        if (match.index > last) nodes.push(text.slice(last, match.index))
        const token = match[0]
        if (token.startsWith('`')) {
          nodes.push(h('code', { key: `${keyPrefix}-c${index}`, className: 'skm-md-code' }, token.slice(1, -1)))
        } else if (token.startsWith('**')) {
          nodes.push(h('strong', { key: `${keyPrefix}-b${index}` }, token.slice(2, -2)))
        } else {
          const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token)
          if (link !== null && /^(https?:\/\/|mailto:)/i.test(link[2])) {
            nodes.push(h('a', {
              key: `${keyPrefix}-a${index}`,
              className: 'skm-md-link',
              href: link[2],
              target: '_blank',
              rel: 'noreferrer noopener',
            }, link[1]))
          } else {
            nodes.push(token)
          }
        }
        index += 1
        last = match.index + token.length
        match = MD_INLINE.exec(text)
      }
      if (last < text.length) nodes.push(text.slice(last))
      return nodes
    }

    function mdSplitRow(row) {
      return row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
    }

    /**
     * Render a light Markdown preview: headings, paragraphs, lists, quotes,
     * fenced code, rules and GFM tables. Raw HTML stays literal on purpose.
     */
    function renderSkillMarkdown(text) {
      const lines = String(text ?? '').split('\n')
      const blocks = []
      let paragraph = []
      let list = null
      let key = 0
      const flushParagraph = () => {
        if (paragraph.length === 0) return
        const body = paragraph.join(' ')
        paragraph = []
        blocks.push(h('p', { key: `p${key++}`, className: 'skm-md-p' }, mdInline(body, `p${key}`)))
      }
      const flushList = () => {
        if (list === null) return
        const Tag = list.ordered ? 'ol' : 'ul'
        const items = list.items
        list = null
        blocks.push(h(Tag, { key: `l${key++}`, className: `skm-md-list${Tag === 'ol' ? ' skm-md-list-ol' : ''}` },
          items.map((item, itemIndex) => h('li', { key: `li${itemIndex}` }, mdInline(item, `li${key}-${itemIndex}`)))))
      }
      const flushAll = () => {
        flushParagraph()
        flushList()
      }
      let index = 0
      while (index < lines.length) {
        const line = lines[index]
        if (MD_FENCE.test(line)) {
          flushAll()
          index += 1
          const code = []
          while (index < lines.length && !MD_FENCE.test(lines[index])) {
            code.push(lines[index])
            index += 1
          }
          index += 1
          blocks.push(h('pre', { key: `code${key++}`, className: 'skm-md-pre' }, h('code', null, code.join('\n'))))
          continue
        }
        if (/^\s*$/.test(line)) {
          flushAll()
          index += 1
          continue
        }
        const heading = MD_HEADING.exec(line)
        if (heading !== null) {
          flushAll()
          const level = Math.min(4, heading[1].length)
          blocks.push(h(`h${level + 1}`, { key: `h${key++}`, className: `skm-md-h skm-md-h${level}` }, mdInline(heading[2], `h${key}`)))
          index += 1
          continue
        }
        if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
          flushAll()
          blocks.push(h('hr', { key: `hr${key++}`, className: 'skm-md-hr' }))
          index += 1
          continue
        }
        if (MD_TABLE_ROW.test(line)) {
          flushAll()
          const rawRows = []
          while (index < lines.length && MD_TABLE_ROW.test(lines[index])) {
            rawRows.push(lines[index])
            index += 1
          }
          const parsedRows = rawRows.map(mdSplitRow)
          const hasHeader = rawRows.length > 1 && MD_TABLE_SEP.test(rawRows[1].replace(/\s/g, ''))
          const header = hasHeader ? parsedRows[0] : null
          const rest = hasHeader ? parsedRows.slice(2) : parsedRows
          blocks.push(h('div', { key: `tbl${key++}`, className: 'skm-md-table-wrap' },
            h('table', { className: 'skm-md-table' },
              header === null ? null : h('thead', null, h('tr', null, header.map((cell, cellIndex) => h('th', { key: `th${cellIndex}` }, mdInline(cell, `th${cellIndex}`))))),
              rest.length === 0 ? null : h('tbody', null, rest.map((row, rowIndex) => h('tr', { key: `tr${rowIndex}` }, row.map((cell, cellIndex) => h('td', { key: `td${rowIndex}-${cellIndex}` }, mdInline(cell, `td${rowIndex}-${cellIndex}`)))))),
            ),
          ))
          continue
        }
        if (MD_LIST.test(line)) {
          flushParagraph()
          const ordered = /^\s*\d+\./.test(line)
          if (list === null || list.ordered !== ordered) {
            flushList()
            list = { ordered, items: [] }
          }
          list.items.push(line.replace(MD_LIST, ''))
          index += 1
          continue
        }
        if (/^\s*>\s?/.test(line)) {
          flushAll()
          blocks.push(h('blockquote', { key: `q${key++}`, className: 'skm-md-quote' }, mdInline(line.replace(/^\s*>\s?/, ''), `q${key}`)))
          index += 1
          continue
        }
        flushList()
        paragraph.push(line.trim())
        index += 1
      }
      flushAll()
      if (blocks.length === 0) return null
      return blocks
    }

    /**
     * Full-text dialog: preview the skill's Markdown and (for editable
     * filesystem skills) edit it. Saves are version-guarded by the content
     * hash from the last read, so a concurrent disk change surfaces as a
     * conflict instead of being overwritten silently.
     */
    /** Turn a commit failure into the text shown in the notice. */
    function commitErrorText(error, t) {
      if (error !== null && typeof error === 'object') {
        if (error.code === 'NOT_A_GIT_REPO') return t('error.commitNotRepo')
        if (error.code === 'GIT_IGNORED') return t('error.commitIgnored')
        if (error.code === 'GIT_UNAVAILABLE') return t('error.commitNoGit')
      }
      return error instanceof Error ? error.message : String(error)
    }

    /** Compose the result notice for archive / restore / delete actions. */
    function actionNotice(t, baseKey, params, result) {
      let text = t(baseKey, params)
      let tone = 'success'
      const readme = result?.readme
      if (readme?.updated === true) text += t('notice.readmeSuffix')
      else if (readme?.reason === 'error') {
        text += t('notice.readmeFailedSuffix', { error: readme.error ?? '' })
        tone = 'error'
      }
      const git = result?.git
      if (git?.committed === true) text += t('notice.gitSuffix', { hash: git.hash ?? '' })
      else if (git !== undefined && git !== null && ['failed', 'unavailable', 'ignored', 'unmerged', 'outside-repo'].includes(git.reason)) {
        text += t('notice.gitFailedSuffix', { error: git.error ?? git.reason })
        tone = 'error'
      }
      return { text, tone }
    }

    /**
     * Footer actions of the full-text dialog: Discard (when dirty) → Save →
     * Save & commit (primary) → Close. Only the running action shows its
     * progress label, and both actions are disabled while either is running.
     */
    function SkillContentActions({ t, mode, editable, dirty, busy, busyKind, tooLarge, phase, onDiscard, onSave, onSaveCommit, onEdit, onClose }) {
      const buttons = []
      if (mode === 'edit' && editable) {
        if (dirty) buttons.push(h(Button, { key: 'discard', disabled: busy, onClick: onDiscard }, t('action.discard')))
        buttons.push(h(Button, {
          key: 'save',
          disabled: busy || !dirty || tooLarge || phase !== 'ready',
          dataAction: 'save',
          onClick: onSave,
        }, busy === true && busyKind === 'save' ? t('action.saving') : t('action.save')))
        buttons.push(h(Button, {
          key: 'save-commit',
          variant: 'primary',
          disabled: busy || tooLarge || phase !== 'ready',
          dataAction: 'save-commit',
          onClick: onSaveCommit,
        }, busy === true && busyKind === 'commit' ? t('action.savingCommit') : t('action.saveCommit')))
      } else if (editable) {
        buttons.push(h(Button, { key: 'edit', disabled: busy || phase !== 'ready', onClick: onEdit }, t('action.edit')))
      }
      buttons.push(h(Button, { key: 'close', disabled: busy, onClick: onClose, autofocus: true }, t('action.close')))
      return h(React.Fragment, null, buttons)
    }

    function SkillContentDialog({ item, t, onClose, onSaved }) {
      const [phase, setPhase] = useState('loading')
      const [info, setInfo] = useState(null)
      const [content, setContent] = useState('')
      const [original, setOriginal] = useState('')
      const [hash, setHash] = useState('')
      const [mode, setMode] = useState('preview')
      const [error, setError] = useState(null)
      const [feedback, setFeedback] = useState(null)
      const [conflict, setConflict] = useState(false)
      const [busyKind, setBusyKind] = useState(null)
      const [confirmDiscard, setConfirmDiscard] = useState(false)
      const aliveRef = useRef(true)
      const busyRef = useRef(false)
      const busy = busyKind !== null

      useEffect(() => {
        aliveRef.current = true
        return () => { aliveRef.current = false }
      }, [])

      const applyLoaded = useCallback((data) => {
        setInfo(data)
        setError(null)
        setFeedback(null)
        setConflict(false)
        setConfirmDiscard(false)
        if (data.exists === false) {
          setContent('')
          setOriginal('')
          setHash('')
        } else {
          setContent(data.content ?? '')
          setOriginal(data.content ?? '')
          setHash(data.hash ?? '')
        }
        setMode('preview')
        setPhase('ready')
      }, [])

      const load = useCallback(async () => {
        setPhase('loading')
        setError(null)
        try {
          const data = await fetchContent(item.name)
          if (aliveRef.current) applyLoaded(data)
        } catch (err) {
          if (!aliveRef.current) return
          setPhase('error')
          setError(err instanceof Error ? err.message : String(err))
        }
      }, [applyLoaded, item.name])

      useEffect(() => {
        void load()
      }, [load])

      const editable = info?.editable === true && info?.exists === true
      const dirty = phase === 'ready' && content !== original
      const chars = [...content].length
      const lines = content === '' ? 0 : content.split('\n').length
      const maxBytes = typeof info?.maxBytes === 'number' ? info.maxBytes : 0
      let bytes = content.length * 3
      try {
        bytes = new TextEncoder().encode(content).length
      } catch {
        bytes = content.length * 3
      }
      const tooLarge = maxBytes > 0 && bytes > maxBytes
      const readOnlyTitle = info?.archived === true ? t('editor.readonlyArchived') : t('editor.readonlyHint')

      const requestClose = useCallback(() => {
        if (busyRef.current) return
        if (dirty) {
          setConfirmDiscard(true)
          return
        }
        onClose()
      }, [dirty, onClose])

      const discardEdits = useCallback(() => {
        if (conflict) {
          void load()
          return
        }
        setContent(original)
        setError(null)
        setFeedback(null)
        setMode('preview')
        setConfirmDiscard(false)
      }, [conflict, load, original])

      const applySavedResult = useCallback((result, previousHash) => {
        setOriginal(content)
        setHash(typeof result.hash === 'string' && result.hash !== '' ? result.hash : previousHash)
        setInfo(previous => (previous === null ? previous : {
          ...previous,
          exists: true,
          editable: true,
          size: result.size ?? previous.size,
          mtimeMs: result.mtimeMs ?? previous.mtimeMs,
        }))
        setConflict(false)
      }, [content])

      const save = useCallback(async (force) => {
        if (busyRef.current || tooLarge) return
        busyRef.current = true
        setBusyKind('save')
        setError(null)
        setFeedback(null)
        setConflict(false)
        try {
          const payload = { action: 'skill.save', name: item.name, content, baseHash: hash }
          if (force === true) payload.force = true
          const body = await postAction(payload)
          if (!aliveRef.current) return
          const result = body.result ?? {}
          applySavedResult(result, hash)
          setMode('preview')
          setConfirmDiscard(false)
          if (typeof onSaved === 'function') onSaved(result, body.inventory, item.name)
        } catch (err) {
          if (!aliveRef.current) return
          if (err?.code === 'CONFLICT') setConflict(true)
          else setError(err instanceof Error ? err.message : String(err))
        } finally {
          if (aliveRef.current) setBusyKind(null)
          busyRef.current = false
        }
      }, [applySavedResult, content, hash, item.name, onSaved, tooLarge])

      const saveCommit = useCallback(async () => {
        if (busyRef.current || tooLarge || phase !== 'ready' || !editable) return
        const dirtyNow = content !== original
        busyRef.current = true
        setBusyKind('commit')
        setError(null)
        setFeedback(null)
        setConflict(false)
        const name = item.name
        let saved = null
        try {
          if (dirtyNow) {
            try {
              const body = await postAction({ action: 'skill.save', name, content, baseHash: hash })
              if (!aliveRef.current) return
              saved = body.result ?? {}
              applySavedResult(saved, hash)
              if (typeof onSaved === 'function') onSaved(saved, body.inventory, name, null)
            } catch (err) {
              if (!aliveRef.current) return
              if (err?.code === 'CONFLICT') setConflict(true)
              else setError(err instanceof Error ? err.message : String(err))
              return
            }
          }
          try {
            const body = await postAction({ action: 'skill.commit', name })
            if (!aliveRef.current) return
            const result = body.result ?? {}
            const notice = result.committed === true
              ? { text: saved !== null ? t('notice.savedCommitted', { hash: result.hash ?? '' }) : t('notice.committed', { hash: result.hash ?? '' }), tone: 'success' }
              : { text: saved !== null ? t('notice.savedNothingToCommit') : t('notice.nothingToCommit'), tone: 'success' }
            setFeedback(notice)
            setMode('preview')
            setConfirmDiscard(false)
            if (typeof onSaved === 'function') onSaved(result, body.inventory, name, notice)
          } catch (err) {
            if (!aliveRef.current) return
            const detail = commitErrorText(err, t)
            const notice = {
              text: saved !== null ? t('error.commitAfterSave', { error: detail }) : t('error.commit', { error: detail }),
              tone: 'error',
            }
            setFeedback(notice)
            if (typeof onSaved === 'function') onSaved(null, undefined, name, notice)
          }
        } finally {
          if (aliveRef.current) setBusyKind(null)
          busyRef.current = false
        }
      }, [applySavedResult, content, editable, hash, item.name, onSaved, original, phase, t, tooLarge])

      const footer = h(SkillContentActions, {
        t,
        mode,
        editable,
        dirty,
        busy,
        busyKind,
        tooLarge,
        phase,
        onDiscard: discardEdits,
        onSave: () => { void save(false) },
        onSaveCommit: () => { void saveCommit() },
        onEdit: () => { setMode('edit'); setFeedback(null); setConfirmDiscard(false) },
        onClose: requestClose,
      })

      return h(Modal, {
        title: `${t('dialog.content.title')} · ${item.name}`,
        onClose: requestClose,
        footer,
        wide: true,
        closeLabel: t('action.close'),
        dismissible: !busy,
      },
        h('div', { className: 'skm-editor-meta' },
          h('div', { className: 'skm-seg', role: 'group', 'aria-label': t('dialog.content.title') },
            h('button', {
              type: 'button',
              className: `skm-seg-btn${mode === 'preview' ? ' skm-seg-on' : ''}`,
              disabled: busy,
              onClick: () => { setMode('preview'); setConfirmDiscard(false) },
            }, t('action.preview')),
            h('button', {
              type: 'button',
              className: `skm-seg-btn${mode === 'edit' ? ' skm-seg-on' : ''}`,
              disabled: busy || !editable,
              title: editable ? undefined : readOnlyTitle,
              onClick: () => { setMode('edit'); setFeedback(null); setConfirmDiscard(false) },
            }, t('action.edit')),
          ),
          dirty ? h('span', { className: 'skm-editor-dirty' }, '● ', t('editor.unsaved')) : null,
          editable || phase !== 'ready' || info?.exists === false ? null : h('span', { className: 'skm-badge' }, t('editor.readonly')),
          h('span', { className: 'skm-editor-spacer' }),
          h('span', { className: 'skm-editor-count' }, t('editor.chars', { n: chars })),
          h('span', { className: 'skm-editor-count' }, t('editor.lines', { n: lines })),
          h('span', { className: `skm-editor-count${tooLarge ? ' skm-editor-count-over' : ''}` }, tooLarge ? t('editor.tooLarge', { max: formatBytes(maxBytes) }) : formatBytes(bytes)),
        ),
        info !== null && typeof info.path === 'string' && info.path !== ''
          ? h('div', { className: 'skm-editor-path', title: info.path }, info.path)
          : null,
        h(ErrorNote, { text: phase === 'error' ? null : error }),
        feedback !== null ? h(Banner, { tone: feedback.tone === 'error' ? 'error' : 'success' }, feedback.text) : null,
        conflict ? h('div', { className: 'skm-conflict', role: 'alert' },
          h('div', { className: 'skm-conflict-text' },
            h('strong', null, t('conflict.title')),
            h('span', null, t('conflict.body')),
          ),
          h('div', { className: 'skm-conflict-actions' },
            h(Button, { disabled: busy, title: t('conflict.reloadHint'), onClick: () => { void load() } }, t('action.reload')),
            h(Button, { variant: 'primary', disabled: busy || tooLarge, onClick: () => { void save(true) } }, t('action.overwrite')),
          ),
        ) : null,
        confirmDiscard ? h(Banner, {
          tone: 'warn',
          action: h(React.Fragment, null,
            h(Button, { disabled: busy, onClick: () => setConfirmDiscard(false) }, t('editor.keepEditing')),
            h(Button, { variant: 'danger', disabled: busy, onClick: () => { setConfirmDiscard(false); onClose() } }, t('editor.discardAndClose')),
          ),
        }, t('editor.discardBody')) : null,
        phase === 'loading'
          ? h('div', { className: 'skm-editor-state' }, h(Spinner), t('editor.loading'))
          : phase === 'error'
            ? h('div', { className: 'skm-editor-state skm-editor-state-error' },
              h('span', null, error ?? ''),
              h(Button, { onClick: () => { void load() } }, t('action.retry')),
            )
            : info?.exists !== true
              ? h('div', { className: 'skm-editor-state' }, t('editor.noFile'))
              : mode === 'edit' && editable
                ? h('textarea', {
                  className: 'skm-editor-textarea',
                  value: content,
                  spellCheck: false,
                  'aria-label': `${item.name} · ${t('action.edit')}`,
                  onChange: (event) => { setContent(event.target.value); setError(null); setFeedback(null) },
                })
                : h('article', { className: 'skm-preview', 'data-skm-preview': 'true', 'aria-label': `${item.name} · ${t('action.preview')}` },
                  content.trim() === '' ? h('p', { className: 'skm-md-empty' }, t('editor.empty')) : renderSkillMarkdown(content)),
      )
    }

    /* --------------------------------------------------------------------- */
    /* page                                                                  */
    /* --------------------------------------------------------------------- */

    function SkillManagerPage(props) {
      const t = useTranslator(props)
      const state = useInventory()
      const data = state.data
      const loading = state.status === 'loading'
      const initialView = props.skmInitialView
      const [view, setView] = useState(initialView === 'archived' ? 'archived' : (initialView === 'stats' ? 'stats' : 'active'))
      const [query, setQuery] = useState('')
      const [category, setCategory] = useState('all')
      const [sort, setSort] = useState('name')
      const [collapsed, setCollapsed] = useState({})
      const [notice, setNotice] = useState(null)
      const [pending, setPending] = useState(null)
      const [actionError, setActionError] = useState(null)
      const [dialog, setDialog] = useState(null)
      const [dialogError, setDialogError] = useState(null)
      const [refreshing, setRefreshing] = useState(false)

      const load = store.load
      const stats = data?.stats
      const statsBuilding = stats?.status === 'building'
      const pollMs = statsBuilding ? BUILD_POLL_MS : POLL_MS

      useEffect(() => {
        void load(false).catch(() => {})
        const timer = setInterval(() => {
          if (document.visibilityState === 'visible') void load(true).catch(() => {})
        }, pollMs)
        const onVisible = () => {
          if (document.visibilityState === 'visible') void load(false).catch(() => {})
        }
        document.addEventListener('visibilitychange', onVisible)
        return () => {
          clearInterval(timer)
          document.removeEventListener('visibilitychange', onVisible)
        }
      }, [load, pollMs])

      useEffect(() => {
        if (notice === null) return undefined
        const timer = setTimeout(() => setNotice(null), notice.tone === 'error' ? 6000 : 3600)
        return () => clearTimeout(timer)
      }, [notice])

      const skills = data?.skills ?? []
      const archived = data?.archived ?? []
      const categories = data?.categories ?? []
      const ai = data?.ai ?? { available: false, provider: '', model: '' }
      const source = view === 'archived' ? archived : skills

      useEffect(() => {
        if (category === 'all' || category === '') return
        if (!categories.some(item => item.id === category)) setCategory('all')
      }, [categories, category])

      const activeCategoryCounts = useMemo(() => {
        const counts = {}
        for (const item of skills) {
          const id = categoryIdFor(item, categories)
          counts[id] = (counts[id] ?? 0) + 1
        }
        return counts
      }, [skills, categories])

      const categoryCounts = useMemo(() => {
        const counts = {}
        for (const item of source) {
          const id = categoryIdFor(item, categories)
          counts[id] = (counts[id] ?? 0) + 1
        }
        return counts
      }, [source, categories])

      const needle = query.trim().toLowerCase()

      const visible = useMemo(() => {
        const list = source.filter((item) => {
          if (category !== 'all' && categoryIdFor(item, categories) !== category) return false
          if (needle === '') return true
          const descriptor = sourceDescriptor(t, item)
          const haystack = [
            item.name,
            item.description,
            item.whenToUse,
            descriptor.label,
            descriptor.hint,
            descriptor.root,
            descriptor.packageName,
            categoryNameFor(item, categories, t),
            item.path,
            item.root,
          ].join('\n').toLowerCase()
          return haystack.includes(needle)
        }).slice()
        if (sort === 'mtime') list.sort((left, right) => (right.mtimeMs ?? 0) - (left.mtimeMs ?? 0) || left.name.localeCompare(right.name))
        else if (sort === 'usage') {
          list.sort((left, right) => usageOf(right).total - usageOf(left).total
            || usageOf(right).attempts - usageOf(left).attempts
            || usageOf(right).lastAt - usageOf(left).lastAt
            || left.name.localeCompare(right.name))
        } else list.sort((left, right) => left.name.localeCompare(right.name))
        return list
      }, [source, category, needle, sort, t, categories])

      const groups = useMemo(() => {
        const byCategory = new Map()
        for (const item of visible) {
          const key = categoryIdFor(item, categories)
          if (!byCategory.has(key)) byCategory.set(key, [])
          byCategory.get(key).push(item)
        }
        const result = []
        for (const item of categories) {
          if (byCategory.has(item.id)) result.push({ id: item.id, name: item.name, items: byCategory.get(item.id) })
        }
        if (byCategory.has('')) result.push({ id: '', name: t('cat.unclassified'), items: byCategory.get('') })
        return result
      }, [visible, categories, t])

      useEffect(() => {
        if (dialog === null) return
        if (dialog.kind === 'categories' || dialog.kind === 'auto') return
        const item = dialog.item
        if (item === undefined) {
          setDialog(null)
          setDialogError(null)
          return
        }
        const activeExists = skills.some(skill => skill.name === item.name)
        const archivedExists = archived.some(record => (
          (item.archivePath !== undefined && item.archivePath !== ''
            && record.archivePath === item.archivePath)
          || record.name === item.name
        ))
        if (dialog.kind === 'detail' || dialog.kind === 'content') {
          if (!activeExists && !archivedExists) {
            setDialog(null)
            setDialogError(null)
          }
          return
        }
        if (dialog.kind === 'archive') {
          if (!activeExists) {
            setDialog(null)
            setDialogError(null)
          }
          return
        }
        if (!archivedExists) {
          setDialog(null)
          setDialogError(null)
        }
      }, [dialog, skills, archived])

      const openDialog = useCallback((next) => {
        setDialogError(null)
        setActionError(null)
        setDialog(next)
      }, [])

      const closeDialog = useCallback(() => {
        setDialog(null)
        setDialogError(null)
      }, [])

      const runAction = useCallback(async (pendingKey, payload, successKey, params) => {
        setPending(pendingKey)
        setDialogError(null)
        setActionError(null)
        try {
          const body = await postAction(payload)
          if (body?.inventory !== undefined && body.inventory !== null) store.applyInventory(body.inventory)
          else void load(true).catch(() => {})
          if (successKey !== undefined) {
            const built = typeof successKey === 'function'
              ? successKey(body?.result ?? {}, body)
              : { text: t(successKey, params), tone: 'success' }
            setNotice({ text: built.text, tone: built.tone === 'error' ? 'error' : 'success', at: Date.now() })
          }
          setDialog(null)
          return true
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          if (dialog !== null) setDialogError(message)
          else setActionError(message)
          return false
        } finally {
          setPending(null)
        }
      }, [dialog, load, t])

      const requestArchive = useCallback((item) => {
        openDialog({ kind: 'archive', item })
      }, [openDialog])

      const requestDelete = useCallback((item) => {
        openDialog({ kind: 'delete', item })
      }, [openDialog])

      const confirmArchive = useCallback(() => {
        if (dialog === null || dialog.kind !== 'archive') return
        const item = dialog.item
        void runAction(
          `archive:${item.name}`,
          { action: 'skill.archive', name: item.name },
          result => actionNotice(t, 'notice.archived', { name: item.name }, result),
        )
      }, [dialog, runAction, t])

      const confirmDelete = useCallback((typed) => {
        if (dialog === null || dialog.kind !== 'delete') return
        const item = dialog.item
        void runAction(
          `delete:${item.name}`,
          { action: 'skill.delete', archivePath: item.archivePath, confirmName: typed },
          result => actionNotice(t, 'notice.deleted', { name: item.name }, result),
        )
      }, [dialog, runAction, t])

      const restore = useCallback((item) => {
        void runAction(
          `restore:${item.name}`,
          { action: 'skill.restore', archivePath: item.archivePath },
          result => actionNotice(t, 'notice.restored', { name: item.name }, result),
        )
      }, [runAction, t])

      const closeContent = useCallback(() => {
        setDialogError(null)
        setDialog(previous => (previous !== null && previous.kind === 'content' && previous.item !== undefined
          ? { kind: 'detail', item: previous.item }
          : null))
      }, [])

      const handleContentSaved = useCallback((result, inventory, name, notice) => {
        if (inventory === null) {
          void load(true).catch(() => {})
        } else if (inventory !== undefined) {
          store.applyInventory(inventory)
          const fresh = inventory.skills.find(skill => skill.name === name)
            ?? inventory.archived.find(record => record.name === name)
          if (fresh !== undefined) {
            setDialog(previous => (previous !== null && previous.kind === 'content' ? { kind: 'content', item: fresh } : previous))
          }
        }
        if (notice !== null) {
          setNotice({
            text: notice?.text ?? t('notice.saved', { name }),
            tone: notice?.tone === 'error' ? 'error' : 'success',
            at: Date.now(),
          })
        }
      }, [load, t])

      const refreshStats = useCallback(async () => {
        setRefreshing(true)
        try {
          const body = await postAction({ action: 'stats.refresh' })
          if (body?.inventory !== undefined && body.inventory !== null) store.applyInventory(body.inventory)
          else await load(true, true)
        } catch (error) {
          setActionError(error instanceof Error ? error.message : String(error))
        } finally {
          setRefreshing(false)
        }
      }, [load])

      const runCategoryAction = useCallback(async (pendingKey, payload, successKey, params) => {
        setPending(pendingKey)
        setDialogError(null)
        setActionError(null)
        try {
          const body = await postAction(payload)
          if (body?.inventory !== undefined && body.inventory !== null) store.applyInventory(body.inventory)
          else void load(true).catch(() => {})
          if (successKey !== undefined) setNotice({ text: t(successKey, params), at: Date.now() })
          return true
        } catch (error) {
          setDialogError(error instanceof Error ? error.message : String(error))
          return false
        } finally {
          setPending(null)
        }
      }, [load, t])

      const createCategory = useCallback((name) => runCategoryAction(`cat-create:${name}`, { action: 'category.create', name }, 'notice.category.created', { name: name.trim() }), [runCategoryAction])
      const renameCategory = useCallback((id, name) => runCategoryAction(`cat-rename:${id}`, { action: 'category.rename', id, name }, 'notice.category.renamed', { name: name.trim() }), [runCategoryAction])
      const deleteCategory = useCallback((id, name) => runCategoryAction(`cat-delete:${id}`, { action: 'category.delete', id }, 'notice.category.deleted', { name }), [runCategoryAction])

      const assignSkill = useCallback(async (item, categoryId) => {
        setPending(`assign:${item.name}`)
        setDialogError(null)
        setActionError(null)
        try {
          const body = await postAction({ action: 'category.assign', name: item.name, categoryId })
          if (body?.inventory !== undefined && body.inventory !== null) {
            store.applyInventory(body.inventory)
            const fresh = body.inventory.skills.find(skill => skill.name === item.name)
              ?? body.inventory.archived.find(record => record.name === item.name)
            if (fresh !== undefined) {
              setDialog(previous => (previous !== null && previous.kind === 'detail' ? { kind: 'detail', item: fresh } : previous))
            }
            const target = categoryId === ''
              ? t('cat.unclassified')
              : ((body.inventory.categories ?? []).find(category => category.id === categoryId)?.name ?? t('cat.unclassified'))
            setNotice({ text: t('notice.assigned', { name: item.name, category: target }), at: Date.now() })
          } else {
            void load(true).catch(() => {})
          }
        } catch (error) {
          setDialogError(error instanceof Error ? error.message : String(error))
        } finally {
          setPending(null)
        }
      }, [load, t])

      const runAutoClassify = useCallback(async () => {
        setPending('auto')
        setDialogError(null)
        setActionError(null)
        try {
          const body = await postAction({ action: 'category.auto' })
          if (body?.inventory !== undefined && body.inventory !== null) store.applyInventory(body.inventory)
          else void load(true).catch(() => {})
          setDialog(null)
          setCategory('all')
          const result = body?.result ?? {}
          setNotice({ text: t('notice.autoDone', { groups: result.groups ?? 0, assigned: result.assigned ?? 0 }), at: Date.now() })
        } catch (error) {
          setDialogError(error instanceof Error ? error.message : String(error))
        } finally {
          setPending(null)
        }
      }, [load, t])

      const toggleGroup = useCallback((key) => {
        setCollapsed(previous => ({ ...previous, [key]: previous[key] !== true }))
      }, [])

      const onListKeyDown = useCallback((event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return
        const target = event.target
        if (target === null || typeof target.matches !== 'function' || !target.matches('[data-skm-row]')) return
        const rows = [...event.currentTarget.querySelectorAll('[data-skm-row]')]
        const index = rows.indexOf(target)
        if (index < 0) return
        const nextIndex = event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? rows.length - 1
            : index + (event.key === 'ArrowDown' ? 1 : -1)
        const next = rows[Math.max(0, Math.min(rows.length - 1, nextIndex))]
        if (next !== undefined) {
          event.preventDefault()
          next.focus()
        }
      }, [])

      const busy = pending !== null

      /* ---- header ------------------------------------------------------- */

      const header = h('header', { className: 'skm-header' },
        h('div', { className: 'skm-heading' },
          h('h1', { className: 'skm-title' }, t('page.title')),
        ),
        h('div', { className: 'skm-header-actions' },
          h(Button, {
            onClick: () => openDialog({ kind: 'categories' }),
            disabled: busy,
            title: t('action.categories'),
          }, t('action.categories')),
          h(Button, {
            onClick: () => openDialog({ kind: 'auto' }),
            disabled: busy || ai.available !== true,
            title: ai.available === true ? `${t('action.autoClassify')} · ${ai.model}` : t('dialog.auto.noModel'),
          }, pending === 'auto' ? t('action.classifying') : t('action.autoClassify')),
          h(Button, {
            onClick: () => { void load(true, true).catch(() => {}) },
            disabled: loading,
            title: t('refresh'),
          }, loading ? t('refreshing') : t('refresh')),
        ),
      )

      /* ---- toolbar ------------------------------------------------------ */

      const toolbar = h('div', { className: 'skm-toolbar' },
        h('div', { className: 'skm-tabs', role: 'tablist' },
          h('button', {
            type: 'button',
            role: 'tab',
            'aria-selected': view === 'active' ? 'true' : 'false',
            className: `skm-tab${view === 'active' ? ' skm-tab-active' : ''}`,
            onClick: () => setView('active'),
            'data-skm-tab': 'active',
          },
          t('tab.active'),
          h('span', { className: 'skm-tab-count' }, String(skills.length)),
          ),
          h('button', {
            type: 'button',
            role: 'tab',
            'aria-selected': view === 'archived' ? 'true' : 'false',
            className: `skm-tab${view === 'archived' ? ' skm-tab-active' : ''}`,
            onClick: () => setView('archived'),
            'data-skm-tab': 'archived',
          },
          t('tab.archived'),
          h('span', { className: 'skm-tab-count' }, String(archived.length)),
          ),
          h('button', {
            type: 'button',
            role: 'tab',
            'aria-selected': view === 'stats' ? 'true' : 'false',
            className: `skm-tab${view === 'stats' ? ' skm-tab-active' : ''}`,
            onClick: () => setView('stats'),
            'data-skm-tab': 'stats',
          },
          t('tab.stats'),
          ),
        ),
        view === 'stats'
          ? null
          : h(React.Fragment, null,
            h('div', { className: 'skm-search' },
              h('span', { className: 'skm-search-icon', 'aria-hidden': 'true' }, '⌕'),
              h('input', {
                type: 'search',
                value: query,
                placeholder: t('search.placeholder'),
                'aria-label': t('search.placeholder'),
                onChange: event => setQuery(event.target.value),
              }),
              query === '' ? null : h('button', {
                type: 'button',
                className: 'skm-search-clear',
                onClick: () => setQuery(''),
                'aria-label': t('action.cancel'),
                title: t('action.cancel'),
              }, '×'),
            ),
            h('label', { className: 'skm-sort' },
              h('span', null, t('sort.label')),
              h('select', {
                className: 'skm-select',
                value: sort,
                onChange: event => setSort(event.target.value),
              },
              h('option', { value: 'name' }, t('sort.name')),
              h('option', { value: 'mtime' }, t('sort.mtime')),
              h('option', { value: 'usage' }, t('sort.usage')),
              ),
            ),
          ),
      )

      /* ---- category filters -------------------------------------------- */

      const filterChips = [h('button', {
        key: 'all',
        type: 'button',
        className: `skm-filter${category === 'all' ? ' skm-filter-active' : ''}`,
        onClick: () => setCategory('all'),
      }, t('filter.all'), h('span', { className: 'skm-filter-count' }, String(source.length)))]

      for (const entry of categories) {
        const key = entry.id
        const count = categoryCounts[key] ?? 0
        if (count === 0) continue
        filterChips.push(h('button', {
          key,
          type: 'button',
          className: `skm-filter${category === key ? ' skm-filter-active' : ''}`,
          onClick: () => setCategory(previous => previous === key ? 'all' : key),
          'data-skm-filter': key,
        }, entry.name, h('span', { className: 'skm-filter-count' }, String(count))))
      }
      const unclassifiedCount = categoryCounts[''] ?? 0
      if (unclassifiedCount > 0) {
        filterChips.push(h('button', {
          key: '__unclassified__',
          type: 'button',
          className: `skm-filter${category === '' ? ' skm-filter-active' : ''}`,
          onClick: () => setCategory(previous => previous === '' ? 'all' : ''),
          'data-skm-filter': '',
        }, t('cat.unclassified'), h('span', { className: 'skm-filter-count' }, String(unclassifiedCount))))
      }

      const filters = view === 'stats'
        ? null
        : h('div', { className: 'skm-filters' },
          h('span', { className: 'skm-filters-label' }, t('filter.label')),
          filterChips,
        )

      /* ---- banners ------------------------------------------------------ */

      const banners = []
      if (data?.stateError) {
        banners.push(h(Banner, { key: 'state', tone: 'warn' }, t('banner.stateError', { error: data.stateError })))
      }
      if (data?.catalog?.complete === false) {
        banners.push(h(Banner, { key: 'incomplete', tone: 'warn' }, t('banner.incomplete')))
      }
      if ((data?.catalog?.warnings ?? []).length > 0) {
        banners.push(h(Banner, {
          key: 'warnings',
          tone: 'muted',
          title: data.catalog.warnings.join('\n'),
        }, t('banner.warnings', { n: data.catalog.warnings.length })))
      }
      if (state.error !== null && data === null) {
        banners.push(h(Banner, {
          key: 'load-error',
          tone: 'error',
          action: h(Button, { onClick: () => { void load(true, true).catch(() => {}) }, disabled: loading }, t('error.retry')),
        }, t('banner.error', { error: state.error.message })))
      } else if (state.error !== null) {
        banners.push(h(Banner, {
          key: 'refresh-error',
          tone: 'warn',
          action: h(Button, { onClick: () => { void load(true, true).catch(() => {}) }, disabled: loading }, t('error.retry')),
        }, t('banner.refreshError', { error: state.error.message })))
      }
      if (actionError !== null) {
        banners.push(h(Banner, { key: 'action-error', tone: 'error' }, t('banner.actionError', { error: actionError })))
      }
      if (notice !== null) {
        banners.push(h(Banner, { key: 'notice', tone: notice.tone === 'error' ? 'error' : 'success' }, notice.text))
      }

      /* ---- body --------------------------------------------------------- */

      const emptyTitle = view === 'archived'
        ? (archived.length === 0 ? t('empty.archived.title') : t('empty.filtered.title'))
        : (skills.length === 0 ? t('empty.none.title') : t('empty.filtered.title'))
      const emptyBody = view === 'archived'
        ? (archived.length === 0 ? t('empty.archived.body') : t('empty.filtered.body'))
        : (skills.length === 0 ? t('empty.none.body') : t('empty.filtered.body'))

      let body
      if (data === null) {
        body = state.status === 'error'
          ? h('div', { className: 'skm-empty skm-load-error' },
            h('h2', null, t('error.title')),
            h('p', null, state.error?.message ?? t('error.unknown')),
            h(Button, { onClick: () => { void load(true, true).catch(() => {}) }, disabled: loading }, t('error.retry')),
          )
          : h('div', { className: 'skm-loading' }, h(Spinner), h('span', null, t('loading.text')))
      } else if (view === 'stats') {
        body = h(StatsPanel, { stats, t, onRefresh: () => { void refreshStats() }, refreshing })
      } else if (visible.length === 0) {
        body = h(EmptyState, { title: emptyTitle, body: emptyBody })
      } else if (view === 'archived') {
        body = h('div', { className: 'skm-list', onKeyDown: onListKeyDown }, visible.map(item => h(SkillRow, {
          key: item.archivePath,
          skill: item,
          t,
          busy,
          archived: true,
          onView: item2 => openDialog({ kind: 'detail', item: item2 }),
          onRestore: restore,
          onDelete: requestDelete,
        })))
      } else {
        body = h('div', { className: 'skm-list', onKeyDown: onListKeyDown }, groups.map(group => h(CategoryGroup, {
          key: group.id === '' ? '__unclassified__' : group.id,
          groupKey: group.id === '' ? '__unclassified__' : group.id,
          name: group.name,
          items: group.items,
          collapsed: collapsed[group.id === '' ? '__unclassified__' : group.id] === true,
          onToggle: () => toggleGroup(group.id === '' ? '__unclassified__' : group.id),
          t,
          busy,
          onView: item => openDialog({ kind: 'detail', item }),
          onArchive: requestArchive,
        })))
      }

      /* ---- footer ------------------------------------------------------- */

      const scopeText = data === null
        ? ''
        : data.catalog.scope === 'agents'
          ? t('footer.scope.agents', { n: (data.catalog.scopes ?? []).length })
          : t('footer.scope.global')

      const footer = h('footer', { className: 'skm-footer' },
        h('span', { className: 'skm-footer-item', title: data?.stateFile ?? '' },
          data === null ? '' : t('footer.state', { path: data.stateFile })),
        h('span', { className: 'skm-footer-item' }, scopeText),
        h('span', { className: 'skm-footer-item' },
          data === null ? '' : t('footer.generated', { time: formatDate(data.generatedAt) })),
      )

      /* ---- dialogs ------------------------------------------------------ */

      let dialogNode = null
      if (dialog !== null && dialog.kind === 'categories') {
        dialogNode = h(CategoryManagerDialog, {
          key: 'categories',
          categories,
          counts: activeCategoryCounts,
          t,
          busy,
          error: dialogError,
          onClose: closeDialog,
          onCreate: createCategory,
          onRename: renameCategory,
          onDelete: deleteCategory,
        })
      } else if (dialog !== null && dialog.kind === 'auto') {
        const modelName = ai.provider !== '' && ai.model !== '' ? `${ai.provider}/${ai.model}` : '—'
        dialogNode = h(ConfirmDialog, {
          key: 'auto',
          title: t('dialog.auto.title'),
          body: ai.available === true
            ? t('dialog.auto.body', { model: modelName, n: skills.length, m: categories.length })
            : t('dialog.auto.noModel'),
          detail: null,
          confirmLabel: t('dialog.auto.confirm'),
          confirmDisabled: ai.available !== true,
          danger: false,
          busy,
          busyLabel: t('dialog.auto.busy'),
          error: dialogError,
          t,
          onClose: closeDialog,
          onConfirm: () => { void runAutoClassify() },
        })
      } else if (dialog !== null && dialog.kind === 'content' && dialog.item !== undefined) {
        dialogNode = h(SkillContentDialog, {
          key: `content:${dialog.item.name}`,
          item: dialog.item,
          t,
          onClose: closeContent,
          onSaved: handleContentSaved,
        })
      } else if (dialog !== null && dialog.item !== undefined) {
        if (dialog.kind === 'detail') {
          dialogNode = h(SkillDetailDialog, {
            key: `detail:${dialog.item.name}:${dialog.item.archivePath ?? ''}`,
            item: dialog.item,
            archived: dialog.item.archivePath !== undefined && dialog.item.archivePath !== ''
              && archived.some(record => record.archivePath === dialog.item.archivePath),
            t,
            busy,
            categories,
            error: dialogError,
            onClose: closeDialog,
            onArchive: requestArchive,
            onRestore: restore,
            onDelete: requestDelete,
            onAssign: assignSkill,
            onFullText: item => openDialog({ kind: 'content', item }),
          })
        } else if (dialog.kind === 'archive') {
          const archiveRoot = dialog.item.archiveRoot !== undefined && dialog.item.archiveRoot !== ''
            ? dialog.item.archiveRoot
            : `${dialog.item.root}${dialog.item.root !== '' ? '_archived' : ''}`
          dialogNode = h(ConfirmDialog, {
            key: `archive:${dialog.item.name}`,
            title: t('dialog.archive.title'),
            body: t('dialog.archive.body'),
            detail: h('div', { className: 'skm-confirm-quote' }, dialog.item.name,
              h('span', { className: 'skm-confirm-path' }, `${t('dialog.archive.pathLabel')}: ${archiveRoot}`),
            ),
            confirmLabel: t('action.archive'),
            danger: false,
            busy,
            error: dialogError,
            t,
            onClose: closeDialog,
            onConfirm: confirmArchive,
          })
        } else if (dialog.kind === 'delete') {
          dialogNode = h(ConfirmDeleteDialog, {
            key: `delete:${dialog.item.archivePath}`,
            item: dialog.item,
            t,
            busy,
            error: dialogError,
            onClose: closeDialog,
            onConfirm: confirmDelete,
          })
        }
      }

      return h('div', { className: 'skm-page', 'data-dsh-plugin': 'skill-manager' },
        h('div', { className: 'skm-shell' },
          header,
          toolbar,
          filters,
          banners,
          body,
          footer,
        ),
        dialogNode,
      )
    }

    /**
     * Delete confirmation that only enables its button once the user types the
     * exact skill name.
     */
    function ConfirmDeleteDialog({ item, t, busy, error, onClose, onConfirm }) {
      const [typed, setTyped] = useState('')
      const acknowledged = typed.trim() === item.name
      const footer = [
        h(Button, { key: 'cancel', onClick: onClose, disabled: busy, autofocus: true }, t('action.cancel')),
        h(Button, {
          key: 'confirm',
          variant: 'danger',
          disabled: busy || !acknowledged,
          onClick: () => onConfirm(typed.trim()),
        }, busy ? t('dialog.busy') : t('action.delete')),
      ]
      return h(Modal, {
        title: t('dialog.delete.title'),
        onClose,
        danger: true,
        footer,
        closeLabel: t('action.close'),
        dismissible: !busy,
      },
        h(ErrorNote, { text: error }),
        h('div', { className: 'skm-confirm-target' },
          h('div', { className: 'skm-confirm-quote' }, item.name),
          h('div', { className: 'skm-confirm-path' }, `${t('dialog.delete.pathLabel')}: ${item.archivePath}`),
        ),
        h('p', { className: 'skm-confirm-body' }, t('dialog.delete.body')),
        Array.isArray(item.linkedFrom) && item.linkedFrom.length > 0
          ? h('p', { className: 'skm-confirm-body' }, t('dialog.delete.links', { n: item.linkedFrom.length }))
          : null,
        h('label', { className: 'skm-ack' },
          h('span', { className: 'skm-ack-hint' }, t('dialog.delete.ackHint', { name: item.name })),
          h('input', {
            type: 'text',
            className: 'skm-input',
            value: typed,
            placeholder: t('dialog.delete.ackPlaceholder'),
            autoComplete: 'off',
            spellCheck: false,
            onChange: event => setTyped(event.target.value),
          }),
        ),
      )
    }

    /* --------------------------------------------------------------------- */
    /* sidebar icon: DSH's own "skill" outline glyph                         */
    /* --------------------------------------------------------------------- */

    function SkillManagerIcon({ size }) {
      const edge = Number.isFinite(size) ? size : 16
      return h('svg', {
        viewBox: '0 0 17 17',
        width: edge,
        height: edge,
        fill: 'none',
        strokeWidth: 1.2,
        'aria-hidden': 'true',
        'data-dsh-panel-entry': PANEL_ID,
      },
      h('path', { d: 'M4.57788 5.77124H10.7029', stroke: 'currentColor' }),
      h('path', { d: 'M4.57788 8.89819H7.91879', stroke: 'currentColor' }),
      h('path', {
        d: 'M12.1404 1.19446C12.9442 1.19446 13.6404 1.81999 13.6404 2.64465V8.89856H12.6404V2.64465C12.6404 2.42015 12.4411 2.19446 12.1404 2.19446H3.14038C2.83968 2.19446 2.64038 2.42015 2.64038 2.64465V13.0929C2.64082 13.3172 2.84001 13.5421 3.14038 13.5421H8.88159V14.5421H3.14038C2.33675 14.5421 1.6408 13.9172 1.64038 13.0929V2.64465C1.64038 1.81999 2.33651 1.19446 3.14038 1.19446H12.1404Z',
        fill: 'currentColor',
      }),
      h('path', {
        d: 'M12.0051 15.1056C12.0051 13.6395 10.8166 12.451 9.35059 12.451C10.8166 12.451 12.0051 11.2626 12.0051 9.79651C12.0051 11.2626 13.1936 12.451 14.6597 12.451C13.1936 12.451 12.0051 13.6395 12.0051 15.1056Z',
        stroke: 'currentColor',
      }),
      )
    }

    /* --------------------------------------------------------------------- */
    /* stylesheet                                                            */
    /* --------------------------------------------------------------------- */

    const CSS = `
.skm-page{--skm-primary:var(--dsw-alias-button-primary-fill,#4a6cf7);--skm-primary-text:var(--dsw-alias-label-primary-foreground,#fff);height:100%;overflow-y:auto;overflow-x:hidden;box-sizing:border-box;padding:24px clamp(18px,3.2vw,40px) 48px;color:var(--dsw-alias-label-primary,#1f2328);font-size:14px;line-height:1.6}
html[data-platform='darwin'] .skm-page{padding-top:calc(24px + var(--dsh-frame-top-clearance,0px))}
.skm-page *,.skm-page *::before,.skm-page *::after{box-sizing:border-box}
.skm-shell{max-width:960px;margin:0 auto;display:flex;flex-direction:column;gap:14px}
.skm-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap}
.skm-heading{min-width:0;display:flex;flex-direction:column;gap:3px}
.skm-title{margin:0;font-size:20px;line-height:1.3;font-weight:600;letter-spacing:-.01em}
.skm-header-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding-top:2px}
.skm-btn{appearance:none;border:1px solid var(--dsw-alias-border-l2,#d0d7de);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);height:32px;padding:0 12px;border-radius:8px;font:inherit;font-size:13px;font-weight:500;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;transition:background-color .14s,border-color .14s,color .14s,opacity .14s;white-space:nowrap}
.skm-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,#0000000d)}
.skm-btn:focus-visible{outline:2px solid color-mix(in srgb,var(--skm-primary) 64%,transparent);outline-offset:1px}
.skm-btn:disabled{opacity:.45;cursor:default}
.skm-btn-primary{background:var(--skm-primary);border-color:transparent;color:var(--skm-primary-text)}
.skm-btn-primary:hover:not(:disabled){background:color-mix(in srgb,var(--skm-primary) 88%,#000);border-color:transparent}
.skm-btn-danger{background:var(--dsw-alias-state-error-primary,#d64545);border-color:transparent;color:var(--dsw-alias-label-on-color,var(--dsw-alias-label-primary-foreground,#fff))}
.skm-btn-danger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64545) 88%,#000);border-color:transparent}
.skm-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.skm-tabs{background:color-mix(in srgb,var(--dsw-alias-label-primary,#1f2328) 6%,transparent);border-radius:9px;padding:3px;gap:2px;display:inline-flex;flex:none}
.skm-tab{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:13.5px;font-weight:500;cursor:pointer;border-radius:7px;padding:4px 11px;display:inline-flex;align-items:center;gap:6px;transition:background-color .14s,color .14s}
.skm-tab:hover{color:var(--dsw-alias-label-primary,#1f2328)}
.skm-tab-active{background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-weight:600;box-shadow:var(--dsw-shadow-lv1,0 1px 3px #00000014)}
.skm-tab:focus-visible{outline:2px solid color-mix(in srgb,var(--skm-primary) 55%,transparent);outline-offset:1px}
.skm-tab-count{font-size:11.5px;font-weight:500;color:var(--dsw-alias-label-tertiary,#8c959f);background:color-mix(in srgb,var(--dsw-alias-label-primary,#1f2328) 6%,transparent);border-radius:999px;padding:0 6px;line-height:17px}
.skm-tab-active .skm-tab-count{color:var(--dsw-alias-label-secondary,#57606a)}
.skm-search{display:flex;align-items:center;gap:7px;flex:1 1 240px;max-width:400px;height:36px;margin-left:auto;padding:0 9px;border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:9px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-tertiary,#8c959f);transition:border-color .14s,box-shadow .14s}
.skm-search:focus-within{border-color:var(--skm-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--skm-primary) 14%,transparent)}
.skm-search-icon{font-size:16px;line-height:1;flex:none;transform:translateY(-1px)}
.skm-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:13.5px}
.skm-search input::placeholder{color:var(--dsw-alias-label-tertiary,#8c959f)}
.skm-search input::-webkit-search-cancel-button,.skm-search input::-webkit-search-decoration{-webkit-appearance:none;appearance:none;display:none}
.skm-search-clear{border:0;background:transparent;color:var(--dsw-alias-label-tertiary,#8c959f);cursor:pointer;font-size:15px;line-height:1;padding:2px 3px;border-radius:4px}
.skm-search-clear:hover{color:var(--dsw-alias-label-primary,#1f2328);background:var(--dsw-alias-interactive-bg-hover,#0000000d)}
.skm-sort{display:inline-flex;align-items:center;gap:6px;flex:none;color:var(--dsw-alias-label-tertiary,#8c959f);font-size:12px;white-space:nowrap}
.skm-select{height:32px;border:1px solid var(--dsw-alias-border-l2,#d0d7de);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:12.5px;border-radius:8px;padding:0 8px;outline:none}
.skm-select:focus{border-color:var(--skm-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--skm-primary) 13%,transparent)}
.skm-filters{display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin-top:-2px}
.skm-filters-label{font-size:11.5px;color:var(--dsw-alias-label-tertiary,#8c959f);margin-right:4px}
.skm-filter{appearance:none;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:12.5px;cursor:pointer;border-radius:7px;padding:3px 8px;display:inline-flex;align-items:center;gap:6px;transition:background-color .13s,color .13s}
.skm-filter:hover{background:var(--dsw-alias-interactive-bg-hover,#0000000a);color:var(--dsw-alias-label-primary,#1f2328)}
.skm-filter-active{background:color-mix(in srgb,var(--skm-primary) 10%,transparent);color:var(--skm-primary);font-weight:600}
.skm-filter:focus-visible{outline:2px solid color-mix(in srgb,var(--skm-primary) 55%,transparent);outline-offset:1px}
.skm-filter-count{font-size:11px;color:var(--dsw-alias-label-tertiary,#8c959f);font-weight:500}
.skm-filter-active .skm-filter-count{color:var(--skm-primary)}
.skm-banner{display:flex;align-items:flex-start;gap:9px;padding:9px 12px;border-radius:9px;border:1px solid var(--dsw-alias-border-l1,#e1e5ea);background:var(--dsw-alias-bg-layer-2,#f2f4f7);color:var(--dsw-alias-label-secondary,#57606a);font-size:13px}
.skm-banner-icon{width:17px;height:17px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;flex:none;font-size:11px;font-weight:700;border:1px solid currentColor;margin-top:1px}
.skm-banner-text{min-width:0;flex:1;overflow-wrap:anywhere}
.skm-banner-action{flex:none;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.skm-banner-warn{color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#b45309));border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 28%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 8%,transparent)}
.skm-banner-muted{color:var(--dsw-alias-label-secondary,#57606a);border-color:var(--dsw-alias-border-l1,#e1e5ea);background:var(--dsw-alias-bg-layer-2,#f2f4f7)}
.skm-banner-error{color:var(--dsw-alias-label-error,var(--dsw-alias-state-error-primary,#d64545));border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64545) 30%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64545) 8%,transparent)}
.skm-banner-success{color:var(--dsw-alias-state-success-secondary,var(--dsw-alias-state-success-primary,#2f9e6e));border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#2f9e6e) 28%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#2f9e6e) 8%,transparent)}
.skm-list{border:1px solid var(--dsw-alias-border-l1,#e1e5ea);border-radius:12px;background:var(--dsw-alias-bg-layer-1,#fff);overflow:hidden;box-shadow:var(--dsw-shadow-lv1,0 1px 3px #00000014);display:flex;flex-direction:column}
.skm-list > *{flex:0 0 auto}
.skm-group{border-bottom:1px solid var(--dsw-alias-border-l1,#e1e5ea)}
.skm-group:last-child{border-bottom:0}
.skm-group-head{appearance:none;border:0;width:100%;font:inherit;color:inherit;text-align:left;background:var(--dsw-alias-bg-layer-2,#f2f4f7);display:flex;align-items:center;gap:9px;padding:11px 14px;cursor:pointer;transition:background-color .14s}
.skm-group-head:hover{background:color-mix(in srgb,var(--dsw-alias-label-primary,#1f2328) 7%,transparent)}
.skm-group-head:focus-visible{outline:2px solid color-mix(in srgb,var(--skm-primary) 55%,transparent);outline-offset:-2px}
.skm-caret{width:0;height:0;border-left:5px solid var(--dsw-alias-label-tertiary,#8c959f);border-top:4px solid transparent;border-bottom:4px solid transparent;flex:none;transition:transform .15s;transform:rotate(0)}
.skm-caret-open{transform:rotate(90deg)}
.skm-group-title{display:flex;flex-direction:column;gap:0;min-width:0;flex:1}
.skm-group-name{font-size:13px;font-weight:600;color:var(--dsw-alias-label-secondary,#57606a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;letter-spacing:.02em}
.skm-group-count{font-size:11.5px;color:var(--dsw-alias-label-tertiary,#8c959f);flex:none;background:color-mix(in srgb,var(--dsw-alias-label-primary,#1f2328) 6%,transparent);border-radius:999px;padding:1px 8px}
.skm-group-body{border-top:1px solid var(--dsw-alias-border-l1,#e1e5ea);background:var(--dsw-alias-bg-layer-1,#fff)}
.skm-row{display:flex;align-items:flex-start;gap:12px;padding:11px 14px;border-bottom:1px solid var(--dsw-alias-border-l1,#e1e5ea);background:transparent;transition:background-color .13s}
.skm-row:last-child{border-bottom:0}
.skm-row:hover{background:var(--dsw-alias-interactive-bg-hover,#0000000a)}
.skm-row-archived{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 3%,transparent)}
.skm-row-main{appearance:none;border:0;background:transparent;color:inherit;font:inherit;text-align:left;padding:0;flex:1;min-width:0;display:flex;flex-direction:column;gap:3px;cursor:pointer;border-radius:6px}
.skm-row-main:focus-visible{outline:2px solid color-mix(in srgb,var(--skm-primary) 55%,transparent);outline-offset:3px}
.skm-row-main:hover .skm-name{text-decoration:underline;text-underline-offset:2px;text-decoration-color:color-mix(in srgb,var(--dsw-alias-label-primary,#1f2328) 30%,transparent)}
.skm-row-title{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.skm-name{font-size:16px;line-height:1.45;font-weight:650;color:var(--dsw-alias-label-primary,#1f2328);overflow-wrap:anywhere;letter-spacing:-.005em}
.skm-row-desc{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:12.5px;line-height:1.55;color:var(--dsw-alias-label-secondary,#57606a);overflow-wrap:anywhere}
.skm-row-actions{display:flex;align-items:center;gap:4px;flex:none;padding-top:2px}
.skm-readonly{font-size:11.5px;color:var(--dsw-alias-label-tertiary,#8c959f);border:1px dashed var(--dsw-alias-border-l2,#d0d7de);border-radius:999px;padding:1px 8px;white-space:nowrap}
.skm-source{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;color:var(--dsw-alias-label-secondary,#57606a);white-space:nowrap}
.skm-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--dsw-alias-label-tertiary,#8c959f)}
.skm-source-user-dsh .skm-dot{background:var(--dsw-alias-link,#4a6cf7)}
.skm-source-user-agents .skm-dot{background:var(--dsw-alias-state-business-primary,#4a5fa8)}
.skm-source-custom .skm-dot{background:var(--dsw-alias-state-warn-label,#b45309)}
.skm-source-project-dsh .skm-dot,.skm-source-project-agents .skm-dot{background:var(--dsw-alias-state-success-secondary,#2f9e6e)}
.skm-source-bundled .skm-dot,.skm-source-runtime .skm-dot{background:var(--dsw-alias-label-tertiary,#8c959f)}
.skm-badge{font-size:11.5px;color:var(--dsw-alias-label-secondary,#57606a);background:color-mix(in srgb,var(--dsw-alias-label-primary,#1f2328) 6%,transparent);border-radius:999px;padding:1px 7px;white-space:nowrap}
.skm-badge-warn{color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#b45309));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 10%,transparent)}
.skm-link-btn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-link,var(--dsw-alias-label-primary-bluish,#4a6cf7));font:inherit;font-size:12.5px;cursor:pointer;padding:4px 8px;min-height:27px;border-radius:6px;transition:background-color .13s,color .13s;white-space:nowrap}
.skm-link-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,#0000000d)}
.skm-link-btn:disabled{opacity:.45;cursor:default}
.skm-link-btn:focus-visible{outline:2px solid color-mix(in srgb,var(--skm-primary) 55%,transparent);outline-offset:1px}
.skm-copy-done{color:var(--dsw-alias-state-success-primary,#2f9e6e)}
.skm-copy-failed{color:var(--dsw-alias-label-error,var(--dsw-alias-state-error-primary,#d64545))}
.skm-link-danger{color:var(--dsw-alias-label-error,var(--dsw-alias-state-error-primary,#d64545))}
.skm-link-danger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64545) 9%,transparent)}
.skm-archive-action{color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#d97706))}
.skm-archive-action:hover:not(:disabled){color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#d97706));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d97706) 10%,transparent)}
.skm-empty{border:1px dashed var(--dsw-alias-border-l2,#d0d7de);border-radius:14px;padding:44px 24px;text-align:center;color:var(--dsw-alias-label-secondary,#57606a);background:var(--dsw-alias-bg-layer-1,#fff)}
.skm-empty-mark{font-size:28px;line-height:1;color:var(--dsw-alias-label-tertiary,#8c959f);margin-bottom:10px}
.skm-empty h2{margin:0 0 5px;font-size:15px;font-weight:600;color:var(--dsw-alias-label-primary,#1f2328)}
.skm-empty p{margin:0 auto;max-width:520px;font-size:12.5px;line-height:1.65}
.skm-load-error .skm-btn{margin-top:12px}
.skm-loading{display:flex;align-items:center;justify-content:center;gap:9px;padding:48px 20px;color:var(--dsw-alias-label-secondary,#57606a);font-size:13px;border:1px dashed var(--dsw-alias-border-l2,#d0d7de);border-radius:14px}
.skm-spinner{width:14px;height:14px;border-radius:50%;border:2px solid color-mix(in srgb,var(--skm-primary) 24%,transparent);border-top-color:var(--skm-primary);animation:skm-spin .8s linear infinite;display:inline-block;flex:none}
@keyframes skm-spin{to{transform:rotate(360deg)}}
.skm-footer{display:flex;flex-wrap:wrap;gap:4px 18px;padding-top:2px;color:var(--dsw-alias-label-tertiary,#8c959f);font-size:11.5px}
.skm-footer-item{flex:1 1 220px;min-width:0;overflow-wrap:anywhere}
/* statistics */
.skm-stats-panel{display:flex;flex-direction:column;gap:16px;border:1px solid var(--dsw-alias-border-l1,#e1e5ea);border-radius:12px;background:var(--dsw-alias-bg-layer-1,#fff);padding:16px;box-shadow:var(--dsw-shadow-lv1,0 1px 3px #00000014)}
.skm-stats-head{display:flex;flex-direction:column;gap:8px}
.skm-stats-title-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.skm-stats-title{margin:0;font-size:15px;font-weight:650;letter-spacing:-.01em}
.skm-stats-building{font-size:12px;color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#b45309))}
.skm-stats-refresh{margin-left:auto}
.skm-progress{position:relative;height:22px;border-radius:999px;background:var(--dsw-alias-bg-layer-2,#f2f4f7);overflow:hidden;display:flex;align-items:center}
.skm-progress-fill{position:absolute;inset:0 auto 0 0;background:color-mix(in srgb,var(--skm-primary) 22%,transparent);transition:width .3s}
.skm-progress-text{position:relative;font-size:11.5px;color:var(--dsw-alias-label-secondary,#57606a);padding:0 10px}
.skm-stat-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1px;background:var(--dsw-alias-border-l1,#e1e5ea);border:1px solid var(--dsw-alias-border-l1,#e1e5ea);border-radius:10px;overflow:hidden}
.skm-stat-cell{background:var(--dsw-alias-bg-layer-1,#fff);padding:10px 12px;display:flex;flex-direction:column;gap:1px;min-width:0}
.skm-stat-value{font-size:19px;font-weight:650;letter-spacing:-.01em;color:var(--dsw-alias-label-primary,#1f2328);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.skm-stat-label{font-size:12.5px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.skm-stat-muted .skm-stat-value{font-size:16px;font-weight:600;color:var(--dsw-alias-label-secondary,#57606a)}
.skm-stat-warn .skm-stat-value{color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#b45309))}
.skm-stats-section{display:flex;flex-direction:column;gap:8px}
.skm-stats-columns{display:grid;grid-template-columns:minmax(0,4fr) minmax(0,6fr);gap:18px 44px;align-items:start}
.skm-section-title{margin:0;font-size:13px;font-weight:650;color:var(--dsw-alias-label-secondary,#57606a);letter-spacing:.02em;display:flex;align-items:center;gap:7px}
.skm-section-title::before{content:"";width:3px;height:11px;border-radius:2px;background:color-mix(in srgb,var(--skm-primary) 70%,transparent);flex:none}
.skm-stats-empty{margin:0;font-size:12.5px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.skm-rank-list,.skm-recent-list,.skm-ws-list{display:flex;flex-direction:column}
.skm-rank-row{display:flex;align-items:center;gap:10px;padding:7px 2px;border-bottom:1px solid var(--dsw-alias-border-l1,#e1e5ea)}
.skm-rank-row:last-child{border-bottom:0}
.skm-rank-index{width:16px;flex:none;text-align:right;font-size:12px;color:var(--dsw-alias-label-tertiary,#8c959f);font-variant-numeric:tabular-nums}
.skm-rank-main{flex:1;min-width:0;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.skm-rank-name{font-size:14px;font-weight:600;line-height:1.35;overflow-wrap:anywhere}
.skm-rank-count{flex:none;font-size:17px;font-weight:650;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary,#1f2328);margin-right:40px}
.skm-recent-row{display:flex;align-items:center;gap:8px;padding:6px 2px;border-bottom:1px solid var(--dsw-alias-border-l1,#e1e5ea);min-width:0}
.skm-recent-row:last-child{border-bottom:0}
.skm-source-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--dsw-alias-label-tertiary,#8c959f)}
.skm-source-dot-model{background:var(--dsw-alias-link,#4a6cf7)}
.skm-source-dot-user{background:var(--dsw-alias-state-success-secondary,#2f9e6e)}
.skm-recent-name{font-size:13.5px;font-weight:600;white-space:nowrap;color:var(--dsw-alias-label-primary,#1f2328)}
.skm-recent-caller{flex:none;font-size:12.5px;color:var(--dsw-alias-label-tertiary,#8c959f);white-space:nowrap}
.skm-recent-session{flex:1;min-width:0;font-size:13px;color:var(--dsw-alias-label-secondary,#57606a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.skm-recent-time{flex:none;font-size:12.5px;color:var(--dsw-alias-label-secondary,#57606a);font-variant-numeric:tabular-nums}
.skm-ws-row{display:flex;align-items:center;gap:10px;padding:5px 2px;border-bottom:1px solid var(--dsw-alias-border-l1,#e1e5ea)}
.skm-ws-row:last-child{border-bottom:0}
.skm-ws-name{flex:1;min-width:0;font-size:13.5px;color:var(--dsw-alias-label-secondary,#57606a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;direction:rtl;text-align:left}
.skm-ws-count{flex:none;font-size:13.5px;color:var(--dsw-alias-label-secondary,#57606a);font-variant-numeric:tabular-nums}
.skm-fail-list{display:flex;flex-direction:column}
.skm-fail-row{display:flex;align-items:center;gap:10px;padding:6px 2px;border-bottom:1px solid var(--dsw-alias-border-l1,#e1e5ea);min-width:0}
.skm-fail-row:last-child{border-bottom:0}
.skm-fail-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--dsw-alias-state-error-primary,#d64545)}
.skm-fail-skill{flex:none;font-size:13.5px;font-weight:600;white-space:nowrap;color:var(--dsw-alias-label-primary,#1f2328)}
.skm-fail-session{flex:1;min-width:0;font-size:13px;color:var(--dsw-alias-label-secondary,#57606a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.skm-fail-time{flex:none;font-size:12.5px;color:var(--dsw-alias-label-secondary,#57606a);font-variant-numeric:tabular-nums}
/* usage block in dialogs */
.skm-usage-block{display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--dsw-alias-border-l1,#e1e5ea);padding-top:12px}
.skm-usage-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:1px;background:var(--dsw-alias-border-l1,#e1e5ea);border:1px solid var(--dsw-alias-border-l1,#e1e5ea);border-radius:9px;overflow:hidden}
.skm-usage-times{display:flex;gap:16px;flex-wrap:wrap;font-size:12.5px;color:var(--dsw-alias-label-secondary,#57606a)}
.skm-usage-label{font-size:12.5px;color:var(--dsw-alias-label-secondary,#57606a)}
.skm-usage-section{display:flex;flex-direction:column;gap:4px}
/* creation / modification history */
.skm-history{display:flex;flex-direction:column;gap:10px;border-top:1px solid var(--dsw-alias-border-l1,#e1e5ea);padding-top:14px}
.skm-history-grid{display:grid;grid-template-columns:100px minmax(0,1fr);gap:10px 16px;margin:0;font-size:14px;line-height:1.65;align-items:start}
.skm-history-grid dt{font-size:13.5px;color:var(--dsw-alias-label-secondary,#57606a);line-height:1.65}
.skm-history-grid dd{margin:0;min-width:0;color:var(--dsw-alias-label-primary,#1f2328);overflow-wrap:anywhere}
.skm-history-note{font-size:13.5px;color:var(--dsw-alias-label-secondary,#57606a);line-height:1.65;margin:0;overflow-wrap:anywhere}
.skm-history-error{color:var(--dsw-alias-label-error,var(--dsw-alias-state-error-primary,#d64545))}
.skm-git-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.skm-git-repo{font-family:var(--dsh-font-family-code,ui-monospace,SFMono-Regular,Consolas,monospace);font-size:13.5px;color:var(--dsw-alias-label-secondary,#57606a);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.skm-git-state{font-size:13.5px;font-weight:600}
.skm-git-state-dirty{color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#b45309))}
.skm-git-state-clean{color:var(--dsw-alias-state-success-secondary,var(--dsw-alias-state-success-primary,#2f9e6e))}
.skm-git-repo-state{font-size:13px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.skm-commit-list,.skm-file-list{display:flex;flex-direction:column;gap:2px}
.skm-commit-row{display:flex;align-items:baseline;gap:10px;padding:4px 0;border-bottom:1px solid var(--dsw-alias-border-l1,#e1e5ea);min-width:0}
.skm-commit-row:last-child{border-bottom:0}
.skm-commit-time{flex:none;font-size:13px;color:var(--dsw-alias-label-secondary,#57606a);font-variant-numeric:tabular-nums}
.skm-commit-subject{flex:1;min-width:0;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.skm-commit-hash{flex:none;font-family:var(--dsh-font-family-code,ui-monospace,SFMono-Regular,Consolas,monospace);font-size:12.5px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.skm-file-row{display:flex;align-items:center;gap:10px;padding:3px 0;min-width:0}
.skm-file-path{flex:1;min-width:0;font-family:var(--dsh-font-family-code,ui-monospace,SFMono-Regular,Consolas,monospace);font-size:13px;color:var(--dsw-alias-label-secondary,#57606a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.skm-file-size{flex:none;font-size:12.5px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.skm-file-time{flex:none;font-size:12.5px;color:var(--dsw-alias-label-tertiary,#8c959f);font-variant-numeric:tabular-nums}
/* dialogs */
.skm-overlay{position:fixed;inset:0;z-index:1000;background:var(--dsw-alias-bg-mask-1,rgba(15,18,25,.5));backdrop-filter:var(--dsw-mask-blur,blur(4px));display:flex;align-items:center;justify-content:center;padding:18px;overscroll-behavior:contain;animation:skm-fade .14s ease-out}
.skm-modal{width:min(640px,100%);max-height:calc(100vh - 36px);max-height:calc(100dvh - 36px);display:flex;flex-direction:column;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:14px;box-shadow:var(--dsw-shadow-lv3,0 16px 48px #00000038);overflow:hidden;animation:skm-rise .16s ease-out}
.skm-modal-wide{width:min(780px,100%)}
.skm-modal-danger{border-top:3px solid var(--dsw-alias-state-error-primary,#d64545)}
.skm-modal-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:15px 18px 0}
.skm-modal-title{margin:0;font-size:15.5px;font-weight:600;line-height:1.4;overflow-wrap:anywhere}
.skm-icon-btn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-tertiary,#8c959f);width:28px;height:28px;border-radius:7px;cursor:pointer;font-size:20px;line-height:1;display:inline-flex;align-items:center;justify-content:center;flex:none}
.skm-icon-btn:hover{background:var(--dsw-alias-interactive-bg-hover,#0000000d);color:var(--dsw-alias-label-primary,#1f2328)}
.skm-icon-btn:focus-visible{outline:2px solid color-mix(in srgb,var(--skm-primary) 55%,transparent);outline-offset:1px}
.skm-modal-body{padding:13px 18px 6px;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:12px;min-height:0}
.skm-modal-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:12px 18px 16px;flex-wrap:wrap;border-top:1px solid var(--dsw-alias-border-l1,#e1e5ea)}
.skm-detail-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.skm-detail-name{font-size:17px;font-weight:650;overflow-wrap:anywhere}
.skm-field{display:flex;flex-direction:column;gap:5px;min-width:0}
.skm-label{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,#57606a)}
.skm-fulltext{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px;line-height:1.7;background:var(--dsw-alias-bg-layer-2,#f2f4f7);border:1px solid var(--dsw-alias-border-l1,#e1e5ea);border-radius:9px;padding:10px 12px;max-height:260px;overflow:auto}
.skm-meta-grid{display:grid;grid-template-columns:112px minmax(0,1fr);gap:6px 12px;margin:0;font-size:12.5px;align-items:start}
.skm-meta-grid dt{color:var(--dsw-alias-label-tertiary,#8c959f)}
.skm-meta-grid dd{margin:0;min-width:0;overflow-wrap:anywhere}
.skm-path-value{font-family:var(--dsh-font-family-code,ui-monospace,SFMono-Regular,Consolas,monospace);font-size:11.5px}
.skm-confirm-body{margin:0;color:var(--dsw-alias-label-secondary,#57606a);font-size:13px;line-height:1.65}
.skm-confirm-target{border:1px solid var(--dsw-alias-border-l1,#e1e5ea);background:var(--dsw-alias-bg-layer-2,#f2f4f7);border-radius:8px;padding:9px 11px;display:flex;flex-direction:column;gap:5px;min-width:0}
.skm-confirm-quote{color:var(--dsw-alias-label-primary,#1f2328);font-size:13px;font-weight:600;line-height:1.55;overflow-wrap:anywhere;display:flex;flex-direction:column;gap:4px}
.skm-confirm-path{color:var(--dsw-alias-label-tertiary,#8c959f);font-family:var(--dsh-font-family-code,ui-monospace,SFMono-Regular,Consolas,monospace);font-size:10.5px;font-weight:400;overflow-wrap:anywhere}
.skm-ack{display:flex;flex-direction:column;gap:7px;border:1px dashed color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64545) 38%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64545) 5%,transparent);border-radius:8px;padding:9px 11px;font-size:12px;color:var(--dsw-alias-label-secondary,#57606a)}
.skm-ack-hint{font-weight:500}
.skm-input{border:1px solid var(--dsw-alias-border-l2,#d0d7de);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:13px;border-radius:8px;height:33px;padding:0 9px;outline:none;transition:border-color .14s,box-shadow .14s}
.skm-input:focus{border-color:var(--skm-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--skm-primary) 13%,transparent)}
.skm-form-error{border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64545) 30%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64545) 8%,transparent);color:var(--dsw-alias-label-error,var(--dsw-alias-state-error-primary,#d64545));border-radius:8px;padding:7px 10px;font-size:12.5px;overflow-wrap:anywhere}
/* dialog typography: readable at a glance, not a wall of grey */
.skm-modal{font-size:14px}
.skm-modal-title{font-size:17px}
.skm-detail-name{font-size:19px}
.skm-modal .skm-section-title{font-size:13.5px;color:var(--dsw-alias-label-primary,#1f2328)}
.skm-modal .skm-label{font-size:13px;color:var(--dsw-alias-label-secondary,#57606a)}
.skm-modal .skm-fulltext{font-size:14px;line-height:1.7}
.skm-modal .skm-badge{font-size:12px}
.skm-modal .skm-stat-value{font-size:22px}
.skm-modal .skm-stat-label{font-size:12.5px;color:var(--dsw-alias-label-secondary,#57606a)}
.skm-modal .skm-usage-times,.skm-modal .skm-usage-label{font-size:14px;color:var(--dsw-alias-label-secondary,#57606a)}
.skm-modal .skm-ws-name,.skm-modal .skm-ws-count{font-size:13.5px;color:var(--dsw-alias-label-secondary,#57606a)}
.skm-modal .skm-recent-row{padding:7px 2px}
.skm-modal .skm-recent-caller{font-size:12.5px;color:var(--dsw-alias-label-tertiary,#8c959f);font-weight:400}
.skm-modal .skm-recent-session{font-size:13.5px;color:var(--dsw-alias-label-primary,#1f2328)}
.skm-modal .skm-recent-time{font-size:13px;color:var(--dsw-alias-label-secondary,#57606a)}
.skm-modal .skm-meta-grid{font-size:13.5px;gap:8px 14px}
.skm-modal .skm-meta-grid dt{font-size:13.5px;color:var(--dsw-alias-label-secondary,#57606a)}
.skm-modal .skm-path-value{font-size:12.5px}
.skm-modal .skm-stats-empty{font-size:13px;color:var(--dsw-alias-label-secondary,#57606a)}
.skm-modal .skm-field{gap:6px}
/* editable categories */
.skm-cat-field{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.skm-modal .skm-cat-field .skm-label{flex:none;font-size:13.5px;color:var(--dsw-alias-label-secondary,#57606a)}
.skm-cat-select{min-width:200px;max-width:100%}
.skm-modal .skm-select{height:36px;font-size:14px;padding:0 10px;border-radius:8px;max-width:100%}
.skm-modal .skm-input{height:36px;font-size:14px}
.skm-cat-new{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.skm-cat-new .skm-input{flex:1 1 200px;min-width:0}
.skm-cat-list{display:flex;flex-direction:column}
.skm-cat-row{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--dsw-alias-border-l1,#e1e5ea);flex-wrap:wrap}
.skm-cat-row:last-child{border-bottom:0}
.skm-cat-main{flex:1 1 220px;display:flex;align-items:center;gap:10px;min-width:0}
.skm-cat-input{flex:1;min-width:0}
.skm-cat-count{flex:none;font-size:13px;color:var(--dsw-alias-label-tertiary,#8c959f);white-space:nowrap}
.skm-cat-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;flex:none}
.skm-cat-hint{font-size:13px;color:var(--dsw-alias-label-secondary,#57606a)}
/* full-text preview and editor */
.skm-editor-meta{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:13px;color:var(--dsw-alias-label-secondary,#57606a)}
.skm-seg{display:inline-flex;align-items:center;padding:2px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-label-primary,#1f2328) 6%,transparent);gap:2px}
.skm-seg-btn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:13px;font-weight:500;padding:4px 12px;border-radius:6px;cursor:pointer}
.skm-seg-btn:hover:not(:disabled){color:var(--dsw-alias-label-primary,#1f2328)}
.skm-seg-btn:disabled{opacity:.45;cursor:not-allowed}
.skm-seg-btn:focus-visible{outline:2px solid color-mix(in srgb,var(--skm-primary) 55%,transparent);outline-offset:0}
.skm-seg-on{background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-weight:600;box-shadow:var(--dsw-shadow-lv1,0 1px 2px #00000012)}
.skm-editor-dirty{color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#b45309));font-weight:600;white-space:nowrap}
.skm-editor-spacer{flex:1}
.skm-editor-count{font-variant-numeric:tabular-nums;white-space:nowrap;font-size:12.5px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.skm-editor-count-over{color:var(--dsw-alias-label-error,var(--dsw-alias-state-error-primary,#d64545))}
.skm-editor-path{font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:12px;color:var(--dsw-alias-label-tertiary,#8c959f);overflow-wrap:anywhere;margin-top:-4px}
.skm-editor-state{display:flex;align-items:center;justify-content:center;gap:10px;min-height:200px;font-size:13.5px;color:var(--dsw-alias-label-secondary,#57606a);border:1px dashed var(--dsw-alias-border-l2,#d0d7de);border-radius:10px;padding:18px;text-align:center;flex-wrap:wrap}
.skm-editor-state-error{color:var(--dsw-alias-label-error,var(--dsw-alias-state-error-primary,#d64545))}
.skm-editor-textarea{width:100%;box-sizing:border-box;min-height:340px;height:54vh;max-height:70vh;resize:vertical;border:1px solid var(--dsw-alias-border-l2,#d0d7de);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);border-radius:10px;padding:12px 14px;font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono","Microsoft YaHei",monospace;font-size:13px;line-height:1.7;outline:none;tab-size:2}
.skm-editor-textarea:focus{border-color:var(--skm-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--skm-primary) 13%,transparent)}
.skm-preview{border:1px solid var(--dsw-alias-border-l1,#e1e5ea);background:var(--dsw-alias-bg-layer-2,#f6f8fa);border-radius:10px;padding:14px 18px;max-height:56vh;overflow:auto;min-height:160px;font-size:13.5px;line-height:1.72;color:var(--dsw-alias-label-primary,#1f2328);overflow-wrap:anywhere}
.skm-md-h{margin:18px 0 8px;font-weight:650;line-height:1.4;letter-spacing:-.005em}
.skm-md-h:first-child{margin-top:0}
.skm-md-h1{font-size:19px;padding-bottom:6px;border-bottom:1px solid var(--dsw-alias-border-l1,#e1e5ea)}
.skm-md-h2{font-size:16.5px}
.skm-md-h3{font-size:15px}
.skm-md-h4{font-size:14px;color:var(--dsw-alias-label-secondary,#57606a)}
.skm-md-p{margin:0 0 10px}
.skm-md-list{margin:0 0 11px;padding-left:22px}
.skm-md-list li{margin:2px 0}
.skm-md-list-ol{list-style:decimal}
.skm-md-code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12.5px;padding:1px 5px;border-radius:4px;background:color-mix(in srgb,var(--dsw-alias-label-primary,#1f2328) 7%,transparent)}
.skm-md-pre{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12.5px;line-height:1.65;margin:0 0 12px;padding:11px 13px;border-radius:8px;background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1,#e1e5ea);overflow-x:auto}
.skm-md-pre code{font-family:inherit;white-space:pre}
.skm-md-quote{margin:0 0 11px;padding:2px 0 2px 12px;border-left:2px solid var(--dsw-alias-border-l2,#d0d7de);color:var(--dsw-alias-label-secondary,#57606a)}
.skm-md-table-wrap{margin:0 0 13px;overflow-x:auto;border:1px solid var(--dsw-alias-border-l1,#e1e5ea);border-radius:8px;background:var(--dsw-alias-bg-layer-1,#fff)}
.skm-md-table{width:100%;border-collapse:collapse;font-size:12.5px;line-height:1.55}
.skm-md-table th,.skm-md-table td{text-align:left;padding:7px 10px;border-bottom:1px solid var(--dsw-alias-border-l1,#e1e5ea);vertical-align:top}
.skm-md-table tbody tr:last-child td{border-bottom:0}
.skm-md-table th{font-weight:600;color:var(--dsw-alias-label-secondary,#57606a);background:var(--dsw-alias-bg-layer-2,#f2f4f7);white-space:nowrap}
.skm-md-hr{border:0;border-top:1px solid var(--dsw-alias-border-l1,#e1e5ea);margin:16px 0}
.skm-md-link{color:var(--dsw-alias-link,var(--skm-primary));text-decoration:none}
.skm-md-link:hover{text-decoration:underline}
.skm-md-empty{margin:0;color:var(--dsw-alias-label-tertiary,#8c959f)}
.skm-conflict{display:flex;align-items:flex-start;gap:14px;flex-wrap:wrap;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64545) 30%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64545) 7%,transparent);border-radius:10px;padding:10px 12px}
.skm-conflict-text{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 240px}
.skm-conflict-text strong{font-size:13.5px;font-weight:600;color:var(--dsw-alias-label-error,var(--dsw-alias-state-error-primary,#d64545))}
.skm-conflict-text span{font-size:13px;line-height:1.6;color:var(--dsw-alias-label-secondary,#57606a)}
.skm-conflict-actions{display:flex;align-items:center;gap:8px;flex:none;flex-wrap:wrap}
@keyframes skm-fade{from{opacity:0}to{opacity:1}}
@keyframes skm-rise{from{opacity:0;transform:translateY(6px) scale(.99)}to{opacity:1;transform:none}}
@media (max-width:760px){
  .skm-page{padding-left:16px;padding-right:16px}
  .skm-search{max-width:none;flex-basis:100%;margin-left:0}
  .skm-row{flex-direction:column;gap:6px}
  .skm-row-actions{justify-content:flex-start;padding-left:0;flex-wrap:wrap}
  .skm-header-actions{width:100%}
  .skm-header-actions .skm-btn{flex:1}
  .skm-meta-grid{grid-template-columns:96px minmax(0,1fr)}
  .skm-stat-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media (prefers-reduced-motion:reduce){
  .skm-spinner{animation-duration:2s}
  .skm-overlay,.skm-modal{animation:none}
  .skm-caret,.skm-btn,.skm-row,.skm-group-head{transition:none}
}
@media (pointer:coarse){
  .skm-search input,.skm-input,.skm-select{font-size:16px}
  .skm-link-btn{font-size:13px;min-height:32px}
}
`

    /* --------------------------------------------------------------------- */
    /* plugin entry                                                          */
    /* --------------------------------------------------------------------- */

    /**
     * Register the sidebar seat, the main panel, dictionaries and stylesheet.
     * @param ctx - browser plugin context.
     */
    function apply(ctx) {
      const t = createTranslator(ctx)

      ctx.effect(() => {
        try {
          return ctx.locale.register(NS, {
            zh: ZH,
            en: EN,
            ja: EN,
            es: EN,
            fr: EN,
            de: EN,
            pt: EN,
            ru: EN,
          })
        } catch {
          return () => {}
        }
      }, 'skill-manager: dictionaries')

      ctx.effect(() => {
        if (typeof document === 'undefined') return () => {}
        const tag = document.createElement('style')
        tag.dataset.plugin = ID
        tag.textContent = CSS
        document.head.appendChild(tag)
        return () => {
          tag.remove()
        }
      }, 'skill-manager: styles')

      const injectedFace = { skmTranslate: t }

      ctx.effect(() => {
        const disposers = []
        disposers.push(ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 13,
          label: () => t('panel.skills'),
          locale: NS,
        }, SkillManagerIcon)))
        disposers.push(ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => injectedFace,
          children: {},
        }, SkillManagerPage)))
        return () => {
          for (const dispose of disposers.splice(0)) {
            try {
              dispose()
            } catch {
              // The owning shell seat may already be gone.
            }
          }
        }
      }, 'skill-manager: panel seats')

      // The "/" menu's skill source lists all user-invocable skills; regroup
      // those candidates with this plugin's categories (section headings).
      ctx.effect(() => {
        let service
        try {
          service = ctx.inputTriggers ?? ctx.get?.('inputTriggers')
        } catch {
          service = undefined
        }
        if (service === null || service === undefined) return () => {}
        const annotate = async (items) => {
          if (!Array.isArray(items) || items.length === 0) return items
          let data = store.state.data
          if (data === null) {
            try {
              data = await store.load(false)
            } catch {
              return items
            }
          } else if (Date.now() - (store.state.at ?? 0) > FRESH_MS) {
            void store.load(false).catch(() => {})
          }
          return groupSkillCandidates(items, data, t)
        }
        return installSlashGrouping(service, annotate)
      }, 'skill-manager: slash menu grouping')

      // Read-only diagnostics handle for browser verification.
      if (typeof window !== 'undefined') {
        window.__dshSkillManager = { store }
      }
    }

    return {
      inject: ['slots', 'locale', 'layout', 'inputTriggers'],
      apply,
      // Read-only handles for this package's own tests.
      __test: {
        store,
        SkillManagerPage,
        SkillRow,
        CategoryGroup,
        SkillDetailDialog,
        ConfirmDeleteDialog,
        CategoryManagerDialog,
        SkillContentDialog,
        SkillContentActions,
        commitErrorText,
        actionNotice,
        renderSkillMarkdown,
        slashCommandFor,
        copyTextToClipboard,
        groupSkillCandidates,
        installSlashGrouping,
        StatsPanel,
        UsageBlock,
        HistoryView,
        SkillHistorySection,
        CSS,
        dictionaries: { zh: ZH, en: EN },
      },
    }
  },
})
