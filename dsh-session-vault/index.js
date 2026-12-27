/**
 * 「会话保险箱」宿主半部。
 *
 * 设计只有一句话：**不跟渲染层讲道理，跟文件系统讲道理。**
 *
 * 上锁 = 把某个目录下的会话目录搬出 `~/.dsh/sessions/` 树 + 删掉该目录的工作区注册行。
 * 解锁 = 把目录搬回原位 + 重新注册工作区 + 逐条 `attachSession` 归队。
 *
 * 为什么搬文件而不是「藏行」：DSH 的 `session.list` 唯一输入就是目录树，
 * 目录不在，列表、搜索、计数、Ungrouped 全部自动一致，不需要在五条渲染路径上分别说谎。
 *
 * 崩溃安全的全部依据是「store 里的目录树结构本身就是复原地图」：
 *
 *     ~/.dsh/session-vault/store/<projectKey>/<sessionId>/
 *
 * 复原路径 = `~/.dsh/sessions/<projectKey>/<sessionId>`，两者同构，
 * 所以即使元数据丢了、插件被禁用、DSH 升级，一条 `mv` 也能把数据搬回去。
 *
 * 这是「社交边界」不是「数据边界」：会话正文仍是明文，本地工具一律可绕。
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { cp, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, parse, resolve, sep } from 'node:path'

/** schema 版本；读不懂就别动用户的目录。 */
const SCHEMA = 1
/** 路由前缀。 */
const ROUTE = '/session-vault'
/** 请求体上限（配置提交只有几百字节）。 */
const MAX_BODY_BYTES = 256 * 1024
/** 路由必须带的同源标记：自定义头会逼浏览器先发 preflight，跨站页面因此无法直接调用。 */
const CLIENT_HEADER = 'x-session-vault'
/** 连续失败后开始惩罚的阈值。 */
const FAIL_THRESHOLD = 5
/** 惩罚上限。 */
const MAX_DELAY_MS = 300_000
/** 会话日志文件名（版本与压缩后缀会变，用形状匹配）。 */
const LOG_FILENAME_RE = /^session(\.v\d+)?\.jsonl(\.zstd)?$/

/**
 * 一个进程内的操作队列：上锁/解锁永不交错。
 * 同一 home 上开两个 DSH 是已知未支持场景，这里只保护单进程。
 */
let operationTail = Promise.resolve()
let busy = false
let lastError = null

function serialized(task) {
  const run = operationTail.then(task, task)
  operationTail = run.then(() => {}, () => {})
  return run
}

function debugLog(...args) {
  const flag = process.env.DSH_VAULT_DEBUG
  if (flag === '1' || flag === 'true' || flag === 'yes') console.error('[session-vault]', ...args)
}

function isENOENT(error) {
  return error?.code === 'ENOENT'
}

function pathExists(path) {
  return stat(path).then(() => true, (error) => {
    if (isENOENT(error)) return false
    throw error
  })
}

/**
 * 与 harness 同款的 home 解析顺序：`dshHomePath` 服务 → `$DSH_HOME` → `~/.dsh`。
 * `dshHomePath` 是函数，用 `ctx.get()` 读，避免 fibers 缺少 inject 声明时抛错。
 */
function resolveHome(ctx) {
  let provided
  try {
    provided = typeof ctx?.get === 'function' ? ctx.get('dshHomePath') : undefined
    if (typeof provided === 'function') provided = provided()
  }
  catch {
    provided = undefined
  }
  if (typeof provided !== 'string' || provided.trim() === '') {
    const fromEnv = process.env.DSH_HOME
    if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
    return join(homedir(), '.dsh')
  }
  return provided.trim()
}

function vaultPaths(ctx) {
  const base = join(resolveHome(ctx), 'session-vault')
  return {
    base,
    config: join(base, 'config.json'),
    backup: join(base, 'config.json.bak'),
    store: join(base, 'store'),
    rescue: join(base, 'RESCUE.md'),
  }
}

function service(ctx, name, method) {
  let value
  try {
    value = typeof ctx?.get === 'function' ? ctx.get(name) : undefined
  }
  catch (error) {
    debugLog(`service "${name}" unavailable:`, error?.message ?? error)
    return undefined
  }
  if (value === undefined || value === null) return undefined
  if (method !== undefined && typeof value[method] !== 'function') return undefined
  return value
}

// ── 配置 ─────────────────────────────────────────────────────────────────

const CONFIG_DEFAULTS = Object.freeze({
  schema: SCHEMA,
  path: '',
  title: '保险箱',
  salt: '',
  pinHash: '',
  /** 是否要密码才能解锁。默认 false：这是一键隐身，不是保险柜。 */
  pinRequired: false,
  /** 锁定时是否停掉正在跑的回复（不停就搬不动它的文件句柄）。 */
  stopRunning: true,
  /** 粒度：'folder' 整个目录；'sessions' 只藏 selected 里那几条。 */
  scope: 'folder',
  /** scope='sessions' 时要藏的会话 id。 */
  selected: [],
  /** 匹配时是否连带子目录（按 cwd 前缀）。 */
  includeSubfolders: false,
  /** 上锁是否要点两次（防手滑）。默认 false：单击即锁。 */
  confirmLock: false,
  /** 置顶的工作文件夹（按规范路径存，因为每次解锁工作区 id 都会变）。 */
  pinnedPaths: [],
  /** 上锁时它后面那个工作区的 id：解锁后据此回到原位。 */
  lockAnchor: null,
  /**
   * 有会话被宿主占用、这次锁不动时置 true。
   * 下次启动时（还没有任何 agent 驻留）由 boot 继续把它锁完。
   */
  pendingLock: false,
  autoLockMinutes: 15,
  lockOnBoot: false,
  failed: 0,
  lockUntil: 0,
})

