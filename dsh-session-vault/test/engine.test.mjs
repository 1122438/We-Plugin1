/**
 * 会话保险箱 · 搬移引擎自测（真文件，无 DSH）。
 *
 * 覆盖两种粒度（整目录 / 选中对话）以及它们的边界：
 * 运行中的会话、归档状态、清空失败、子目录匹配、冲突不覆盖、限速、路径守卫。
 *
 * 运行：node test/engine.test.mjs
 */
import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

let failures = 0
function check(label, condition, detail) {
  if (condition) {
    console.log(`  ok   ${label}`)
    return
  }
  failures += 1
  console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${detail}`}`)
}

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))

/**
 * 一个够用的假宿主：只实现本插件真正读到的那些面。
 * @param options.home - 假 DSH home
 * @param options.sessionsRoot - 会话目录根
 * @param options.sessions - `{ id, cwd, key, title }[]`，key 是它在会话树里的 projectKey 目录名
 * @param options.workspaces - `{ id, path, title, sessionIds }[]`
 */
function makeHost({ home, sessionsRoot, sessions, workspaces, v040 = false }) {
  const routes = new Map()
  const calls = { deleted: [], attached: [], detached: [], archived: [], unarchived: [], created: 0, ordered: 0, retitled: [] }
  const state = {
    sessions,
    workspaces: workspaces.map((workspace) => ({ ...workspace, sessionIds: [...workspace.sessionIds] })),
    /** id -> agent status（'idle' | 'running'）；在册即在内存里。 */
    running: new Map(),
    /** 宿主仍持有、插件摘不掉的会话（0.3.0 的行为）。 */
    stuck: new Set(),
    archived: new Set(),
  }

  function entityOf(record) {
    const entity = {
      id: record.id,
      title: record.title,
      defaultEnvironmentId: `env-${record.id}`,
      get sessionIds() {
        return record.sessionIds
      },
      async attachSession(id) {
        calls.attached.push(id)
        if (!record.sessionIds.includes(id)) record.sessionIds.unshift(id)
      },
      async detachSession(id) {
        calls.detached.push(id)
        const at = record.sessionIds.indexOf(id)
        if (at >= 0) record.sessionIds.splice(at, 1)
      },
      async setTitle(title) {
        calls.retitled.push({ id: record.id, title })
        record.title = title
      },
      async status() {
        return 'ok'
      },
    }
    // 0.4.0 的 Workspace 没有 path：目录挂在它自己的 environment 上。
    if (!v040) entity.path = record.path
    return entity
  }

  const registry = {
    environments: {
      mainDirectory: (environmentId) => {
        const record = state.workspaces.find((candidate) => `env-${candidate.id}` === environmentId)
        if (record === undefined) throw new Error(`unknown environment '${environmentId}'`)
        return record.path
      },
    },
    get archivedSessionIds() {
      return [...state.archived]
    },
    list: () => state.workspaces.map(entityOf),
    get: (id) => {
      const record = state.workspaces.find((candidate) => candidate.id === id)
      return record === undefined ? undefined : entityOf(record)
    },
    async resolveByPath(path) {
      const record = state.workspaces.find((candidate) => candidate.path === path)
      return record === undefined ? undefined : entityOf(record)
    },
    async create(path) {
      calls.created += 1
      const record = { id: `ws-${state.workspaces.length + 1}`, path, title: '新建', sessionIds: [] }
      state.workspaces.unshift(record)
      return entityOf(record)
    },
    async delete(id) {
      calls.deleted.push(id)
      state.workspaces = state.workspaces.filter((candidate) => candidate.id !== id)
      return true
    },
    async insertBefore(id, beforeId) {
      const from = state.workspaces.findIndex((candidate) => candidate.id === id)
      if (from < 0) throw new Error(`workspace '${id}' is not in order`)
      const [record] = state.workspaces.splice(from, 1)
      const at = beforeId === undefined
        ? state.workspaces.length
        : state.workspaces.findIndex((candidate) => candidate.id === beforeId)
      state.workspaces.splice(at < 0 ? state.workspaces.length : at, 0, record)
      calls.ordered += 1
      return state.workspaces.map((candidate) => candidate.id)
    },
    async archiveSession(id) {
      calls.archived.push(id)
      state.archived.add(id)
      // 真实语义：归档先落盘，再请提供者停掉这条活。
      state.running.delete(id)
    },
    async unarchiveSession(id) {
      calls.unarchived.push(id)
      state.archived.delete(id)
    },
    async pinSession() {},
    async unpinSession() {},
  }

  const ctx = {
    get(name) {
      if (name === 'dshHomePath') return () => home
      if (name === 'sessionPersistence') {
        return {
          async list() {
            const found = []
            for (const session of state.sessions) {
              const dir = join(sessionsRoot, session.key, session.id)
              if (!(await exists(dir))) continue
              found.push({
                header: { id: session.id, cwd: session.cwd },
                location: { kind: 'jsonl', path: join(dir, 'session.v4.jsonl.zstd') },
              })
            }
            return found
          },
          async stat(id) {
            const session = state.sessions.find((candidate) => candidate.id === id)
            if (session === undefined) return undefined
            const dir = join(sessionsRoot, session.key, session.id)
            if (!(await exists(dir))) return undefined
            return { header: { id, cwd: session.cwd }, location: { kind: 'jsonl', path: join(dir, 'session.v4.jsonl.zstd') } }
          },
        }
      }
      if (name === 'workspaceRegistry') return registry
      if (name === 'agents') {
        const live = (id, status) => ({
          id,
          session: { id },
          status,
          phase: { kind: status },
          scope: { dispose: async () => {} },
        })
        return {
          list: () => [...state.running].map(([id, status]) => live(id, status)),
          get: (id) => {
            const status = state.running.get(id)
            return status === undefined ? undefined : live(id, status)
          },
          store: { get: (id) => (state.running.has(id) ? { id } : undefined) },
          detachEntered: (entry) => {
            state.running.delete(entry.id)
          },
        }
      }
      if (name === 'sessions') {
        // 0.3.0：只有 enter/announce/flush/get/list——没有 detachEntered。
        // `state.stuck` 里的会话模拟「宿主还持有，插件摘不掉」。
        return {
          get: (id) => (state.stuck?.has(id) ? { id } : undefined),
          store: { get: () => undefined },
          flush: async () => {},
        }
      }
      if (name === 'directoryPickerController') return { pick: async () => null }
      return undefined
    },
    inject(names, callback) {
      callback({
        webServer: {
          register(route) {
            routes.set(route.path, route.handler)
            return () => routes.delete(route.path)
          },
        },
        effect(fn) {
          const disposer = fn()
          return () => {
            if (typeof disposer === 'function') disposer()
          }
        },
      })
    },
    effect() {
      return () => {}
    },
  }

  apply(ctx)
  return { routes, calls, state }
}