async function readConfig(paths) {
  let parsed
  try {
    parsed = JSON.parse(await readFile(paths.config, 'utf8'))
  }
  catch (error) {
    if (!isENOENT(error)) console.warn('[session-vault] config unreadable:', error?.message ?? error)
    // 主文件没了，但上一版还在：拿回来，别让一次误删把配置清零。
    try {
      parsed = JSON.parse(await readFile(paths.backup, 'utf8'))
      console.warn('[session-vault] config.json missing; restored from config.json.bak')
      await writeFile(paths.config, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8').catch(() => {})
    }
    catch {
      return { ...CONFIG_DEFAULTS }
    }
  }
  if (parsed === null || typeof parsed !== 'object') return { ...CONFIG_DEFAULTS }
  if (parsed.schema !== SCHEMA) {
    console.warn(`[session-vault] config schema ${String(parsed.schema)} is not ${SCHEMA}; using defaults`)
    return { ...CONFIG_DEFAULTS }
  }
  return { ...CONFIG_DEFAULTS, ...parsed }
}

/** 写配置前先留一版：手滑删了主文件还有得救。 */
async function backupConfig(paths) {
  try {
    const current = await readFile(paths.config, 'utf8')
    JSON.parse(current)
    await writeFile(paths.backup, current, 'utf8')
  }
  catch {
    /* 没有旧配置就没有备份，正常 */
  }
}

async function writeJsonAtomic(file, value) {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await rename(tmp, file)
}

async function writeConfig(paths, config) {
  await backupConfig(paths)
  return writeJsonAtomic(paths.config, { ...config, schema: SCHEMA })
}

/**
 * 只改几个字段：重新读一遍当前配置再合并。
 * 直接写 `{ ...很久以前读到的 config, patch }` 会把期间用户改过的设置回滚。
 */
async function patchConfig(paths, patch) {
  const current = await readConfig(paths)
  const next = { ...current, ...patch }
  await writeConfig(paths, next)
  return next
}

// ── PIN ──────────────────────────────────────────────────────────────────

/** 一个能落进路径片段的会话 id（只用来挡明显非法输入，真正的校验在持久化里）。 */
function isSessionId(value) {
  return typeof value === 'string' && value !== '' && !value.includes('/') && !value.includes('\\')
}

function validPin(pin) {
  return typeof pin === 'string' && /^\d{4}$/.test(pin)
}

function hashPin(salt, pin) {
  return createHash('sha256').update(`${salt}:${pin}`).digest('hex')
}

function verifyPin(config, pin) {
  if (config.pinHash === '' || config.salt === '' || !validPin(pin)) return false
  const expected = Buffer.from(config.pinHash, 'hex')
  const actual = Buffer.from(hashPin(config.salt, pin), 'hex')
  if (expected.length !== actual.length) return false
  return timingSafeEqual(expected, actual)
}

/** 第 5 次失败起指数退避，30s → 5min 封顶。 */
function throttleDelay(failed) {
  if (failed < FAIL_THRESHOLD) return 0
  const step = Math.min(failed - FAIL_THRESHOLD, 5)
  return Math.min(30_000 * 2 ** step, MAX_DELAY_MS)
}

function attemptsLeft(config) {
  return Math.max(0, FAIL_THRESHOLD - config.failed)
}

// ── 路径与目录 ────────────────────────────────────────────────────────────

function samePath(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false
  return process.platform === 'win32'
    ? left.toLowerCase() === right.toLowerCase()
    : left === right
}

/** `location.path` 的父目录只有在文件名是规范会话日志时才可信。 */
function sessionDirectoryFromLogPath(locationPath) {
  if (typeof locationPath !== 'string' || locationPath === '' || !isAbsolute(locationPath)) return undefined
  if (!LOG_FILENAME_RE.test(basename(locationPath))) return undefined
  const dir = dirname(locationPath)
  // 相对拼写、光杆文件名、以及直接躺在盘根的日志，都不指向会话自有目录。
  if (dir === '' || dir === '.' || dir === locationPath) return undefined
  if (dir === parse(dir).root) return undefined
  if (basename(dir) === dir) return undefined
  return dir
}

function pathInside(child, parent) {
  if (typeof child !== 'string' || typeof parent !== 'string') return false
  const normal = (value) => (process.platform === 'win32' ? value.toLowerCase() : value)
  const c = normal(resolve(child))
  const p = normal(resolve(parent))
  return c === p || c.startsWith(p.endsWith(sep) ? p : p + sep)
}

// ── 会话发现 ──────────────────────────────────────────────────────────────

async function snapshots(ctx) {
  const persistence = service(ctx, 'sessionPersistence', 'list')
  if (persistence === undefined) return []
  try {
    return await persistence.list()
  }
  catch (error) {
    console.warn('[session-vault] session listing failed:', error?.message ?? error)
    return []
  }
}

async function snapshotsUnder(ctx, canonicalTarget, includeSubfolders = false) {
  const found = []
  for (const snapshot of await snapshots(ctx)) {
    const cwd = snapshot?.header?.cwd
    if (typeof cwd !== 'string' || cwd === '') continue
    let real
    try {
      real = await realpath(cwd)
    }
    catch {
      continue
    }
    if (!samePath(real, canonicalTarget)) {
      // 子目录模式：按「路径 + 分隔符」前缀匹配，避免 D:\私人 命中 D:\私人2。
      if (!includeSubfolders || !pathInside(real, canonicalTarget)) continue
    }
    found.push(snapshot)
  }
  return found
}

/** 驻留 = 这个会话的 agent 或 session 对象还在宿主内存里。 */
function agentOf(ctx, sessionId) {
  const agents = service(ctx, 'agents')
  if (agents === undefined) return undefined
  try {
    return typeof agents.get === 'function' ? agents.get(sessionId) : undefined
  }
  catch {
    return undefined
  }
}

function sessionOf(ctx, sessionId) {
  const sessions = service(ctx, 'sessions')
  if (sessions === undefined) return undefined
  try {
    return typeof sessions.get === 'function' ? sessions.get(sessionId) : undefined
  }
  catch {
    return undefined
  }
}

function isResident(ctx, sessionId) {
  return agentOf(ctx, sessionId) !== undefined || sessionOf(ctx, sessionId) !== undefined
}

/** 还在跑（不是 idle）的 agent。 */
/**
 * 这条会话能不能从内存里摘干净。
 *
 * DSH 0.3.0 起 `ctx.sessions` 不再暴露 `detachEntered`：会话只能由 AgentHandle 的
 * teardown 移除，而那个句柄在创建者手里。这时候**什么都别做**——先 stop + dispose
 * 再发现搬不走，等于白白打断一轮回复、还把 agent 摘成半截状态。
 */
function canRelease(ctx, sessionId) {
  if (sessionOf(ctx, sessionId) === undefined) return true
  const sessions = service(ctx, 'sessions')
  return sessions !== undefined && sessions.store !== undefined
    && typeof sessions.detachEntered === 'function'
}

function isRunningAgent(ctx, sessionId) {
  const agent = agentOf(ctx, sessionId)
  if (agent === undefined) return false
  if (typeof agent.status === 'string' && agent.status !== 'idle') return true
  const phase = agent.phase
  return phase !== undefined && phase !== null && phase.kind !== undefined && phase.kind !== 'idle'
}

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))

/** 等它自己停下来（最多 timeoutMs）。 */
async function waitIdle(ctx, sessionId, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (!isRunningAgent(ctx, sessionId)) return true
    if (Date.now() >= deadline) return false
    await sleep(150)
  }
}

/**
 * 请它停：`archiveSession(id, { stopActivity: true })` 会先落归档位，再通过
 * `workspace/session-stop` 提供者停掉这一条正在跑的活（它不等待结算，所以这里自己等）。
 * 归档位是副作用：`wasArchived` 在调用之前就记进 meta 了，解锁时按真值还原。
 */
async function stopResident(ctx, sessionId) {
  const registry = service(ctx, 'workspaceRegistry')
  if (typeof registry?.archiveSession === 'function') {
    try {
      await registry.archiveSession(sessionId, { stopActivity: true })
    }
    catch (error) {
      debugLog('stopActivity failed for', sessionId, ':', error?.message ?? error)
    }
  }
  return await waitIdle(ctx, sessionId, 3000)
}

/**
 * 把驻留的 agent / session 从内存里卸掉。
 *
 * 为什么非卸不可：`sessionQuery.listSessions()` 是「落盘会话 ∪ 内存里的活会话」，
 * 所以只要对象还在内存里，目录搬走了它照样出现在列表里——那就白锁了。
 *
 * 这里用到的是宿主内部面（`agents.store` / `detachEntered` / `agent.scope.dispose`），
 * 和 `dsh-session-purge` 的卸载走的是同一条路。任一步缺失或失败都返回 false，
 * 调用方按「搬不动」处理，绝不在半卸状态下搬文件。
 * @returns 现在是否已经完全不在内存里
 */
async function releaseResident(ctx, sessionId) {
  const agents = service(ctx, 'agents')
  const sessions = service(ctx, 'sessions')
  const agent = agentOf(ctx, sessionId)
  const session = sessionOf(ctx, sessionId)
  if (agent === undefined && session === undefined) return true
  // 还在跑就不卸：卸一个正在产出的会话等于中途拔电。
  if (isRunningAgent(ctx, sessionId)) return false

  if (session !== undefined && sessions !== undefined && typeof sessions.flush === 'function') {
    try {
      await sessions.flush(session)
    }
    catch {
      /* flush 尽力而为，下面的 detach 才是关键 */
    }
  }

  if (agent !== undefined && agent.scope !== undefined && typeof agent.scope.dispose === 'function') {
    try {
      await Promise.race([
        agent.scope.dispose(),
        sleep(500).then(() => {
          throw new Error('scope teardown timeout')
        }),
      ])
    }
    catch (error) {
      debugLog('agent scope teardown issue for', sessionId, ':', error?.message ?? error)
      // 继续：下面从注册表摘掉才是真正止血的一步。
    }
  }

  if (agent !== undefined && agents !== undefined && agents.store !== undefined
    && typeof agents.detachEntered === 'function') {
    try {
      const entry = agents.store.get(sessionId)
      if (entry !== undefined) agents.detachEntered(entry)
    }
    catch (error) {
      debugLog('agent detach failed for', sessionId, ':', error?.message ?? error)
      return false
    }
  }

  if (session !== undefined && sessions !== undefined && sessions.store !== undefined
    && typeof sessions.detachEntered === 'function') {
    try {
      const entry = sessions.store.get(sessionId)
      if (entry !== undefined) sessions.detachEntered(entry)
    }
    catch (error) {
      debugLog('session detach failed for', sessionId, ':', error?.message ?? error)
      return false
    }
  }

  return !isResident(ctx, sessionId)
}

function archivedSet(ctx) {
  try {
    const registry = service(ctx, 'workspaceRegistry')
    const ids = registry?.archivedSessionIds
    return new Set(Array.isArray(ids) ? ids : [])
  }
  catch {
    return new Set()
  }
}

// ── store 扫描 ────────────────────────────────────────────────────────────

/**
 * store 的目录结构就是清单：`store/<projectKey>/<sessionId>/`。
 * 元数据是附加说明，不是判据——元数据丢了照样能复原。
 */
async function scanStore(paths) {
  let projectDirs
  try {
    projectDirs = await readdir(paths.store, { withFileTypes: true })
  }
  catch (error) {
    if (isENOENT(error)) return []
    throw error
  }
  const entries = []
  for (const project of projectDirs) {
    if (!project.isDirectory()) continue
    const projectDir = join(paths.store, project.name)
    let children
    try {
      children = await readdir(projectDir, { withFileTypes: true })
    }
    catch {
      continue
    }
    for (const child of children) {
      if (!child.isDirectory()) continue
      // 跨盘拷贝的暂存目录（`<id>.partial`）不是条目，别把它当会话列出来。
      if (child.name.endsWith('.partial')) continue
      const dir = join(projectDir, child.name)
      let meta
      try {
        meta = JSON.parse(await readFile(join(projectDir, `${child.name}.json`), 'utf8'))
      }
      catch {
        meta = undefined
      }
      entries.push({
        projectKey: project.name,
        sessionId: child.name,
        dir,
        meta: meta !== null && typeof meta === 'object' ? meta : undefined,
      })
    }
  }
  entries.sort((left, right) =>
    String(left.meta?.movedAt ?? '').localeCompare(String(right.meta?.movedAt ?? '')))
  return entries
}

// ── 搬移 ─────────────────────────────────────────────────────────────────

async function moveDirectory(from, to) {
  try {
    await rename(from, to)
    return
  }
  catch (error) {
    if (error?.code !== 'EXDEV') throw error
  }
  const staging = `${to}.partial`
  await rm(staging, { recursive: true, force: true })
  try {
    await cp(from, staging, { recursive: true, force: false, errorOnExist: true, preserveTimestamps: true })
    const dirents = await readdir(staging, { withFileTypes: true })
    if (!dirents.some((entry) => entry.isFile() && LOG_FILENAME_RE.test(entry.name))) {
      throw new Error('copied payload does not look like a session directory')
    }
    await rename(staging, to)
    // 目标已经完整发布；源删不掉只意味着「两边都有」。报出来，但不当作失败——
    // 当作失败会让 store 里留下目标、元数据却被删掉，反而更难收场。
    await rm(from, { recursive: true, force: true }).catch((error) => {
      console.warn('[session-vault] source directory left behind after copy:', from, error?.message ?? error)
    })
  }
  catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}

// ── 工作区 ───────────────────────────────────────────────────────────────

/** 路径比较键：Windows 大小写不敏感。 */
function workspaceKey(path) {
  return process.platform === 'win32' ? String(path).toLowerCase() : String(path)
}

function workspaceList(ctx) {
  const registry = service(ctx, 'workspaceRegistry')
  if (registry === undefined || typeof registry.list !== 'function') return []
  try {
    const list = registry.list()
    return Array.isArray(list) ? list : []
  }
  catch {
    return []
  }
}

function pinnedSet(config) {
  return new Set((Array.isArray(config.pinnedPaths) ? config.pinnedPaths : []).map(workspaceKey))
}

/**
 * 工作区的主目录。
 *
 * DSH 0.4.0 起 `Workspace.path` 没有了：一个工作区拥有一个 environment，
 * 目录挂在 `defaultEnvironmentId` → `registry.environments.mainDirectory(id)`。
 * 0.3.x 及更早仍然直接读 `.path`。
 */
function workspacePath(ctx, workspace) {
  if (workspace === undefined || workspace === null) return undefined
  if (typeof workspace.path === 'string' && workspace.path !== '') return workspace.path
  const environmentId = workspace.defaultEnvironmentId
  if (environmentId === undefined || environmentId === null) return undefined
  try {
    const environments = service(ctx, 'workspaceRegistry')?.environments
    if (environments !== undefined && typeof environments.mainDirectory === 'function') {
      const dir = environments.mainDirectory(environmentId)
      if (typeof dir === 'string' && dir !== '') return dir
    }
  }
  catch (error) {
    debugLog('environment mainDirectory failed:', error?.message ?? error)
  }
  return undefined
}

/**
 * 把注册表顺序整理成「置顶块 + 原顺序」。
 * 用 insertBefore 从后往前摆，已经正确时一次写都不做。
 */
async function enforcePinnedOrder(ctx) {
  const registry = service(ctx, 'workspaceRegistry', 'insertBefore')
  if (registry === undefined) return { ok: false, code: 'unsupported' }
  const config = await readConfig(vaultPaths(ctx))
  const pinned = pinnedSet(config)
  const list = workspaceList(ctx)
  const desired = [
    ...list.filter((workspace) => pinned.has(workspaceKey(workspacePath(ctx, workspace)))),
    ...list.filter((workspace) => !pinned.has(workspaceKey(workspacePath(ctx, workspace)))),
  ].map((workspace) => workspace.id)
  const current = list.map((workspace) => workspace.id)
  if (desired.length === current.length && desired.every((id, index) => id === current[index])) {
    return { ok: true, changed: 0 }
  }
  let changed = 0
  for (let index = desired.length - 2; index >= 0; index -= 1) {
    await registry.insertBefore(desired[index], desired[index + 1])
    changed += 1
  }
  return { ok: true, changed }
}

/**
 * 解锁后把它放回去：置顶 → 最上面；否则回到上锁时它后面的那个工作区之前；
 * 没有锚点（那个工作区也被删了）→ 落在置顶块后面的第一个位置。
 */
async function placeWorkspace(ctx, workspace, config) {
  const registry = service(ctx, 'workspaceRegistry', 'insertBefore')
  if (registry === undefined || workspace === undefined) return
  const pinned = pinnedSet(config)
  const list = workspaceList(ctx)
  const ids = list.map((entry) => entry.id)
  if (!ids.includes(workspace.id)) return
  if (pinned.has(workspaceKey(workspacePath(ctx, workspace)))) {
    if (ids[0] !== workspace.id) await registry.insertBefore(workspace.id, ids[0])
    return
  }
  const anchor = typeof config.lockAnchor === 'string' && config.lockAnchor !== workspace.id
    && ids.includes(config.lockAnchor)
    ? config.lockAnchor
    : undefined
  if (anchor !== undefined) {
    await registry.insertBefore(workspace.id, anchor)
    return
  }
  const firstUnpinned = list.find((entry) => entry.id !== workspace.id
    && !pinned.has(workspaceKey(workspacePath(ctx, entry))))
  if (firstUnpinned !== undefined) await registry.insertBefore(workspace.id, firstUnpinned.id)
  else await registry.insertBefore(workspace.id)
}