function call(routes, handle, body, headers) {
  const handler = routes.get(`/session-vault/${handle}`)
  if (handler === undefined) throw new Error(`route missing: ${handle}`)
  return new Promise((resolveCall, rejectCall) => {
    const payload = JSON.stringify(body ?? {})
    const listeners = new Map()
    const request = {
      method: 'POST',
      headers: {
        host: '127.0.0.1:1',
        'content-type': 'application/json',
        'x-session-vault': '1',
        ...(headers ?? {}),
      },
      on(event, callback) {
        listeners.set(event, callback)
      },
    }
    let status = 0
    const response = {
      writeHead(code) {
        status = code
      },
      end(chunk) {
        try {
          resolveCall({ ...JSON.parse(chunk ?? '{}'), status })
        } catch (error) {
          rejectCall(new Error(`bad json: ${chunk}`))
        }
      },
    }
    handler(request, response).catch(rejectCall)
    queueMicrotask(() => {
      listeners.get('data')?.(Buffer.from(payload))
      listeners.get('end')?.()
    })
  })
}

/** 一套新沙箱：home + project + sessions 树 + 三条会话。 */
async function sandbox() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-vault-'))
  const home = join(root, 'home')
  const project = join(root, 'project')
  const nested = join(project, 'sub')
  const sessionsRoot = join(root, 'sessions')
  const key = '--project--'
  const nestedKey = '--project-sub--'

  await mkdir(join(home, '.dsh'), { recursive: true })
  await mkdir(project, { recursive: true })
  await mkdir(nested, { recursive: true })

  const sessions = [
    { id: 's1', cwd: project, key, title: '公开对话' },
    { id: 's2', cwd: project, key, title: '想藏的A' },
    { id: 's3', cwd: project, key, title: '想藏的B' },
    { id: 's4', cwd: nested, key: nestedKey, title: '子目录里的' },
  ]
  for (const session of sessions) {
    const dir = join(sessionsRoot, session.key, session.id)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'session.v4.jsonl.zstd'), `${session.id}\n`)
    await writeFile(join(dir, 'sidecar.bin'), 'x\n')
  }

  const workspaces = [
    { id: 'ws-main', path: project, title: '工作区', sessionIds: sessions.map((s) => s.id) },
    { id: 'ws-alpha', path: join(root, 'alpha'), title: 'Alpha', sessionIds: [] },
    { id: 'ws-beta', path: join(root, 'beta'), title: 'Beta', sessionIds: [] },
  ]
  return { root, home, project, nested, sessionsRoot, key, nestedKey, sessions, workspaces }
}