async function workspaceAt(ctx, canonicalPath) {
  const registry = service(ctx, 'workspaceRegistry')
  if (registry === undefined) return undefined
  try {
    if (typeof registry.resolveByPath === 'function') {
      const found = await registry.resolveByPath(canonicalPath)
      if (found !== undefined) return found
    }
    else if (typeof registry.list === 'function') {
      const list = registry.list()
      return Array.isArray(list)
        ? list.find((workspace) => samePath(workspacePath(ctx, workspace), canonicalPath))
        : undefined
    }
  }
  catch (error) {
    debugLog('workspace lookup failed:', error?.message ?? error)
  }
  return undefined
}

/**
 * 拿到工作区：已存在就原样返回，不存在才新建。
 * **绝不改已有工作的标题**——用户的文件夹叫「项目 A」还是「私人」是用户的事，
 * 保险箱只负责上锁，没有资格在解锁时把它改名成「保险箱」。
 */
async function ensureWorkspace(ctx, canonicalPath, title) {
  const registry = service(ctx, 'workspaceRegistry', 'create')
  if (registry === undefined) return undefined
  const existing = await workspaceAt(ctx, canonicalPath)
  if (existing !== undefined) return existing
  return await registry.create(canonicalPath, title !== '' ? title : undefined)
}

// ── 上锁 ─────────────────────────────────────────────────────────────────

/**
 * 上锁。两种粒度：
 *  - `scope: 'folder'`   整目录：搬走该目录下所有会话，再删掉工作区注册行 → 文件夹消失。
 *  - `scope: 'sessions'` 选中项：只搬 `config.selected` 里的会话，注册行留着 → 文件夹还在，那几条不见。
 *
 * 两个刻意保守的决定：
 *  1. 整目录模式下只要有会话没搬成（在跑又停不下 / 搬失败），**不删注册行**——
 *     否则漏网的那条会掉进 Ungrouped，比留在文件夹里更显眼。
 *  2. 闲置策略触发时不停运行中的会话，只跳过：自动行为要温和，手动才果断。
 *
 * @param ctx - 宿主上下文
 * @param options - `{ auto, titles }`；`titles` 是客户端此刻的标题（会话头部里没有 title 字段）
 */
async function lockVault(ctx, options = {}) {
  const auto = options.auto === true
  const titles = options.titles !== null && typeof options.titles === 'object' ? options.titles : {}
  const paths = vaultPaths(ctx)
  const config = await readConfig(paths)
  const scope = config.scope === 'sessions' ? 'sessions' : 'folder'
  if (typeof config.path !== 'string' || config.path === '') return { ok: false, code: 'unconfigured', scope }
  if (config.pinRequired === true && config.pinHash === '') return { ok: false, code: 'no-pin', scope }
  if (pathInside(config.path, resolveHome(ctx))) return { ok: false, code: 'path-forbidden', scope }

  let canonicalTarget
  try {
    canonicalTarget = await realpath(config.path)
  }
  catch {
    return { ok: false, code: 'path-missing', scope }
  }

  const selected = new Set((Array.isArray(config.selected) ? config.selected : []).filter(isSessionId))
  if (scope === 'sessions' && selected.size === 0) return { ok: false, code: 'empty-selection', scope }

  const all = await snapshotsUnder(ctx, canonicalTarget, config.includeSubfolders === true)
  const known = new Set(all.map((snapshot) => snapshot.header.id))
  const missing = scope === 'sessions' ? [...selected].filter((id) => !known.has(id)) : []
  const found = scope === 'sessions' ? all.filter((snapshot) => selected.has(snapshot.header.id)) : all
  if (found.length === 0) {
    return { ok: true, scope, moved: 0, skipped: [], held: [], missing, entries: await scanStore(paths), unchanged: true }
  }

  const archived = archivedSet(ctx)
  const workspace = await workspaceAt(ctx, canonicalTarget)
  const alreadyStored = new Set((await scanStore(paths)).map((entry) => entry.sessionId))
  const skipped = []
  const held = []
  const moved = []
  await mkdir(paths.store, { recursive: true })

  for (const snapshot of found) {
    const header = snapshot.header
    const sessionId = header.id
    const claimed = titles[sessionId]
    const rawTitle = typeof claimed === 'string' && claimed.trim() !== ''
      ? claimed.trim()
      : (typeof header.title === 'string' ? header.title : '')
    const title = rawTitle.slice(0, 200)
    if (alreadyStored.has(sessionId)) continue
    const dir = sessionDirectoryFromLogPath(snapshot.location?.path)
    if (dir === undefined) {
      skipped.push({ sessionId, title, reason: 'no-location' })
      continue
    }
    if (isResident(ctx, sessionId)) {
      // 停不下来、卸不掉，就不能搬：文件句柄还在它手里，硬搬要么 EBUSY，
      // 要么写盘落进保险箱；而只要它还在内存里，列表就照样认得它。
      const running = isRunningAgent(ctx, sessionId)
      const releasable = canRelease(ctx, sessionId)
      let released = false
      if (releasable) {
        if (!running) {
          released = await releaseResident(ctx, sessionId)
        }
        else if (auto !== true && config.stopRunning === true) {
          await stopResident(ctx, sessionId)
          released = await releaseResident(ctx, sessionId)
        }
      }
      if (!released) {
        // 摘不掉的（0.3.0 里打开过的会话）不打断它。
        // 手动锁：排队等下次启动补锁；自动锁：温和一点，只跳过、不排。
        const bucket = auto === true ? skipped : held
        bucket.push({ sessionId, title, reason: isRunningAgent(ctx, sessionId) ? 'running' : 'held' })
        continue
      }
    }
    const projectKey = basename(dirname(dir))
    const target = join(paths.store, projectKey, sessionId)
    const metaPath = join(paths.store, projectKey, `${sessionId}.json`)
    const meta = {
      schema: SCHEMA,
      sessionId,
      cwd: header.cwd,
      title,
      originalDir: dir,
      projectKey,
      sessionsRoot: dirname(dirname(dir)),
      status: 'moving',
      mode: scope,
      wasArchived: archived.has(sessionId),
      movedAt: new Date().toISOString(),
    }
    try {
      await mkdir(dirname(target), { recursive: true })
      // 先写元数据再搬：崩溃在两者之间时，目录树本身仍然够用来复原。
      await writeJsonAtomic(metaPath, meta)
      await moveDirectory(dir, target)
      await writeJsonAtomic(metaPath, { ...meta, status: 'moved' })
      moved.push({ sessionId, title })
    }
    catch (error) {
      console.warn('[session-vault] move failed for', sessionId, ':', error?.message ?? error)
      await rm(metaPath, { force: true }).catch(() => {})
      skipped.push({ sessionId, title, reason: 'move-failed' })
    }
  }

  if (held.length > 0) {
    await patchConfig(paths, { pendingLock: true }).catch(() => {})
  }

  // 只有「一条都没落下」时才抹掉文件夹行：半锁的文件夹比一条 Ungrouped 更不显眼。
  const complete = skipped.length === 0 && held.length === 0 && missing.length === 0
  let unregistered = false
  let lockAnchor = null
  if (scope === 'folder' && moved.length > 0 && complete && workspace !== undefined) {
    // 记下它后面那个工作区：解锁时靠它回到原位，而不是被 create 顶到最上面。
    const order = workspaceList(ctx).map((entry) => entry.id)
    const at = order.indexOf(workspace.id)
    if (at >= 0) lockAnchor = order[at + 1] ?? null
    try {
      await service(ctx, 'workspaceRegistry').delete(workspace.id)
      unregistered = true
      await patchConfig(paths, { lockAnchor })
    }
    catch (error) {
      console.warn('[session-vault] workspace unregister failed:', error?.message ?? error)
    }
  }

  return {
    ok: true,
    scope,
    moved: moved.length,
    movedIds: moved,
    skipped,
    held,
    missing,
    partial: scope === 'folder' && !complete,
    unregistered,
    entries: await scanStore(paths),
  }
}

// ── 解锁 ─────────────────────────────────────────────────────────────────

async function restoreEntry(ctx, paths, entry, rootHint) {
  const meta = entry.meta ?? {}
  // 优先用「此刻真实存在的 sessions 根」：DSH home 被搬过/换过盘时，
  // 元数据里记的旧根已经不存在，照着它恢复等于把会话搬到空气里。
  // `rootHint` 由调用方一次算好传进来：每条都重扫一遍会话树是 O(n²) 次 stat。
  const liveRoot = rootHint !== undefined ? rootHint : await inferSessionsRoot(ctx)
  const storedRoot = typeof meta.sessionsRoot === 'string' && isAbsolute(meta.sessionsRoot)
    ? meta.sessionsRoot
    : undefined
  const root = liveRoot ?? storedRoot
  let originalDir = root === undefined ? undefined : join(root, entry.projectKey, entry.sessionId)
  if (originalDir === undefined && typeof meta.originalDir === 'string' && isAbsolute(meta.originalDir)) {
    originalDir = meta.originalDir
  }
  if (originalDir === undefined) return { ok: false, reason: 'no-root' }
  if (await pathExists(originalDir)) return { ok: false, reason: 'conflict' }
  try {
    await mkdir(dirname(originalDir), { recursive: true })
    await moveDirectory(entry.dir, originalDir)
  }
  catch (error) {
    return { ok: false, reason: 'move-failed', error: String(error?.message ?? error) }
  }
  return { ok: true, originalDir, meta }
}

/** 元数据缺失时，从任意一条现存会话的日志路径反推 sessions 根。 */
async function inferSessionsRoot(ctx) {
  for (const snapshot of await snapshots(ctx)) {
    const dir = sessionDirectoryFromLogPath(snapshot.location?.path)
    if (dir === undefined) continue
    return dirname(dirname(dir))
  }
  return undefined
}

/**
 * 搬回之后把它重新挂到工作区上，并恢复它原来的归档位。
 *
 * 归档位按 meta 里的原值恢复，而不是一律清掉：`stopResident` 会顺手把正在跑的
 * 会话归档（那是"请它停"的副作用），那个 false 已经先记在 meta 里了；用户自己
 * 归档过的 true 也会被原样还原。
 */
let warnedNoAttach = false
async function rejoinRestored(ctx, workspace, sessionId, wasArchived) {
  if (workspace !== undefined && typeof workspace.attachSession !== 'function' && !warnedNoAttach) {
    warnedNoAttach = true
    console.warn('[session-vault] this DSH build exposes no workspace.attachSession(); '
      + 'restored sessions will show as Ungrouped until it is available again')
  }
  if (workspace !== undefined && typeof workspace.attachSession === 'function') {
    try {
      // 0.4.0：工作区的 sessionIds 只投影「header 已索引」的 id，记录里残留但未索引的 id
      // 会在下一次 mutate 时被剪掉；此时 attachSession 对「记录里已有」的 id 是空操作。
      // 先 detach 一次，逼 attach 走 readSessionHeader 重新索引（0.3.x 同样成立）。
      if (typeof workspace.detachSession === 'function') {
        await workspace.detachSession(sessionId)
      }
      await workspace.attachSession(sessionId)
    }
    catch (error) {
      console.warn('[session-vault] re-attach failed for', sessionId, ':', error?.message ?? error)
    }
  }
  const registry = service(ctx, 'workspaceRegistry')
  try {
    if (wasArchived === true) await registry?.archiveSession?.(sessionId)
    else await registry?.unarchiveSession?.(sessionId)
  }
  catch (error) {
    debugLog('archive state restore failed for', sessionId, ':', error?.message ?? error)
  }
}

/** 清掉空的 projectKey 目录，不留半截残影。 */
async function pruneProjectDirs(paths, projectKeys) {
  for (const projectKey of new Set(projectKeys)) {
    const projectDir = join(paths.store, projectKey)
    try {
      const rest = await readdir(projectDir)
      if (rest.length === 0) await rm(projectDir, { recursive: true, force: true })
    }
    catch {
      /* 目录已不在就是不在了 */
    }
  }
}

async function unlockVault(ctx, pin) {
  const paths = vaultPaths(ctx)
  let config = await readConfig(paths)

  const now = Date.now()
  if (config.pinRequired === true) {
    if (config.lockUntil > now) {
      return { ok: false, code: 'throttled', retryAfterMs: config.lockUntil - now }
    }
    if (config.pinHash === '') return { ok: false, code: 'no-pin' }
  }
  if (config.pinRequired === true && !verifyPin(config, pin)) {
    const failed = config.failed + 1
    const delay = throttleDelay(failed)
    config = await patchConfig(paths, { failed, lockUntil: delay > 0 ? now + delay : 0 })
    return {
      ok: false,
      code: 'bad-pin',
      attemptsLeft: attemptsLeft(config),
      retryAfterMs: delay,
    }
  }

  config = await patchConfig(paths, { failed: 0, lockUntil: 0 })

  const entries = await scanStore(paths)
  if (entries.length === 0) {
    // 没有东西要搬，也要把上次的锚点清掉，否则下一次解锁会被它带偏；
    // pendingLock 同理——用户点了「解锁」，队列里的那一次补锁就该作废。
    if (config.lockAnchor !== null || config.pendingLock === true) {
      await patchConfig(paths, { lockAnchor: null, pendingLock: false }).catch(() => {})
    }
    return { ok: true, restored: 0, conflicts: [], escaped: [] }
  }

  // 先注册再搬回：会话落位那一刻就已经有归属，不会闪一下 Ungrouped。
  // 已经存在的工作区不会被改名——`create` 只在新建时接受 title。
  let workspace
  let workspaceError
  try {
    const canonical = await realpath(config.path)
    workspace = await ensureWorkspace(ctx, canonical, config.title)
  }
  catch (error) {
    workspaceError = String(error?.message ?? error)
    console.warn('[session-vault] workspace registration failed:', workspaceError)
  }

  const restored = []
  const conflicts = []
  const escaped = []
  const liveRoot = await inferSessionsRoot(ctx)

  for (const entry of entries) {
    const outcome = await restoreEntry(ctx, paths, entry, liveRoot)
    if (outcome.ok !== true) {
      if (outcome.reason === 'conflict') conflicts.push({ sessionId: entry.sessionId, dir: entry.dir })
      else escaped.push({ sessionId: entry.sessionId, reason: outcome.reason, error: outcome.error })
      continue
    }
    restored.push({ sessionId: entry.sessionId, title: outcome.meta?.title ?? '' })
    await rm(join(paths.store, entry.projectKey, `${entry.sessionId}.json`), { force: true }).catch(() => {})
    await rejoinRestored(ctx, workspace, entry.sessionId, entry.meta?.wasArchived === true)
  }

  await pruneProjectDirs(paths, entries.map((entry) => entry.projectKey))

  // 放回原位：置顶的在最上面，其余回到上锁时它后面那个工作区之前。
  try {
    await placeWorkspace(ctx, workspace, config)
  }
  catch (error) {
    debugLog('workspace placement failed:', error?.message ?? error)
  }
  if (config.lockAnchor !== null || config.pendingLock === true) {
    await patchConfig(paths, { lockAnchor: null, pendingLock: false }).catch(() => {})
  }

  return {
    ok: conflicts.length === 0 && escaped.length === 0,
    restored: restored.length,
    restoredIds: restored,
    conflicts,
    escaped,
    workspaceError,
    entries: await scanStore(paths),
  }
}