const storeOf = (home) => join(home, 'session-vault', 'store')

async function main() {
  const box = await sandbox()
  const { home, project, sessionsRoot, key, sessions } = box
  const host = makeHost(box)
  const { routes, calls, state } = host
  await sleep(60)

  console.log('\n[1] 未配置时拒绝上锁')
  const unconfigured = await call(routes, 'lock')
  check('code=unconfigured', unconfigured.code === 'unconfigured', unconfigured.code)

  console.log('\n[2] 只配目录（不设密码）')
  const configured = await call(routes, 'config', { path: project, title: '保险箱' })
  check('配置成功', configured.ok === true, JSON.stringify(configured).slice(0, 160))
  check('默认不要密码', configured.state?.pinRequired === false)
  check('默认整目录粒度', configured.state?.scope === 'folder')

  console.log('\n[3] 整目录上锁：该目录下 3 条全搬走 + 注册行删除')
  const locked = await call(routes, 'lock', { titles: { s1: '公开对话', s2: '想藏的A' } })
  check('上锁 ok', locked.ok === true)
  check('搬了 3 条（子目录默认不算）', locked.moved === 3, String(locked.moved))
  check('没有跳过', locked.skipped.length === 0, JSON.stringify(locked.skipped))
  check('注册行已删', calls.deleted.includes('ws-main'), JSON.stringify(calls.deleted))
  check('文件夹被标记为已注销', locked.unregistered === true)
  check('会话目录已不在', (await exists(join(sessionsRoot, key, 's1'))) === false)
  check('sidecar 跟着走', await exists(join(storeOf(home), key, 's1', 'sidecar.bin')))
  check('子目录那条没被牵连', await exists(join(sessionsRoot, box.nestedKey, 's4')))
  check('元数据写了 title', JSON.parse(await readFile(join(storeOf(home), key, 's2.json'), 'utf8')).title === '想藏的A')
  check('元数据 mode=folder', JSON.parse(await readFile(join(storeOf(home), key, 's2.json'), 'utf8')).mode === 'folder')

  console.log('\n[4] 锁定期间持久化列表为空')
  const listed = await ctxList(host, sessionsRoot)
  check('只剩子目录那条', listed === 1, String(listed))

  console.log('\n[5] 无密码解锁：全搬回 + 归队')
  const unlocked = await call(routes, 'unlock', {})
  check('解锁 ok', unlocked.ok === true, JSON.stringify(unlocked).slice(0, 200))
  check('恢复 3 条', unlocked.restored === 3, String(unlocked.restored))
  check('目录回到原位', await exists(join(sessionsRoot, key, 's1', 'session.v4.jsonl.zstd')))
  check('3 条都 re-attach', ['s1', 's2', 's3'].every((id) => calls.attached.includes(id)), JSON.stringify(calls.attached))
  check('store 已清空', (await readdir(storeOf(home))).length === 0)

  console.log('\n[6] 再锁一轮：文件集合一致')
  await call(routes, 'lock')
  const files = await readdir(join(storeOf(home), key, 's1'))
  check('文件集合一致', files.sort().join(',') === 'session.v4.jsonl.zstd,sidecar.bin', files.join(','))
  await call(routes, 'unlock', {})

  console.log('\n[7] 解锁遇冲突：不覆盖')
  await call(routes, 'lock')
  await mkdir(join(sessionsRoot, key, 's1'), { recursive: true })
  const conflicted = await call(routes, 'unlock', {})
  check('ok=false', conflicted.ok === false)
  check('conflicts 有 1 条', conflicted.conflicts?.length === 1, JSON.stringify(conflicted.conflicts))
  check('条目仍留在 store', await exists(join(storeOf(home), key, 's1')))
  await rm(join(sessionsRoot, key, 's1'), { recursive: true, force: true })
  await call(routes, 'unlock', {})

  console.log('\n[8] 拒绝把 ~/.dsh 内部目录设为保险箱')
  const forbidden = await call(routes, 'config', { path: join(home, '.dsh') })
  check('path-forbidden', forbidden.code === 'path-forbidden', forbidden.code)

  console.log('\n[9] 有密码：错密码不搬 + 限速')
  await call(routes, 'config', { pin: '1234', pinRequired: true })
  await call(routes, 'lock')
  const wrong = await call(routes, 'unlock', { pin: '9999' })
  check('bad-pin', wrong.code === 'bad-pin', wrong.code)
  check('剩 4 次', wrong.attemptsLeft === 4, String(wrong.attemptsLeft))
  check('目录仍在 store', await exists(join(storeOf(home), key, 's1')))
  let throttled
  for (let attempt = 0; attempt < 6; attempt += 1) throttled = await call(routes, 'unlock', { pin: '0000' })
  check('第 6 次被限速', throttled.code === 'throttled', throttled.code)
  check('带 retryAfterMs', throttled.retryAfterMs > 0)

  console.log('\n[10] 锁定期间关掉密码 = 绕过，必须拒绝')
  const relax = await call(routes, 'config', { pinRequired: false })
  check('bad-pin', relax.code === 'bad-pin', relax.code)
  const relaxOk = await call(routes, 'config', { pinRequired: false, currentPin: '1234' })
  check('给对密码可以关', relaxOk.ok === true, JSON.stringify(relaxOk).slice(0, 120))

  console.log('\n[11] 无密码一键回来')
  const open = await call(routes, 'unlock', {})
  check('不带 pin 也能解锁', open.ok === true, JSON.stringify(open).slice(0, 160))
  check('目录回到原位', await exists(join(sessionsRoot, key, 's1', 'session.v4.jsonl.zstd')))

  console.log('\n[12] 会话粒度：只藏选中的两条，文件夹保留')
  await call(routes, 'config', { scope: 'sessions', selected: ['s2', 's3'] })
  calls.deleted.length = 0
  const partial = await call(routes, 'lock', { titles: { s2: '想藏的A', s3: '想藏的B' } })
  check('上锁 ok', partial.ok === true)
  check('只搬 2 条', partial.moved === 2, String(partial.moved))
  check('scope=sessions', partial.scope === 'sessions')
  check('注册行没删', calls.deleted.length === 0, JSON.stringify(calls.deleted))
  check('s2 不在原位', (await exists(join(sessionsRoot, key, 's2'))) === false)
  check('s1 还在原位', await exists(join(sessionsRoot, key, 's1', 'session.v4.jsonl.zstd')))
  check('s2 元数据 mode=sessions', JSON.parse(await readFile(join(storeOf(home), key, 's2.json'), 'utf8')).mode === 'sessions')
  check('工作区仍认得 s2', state.workspaces[0].sessionIds.includes('s2'), JSON.stringify(state.workspaces[0].sessionIds))

  console.log('\n[13] 只放回一条')
  const one = await call(routes, 'restore', { sessionId: 's2' })
  check('放回 ok', one.ok === true, JSON.stringify(one).slice(0, 160))
  check('s2 回到原位', await exists(join(sessionsRoot, key, 's2', 'session.v4.jsonl.zstd')))
  check('s3 还锁着', await exists(join(storeOf(home), key, 's3')))
  check('还剩 1 条', one.state?.entries?.length === 1, String(one.state?.entries?.length))

  console.log('\n[14] 归档位按原样恢复')
  await call(routes, 'restore', { sessionId: 's3' })
  state.archived.add('s3')
  await call(routes, 'lock')
  calls.archived.length = 0
  calls.unarchived.length = 0
  await call(routes, 'unlock', {})
  check('归档过的仍归档', calls.archived.includes('s3'), JSON.stringify(calls.archived))
  check('没归档的保持不归档', !calls.archived.includes('s1'), JSON.stringify(calls.archived))
  state.archived.clear()

  console.log('\n[15] 整目录模式下有跑不掉的会话：不删注册行')
  await call(routes, 'config', { scope: 'folder', stopRunning: false })
  state.running.set('s1', 'running')
  calls.deleted.length = 0
  const half = await call(routes, 'lock')
  check('partial=true', half.partial === true, JSON.stringify(half).slice(0, 200))
  check('s1 进了 held 队列', (half.held ?? []).some((item) => item.sessionId === 's1'), JSON.stringify(half.held))
  check('没被当成搬失败', !(half.skipped ?? []).some((item) => item.sessionId === 's1'), JSON.stringify(half.skipped))
  check('注册行保留', calls.deleted.length === 0, JSON.stringify(calls.deleted))
  check('s1 还在原位', await exists(join(sessionsRoot, key, 's1')))
  check('s2 已进 store', await exists(join(storeOf(home), key, 's2')))
  check('排了 pendingLock', half.state?.pendingLock === true)
  state.running.clear()
  await call(routes, 'unlock', {})

  console.log('\n[16] 驻留但空闲：直接卸掉，不必归档')
  await call(routes, 'config', { stopRunning: true })
  await call(routes, 'unlock', {})
  state.running.set('s1', 'idle')
  calls.archived.length = 0
  const idleResident = await call(routes, 'lock')
  check('没有跳过', idleResident.skipped.length === 0, JSON.stringify(idleResident.skipped))
  check('空闲会话没有被归档', !calls.archived.includes('s1'), JSON.stringify(calls.archived))
  check('注册行已删', idleResident.unregistered === true)
  check('内存里也没了', state.running.has('s1') === false)
  await call(routes, 'unlock', {})

  console.log('\n[16b] 正在跑：先请它停，再卸再搬')
  state.running.set('s1', 'running')
  calls.archived.length = 0
  const stopped = await call(routes, 'lock')
  check('没有跳过', stopped.skipped.length === 0, JSON.stringify(stopped.skipped))
  check('先归档请它停', calls.archived.includes('s1'), JSON.stringify(calls.archived))
  check('注册行已删', stopped.unregistered === true)
  state.running.clear()
  await call(routes, 'unlock', {})

  console.log('\n[17] 子目录匹配：只认路径前缀，不认字符串前缀')
  // 兄弟目录 `project-other`：字符串前缀命中，路径前缀不该命中。
  const sibling = join(box.root, 'project-other')
  await mkdir(sibling, { recursive: true })
  const siblingKey = '--project-other--'
  state.sessions.push({ id: 's5', cwd: sibling, key: siblingKey, title: '隔壁目录' })
  await mkdir(join(sessionsRoot, siblingKey, 's5'), { recursive: true })
  await writeFile(join(sessionsRoot, siblingKey, 's5', 'session.v4.jsonl.zstd'), 's5\n')

  await call(routes, 'config', { includeSubfolders: true, scope: 'sessions', selected: ['s4', 's5'] })
  const nestedLock = await call(routes, 'lock')
  check('子目录那条被搬走', nestedLock.moved === 1, JSON.stringify(nestedLock.movedIds))
  check('s4 已进 store', await exists(join(storeOf(home), box.nestedKey, 's4')))
  check('隔壁目录没被牵连', await exists(join(sessionsRoot, siblingKey, 's5')))
  await call(routes, 'unlock', {})

  console.log('\n[18] 锁定期间不许改粒度')
  await call(routes, 'config', { scope: 'folder' })
  await call(routes, 'lock')
  const switchScope = await call(routes, 'config', { scope: 'sessions' })
  check('code=locked', switchScope.code === 'locked', switchScope.code)
  await call(routes, 'unlock', {})

  console.log('\n[19] 空选择时拒绝上锁')
  await call(routes, 'config', { scope: 'sessions', selected: [] })
  const empty = await call(routes, 'lock')
  check('empty-selection', empty.code === 'empty-selection', empty.code)

  console.log('\n[20] 带密码时不允许逐条放回')
  await call(routes, 'config', { scope: 'sessions', selected: ['s2'], pin: '4321', currentPin: '1234', pinRequired: true })
  await call(routes, 'lock')
  const blocked = await call(routes, 'restore', { sessionId: 's2' })
  check('pin-required', blocked.code === 'pin-required', blocked.code)
  await call(routes, 'unlock', { pin: '4321' })

  console.log('\n[20b] 解锁不改用户自己的文件夹名')
  await call(routes, 'config', { pinRequired: false })
  const before = state.workspaces.find((w) => w.path === project)
  before.title = '项目 A'
  calls.retitled.length = 0
  await call(routes, 'unlock', {})
  check('标题没被改成保险箱', state.workspaces.find((w) => w.path === project)?.title === '项目 A',
    String(state.workspaces.find((w) => w.path === project)?.title))
  check('根本没调用 setTitle', calls.retitled.length === 0, JSON.stringify(calls.retitled))

  console.log('\n[20c] 整目录锁定后逐条放回：工作区要重建，不能掉进 Ungrouped')
  await call(routes, 'config', { scope: 'folder', selected: [], pinRequired: false })
  calls.created = 0
  await call(routes, 'lock')
  const restoredOne = await call(routes, 'restore', { sessionId: 's1' })
  check('放回 ok', restoredOne.ok === true, JSON.stringify(restoredOne).slice(0, 160))
  check('工作区被重建', calls.created >= 1, String(calls.created))
  check('s1 回到原位', await exists(join(sessionsRoot, key, 's1', 'session.v4.jsonl.zstd')))
  await call(routes, 'unlock', {})

  console.log('\n[20d] 暂存目录 .partial 不算条目')
  await mkdir(join(storeOf(home), key, 'ghost.partial'), { recursive: true })
  await writeFile(join(storeOf(home), key, 'ghost.partial', 'session.v4.jsonl.zstd'), 'x\n')
  const stateAfter = await call(routes, 'state')
  check('没有把 ghost 列进来', !(stateAfter.entries ?? []).some((entry) => entry.sessionId.includes('partial')),
    JSON.stringify((stateAfter.entries ?? []).map((entry) => entry.sessionId)))
  await rm(join(storeOf(home), key, 'ghost.partial'), { recursive: true, force: true })

  console.log('\n[21] 整目录解锁后回到原位，而不是被顶到最上面')
  await call(routes, 'config', { scope: 'folder', selected: [], pinRequired: false, pinnedPaths: [] })
  await call(routes, 'unlock', {})
  const projectIndex = () => state.workspaces.findIndex((w) => w.path === project)
  check('锁定前它在第 1 位', projectIndex() === 0, JSON.stringify(state.workspaces.map((w) => w.path)))
  await call(routes, 'lock')
  const unlocked2 = await call(routes, 'unlock', {})
  check('解锁 ok', unlocked2.ok === true)
  check('还在原位', projectIndex() === 0, JSON.stringify(state.workspaces.map((w) => w.path)))

  console.log('\n[22] 置顶：把最后那个文件夹顶到最前')
  calls.ordered = 0
  const betaPath = join(box.root, 'beta')
  const betaPin = await call(routes, 'config', { pinnedPaths: [betaPath] })
  check('置顶保存 ok', betaPin.ok === true, JSON.stringify(betaPin).slice(0, 120))
  check('beta 现在排第一', state.workspaces[0]?.path === betaPath, JSON.stringify(state.workspaces.map((w) => w.path)))
  check('注册表被写过顺序', calls.ordered > 0, String(calls.ordered))
  check('state 里标了 pinned', (betaPin.state?.workspaces ?? []).some((w) => w.path === betaPath && w.pinned === true))

  console.log('\n[22b] 改成置顶保险箱目录')
  const pinnedResult = await call(routes, 'config', { pinnedPaths: [project] })
  check('它排第一', state.workspaces[0]?.path === project, JSON.stringify(state.workspaces.map((w) => w.path)))
  check('beta 回到普通位置', (pinnedResult.state?.workspaces ?? []).every((w) => w.path !== betaPath || w.pinned === false))

  console.log('\n[23] 置顶的保险箱文件夹解锁后仍在最上面')
  await call(routes, 'lock')
  await call(routes, 'unlock', {})
  check('解锁后仍排第一', state.workspaces[0]?.path === project, JSON.stringify(state.workspaces.map((w) => w.path)))

  console.log('\n[23b] 配置丢了：从 store 自愈出目录')
  const box3 = await sandbox()
  const store3 = join(box3.home, 'session-vault', 'store')
  await mkdir(join(store3, box3.key, 's2'), { recursive: true })
  await writeFile(join(store3, box3.key, 's2', 'session.v4.jsonl.zstd'), 's2\n')
  await writeFile(join(store3, box3.key, 's2.json'), JSON.stringify({
    schema: 1, sessionId: 's2', cwd: box3.project, mode: 'folder', status: 'moved',
    originalDir: join(box3.sessionsRoot, box3.key, 's2'), sessionsRoot: box3.sessionsRoot,
    title: '想藏的A', movedAt: new Date().toISOString(),
  }))
  await rm(join(box3.sessionsRoot, box3.key, 's2'), { recursive: true, force: true })
  const host3 = makeHost(box3)
  await sleep(150)
  const healed = await call(host3.routes, 'state')
  check('配置被重建', healed.configured === true, JSON.stringify({ path: healed.path }).slice(0, 120))
  check('目录推对了', healed.path === box3.project, String(healed.path))
  check('仍然认为已锁定', healed.locked === true)
  await rm(box3.root, { recursive: true, force: true })

  console.log('\n[23c] 路由入口校验：跨站与非 JSON 一律 403')
  const formType = await call(routes, 'state', {}, { 'content-type': 'text/plain;charset=UTF-8' })
  check('text/plain 被拒（sendBeacon 那条路）', formType.status === 403 && formType.code === 'content-type', JSON.stringify({ status: formType.status, code: formType.code }))
  const crossSite = await call(routes, 'state', {}, { origin: 'https://evil.example' })
  check('跨站 Origin 被拒', crossSite.status === 403 && crossSite.code === 'origin', JSON.stringify({ status: crossSite.status, code: crossSite.code }))
  const wrongMarker = await call(routes, 'state', {}, { 'x-session-vault': 'forged' })
  check('伪标记被拒', wrongMarker.status === 403 && wrongMarker.code === 'marker', JSON.stringify({ status: wrongMarker.status, code: wrongMarker.code }))
  const noMarker = await call(routes, 'state', {}, { 'x-session-vault': undefined })
  check('旧页面不带标记仍放行（过渡兼容）', noMarker.status === 200 && noMarker.ok === true, String(noMarker.status))
  const plainCurl = await call(routes, 'state', {}, { 'content-type': 'application/x-www-form-urlencoded' })
  check('表单类型被拒', plainCurl.status === 403 && plainCurl.code === 'content-type', String(plainCurl.status))
  const normal = await call(routes, 'state')
  check('正常请求放行', normal.status === 200 && normal.ok === true, String(normal.status))

  console.log('\n[23e] 运行中且摘不掉：不许先停再发现搬不走')
  const box5 = await sandbox()
  await mkdir(join(box5.home, 'session-vault'), { recursive: true })
  await writeFile(join(box5.home, 'session-vault', 'config.json'), JSON.stringify({
    schema: 1, path: box5.project, title: '保险箱', scope: 'folder', stopRunning: true,
  }))
  const host5 = makeHost(box5)
  await sleep(60)
  host5.state.stuck.add('s1')
  host5.state.running.set('s1', 'running')
  const beforeArchived = host5.calls.archived.length
  const guarded = await call(host5.routes, 'lock')
  check('没有调用 stopActivity', host5.calls.archived.length === beforeArchived, JSON.stringify(host5.calls.archived))
  check('进了 held 队列', (guarded.held ?? []).some((item) => item.sessionId === 's1'), JSON.stringify(guarded.held))
  check('s1 仍在原位', await exists(join(box5.sessionsRoot, box5.key, 's1')))
  await rm(box5.root, { recursive: true, force: true })

  console.log('\n[23d] 宿主持有会话（0.3.0）：锁不动就排队，下次启动补锁')
  const box4 = await sandbox()
  await mkdir(join(box4.home, 'session-vault'), { recursive: true })
  await writeFile(join(box4.home, 'session-vault', 'config.json'), JSON.stringify({
    schema: 1, path: box4.project, title: '保险箱', scope: 'folder',
  }))
  const host4 = makeHost(box4)
  await sleep(60)
  // s1 还在原位、且被宿主持有；其余正常。
  host4.state.stuck.add('s1')
  const partial4 = await call(host4.routes, 'lock')
  check('被占用的记进 held', (partial4.held ?? []).some((item) => item.sessionId === 's1'), JSON.stringify(partial4.held))
  check('没有当作普通跳过', !(partial4.skipped ?? []).some((item) => item.sessionId === 's1'), JSON.stringify(partial4.skipped))
  check('partial=true', partial4.partial === true)
  check('文件夹行保留', host4.calls.deleted.length === 0, JSON.stringify(host4.calls.deleted))
  check('排了 pendingLock', partial4.state?.pendingLock === true)
  check('s1 仍在原位', await exists(join(box4.sessionsRoot, box4.key, 's1')))
  check('其余已进 store', await exists(join(storeOf(box4.home), box4.key, 's2')))

  // 模拟重启：新宿主、没有驻留会话（stuck 清空），boot 应补锁并删掉文件夹行。
  const restarted = makeHost(box4)
  await sleep(200)
  check('重启后 s1 也进了 store', await exists(join(storeOf(box4.home), box4.key, 's1')))
  check('重启后文件夹行被删', restarted.calls.deleted.includes('ws-main'), JSON.stringify(restarted.calls.deleted))
  const afterBoot = await call(restarted.routes, 'state')
  check('pendingLock 已清', afterBoot.pendingLock === false, String(afterBoot.pendingLock))

  await rm(box4.root, { recursive: true, force: true })

  console.log('\n[24] 启动自检：会话粒度的锁定不删文件夹行')
  const box2 = await sandbox()
  const store2 = join(box2.home, 'session-vault', 'store')
  const key2 = box2.key
  // 造一个「会话粒度」的既有条目：s2 已搬进 store，其余还在原位。
  await mkdir(join(store2, key2, 's2'), { recursive: true })
  await writeFile(join(store2, key2, 's2', 'session.v4.jsonl.zstd'), 's2\n')
  await writeFile(join(store2, key2, 's2.json'), JSON.stringify({
    schema: 1, sessionId: 's2', cwd: box2.project, mode: 'sessions', status: 'moved',
    originalDir: join(box2.sessionsRoot, key2, 's2'), sessionsRoot: box2.sessionsRoot,
    movedAt: new Date().toISOString(),
  }))
  await rm(join(box2.sessionsRoot, key2, 's2'), { recursive: true, force: true })
  await mkdir(join(box2.home, 'session-vault'), { recursive: true })
  await writeFile(join(box2.home, 'session-vault', 'config.json'), JSON.stringify({
    schema: 1, path: box2.project, title: '保险箱', scope: 'sessions', selected: ['s2'],
  }))
  const host2 = makeHost(box2)
  await sleep(150)
  const keptWs = host2.state.workspaces.filter((entry) => entry.path === box2.project)
  check('文件夹行还在', keptWs.length === 1, JSON.stringify(host2.state.workspaces.map((w) => w.path)))
  check('没有被误删', host2.calls.deleted.length === 0, JSON.stringify(host2.calls.deleted))
  const state2 = await call(host2.routes, 'state')
  check('state.locked=true', state2.locked === true)
  await rm(box2.root, { recursive: true, force: true })

  console.log('\n[25] 0.4.0：Workspace 没有 .path，目录走 environments.mainDirectory')
  const box6 = await sandbox()
  await mkdir(join(box6.home, 'session-vault'), { recursive: true })
  await writeFile(join(box6.home, 'session-vault', 'config.json'), JSON.stringify({
    schema: 1, path: box6.project, title: '莱万汀', scope: 'sessions',
    selected: ['s2'], pinnedPaths: [box6.project],
  }))
  const host6 = makeHost({ ...box6, v040: true })
  await sleep(80)
  const st6 = await call(host6.routes, 'state')
  check('state 里目录解析出来了', (st6.workspaces ?? []).some((w) => w.path === box6.project), JSON.stringify(st6.workspaces))
  check('置顶也认了', (st6.workspaces ?? []).some((w) => w.path === box6.project && w.pinned === true))
  check('置顶排到了第一', host6.state.workspaces[0].id !== undefined
    && host6.state.workspaces[0].path === box6.project, JSON.stringify(host6.state.workspaces.map((w) => w.path)))
  const locked6 = await call(host6.routes, 'lock', { titles: { s2: '想藏的A' } })
  check('会话粒度上锁 ok', locked6.ok === true && locked6.moved === 1, JSON.stringify(locked6).slice(0, 140))
  const unlocked6 = await call(host6.routes, 'unlock', {})
  check('解锁 ok', unlocked6.ok === true, JSON.stringify(unlocked6).slice(0, 140))
  check('detach + attach 都发生了', host6.calls.detached.includes('s2') && host6.calls.attached.includes('s2'),
    JSON.stringify({ detached: host6.calls.detached, attached: host6.calls.attached }))
  check('s2 回到成员列表', host6.state.workspaces.some((w) => w.sessionIds.includes('s2')))
  await rm(box6.root, { recursive: true, force: true })

  await rm(box.root, { recursive: true, force: true })
  console.log(failures === 0 ? '\n全部通过\n' : `\n${failures} 项失败\n`)
  if (failures > 0) process.exitCode = 1
}

/** 用宿主的持久化面数一下当前能列出多少条会话。 */
async function ctxList(host, sessionsRoot) {
  let count = 0
  for (const session of host.state.sessions) {
    if (await exists(join(sessionsRoot, session.key, session.id))) count += 1
  }
  return count
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