/**
 * 放回单独一条。带密码时不做——否则设置页点几下就能绕过密码把东西全放出来。
 * @param ctx - 宿主上下文
 * @param sessionId - 要放回的会话
 */
async function restoreOne(ctx, sessionId) {
  const paths = vaultPaths(ctx)
  const config = await readConfig(paths)
  if (config.pinRequired === true) return { ok: false, code: 'pin-required' }
  if (!isSessionId(sessionId)) return { ok: false, code: 'bad-request' }
  const entries = await scanStore(paths)
  const entry = entries.find((candidate) => candidate.sessionId === sessionId)
  if (entry === undefined) return { ok: false, code: 'unknown' }

  const outcome = await restoreEntry(ctx, paths, entry)
  if (outcome.ok !== true) {
    return { ok: false, code: outcome.reason === 'conflict' ? 'conflict' : 'storage', detail: outcome }
  }
  await rm(join(paths.store, entry.projectKey, `${sessionId}.json`), { force: true }).catch(() => {})
  // 整目录锁会把注册行删掉，单条放回时它还不存在——不建回来的话，
  // 这条会话会以 Ungrouped 出现，等于放回了个半成品。
  let workspace
  try {
    workspace = await ensureWorkspace(ctx, await realpath(config.path), config.title)
  }
  catch (error) {
    debugLog('workspace restore failed for single entry:', error?.message ?? error)
    workspace = undefined
  }
  await rejoinRestored(ctx, workspace, sessionId, entry.meta?.wasArchived === true)
  await pruneProjectDirs(paths, [entry.projectKey])
  return { ok: true, restored: 1, entries: await scanStore(paths) }
}

// ── 状态 ─────────────────────────────────────────────────────────────────

async function vaultState(ctx) {
  const paths = vaultPaths(ctx)
  const config = await readConfig(paths)
  let entries = []
  try {
    entries = await scanStore(paths)
  }
  catch (error) {
    console.warn('[session-vault] store scan failed:', error?.message ?? error)
  }
  const pinned = pinnedSet(config)
  return {
    ok: true,
    configured: typeof config.path === 'string' && config.path !== ''
      && (config.pinRequired !== true || config.pinHash !== ''),
    path: config.path,
    title: config.title,
    pinSet: config.pinHash !== '',
    pinRequired: config.pinRequired === true,
    stopRunning: config.stopRunning !== false,
    scope: config.scope === 'sessions' ? 'sessions' : 'folder',
    selected: Array.isArray(config.selected) ? config.selected : [],
    includeSubfolders: config.includeSubfolders === true,
    confirmLock: config.confirmLock === true,
    pendingLock: config.pendingLock === true,
    pinnedPaths: Array.isArray(config.pinnedPaths) ? config.pinnedPaths : [],
    workspaces: workspaceList(ctx).map((workspace) => {
      const dir = workspacePath(ctx, workspace)
      return {
        id: workspace.id,
        path: dir ?? '',
        title: workspace.title,
        pinned: dir !== undefined && pinned.has(workspaceKey(dir)),
      }
    }),
    autoLockMinutes: config.autoLockMinutes,
    lockOnBoot: config.lockOnBoot === true,
    locked: entries.length > 0,
    busy,
    entries: entries.map((entry) => ({
      sessionId: entry.sessionId,
      title: typeof entry.meta?.title === 'string' ? entry.meta.title : '',
      cwd: typeof entry.meta?.cwd === 'string' ? entry.meta.cwd : '',
      movedAt: typeof entry.meta?.movedAt === 'string' ? entry.meta.movedAt : '',
      mode: entry.meta?.mode === 'sessions' ? 'sessions' : 'folder',
    })),
    home: paths.base,
    lastError,
  }
}

// ── 启动自检 ──────────────────────────────────────────────────────────────

/**
 * 三件事：
 *  1. store 非空但工作区还在 → 上次删注册前崩了，补删（否则空文件夹行留在侧栏）。
 *  2. 元数据停在 moving → 看目录在哪侧，续完。
 *  3. lockOnBoot → 重新上锁。
 */
/**
 * 配置丢了但 store 里还有东西时，从条目元数据把目录/粒度推回来。
 *
 * 这不是防御性编程的洁癖：`config.json` 被误删、被别的工具清掉、或者用户手滑，
 * 都会让「已锁定的会话」失去它的目录；没有目录就没法建回工作区行，解锁后它们会散在
 * Ungrouped 里。store 里每条 meta 都记着 `cwd` 和 `mode`，够重建了。
 * @returns 恢复后的配置（没恢复就是原样）
 */
async function recoverConfigFromStore(ctx, paths, config, entries) {
  if (entries.length === 0) return config
  if (typeof config.path === 'string' && config.path !== '') return config
  const tally = new Map()
  for (const entry of entries) {
    const cwd = entry.meta?.cwd
    if (typeof cwd !== 'string' || cwd === '') continue
    tally.set(cwd, (tally.get(cwd) ?? 0) + 1)
  }
  const best = [...tally.entries()].sort((left, right) => right[1] - left[1])[0]
  if (best === undefined) return config
  const selected = entries
    .filter((entry) => entry.meta?.mode === 'sessions')
    .map((entry) => entry.sessionId)
  const scope = selected.length > 0 ? 'sessions' : 'folder'
  const next = await patchConfig(paths, {
    path: best[0],
    title: basename(best[0]) || config.title,
    scope,
    selected,
  })
  console.warn(`[session-vault] config.json had no path; recovered it from the vault store: ${best[0]}`)
  return next
}

async function reconcile(ctx) {
  const paths = vaultPaths(ctx)
  let config = await readConfig(paths)
  let entries = []
  try {
    entries = await scanStore(paths)
  }
  catch (error) {
    console.warn('[session-vault] boot scan failed:', error?.message ?? error)
    return
  }

  try {
    config = await recoverConfigFromStore(ctx, paths, config, entries)
  }
  catch (error) {
    console.warn('[session-vault] config recovery failed:', error?.message ?? error)
  }

  for (const entry of entries) {
    if (entry.meta?.status !== 'moving') continue
    const metaPath = join(paths.store, entry.projectKey, `${entry.sessionId}.json`)
    const original = typeof entry.meta?.originalDir === 'string' ? entry.meta.originalDir : undefined
    if (original !== undefined && await pathExists(original)) {
      // 目录还在原位：搬移根本没发生，条目是残留。
      await rm(entry.dir, { recursive: true, force: true }).catch(() => {})
      await rm(metaPath, { force: true }).catch(() => {})
      continue
    }
    await writeJsonAtomic(metaPath, { ...entry.meta, status: 'moved' }).catch(() => {})
  }

  // 上次因为宿主占用没锁完的，在这里补上：此刻还没有任何 agent 驻留。
  if (config.pendingLock === true) {
    try {
      const result = await lockVault(ctx)
      const stillHeld = (result.held?.length ?? 0) > 0
      // 这次还是没锁完就继续排着，等下一次启动；否则清掉，别让队列永远挂着。
      if (!stillHeld) await patchConfig(paths, { pendingLock: false })
      console.warn('[session-vault] pending lock retry at startup:', JSON.stringify({
        moved: result.moved, skipped: result.skipped?.length ?? 0, held: result.held?.length ?? 0,
      }))
      // 补锁可能改了 store 的内容，后面判断「文件夹行该不该在」要用最新的。
      entries = await scanStore(paths)
    }
    catch (error) {
      console.warn('[session-vault] pending lock retry failed:', error?.message ?? error)
    }
  }

  try {
    await enforcePinnedOrder(ctx)
  }
  catch (error) {
    debugLog('boot order enforcement failed:', error?.message ?? error)
  }

  if (entries.length > 0) {
    // 只有「整目录」粒度的锁定才该让文件夹行消失。
    // 会话粒度下注册行是故意留着的，boot 时删掉会让文件夹连同没藏的对话一起消失。
    const folderLocked = entries.some((entry) => (entry.meta?.mode ?? 'folder') === 'folder')
    const target = typeof config.path === 'string' && config.path !== '' ? config.path : undefined
    if (folderLocked && target !== undefined) {
      try {
        const canonical = await realpath(target)
        // 只有该目录下确实没有会话留在外面时才删行——半锁时删行会把漏网的推去 Ungrouped。
        const leftover = await snapshotsUnder(ctx, canonical, config.includeSubfolders === true)
        const workspace = await workspaceAt(ctx, canonical)
        if (workspace !== undefined && leftover.length === 0) {
          await service(ctx, 'workspaceRegistry').delete(workspace.id)
          console.warn('[session-vault] removed a leftover workspace registration for a locked directory')
        }
      }
      catch {
        /* 目录不在了就没有行可删 */
      }
    }
    return
  }

  if (config.lockOnBoot === true && config.path !== ''
    && (config.pinRequired !== true || config.pinHash !== '')) {
    try {
      const result = await serialized(() => lockVault(ctx))
      debugLog('boot lock result:', result)
    }
    catch (error) {
      console.warn('[session-vault] boot lock failed:', error?.message ?? error)
    }
  }
}

/** 首次配置时写一份「忘密码怎么办」的说明书，和数据放在一起。 */
async function writeRescueDoc(paths) {
  const body = `# 会话保险箱 · 急救说明

保险箱里的会话**没有加密**，它们只是从 DSH 的会话目录被搬到了这里：

    ${join(paths.store, '<projectKey>', '<sessionId>')}

看到这个结构就等于看到复原地图：把 \`<sessionId>\` 目录搬回
\`<DSH_HOME>/sessions/<projectKey>/<sessionId>\` 即可。**忘掉 4 位密码不会丢数据。**

## 一条命令搬回去（PowerShell，先关掉 DSH）

\`\`\`powershell
$store = "${paths.store}"
$root  = Join-Path (Split-Path (Split-Path $store -Parent) -Parent) "sessions"
Get-ChildItem $store -Directory | ForEach-Object {
  $project = $_.Name
  $target  = Join-Path $root $project
  New-Item -ItemType Directory -Force -Path $target | Out-Null
  Get-ChildItem $_.FullName -Directory | ForEach-Object {
    Move-Item $_.FullName (Join-Path $target $_.Name)
  }
}
\`\`\`

搬完重启 DSH：侧栏会按历史重新认出这些会话（工作区行由注册表历史重建补回）。

## 代价

搬回之后，这些会话会重新出现在侧栏里——「藏起来」这个效果就没了。
它本来就是社交边界，不是数据边界。

## 配置被删/被改坏了

上一版配置一直留在这里：\`${paths.backup}\`。
把它复制成 \`config.json\` 即可恢复目录、粒度、密码设置。

## 换密码

设置页换密码要填当前密码。忘了当前密码时：改这里 —— ${paths.config}
把 \`pinHash\` 和 \`salt\` 清成空字符串，再回设置页设新的即可。
`
  await writeFile(paths.rescue, body, 'utf8')
}

// ── 路由 ─────────────────────────────────────────────────────────────────

function sendJson(response, status, value) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(JSON.stringify(value))
}

function sameOrigin(request) {
  const origin = request.headers.origin
  if (origin === undefined || origin === '') return true
  try {
    const host = request.headers.host
    return host !== undefined && new URL(origin).host === host
  }
  catch {
    return false
  }
}

/**
 * 同源 + JSON 的入口校验。
 *
 * 这些路由挂在 `webServer` 上、不经过 Connection 的准入层，所以入口要自己守：
 *  1. `Origin` 必须等于 `Host`——跨站请求一律拒；
 *  2. `content-type` 必须是 `application/json`。这一条是关键：浏览器对 `application/json`
 *     的跨站请求会**先发 CORS preflight**，而本服务从不答应 preflight，所以任何网页都
 *     发起不了真正的调用；`sendBeacon`、表单这类「简单请求」也因为类型不对被挡在门外。
 *  3. `x-session-vault` 头是可选断言：带了就必须是 `1`（给未来收紧留出接口），
 *     不带也不拒——否则升级瞬间，还没刷新的旧页面会把自己的请求挡在门外。
 *
 * 从旧式 webServer 路由里调 `connection.admit` 需要宿主的凭据链路，贸然接入有把桌面端
 * 自己的请求一并拒掉的风险，因此这里只做不依赖凭据装配的确定性校验。
 * @returns 拒绝原因，放行时为 undefined
 */
function requestRefusal(request) {
  if (!sameOrigin(request)) return 'origin'
  const type = String(request.headers['content-type'] ?? '').toLowerCase()
  if (!type.startsWith('application/json')) return 'content-type'
  const marker = request.headers[CLIENT_HEADER]
  if (marker !== undefined && marker !== '' && marker !== '1') return 'marker'
  return undefined
}

function readJsonBody(request) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = []
    let size = 0
    let tooLarge = false
    request.on('data', (chunk) => {
      if (tooLarge) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        tooLarge = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      if (tooLarge) {
        const error = new Error(`request body exceeds ${MAX_BODY_BYTES} bytes`)
        error.code = 'too-large'
        rejectBody(error)
        return
      }
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      }
      catch (error) {
        rejectBody(error)
      }
    })
    request.on('error', rejectBody)
  })
}

function statusFor(result) {
  if (result.ok === true) return 200
  if (result.code === 'throttled') return 429
  if (result.code === 'pin-required') return 403
  if (result.code === 'bad-request' || result.code === 'invalid-pin' || result.code === 'invalid-path'
    || result.code === 'path-missing' || result.code === 'path-forbidden'
    || result.code === 'empty-selection') return 400
  return 409
}

/** 保存配置。锁定期间禁止改目录：那会让解锁时的归属判断失去意义。 */
async function saveConfig(ctx, body) {
  const paths = vaultPaths(ctx)
  const config = await readConfig(paths)
  const locked = (await scanStore(paths)).length > 0
  const next = { ...config }

  if (body.path !== undefined) {
    if (locked) return { ok: false, code: 'locked' }
    if (typeof body.path !== 'string') return { ok: false, code: 'bad-request' }
    const trimmed = body.path.trim()
    if (trimmed !== '') {
      if (!isAbsolute(trimmed)) return { ok: false, code: 'invalid-path' }
      try {
        const real = await realpath(trimmed)
        if (!(await stat(real)).isDirectory()) return { ok: false, code: 'invalid-path' }
        if (pathInside(real, resolveHome(ctx))) return { ok: false, code: 'path-forbidden' }
        next.path = real
      }
      catch {
        return { ok: false, code: 'path-missing' }
      }
    }
    else {
      next.path = ''
    }
  }

  if (body.title !== undefined) {
    if (typeof body.title !== 'string' || body.title.trim() === '' || body.title.length > 40) {
      return { ok: false, code: 'bad-request' }
    }
    next.title = body.title.trim()
  }

  if (body.pin !== undefined) {
    // 换密码要带旧密码：否则一条同源 POST 就能把锁改成自己的。
    // 忘了旧密码的出路是 RESCUE.md（本来就不加密，如实处理）。
    if (config.pinHash !== '' && !verifyPin(config, body.currentPin)) {
      return { ok: false, code: 'bad-pin' }
    }
    if (!validPin(body.pin)) return { ok: false, code: 'invalid-pin' }
    next.salt = randomBytes(16).toString('hex')
    next.pinHash = hashPin(next.salt, body.pin)
    next.failed = 0
    next.lockUntil = 0
  }

  if (body.autoLockMinutes !== undefined) {
    const minutes = Number(body.autoLockMinutes)
    if (!Number.isFinite(minutes) || minutes < 0 || minutes > 240) return { ok: false, code: 'bad-request' }
    next.autoLockMinutes = Math.round(minutes)
  }

  if (body.lockOnBoot !== undefined) next.lockOnBoot = body.lockOnBoot === true

  if (body.scope !== undefined) {
    if (locked) return { ok: false, code: 'locked' }
    if (body.scope !== 'folder' && body.scope !== 'sessions') return { ok: false, code: 'bad-request' }
    next.scope = body.scope
  }

  if (body.confirmLock !== undefined) next.confirmLock = body.confirmLock === true

  if (body.pinnedPaths !== undefined) {
    if (!Array.isArray(body.pinnedPaths)) return { ok: false, code: 'bad-request' }
    const unique = []
    for (const value of body.pinnedPaths) {
      if (typeof value !== 'string' || value === '' || value.length > 1024) continue
      const key = workspaceKey(value)
      if (unique.some((entry) => workspaceKey(entry) === key)) continue
      unique.push(value)
      if (unique.length >= 100) break
    }
    next.pinnedPaths = unique
  }

  if (body.includeSubfolders !== undefined) {
    if (locked) return { ok: false, code: 'locked' }
    next.includeSubfolders = body.includeSubfolders === true
  }

  if (body.selected !== undefined) {
    if (!Array.isArray(body.selected)) return { ok: false, code: 'bad-request' }
    const unique = []
    for (const id of body.selected) {
      if (!isSessionId(id) || unique.includes(id)) continue
      unique.push(id)
      if (unique.length >= 500) break
    }
    next.selected = unique
  }

  if (body.stopRunning !== undefined) next.stopRunning = body.stopRunning === true

  if (body.pinRequired !== undefined) {
    const required = body.pinRequired === true
    if (required && next.pinHash === '') return { ok: false, code: 'no-pin' }
    // 锁定期间把密码关掉 = 绕过这把锁，必须证明是原来的主人。
    if (!required && locked && next.pinHash !== '' && !verifyPin(next, body.currentPin)) {
      return { ok: false, code: 'bad-pin' }
    }
    next.pinRequired = required
  }

  await writeConfig(paths, next)
  if (body.pinnedPaths !== undefined) {
    try {
      await enforcePinnedOrder(ctx)
    }
    catch (error) {
      console.warn('[session-vault] workspace order enforcement failed:', error?.message ?? error)
    }
  }
  // 急救说明跟配置一起生成——不设密码的人一样需要它。
  if (next.path !== '' && !(await pathExists(paths.rescue))) {
    await writeRescueDoc(paths).catch((error) => console.warn('[session-vault] rescue doc:', error?.message ?? error))
  }
  return { ok: true, state: await vaultState(ctx) }
}

async function pickDirectory(ctx) {
  const picker = service(ctx, 'directoryPickerController', 'pick')
  if (picker === undefined) return { ok: false, code: 'unsupported' }
  try {
    const controller = new AbortController()
    const chosen = await picker.pick(controller.signal)
    return { ok: true, path: typeof chosen === 'string' ? chosen : null }
  }
  catch (error) {
    return { ok: false, code: 'pick-failed', error: String(error?.message ?? error) }
  }
}

/**
 * 宿主入口：登记配置/上锁/解锁/状态四条同源 POST 路由，并跑一次启动自检。
 * @param ctx 宿主上下文
 */
export function apply(ctx) {
  // 重载插件时模块状态会跨实例留存：不加这一行，上一次卸载时卡在 busy 的操作
  // 会让新实例的每个请求都返回 busy。
  busy = false
  lastError = null

  ctx.inject(['webServer'], (host) => {
    host.effect(() => {
      const guard = (handle) => host.webServer.register({
        kind: 'exact',
        path: `${ROUTE}/${handle}`,
        // 0.3.0 起 WebRoute.auth 默认就是 required；写明是为了不随默认值漂移。
        auth: 'required',
        handler: async (request, response) => {
          if (request.method !== 'POST') {
            response.writeHead(405, { allow: 'POST' })
            response.end()
            return
          }
          const refusal = requestRefusal(request)
          if (refusal !== undefined) {
            sendJson(response, 403, { ok: false, code: refusal })
            return
          }
          let body
          try {
            body = await readJsonBody(request)
          }
          catch (error) {
            sendJson(response, error?.code === 'too-large' ? 413 : 400, {
              ok: false,
              code: error?.code === 'too-large' ? 'too-large' : 'bad-request',
              error: String(error?.message ?? error),
            })
            return
          }
          try {
            const result = await route(ctx, handle, body !== null && typeof body === 'object' ? body : {})
            sendJson(response, statusFor(result), result)
          }
          catch (error) {
            console.error('[session-vault] route failed:', handle, error)
            lastError = String(error?.message ?? error)
            sendJson(response, 503, { ok: false, code: 'storage', error: lastError })
          }
        },
      })
      const disposers = [
        guard('state'),
        guard('config'),
        guard('lock'),
        guard('unlock'),
        guard('restore'),
        guard('pick'),
      ]
      return () => {
        for (const dispose of disposers) {
          if (typeof dispose === 'function') dispose()
        }
      }
    }, 'session-vault: routes')
  })

  // 启动自检要等持久化就绪：会话根与注册表都靠它。
  ctx.inject(['sessionPersistence'], (bootCtx) => {
    bootCtx.effect(() => {
      let disposed = false
      void (async () => {
        try {
          await reconcile(ctx)
        }
        catch (error) {
          console.warn('[session-vault] reconcile failed:', error?.message ?? error)
        }
        if (disposed) return
      })()
      return () => {
        disposed = true
      }
    }, 'session-vault: boot reconcile')
  })
}

async function route(ctx, handle, body) {
  switch (handle) {
    case 'state':
      return await vaultState(ctx)
    case 'config':
      return await saveConfig(ctx, body)
    case 'pick':
      return await pickDirectory(ctx)
    case 'lock': {
      if (busy) return { ok: false, code: 'busy' }
      busy = true
      let result
      try {
        result = await serialized(() => lockVault(ctx, {
          auto: body.auto === true,
          titles: body.titles,
        }))
      }
      finally {
        busy = false
      }
      return { ...result, state: await vaultState(ctx) }
    }
    case 'restore': {
      if (busy) return { ok: false, code: 'busy' }
      busy = true
      let result
      try {
        result = await serialized(() => restoreOne(ctx, body.sessionId))
      }
      finally {
        busy = false
      }
      return { ...result, state: await vaultState(ctx) }
    }
    case 'unlock': {
      if (busy) return { ok: false, code: 'busy' }
      busy = true
      let result
      try {
        result = await serialized(() => unlockVault(ctx, body.pin))
      }
      finally {
        busy = false
      }
      return { ...result, state: await vaultState(ctx) }
    }
    default:
      return { ok: false, code: 'bad-request' }
  }
}

export default { apply }
