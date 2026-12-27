/**
 * 「会话保险箱」客户端半部。
 *
 * 三个座位：
 *  - `sidebar.footer.action`  头像/设置旁的锁形入口
 *  - `shell.overlay`          4 格 PIN 浮层
 *  - `settings.section`       「会话保险箱」设置页
 *
 * 所有真值都在宿主：这里只发同源 POST，读回一份 state。
 * 上锁/解锁之后除了刷新自己，还要 `ctx.sessions.refresh()`——
 * `session.list` 是拉取式的，宿主不会主动推「有会话凭空消失」。
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-hide',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    // ── 文案 ──────────────────────────────────────────────────────────────
    const DICTS = {
      zh: {
        'action.lock': '上锁',
        'action.confirm': '确认上锁',
        'action.unlock': '解锁',
        'action.setup': '配置会话保险箱',
        'action.locked': '会话保险箱已上锁',
        'panel.title': '会话保险箱',
        'panel.subtitle': '输入 4 位密码，文件夹回来',
        'panel.hint': '只挡鼠标，不加密数据。',
        'panel.close': '关闭',
        'panel.delete': '删除',
        'panel.backspace': '退格',
        'panel.busy': '正在搬…',
        'panel.throttled': '错误太多次，{s} 秒后再试',
        'panel.unconfigured': '还没配置。打开「设置 → 会话保险箱」，选一个文件夹。',
        'panel.emptySelection': '还没勾要藏的对话。设置 → 会话保险箱 → 要藏的对话。',
        'scope.folder': '整个文件夹',
        'scope.sessions': '选中的对话',
        'scope.hint': '整个文件夹：锁上后文件夹行消失。选中的对话：文件夹留着，只有勾了的那几条不见。',
        'picker.title': '要藏的对话',
        'picker.lead': '勾选之后点上锁才生效；选择会记住，下次不用再挑。',
        'picker.search': '搜索对话',
        'picker.all': '全选可见',
        'picker.none': '清空',
        'picker.selected': '已选 {n} 条',
        'picker.empty': '这个目录下没有可选的对话。',
        'picker.untitled': '未命名对话',
        'picker.running': '运行中',
        'picker.restore': '放回',
        'picker.hidden': '已隐藏',
        'picker.hiddenNone': '没有藏起来的对话。',
        'picker.restoreBlocked': '开着密码时只能整体解锁，不能逐条放回。',
        'error.empty-selection': '还没勾要藏的对话。',
        'error.pin-required': '开着密码时请用密码解锁。',
        'error.bad-request': '参数不对。',
        'error.unknown': '找不到这一条。',
        'error.invalid-path': '路径不对。',
        'panel.noPin': '还没设置密码。',
        'settings.title': '会话保险箱',
        'settings.lead': '选一个文件夹（或只选几条对话），需要的话再加 4 位密码。上锁后它们从侧栏消失，解锁原样回来。',
        'settings.path': '目录',
        'settings.pathPlaceholder': 'D:\\私人',
        'settings.pick': '选择…',
        'settings.pickFailed': '系统选择器不可用，直接填路径即可。',
        'settings.pathHint': '必须是已存在的文件夹。会话按创建时的工作目录归属。',
        'settings.titleLabel': '文件夹显示名',
        'settings.scope': '粒度',
        'settings.subfolders': '连带子文件夹一起匹配',
        'ws.title': '工作文件夹',
        'ws.hint': '置顶的排在最前。保险箱解锁后会回到它原来的位置，不会跑到最上面——除非它自己就是置顶的。',
        'ws.none': '还没有工作文件夹。',
        'ws.pin': '置顶',
        'ws.pinned': '已置顶',
        'settings.confirmLock': '上锁前二次确认',
        'settings.confirmLockHint': '关着就是单击即锁（防手滑才开）。',
        'settings.pin': '4 位密码',
        'settings.pinAgain': '再输一次',
        'settings.savePin': '保存密码',
        'settings.pinMismatch': '两次输入不一致。',
        'settings.pinSaved': '密码已保存。',
        'settings.saved': '已保存。',
        'settings.pinHint': '这是社交边界，不是数据边界：正文仍是明文，本地工具一律可绕。留空就是「一键隐身」，不要密码。',
        'settings.pinRequired': '解锁需要密码',
        'settings.pinRequiredHint': '关着就是一点即回。开着才有 4 格密码和限速。',
        'settings.stopRunning': '锁定时停止正在跑的回复',
        'settings.stopRunningHint': '不停的话它的文件句柄还在，搬不动，只能跳过——那条对话就会露在侧栏里。',
        'settings.pinCurrent': '当前密码',
        'settings.pinCurrentHint': '改密码要先证明你是原来的主人。',
        'settings.autoLock': '自动上锁',
        'settings.minutes': '分钟（0 = 关）',
        'settings.lockOnBoot': '启动时自动上锁',
        'settings.lockOnBootHint': '关掉只损失「崩溃后回锁」，已解锁状态会保持到下次上锁。',
        'settings.status': '状态',
        'settings.locked': '已上锁',
        'settings.unlocked': '已解锁',
        'settings.count': '{n} 条会话在保险箱里',
        'settings.lockNow': '立即上锁',
        'settings.unlockNow': '解锁',
        'settings.rescue': '急救',
        'settings.rescueText': '密码忘了不等于数据丢了。保险箱里的会话只是被搬到了另一个目录，结构本身就是复原地图。',
        'settings.copyRescue': '复制复原命令',
        'settings.copied': '已复制',
        'settings.home': '数据目录',
        'error.unconfigured': '还没配置目录或密码。',
        'error.no-pin': '还没设置密码。',
        'error.bad-pin': '密码不对。',
        'error.throttled': '错误太多次，等一会儿。',
        'error.path-missing': '目录不存在。',
        'error.path-forbidden': '不能选 DSH 自己的目录。',
        'error.locked': '锁定期间不能改目录。',
        'error.busy': '上一个操作还没结束。',
        'error.conflict': '有会话的原位置被占用了，没有覆盖。',
        'error.storage': '磁盘操作失败，日志里有原因。',
        'error.failed': '操作没成功。',
        'error.invalid-pin': '密码要 4 位数字。',
        'error.no-location': '找不到这条会话的目录。',
        'error.move-failed': '搬移失败，磁盘拒绝了。',
        'error.no-root': '找不到会话根目录。',
        'error.unsupported': '这个 DSH 版本不支持该操作。',
        'error.pick-failed': '系统选择器打不开，直接填路径。',
        'error.origin': '请求来源不对。',
        'error.too-large': '请求太大了。',
        'panel.partial': '有 {n} 条没锁上（还在跑或搬不动），文件夹行先保留。',
        'panel.held': '有 {n} 条被 DSH 占着（本次打开过），已排队：下次启动时自动锁上。',
        'settings.pendingLock': '已排队：下次启动时自动完成这次上锁。',
        'panel.attempts': '还剩 {n} 次。',
      },
      en: {
        'action.lock': 'Lock',
        'action.confirm': 'Confirm lock',
        'action.unlock': 'Unlock',
        'action.setup': 'Set up the Session Vault',
        'action.locked': 'Session Vault is locked',
        'panel.title': 'Session Vault',
        'panel.subtitle': 'Enter the 4-digit PIN to bring the folder back',
        'panel.hint': 'A social boundary, not encryption.',
        'panel.close': 'Close',
        'panel.delete': 'Delete',
        'panel.backspace': 'Backspace',
        'panel.busy': 'Moving…',
        'panel.throttled': 'Too many attempts, retry in {s}s',
        'panel.unconfigured': 'Not configured yet. Open Settings → Session Vault and pick a folder.',
        'panel.emptySelection': 'Nothing selected yet. Settings → Session Vault → conversations to hide.',
        'scope.folder': 'Whole folder',
        'scope.sessions': 'Selected conversations',
        'scope.hint': 'Whole folder: the folder row disappears. Selected: the folder stays, only the checked rows vanish.',
        'picker.title': 'Conversations to hide',
        'picker.lead': 'They hide when you lock; the selection is remembered.',
        'picker.search': 'Search conversations',
        'picker.all': 'Select visible',
        'picker.none': 'Clear',
        'picker.selected': '{n} selected',
        'picker.empty': 'No conversations under this directory.',
        'picker.untitled': 'Untitled conversation',
        'picker.running': 'running',
        'picker.restore': 'Restore',
        'picker.hidden': 'Hidden',
        'picker.hiddenNone': 'Nothing is hidden.',
        'picker.restoreBlocked': 'With a PIN set, only a full unlock restores anything.',
        'error.empty-selection': 'Nothing is selected.',
        'error.pin-required': 'Unlock with the PIN instead.',
        'error.bad-request': 'Malformed request.',
        'error.unknown': 'That entry is gone.',
        'error.invalid-path': 'That path is not valid.',
        'panel.noPin': 'No PIN set yet.',
        'settings.title': 'Session Vault',
        'settings.lead': 'Pick a folder (or just a few conversations) and add a 4-digit PIN if you want one. While locked they leave the sidebar; unlocking brings them back.',
        'settings.path': 'Directory',
        'settings.pathPlaceholder': 'D:\\private',
        'settings.pick': 'Choose…',
        'settings.pickFailed': 'The system picker is unavailable; type the path instead.',
        'settings.pathHint': 'Must be an existing folder. Sessions belong to it by their working directory.',
        'settings.titleLabel': 'Folder title',
        'settings.scope': 'Scope',
        'settings.subfolders': 'Include subfolders',
        'ws.title': 'Folders',
        'ws.hint': 'Pinned folders lead. An unlocked vault folder returns to its previous position, unless it is pinned itself.',
        'ws.none': 'No folders yet.',
        'ws.pin': 'Pin',
        'ws.pinned': 'Pinned',
        'settings.confirmLock': 'Confirm before locking',
        'settings.confirmLockHint': 'Off means a single click locks.',
        'settings.pin': '4-digit PIN',
        'settings.pinAgain': 'Repeat',
        'settings.savePin': 'Save PIN',
        'settings.pinMismatch': 'The two entries differ.',
        'settings.pinSaved': 'PIN saved.',
        'settings.saved': 'Saved.',
        'settings.pinHint': 'Leave it empty for one-click hiding; a social boundary, not a data boundary.',
        'settings.pinRequired': 'PIN required to unlock',
        'settings.pinRequiredHint': 'Off means one click brings it back.',
        'settings.stopRunning': 'Stop running replies when locking',
        'settings.stopRunningHint': 'A running session holds its files open, so it can only be skipped — and stays visible.',
        'settings.pinCurrent': 'Current PIN',
        'settings.pinCurrentHint': 'Changing it proves you own the old one.',
        'settings.autoLock': 'Auto-lock',
        'settings.minutes': 'minutes (0 = off)',
        'settings.lockOnBoot': 'Lock on startup',
        'settings.lockOnBootHint': 'Off only loses the re-lock after a crash.',
        'settings.status': 'Status',
        'settings.locked': 'Locked',
        'settings.unlocked': 'Unlocked',
        'settings.count': '{n} session(s) in the vault',
        'settings.lockNow': 'Lock now',
        'settings.unlockNow': 'Unlock',
        'settings.rescue': 'Rescue',
        'settings.rescueText': 'A forgotten PIN is not lost data. Vaulted sessions were only moved to another directory, and that structure is the restore map.',
        'settings.copyRescue': 'Copy restore command',
        'settings.copied': 'Copied',
        'settings.home': 'Data directory',
        'error.unconfigured': 'No directory or PIN configured.',
        'error.no-pin': 'No PIN set.',
        'error.bad-pin': 'Wrong PIN.',
        'error.throttled': 'Too many attempts, wait a moment.',
        'error.path-missing': 'That directory does not exist.',
        'error.path-forbidden': 'DSH\'s own directories are refused.',
        'error.locked': 'The directory cannot change while locked.',
        'error.busy': 'A previous operation is still running.',
        'error.conflict': 'An original location is occupied; nothing was overwritten.',
        'error.storage': 'A disk operation failed; see the log.',
        'error.failed': 'The operation did not succeed.',
        'error.invalid-pin': 'The PIN must be 4 digits.',
        'error.no-location': 'No directory for that conversation.',
        'error.move-failed': 'The move was refused by the disk.',
        'error.no-root': 'The session root could not be located.',
        'error.unsupported': 'This DSH version does not support that.',
        'error.pick-failed': 'The system picker failed; type the path.',
        'error.origin': 'Unexpected request origin.',
        'error.too-large': 'The request is too large.',
        'panel.partial': '{n} conversation(s) stayed (running or unmovable); the folder row is kept.',
        'panel.held': '{n} conversation(s) are still held by DSH (opened this run) and are queued to lock on next start.',
        'settings.pendingLock': 'Queued: this lock completes on the next start.',
        'panel.attempts': '{n} attempt(s) left.',
      },
    }

    let localeRef = null

    function tr(key, params) {
      let id = 'zh'
      try {
        const locale = localeRef
        if (locale !== null && typeof locale.getLocale === 'function') {
          const snap = locale.getLocale()
          if (snap !== undefined && snap !== null && snap.active === 'en') id = 'en'
        }
      }
      catch {
        /* 读不到就按中文 */
      }
      const dict = DICTS[id] ?? DICTS.zh
      let text = dict[key]
      if (typeof text !== 'string') text = DICTS.zh[key]
      if (typeof text !== 'string') text = key
      if (params !== undefined && params !== null) {
        text = text.replace(/\{(\w+)\}/g, (_all, name) => {
          const value = params[name]
          return value === undefined || value === null ? '' : String(value)
        })
      }
      return text
    }

    function errorText(code) {
      const key = `error.${typeof code === 'string' && code !== '' ? code : 'failed'}`
      return tr(key)
    }

    // ── 共享 store ────────────────────────────────────────────────────────
    const store = {
      snap: { ready: false, state: null, error: null, errorCode: null, panel: null, busy: false },
      listeners: new Set(),
    }

    function publish(patch) {
      store.snap = { ...store.snap, ...patch }
      for (const listener of [...store.listeners]) {
        try {
          listener()
        }
        catch {
          /* 一个订阅者炸了不该拖垮别人 */
        }
      }
    }

    function subscribe(listener) {
      store.listeners.add(listener)
      return () => store.listeners.delete(listener)
    }

    const useSnapshot = typeof React.useSyncExternalStore === 'function'
      ? () => React.useSyncExternalStore(subscribe, () => store.snap)
      : () => {
        const [snap, setSnap] = React.useState(store.snap)
        React.useEffect(() => subscribe(() => setSnap(store.snap)), [])
        return snap
      }

    let clientCtx = null

    /**
     * 会话列表是拉取式的 store：订阅一次，全插件共用。
     * 选择器要的是「用户此刻在侧栏看到的样子」，所以直接用客户端快照，不另开一条宿主通道。
     */
    function wireSessionList(ctx) {
      let list
      try {
        list = ctx.sessions?.list
      }
      catch {
        return () => {}
      }
      if (list === null || list === undefined || typeof list.getSnapshot !== 'function') return () => {}
      const read = () => {
        try {
          publish({ sessionList: list.getSnapshot() })
        }
        catch {
          /* 快照读失败就保持上一次 */
        }
      }
      read()
      const off = typeof list.subscribe === 'function' ? list.subscribe(read) : null
      return () => {
        if (typeof off === 'function') off()
      }
    }

    function api(handle, body) {
      return fetch(`/session-vault/${handle}`, {
        method: 'POST',
        // 自定义头会强制 preflight：跨站网页拿不到这个头，也就调不动这些路由。
        headers: { 'content-type': 'application/json', 'x-session-vault': '1' },
        body: JSON.stringify(body ?? {}),
        cache: 'no-store',
      })
        .then((response) => response.json().catch(() => null))
        .catch(() => null)
    }

    /** 列表是拉取式的：搬完必须自己再拉一次，否则侧栏还留着旧快照。 */
    function refreshSessions() {
      try {
        const sessions = clientCtx?.sessions
        if (sessions !== null && sessions !== undefined && typeof sessions.refresh === 'function') {
          return sessions.refresh() ?? null
        }
      }
      catch {
        /* 刷新失败最多晚一拍 */
      }
      return null
    }

    async function refresh() {
      const result = await api('state')
      if (result !== null && result.ok === true) {
        publish({ ready: true, state: result, error: null, errorCode: null })
        return result
      }
      if (result !== null && typeof result.code === 'string') {
        publish({ ready: true, errorCode: result.code, error: errorText(result.code) })
      }
      return result
    }

    async function doLock(options) {
      if (store.snap.busy === true) return null
      publish({ busy: true, error: null, errorCode: null })
      const body = { titles: titlesForLock(store.snap) }
      if (options !== null && options !== undefined && options.auto === true) body.auto = true
      const result = await api('lock', body)
      publish({ busy: false })
      if (result !== null && result.ok === true) {
        await refresh()
        refreshSessions()
        const held = result.held?.length ?? 0
        const skipped = result.skipped?.length ?? 0
        if (held > 0) publish({ panel: 'notice', notice: 'held', skipped: held })
        else if (result.partial === true || skipped > 0) {
          publish({ panel: 'notice', notice: 'partial', skipped })
        }
        return result
      }
      const code = result?.code ?? 'failed'
      publish({ errorCode: code, error: errorText(code) })
      // 密码浮层里自己会显示错误；其余入口（侧栏锁按钮）必须有反馈，否则点了没反应。
      if (store.snap.panel !== 'pin') publish({ panel: 'notice', notice: 'error' })
      return result
    }

    async function doUnlock(pin) {
      if (store.snap.busy === true) return null
      publish({ busy: true, error: null, errorCode: null })
      const result = await api('unlock', { pin })
      publish({ busy: false })
      if (result !== null && result.ok === true) {
        await refresh()
        refreshSessions()
        publish({ panel: null, error: null, errorCode: null })
        return result
      }
      const code = result?.code ?? 'failed'
      publish({ errorCode: code, error: errorText(code), attemptsLeft: result?.attemptsLeft })
      if (store.snap.panel !== 'pin') publish({ panel: 'notice', notice: 'error' })
      return result
    }

    async function doRestore(sessionId) {
      const result = await api('restore', { sessionId })
      if (result !== null && result.ok === true) {
        await refresh()
        refreshSessions()
      }
      else {
        const code = result?.code ?? 'failed'
        publish({ errorCode: code, error: errorText(code) })
        await refresh()
        refreshSessions()
      }
      return result
    }

    /** 头部里没有 title 字段：上锁时由客户端把它此刻看到的标题带过去。 */
    function titlesForLock(snap) {
      const map = {}
      const list = snap.sessionList
      if (list === null || list === undefined || list.byId === undefined) return map
      const rows = candidateSessions(snap)
      const selected = new Set(Array.isArray(snap.state?.selected) ? snap.state.selected : [])
      const scoped = snap.state?.scope === 'sessions' ? rows.filter((row) => selected.has(row.id)) : rows
      // 标题只是给「已隐藏」列表看的；表太大反而撑爆请求体，宁可少带。
      for (const row of scoped.slice(0, 400)) {
        map[row.id] = String(row.title ?? row.displayTitle ?? '').slice(0, 200)
      }
      return map
    }

    async function doSaveConfig(patch) {
      const result = await api('config', patch)
      if (result !== null && result.ok === true && result.state !== undefined) {
        publish({ state: result.state, error: null, errorCode: null })
      }
      else {
        const code = result?.code ?? 'failed'
        publish({ errorCode: code, error: errorText(code) })
      }
      return result
    }

    // ── 样式 ──────────────────────────────────────────────────────────────
    const CSS = `
.sv-action {
  display: inline-flex; align-items: center; justify-content: center;
  width: 32px; height: 32px; border-radius: 8px;
  border: 1px solid transparent; background: transparent;
  color: var(--dsw-alias-label-secondary); cursor: pointer;
}
.sv-action:hover {
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent);
  color: var(--dsw-alias-label-primary);
}
.sv-action[data-locked="true"] { color: var(--dsw-alias-brand-primary); }
.sv-action[data-confirm="true"] {
  width: auto; padding: 0 10px; gap: 6px; font-size: 12px;
  border-color: var(--dsw-alias-border-l2); color: var(--dsw-alias-state-warn-primary);
}
.sv-action:disabled { opacity: .5; cursor: default; }

.sv-scrim {
  position: fixed; inset: 0; z-index: 60;
  display: grid; place-items: center;
  background: rgb(0 0 0 / .38);
  pointer-events: auto;
}
.sv-panel {
  width: 320px; padding: 20px 20px 18px; border-radius: 16px;
  background: var(--dsw-alias-bg-overlay);
  border: 1px solid var(--dsw-alias-border-l1);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 24px 60px rgb(0 0 0 / .28);
}
.sv-panel-head { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 16px; }
.sv-panel-glyph {
  width: 34px; height: 34px; flex: 0 0 34px; border-radius: 10px;
  display: grid; place-items: center;
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-brand-primary);
}
.sv-panel-title { font-size: 15px; font-weight: 600; line-height: 1.3; margin: 0; }
.sv-panel-sub { font-size: 12px; color: var(--dsw-alias-label-secondary); margin: 2px 0 0; }
.sv-close {
  margin-left: auto; width: 26px; height: 26px; border: 0; border-radius: 7px;
  background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; font-size: 16px;
}
.sv-close:hover {
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent);
  color: var(--dsw-alias-label-primary);
}

.sv-dots { display: flex; gap: 10px; justify-content: center; margin: 4px 0 14px; }
.sv-dot {
  width: 44px; height: 52px; border-radius: 12px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  display: grid; place-items: center;
  font-size: 22px; line-height: 1; color: var(--dsw-alias-label-primary);
}
.sv-dot[data-filled="true"] { border-color: var(--dsw-alias-brand-primary); }
.sv-dots[data-shake="true"] { animation: sv-shake .3s ease; }
@keyframes sv-shake {
  0%,100% { transform: translateX(0); }
  25% { transform: translateX(-6px); }
  75% { transform: translateX(6px); }
}
.sv-keys { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.sv-key {
  height: 44px; border-radius: 10px; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-size: 17px; font-variant-numeric: tabular-nums;
}
.sv-key:hover { border-color: var(--dsw-alias-border-l2); }
.sv-key:active { background: var(--dsw-alias-bg-layer-2); }
.sv-key[data-flat="true"] { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.sv-note { font-size: 12px; line-height: 1.6; margin: 12px 0 0; color: var(--dsw-alias-label-secondary); }
.sv-error { font-size: 12px; margin: 10px 0 0; color: var(--dsw-alias-state-error-primary); min-height: 16px; }

.sv-section { display: flex; flex-direction: column; gap: 18px; padding-bottom: 40px; width: 100%; max-width: 720px; }
.sv-h2 { font-size: 18px; font-weight: 600; margin: 0; }
.sv-lead { font-size: 13px; line-height: 1.7; margin: 0; color: var(--dsw-alias-label-secondary); }
.sv-card {
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1); padding: 14px 16px;
  display: flex; flex-direction: column; gap: 12px;
}
.sv-card-title { font-size: 13px; font-weight: 600; margin: 0; }
.sv-field { display: flex; flex-direction: column; gap: 6px; }
.sv-label { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.sv-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.sv-line > * { min-width: 0; }
.sv-input {
  flex: 1 1 auto; min-width: 0; height: 32px; padding: 0 10px;
  border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary);
  font-size: 13px; outline: none;
}
.sv-input:focus { border-color: var(--dsw-alias-brand-primary); }
.sv-input[data-pin="true"] { flex: 0 0 88px; letter-spacing: .35em; text-align: center; }
.sv-input[data-number="true"] { flex: 0 0 72px; text-align: center; }
.sv-btn {
  height: 32px; padding: 0 12px; border-radius: 8px; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary);
  font-size: 13px; white-space: nowrap;
}
.sv-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-overlay); }
/* 强调色只用作「文字 + 描边 + 极淡底色」：brand 在深色主题里是近白色（rgb 249,250,251），
   拿它当填充再配白字就是白底白字——这正是上一版瞎掉的原因。 */
.sv-btn[data-primary="true"] {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, var(--dsw-alias-bg-layer-1));
  border-color: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-brand-primary);
  font-weight: 500;
}
.sv-btn[data-primary="true"]:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 18%, var(--dsw-alias-bg-layer-1));
}
.sv-btn:disabled { opacity: .45; cursor: default; }
.sv-hint { font-size: 11px; line-height: 1.6; margin: 0; color: var(--dsw-alias-label-secondary); }
.sv-switch {
  position: relative; width: 40px; height: 22px; border-radius: 999px; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2);
}
.sv-switch[data-on="true"] {
  background: var(--dsw-alias-state-business-primary);
  border-color: var(--dsw-alias-state-business-primary);
}
.sv-switch::after {
  content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px;
  border-radius: 50%; background: var(--dsw-alias-bg-layer-1); transition: transform .15s ease;
}
.sv-switch[data-on="true"]::after { transform: translateX(18px); }
.sv-line { display: flex; align-items: center; gap: 10px; justify-content: space-between; }
.sv-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; word-break: break-all; }
.sv-ok { color: var(--dsw-alias-state-success-primary); }
.sv-btn-sm { height: 26px; padding: 0 10px; font-size: 12px; }
.sv-pick-list {
  display: flex; flex-direction: column; gap: 2px;
  max-height: 300px; overflow-y: auto;
  border-top: 1px solid var(--dsw-alias-border-l1);
  padding-top: 6px;
}
.sv-pick {
  display: flex; align-items: center; gap: 10px;
  padding: 6px 8px; border-radius: 8px; cursor: pointer;
}
.sv-pick:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent); }
/* 选中行用强调色淡染：深色下是极淡白、浅色下是极淡黑，两套主题都成立 */
.sv-pick[data-on="true"] {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, transparent);
}
.sv-pick input[type="checkbox"] { flex: 0 0 auto; width: 14px; height: 14px; accent-color: var(--dsw-alias-state-business-primary); }
.sv-pick-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; flex: 1 1 auto; }
.sv-pick-title { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sv-pick-meta { font-size: 11px; color: var(--dsw-alias-label-secondary); }
`

    function installStyles() {
      const element = document.createElement('style')
      element.setAttribute('data-session-vault', '')
      element.textContent = CSS
      document.head.appendChild(element)
      return () => element.remove()
    }

    // ── 图标 ──────────────────────────────────────────────────────────────
    function LockGlyph({ open, size }) {
      const s = size ?? 18
      return h('svg', {
        width: s, height: s, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8,
        strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      },
      h('rect', { x: 4, y: 10.5, width: 16, height: 10.5, rx: 2.5 }),
      open
        ? h('path', { d: 'M8 10.5V7a4 4 0 0 1 7.6-1.7' })
        : h('path', { d: 'M8 10.5V7a4 4 0 0 1 8 0v3.5' }))
    }

    // ── PIN 浮层 ──────────────────────────────────────────────────────────
    function PinPad() {
      const snap = useSnapshot()
      const [digits, setDigits] = useStateDigits()
      const [shake, setShake] = useStateBool(false)
      const [countdown, setCountdown] = useCountdown()
      const busy = snap.busy === true
      const throttledUntil = snap.throttledUntil ?? 0

      const submit = React.useCallback(async (value) => {
        if (value.length !== 4) return
        const result = await doUnlock(value)
        if (result === null) return
        if (result.ok !== true) {
          setShake(true)
          setTimeout(() => setShake(false), 320)
          setDigits('')
          if (result.code === 'throttled' && typeof result.retryAfterMs === 'number') {
            publish({ throttledUntil: Date.now() + result.retryAfterMs })
          }
        }
      }, [setDigits, setShake])

      const push = React.useCallback((digit) => {
        if (busy) return
        if (Date.now() < throttledUntil) return
        if (digits.length >= 4) return
        const next = digits + digit
        setDigits(next)
        // 副作用放在 updater 外面：updater 必须是纯的，StrictMode 下会被调用两次。
        if (next.length === 4) void submit(next)
      }, [busy, digits, setDigits, submit, throttledUntil])

      const back = React.useCallback(() => {
        setDigits((current) => current.slice(0, -1))
      }, [setDigits])

      React.useEffect(() => {
        function onKey(event) {
          if (event.key === 'Escape') {
            publish({ panel: null, error: null, errorCode: null })
            return
          }
          if (/^[0-9]$/.test(event.key)) {
            event.preventDefault()
            push(event.key)
            return
          }
          if (event.key === 'Backspace') {
            event.preventDefault()
            back()
          }
        }
        window.addEventListener('keydown', onKey, true)
        return () => window.removeEventListener('keydown', onKey, true)
      }, [back, push])

      const seconds = Math.max(0, Math.ceil((throttledUntil - countdown) / 1000))
      const base = snap.error === null || snap.error === undefined
        ? (seconds > 0 ? tr('panel.throttled', { s: seconds }) : '')
        : snap.error
      const left = typeof snap.attemptsLeft === 'number' && snap.attemptsLeft > 0 && snap.attemptsLeft <= 2
        ? ` ${tr('panel.attempts', { n: snap.attemptsLeft })}`
        : ''
      const message = `${base}${left}`

      return h('div', {
        className: 'sv-scrim',
        onMouseDown: (event) => {
          if (event.target === event.currentTarget) publish({ panel: null, error: null, errorCode: null })
        },
      }, h('div', {
        className: 'sv-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('panel.title'),
      }, [
        h('div', { key: 'head', className: 'sv-panel-head' }, [
          h('div', { key: 'glyph', className: 'sv-panel-glyph' }, h(LockGlyph, { size: 18 })),
          h('div', { key: 'text' }, [
            h('p', { key: 't', className: 'sv-panel-title' }, tr('panel.title')),
            h('p', { key: 's', className: 'sv-panel-sub' }, tr('panel.subtitle')),
          ]),
          h('button', {
            key: 'close', className: 'sv-close', 'aria-label': tr('panel.close'),
            onClick: () => publish({ panel: null, error: null, errorCode: null }),
          }, '×'),
        ]),
        h('div', { key: 'dots', className: 'sv-dots', 'data-shake': shake === true }, [0, 1, 2, 3].map((index) =>
          h('div', {
            key: index,
            className: 'sv-dot',
            'data-filled': digits.length > index,
          }, digits.length > index ? '•' : ''))),
        h('div', { key: 'keys', className: 'sv-keys' }, [
          ...['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) =>
            h('button', { key: digit, className: 'sv-key', onClick: () => push(digit), disabled: busy }, digit)),
          h('button', {
            key: 'back', className: 'sv-key', 'data-flat': 'true',
            onClick: back, disabled: busy, 'aria-label': tr('panel.backspace'),
          }, '⌫'),
          h('button', { key: '0', className: 'sv-key', onClick: () => push('0'), disabled: busy }, '0'),
          h('button', {
            key: 'submit', className: 'sv-key', 'data-flat': 'true',
            onClick: () => void submit(digits),
            disabled: busy || digits.length !== 4,
          }, busy ? tr('panel.busy') : '↵'),
        ]),
        h('p', { key: 'err', className: 'sv-error' }, message),
        h('p', { key: 'hint', className: 'sv-note' }, tr('panel.hint')),
      ]))
    }

    function useStateDigits() {
      const [value, setValue] = React.useState('')
      const wrapped = React.useCallback((next) => {
        setValue((current) => (typeof next === 'function' ? next(current) : next))
      }, [])
      return [value, wrapped]
    }

    function useStateBool(initial) {
      const [value, setValue] = React.useState(initial)
      return [value, setValue]
    }

    /** 每秒跳一次的时钟，只为限速倒计时。 */
    function useCountdown() {
      const [now, setNow] = React.useState(Date.now())
      React.useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(timer)
      }, [])
      return [now, setNow]
    }

    // ── 侧栏入口 ──────────────────────────────────────────────────────────
    function LockAction(props) {
      const snap = useSnapshot()
      const [confirm, setConfirm] = React.useState(false)
      const timer = React.useRef(null)
      const state = snap.state

      React.useEffect(() => {
        if (snap.ready === false) void refresh()
      }, [snap.ready])

      React.useEffect(() => {
        if (confirm === false) return undefined
        timer.current = setTimeout(() => setConfirm(false), 3500)
        return () => {
          if (timer.current !== null) clearTimeout(timer.current)
        }
      }, [confirm])

      const locked = state?.locked === true
      const configured = state?.configured === true
      const busy = snap.busy === true

      // 闲置自动上锁：只在「已解锁 + 已配置 + 开了策略」时跑。
      const autoMinutes = Number(state?.autoLockMinutes ?? 0)
      React.useEffect(() => {
        if (!configured || locked || !(autoMinutes > 0)) return undefined
        let last = Date.now()
        const bump = () => {
          last = Date.now()
        }
        const tick = setInterval(() => {
          if (Date.now() - last >= autoMinutes * 60_000) {
            last = Date.now()
            // 自动时温和：宿主会跳过正在跑的会话，而不是把它们停掉。
            void doLock({ auto: true })
          }
        }, 15_000)
        for (const event of ['pointerdown', 'keydown', 'wheel']) {
          window.addEventListener(event, bump, true)
        }
        return () => {
          clearInterval(tick)
          for (const event of ['pointerdown', 'keydown', 'wheel']) {
            window.removeEventListener(event, bump, true)
          }
        }
      }, [autoMinutes, configured, locked])

      const onClick = () => {
        if (busy) return
        if (!configured) {
          publish({ panel: 'notice', notice: null })
          return
        }
        if (locked) {
          // 没开密码：一键隐身、一键回来。开了密码才要排 4 格。
          if (state?.pinRequired === true) publish({ panel: 'pin', error: null, errorCode: null })
          else void doUnlock(undefined)
          return
        }
        if (state?.scope === 'sessions' && (state?.selected?.length ?? 0) === 0) {
          publish({ panel: 'notice', notice: 'emptySelection' })
          return
        }
        // 默认单击即锁；只有开了「二次确认」才走两步。
        if (state?.confirmLock === true && confirm !== true) {
          setConfirm(true)
          return
        }
        setConfirm(false)
        void doLock()
      }

      const label = !configured
        ? tr('action.setup')
        : locked
          ? tr('action.unlock')
          : confirm
            ? tr('action.confirm')
            : tr('action.lock')

      return h('button', {
        className: 'sv-action',
        type: 'button',
        title: locked ? tr('action.locked') : label,
        'aria-label': label,
        'data-locked': locked,
        'data-confirm': confirm,
        disabled: busy,
        onClick,
      }, [
        h(LockGlyph, { key: 'i', open: !locked, size: 18 }),
        confirm ? h('span', { key: 'l' }, label) : null,
      ])
    }

    // ── 提示浮层（未配置时） ───────────────────────────────────────────────
    function NoticePanel() {
      const snap = useSnapshot()
      const notice = snap.notice
      const message = notice === 'emptySelection'
        ? tr('panel.emptySelection')
        : notice === 'error'
          ? (snap.error ?? tr('error.failed'))
          : notice === 'partial'
            ? tr('panel.partial', { n: snap.skipped ?? 0 })
            : notice === 'held'
              ? tr('panel.held', { n: snap.skipped ?? 0 })
            : tr('panel.unconfigured')
      return h('div', {
        className: 'sv-scrim',
        onMouseDown: (event) => {
          if (event.target === event.currentTarget) publish({ panel: null })
        },
      }, h('div', { className: 'sv-panel', role: 'dialog', 'aria-modal': 'true' }, [
        h('div', { key: 'head', className: 'sv-panel-head' }, [
          h('div', { key: 'glyph', className: 'sv-panel-glyph' }, h(LockGlyph, { size: 18 })),
          h('div', { key: 'text' }, [
            h('p', { key: 't', className: 'sv-panel-title' }, tr('panel.title')),
            h('p', { key: 's', className: 'sv-panel-sub' }, message),
          ]),
          h('button', {
            key: 'close', className: 'sv-close', 'aria-label': tr('panel.close'),
            onClick: () => publish({ panel: null }),
          }, '×'),
        ]),
      ]))
    }

    function Overlay() {
      const snap = useSnapshot()
      if (snap.panel === 'pin') return h(PinPad)
      if (snap.panel === 'notice') return h(NoticePanel)
      return null
    }

    // ── 设置页 ────────────────────────────────────────────────────────────
    function Toggle({ on, onChange, label }) {
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': on === true,
        'aria-label': label,
        className: 'sv-switch',
        'data-on': on === true,
        onClick: () => onChange(on !== true),
      })
    }

    /** 短时间：YYYY-MM-DD HH:mm，够认就行。 */
    function shortTime(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return ''
      const date = new Date(ms)
      const pad = (value) => String(value).padStart(2, '0')
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    /**
     * 候选会话 = 客户端列表里 cwd 落在配置目录下的那些。
     * 用 cwd 字符串比对而不是宿主的 realpath：这里只是给用户挑选，
     * 真正的归属匹配在上锁时由宿主按 realpath 决定。
     */
    function candidateSessions(snap) {
      const path = snap.state?.path
      const list = snap.sessionList
      if (typeof path !== 'string' || path === '') return []
      if (list === null || list === undefined || !Array.isArray(list.ids)) return []
      const trim = (value) => value.replace(/[\\/]+$/, '')
      const base = trim(path).toLowerCase()
      const deep = snap.state?.includeSubfolders === true
      const rows = []
      for (const id of list.ids) {
        const summary = list.byId === undefined ? undefined : list.byId[id]
        if (summary === undefined || summary === null) continue
        if (summary.blank === true || summary.origin === 'subagent' || summary.origin === 'side') continue
        if (typeof summary.cwd !== 'string' || summary.cwd === '') continue
        const cwd = trim(summary.cwd).toLowerCase()
        const match = cwd === base || (deep && (cwd.startsWith(`${base}\\`) || cwd.startsWith(`${base}/`)))
        if (!match) continue
        rows.push(summary)
      }
      rows.sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0))
      return rows
    }

    function SessionPicker() {
      const snap = useSnapshot()
      const [query, setQuery] = React.useState('')
      const rows = candidateSessions(snap)
      const selected = new Set(Array.isArray(snap.state?.selected) ? snap.state.selected : [])
      const needle = query.trim().toLowerCase()
      const visible = needle === ''
        ? rows
        : rows.filter((row) => String(row.title ?? row.displayTitle ?? '').toLowerCase().includes(needle))
      const locked = snap.state?.locked === true

      const toggle = (id) => {
        const next = new Set(selected)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        void doSaveConfig({ selected: [...next] })
      }

      return h('div', { className: 'sv-card' }, [
        h('div', { key: 'head', className: 'sv-line' }, [
          h('div', { key: 'l' }, [
            h('p', { key: 'a', className: 'sv-card-title' }, tr('picker.title')),
            h('p', { key: 'b', className: 'sv-hint' }, tr('picker.lead')),
          ]),
          h('span', { key: 'r', className: 'sv-hint' }, tr('picker.selected', { n: selected.size })),
        ]),
        h('div', { key: 'tools', className: 'sv-row' }, [
          h('input', {
            key: 'q', className: 'sv-input', value: query,
            placeholder: tr('picker.search'),
            onChange: (event) => setQuery(event.target.value),
          }),
          h('button', {
            key: 'all', className: 'sv-btn',
            onClick: () => void doSaveConfig({ selected: visible.map((row) => row.id) }),
          }, tr('picker.all')),
          h('button', {
            key: 'none', className: 'sv-btn',
            onClick: () => void doSaveConfig({ selected: [] }),
          }, tr('picker.none')),
        ]),
        rows.length === 0
          ? h('p', { key: 'empty', className: 'sv-hint' }, tr('picker.empty'))
          : h('div', { key: 'list', className: 'sv-pick-list' }, visible.map((row) => h('label', {
            key: row.id,
            className: 'sv-pick',
            'data-on': selected.has(row.id),
          }, [
            h('input', {
              key: 'c',
              type: 'checkbox',
              checked: selected.has(row.id),
              disabled: locked,
              onChange: () => toggle(row.id),
            }),
            h('span', { key: 't', className: 'sv-pick-text' }, [
              h('span', { key: 'a', className: 'sv-pick-title' },
                String(row.title ?? row.displayTitle ?? '').trim() === ''
                  ? tr('picker.untitled')
                  : (row.title ?? row.displayTitle)),
              h('span', { key: 'b', className: 'sv-pick-meta' },
                [shortTime(row.updatedAt), row.running === true ? tr('picker.running') : '']
                  .filter((part) => part !== '').join(' · ')),
            ]),
          ]))),
      ])
    }

    function HiddenList({ entries, canRestore, onRestore }) {
      return h('div', { className: 'sv-card' }, [
        h('div', { key: 'head', className: 'sv-line' }, [
          h('p', { key: 'a', className: 'sv-card-title' }, tr('picker.hidden')),
          h('span', { key: 'b', className: 'sv-hint' }, String(entries.length)),
        ]),
        entries.length === 0
          ? h('p', { key: 'none', className: 'sv-hint' }, tr('picker.hiddenNone'))
          : h('div', { key: 'list', className: 'sv-pick-list' }, entries.map((entry) => h('div', {
            key: entry.sessionId,
            className: 'sv-pick',
          }, [
            h('span', { key: 't', className: 'sv-pick-text' }, [
              h('span', { key: 'a', className: 'sv-pick-title' },
                String(entry.title ?? '').trim() === '' ? tr('picker.untitled') : entry.title),
              h('span', { key: 'b', className: 'sv-pick-meta' },
                [shortTime(Date.parse(entry.movedAt)),
                  entry.mode === 'sessions' ? tr('scope.sessions') : tr('scope.folder')]
                  .filter((part) => part !== '').join(' · ')),
            ]),
            canRestore
              ? h('button', {
                key: 'r', className: 'sv-btn sv-btn-sm',
                onClick: () => void onRestore(entry.sessionId),
              }, tr('picker.restore'))
              : null,
          ]))),
        canRestore || entries.length === 0
          ? null
          : h('p', { key: 'blocked', className: 'sv-hint' }, tr('picker.restoreBlocked')),
      ])
    }

    function SettingsSection() {
      const snap = useSnapshot()
      const state = snap.state
      const [path, setPath] = React.useState('')
      const [title, setTitle] = React.useState('')
      const [pin, setPin] = React.useState('')
      const [pin2, setPin2] = React.useState('')
      const [pin0, setPin0] = React.useState('')
      const [minutes, setMinutes] = React.useState('15')
      const [note, setNote] = React.useState(null)
      const [pickError, setPickError] = React.useState(null)

      React.useEffect(() => {
        if (snap.ready === false) void refresh()
      }, [snap.ready])

      // 宿主状态是权威：每次它变，就把未被编辑过的字段对齐。
      React.useEffect(() => {
        if (state === null || state === undefined) return
        setPath(state.path ?? '')
        setTitle(state.title ?? '')
        setMinutes(String(state.autoLockMinutes ?? 0))
      }, [state])

      const locked = state?.locked === true
      const count = state?.entries?.length ?? 0
      const scope = state?.scope === 'sessions' ? 'sessions' : 'folder'

      const savePath = () => {
        if (path === (state?.path ?? '')) return
        void (async () => {
          const result = await doSaveConfig({ path })
          if (result?.ok === true) setNote({ text: tr('settings.saved'), ok: true })
          else setNote({ text: errorText(result?.code), ok: false })
        })()
      }

      const pick = () => {
        void (async () => {
          const result = await api('pick')
          if (result?.ok !== true) {
            setPickError(errorText(result?.code ?? 'pick-failed'))
            return
          }
          if (typeof result.path !== 'string') {
            // 用户在对话框里点了取消：什么都不用说。
            setPickError(null)
            return
          }
          setPath(result.path)
          const saved = await doSaveConfig({ path: result.path })
          setPickError(saved?.ok === true ? null : errorText(saved?.code ?? 'failed'))
        })()
      }

      const savePin = () => {
        if (pin !== pin2) {
          setNote({ text: tr('settings.pinMismatch'), ok: false })
          return
        }
        if (!/^\d{4}$/.test(pin)) {
          setNote({ text: errorText('invalid-pin'), ok: false })
          return
        }
        if (state?.pinSet === true && !/^\d{4}$/.test(pin0)) {
          setNote({ text: errorText('bad-pin'), ok: false })
          return
        }
        void (async () => {
          const result = await doSaveConfig(state?.pinSet === true
            ? { pin, currentPin: pin0 }
            : { pin })
          if (result?.ok === true) {
            setPin('')
            setPin2('')
            setPin0('')
            setNote({ text: tr('settings.pinSaved'), ok: true })
          }
          else {
            setNote({ text: errorText(result?.code), ok: false })
          }
        })()
      }

      const togglePin = (target) => {
        const current = Array.isArray(state?.pinnedPaths) ? state.pinnedPaths : []
        const key = String(target).toLowerCase()
        const already = current.some((entry) => String(entry).toLowerCase() === key)
        const next = already
          ? current.filter((entry) => String(entry).toLowerCase() !== key)
          : [...current, target]
        void doSaveConfig({ pinnedPaths: next })
      }

      const noteText = note === null ? null : note.text

      const rescueCommand = [
        `$store = "${state?.home ?? ''}\\store"`,
        '$root  = Join-Path (Split-Path (Split-Path $store -Parent) -Parent) "sessions"',
        'Get-ChildItem $store -Directory | ForEach-Object {',
        '  $target = Join-Path $root $_.Name',
        '  New-Item -ItemType Directory -Force -Path $target | Out-Null',
        '  Get-ChildItem $_.FullName -Directory | ForEach-Object { Move-Item $_.FullName (Join-Path $target $_.Name) }',
        '}',
      ].join('\n')

      const copyRescue = () => {
        void (async () => {
          try {
            await navigator.clipboard.writeText(rescueCommand)
            setNote({ text: tr('settings.copied'), ok: true })
          }
          catch {
            setNote({ text: errorText('failed'), ok: false })
          }
        })()
      }

      const seg = (value) => h('button', {
        key: value,
        type: 'button',
        className: 'sv-btn',
        'data-primary': scope === value ? 'true' : undefined,
        disabled: locked,
        onClick: () => void doSaveConfig({ scope: value }),
      }, tr(value === 'sessions' ? 'scope.sessions' : 'scope.folder'))

      return h('section', { className: 'sv-section' }, [
        h('h2', { key: 'h', className: 'sv-h2' }, tr('settings.title')),
        h('p', { key: 'lead', className: 'sv-lead' }, tr('settings.lead')),

        h('div', { key: 'basic', className: 'sv-card' }, [
          h('div', { key: 'f1', className: 'sv-field' }, [
            h('span', { key: 'l', className: 'sv-label' }, tr('settings.path')),
            h('div', { key: 'r', className: 'sv-row' }, [
              h('input', {
                key: 'i', className: 'sv-input', value: path,
                placeholder: tr('settings.pathPlaceholder'),
                disabled: locked,
                onChange: (event) => setPath(event.target.value),
                onBlur: savePath,
              }),
              h('button', { key: 'b', className: 'sv-btn', onClick: pick, disabled: locked }, tr('settings.pick')),
            ]),
            h('p', { key: 'h', className: 'sv-hint' }, pickError ?? tr('settings.pathHint')),
          ]),
          h('div', { key: 'f2', className: 'sv-field' }, [
            h('span', { key: 'l', className: 'sv-label' }, tr('settings.titleLabel')),
            h('input', {
              key: 'i', className: 'sv-input', value: title, maxLength: 40,
              onChange: (event) => setTitle(event.target.value),
              onBlur: () => void doSaveConfig({ title }),
            }),
          ]),
          h('div', { key: 'f3', className: 'sv-field' }, [
            h('span', { key: 'l', className: 'sv-label' }, tr('settings.scope')),
            h('div', { key: 'r', className: 'sv-row' }, [seg('folder'), seg('sessions')]),
            h('p', { key: 'h', className: 'sv-hint' }, tr('scope.hint')),
          ]),
          h('div', { key: 'f4', className: 'sv-line' }, [
            h('span', { key: 'l', className: 'sv-label' }, tr('settings.subfolders')),
            h(Toggle, {
              key: 'r',
              on: state?.includeSubfolders === true,
              label: tr('settings.subfolders'),
              onChange: (next) => void doSaveConfig({ includeSubfolders: next }),
            }),
          ]),
          h('div', { key: 'f5', className: 'sv-line' }, [
            h('div', { key: 'l' }, [
              h('div', { key: 'a', className: 'sv-label' }, tr('settings.confirmLock')),
              h('p', { key: 'b', className: 'sv-hint' }, tr('settings.confirmLockHint')),
            ]),
            h(Toggle, {
              key: 'r',
              on: state?.confirmLock === true,
              label: tr('settings.confirmLock'),
              onChange: (next) => void doSaveConfig({ confirmLock: next }),
            }),
          ]),
        ]),

        scope === 'sessions' && !locked ? h(SessionPicker, { key: 'picker' }) : null,

        (locked || (state?.entries?.length ?? 0) > 0)
          ? h(HiddenList, {
            key: 'hidden',
            entries: state?.entries ?? [],
            canRestore: state?.pinRequired !== true && locked,
            onRestore: (sessionId) => {
              void (async () => {
                const result = await doRestore(sessionId)
                if (result?.ok !== true) {
                  setNote({ text: errorText(result?.code), ok: false })
                }
              })()
            },
          })
          : null,

        h('div', { key: 'folders', className: 'sv-card' }, [
          h('div', { key: 'head', className: 'sv-line' }, [
            h('div', { key: 'l' }, [
              h('p', { key: 'a', className: 'sv-card-title' }, tr('ws.title')),
              h('p', { key: 'b', className: 'sv-hint' }, tr('ws.hint')),
            ]),
          ]),
          (state?.workspaces?.length ?? 0) === 0
            ? h('p', { key: 'none', className: 'sv-hint' }, tr('ws.none'))
            : h('div', { key: 'list', className: 'sv-pick-list' }, state.workspaces.map((workspace) => h('div', {
              key: workspace.id,
              className: 'sv-pick',
              'data-on': workspace.pinned === true ? 'true' : undefined,
            }, [
              h('span', { key: 't', className: 'sv-pick-text' }, [
                h('span', { key: 'a', className: 'sv-pick-title' },
                  String(workspace.title ?? '').trim() === '' ? workspace.path : workspace.title),
                h('span', { key: 'b', className: 'sv-pick-meta' }, workspace.path),
              ]),
              h('button', {
                key: 'p',
                className: 'sv-btn sv-btn-sm',
                'data-primary': workspace.pinned === true ? 'true' : undefined,
                onClick: () => togglePin(workspace.path),
              }, workspace.pinned === true ? tr('ws.pinned') : tr('ws.pin')),
            ]))),
        ]),

        h('div', { key: 'pin', className: 'sv-card' }, [
          h('p', { key: 't', className: 'sv-card-title' }, tr('settings.pin')),
          state?.pinSet === true
            ? h('div', { key: 'cur', className: 'sv-row' }, [
              h('input', {
                key: 'c', className: 'sv-input', 'data-pin': 'true',
                type: 'password', inputMode: 'numeric', maxLength: 4,
                value: pin0, placeholder: tr('settings.pinCurrent'),
                onChange: (event) => setPin0(event.target.value.replace(/\D/g, '').slice(0, 4)),
              }),
              h('span', { key: 'l', className: 'sv-hint' }, tr('settings.pinCurrentHint')),
            ])
            : null,
          h('div', { key: 'r', className: 'sv-row' }, [
            h('input', {
              key: 'a', className: 'sv-input', 'data-pin': 'true',
              type: 'password', inputMode: 'numeric', maxLength: 4,
              value: pin, placeholder: tr('settings.pin'),
              onChange: (event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 4)),
            }),
            h('input', {
              key: 'b', className: 'sv-input', 'data-pin': 'true',
              type: 'password', inputMode: 'numeric', maxLength: 4,
              value: pin2, placeholder: tr('settings.pinAgain'),
              onChange: (event) => setPin2(event.target.value.replace(/\D/g, '').slice(0, 4)),
            }),
            h('button', { key: 'c', className: 'sv-btn', onClick: savePin }, tr('settings.savePin')),
          ]),
          h('p', { key: 'h', className: 'sv-hint' }, tr('settings.pinHint')),
        ]),

        h('div', { key: 'policy', className: 'sv-card' }, [
          h('div', { key: 'pinreq', className: 'sv-line' }, [
            h('div', { key: 'l' }, [
              h('div', { key: 'a', className: 'sv-label' }, tr('settings.pinRequired')),
              h('p', { key: 'b', className: 'sv-hint' }, tr('settings.pinRequiredHint')),
            ]),
            h(Toggle, {
              key: 'r',
              on: state?.pinRequired === true,
              label: tr('settings.pinRequired'),
              onChange: (next) => void doSaveConfig({ pinRequired: next, currentPin: pin0 }),
            }),
          ]),
          h('div', { key: 'stop', className: 'sv-line' }, [
            h('div', { key: 'l' }, [
              h('div', { key: 'a', className: 'sv-label' }, tr('settings.stopRunning')),
              h('p', { key: 'b', className: 'sv-hint' }, tr('settings.stopRunningHint')),
            ]),
            h(Toggle, {
              key: 'r',
              on: state?.stopRunning !== false,
              label: tr('settings.stopRunning'),
              onChange: (next) => void doSaveConfig({ stopRunning: next }),
            }),
          ]),
          h('div', { key: 'auto', className: 'sv-line' }, [
            h('span', { key: 'l', className: 'sv-label' }, tr('settings.autoLock')),
            h('div', { key: 'r', className: 'sv-row' }, [
              h('input', {
                key: 'n', className: 'sv-input', 'data-number': 'true', type: 'number',
                min: 0, max: 240, value: minutes,
                onChange: (event) => setMinutes(event.target.value),
                onBlur: () => void doSaveConfig({ autoLockMinutes: Number(minutes) }),
              }),
              h('span', { key: 'u', className: 'sv-hint' }, tr('settings.minutes')),
            ]),
          ]),
          h('div', { key: 'boot', className: 'sv-line' }, [
            h('div', { key: 'l' }, [
              h('div', { key: 'a', className: 'sv-label' }, tr('settings.lockOnBoot')),
              h('p', { key: 'b', className: 'sv-hint' }, tr('settings.lockOnBootHint')),
            ]),
            h(Toggle, {
              key: 'r',
              on: state?.lockOnBoot === true,
              label: tr('settings.lockOnBoot'),
              onChange: (next) => void doSaveConfig({ lockOnBoot: next }),
            }),
          ]),
        ]),

        h('div', { key: 'status', className: 'sv-card' }, [
          h('div', { key: 'line', className: 'sv-line' }, [
            h('div', { key: 'l' }, [
              h('div', { key: 'a', className: 'sv-card-title' }, tr('settings.status')),
              h('p', {
                key: 'b',
                className: `sv-hint${locked ? ' sv-ok' : ''}`,
              }, locked
                ? `${tr('settings.locked')} · ${tr('settings.count', { n: count })}`
                : tr('settings.unlocked')),
              state?.pendingLock === true && !locked
                ? h('p', { key: 'pending', className: 'sv-hint' }, tr('settings.pendingLock'))
                : null,
            ]),
            h('div', { key: 'r', className: 'sv-row' }, [
              locked
                ? h('button', {
                  key: 'unlock', className: 'sv-btn', 'data-primary': 'true',
                  onClick: () => {
                    if (state?.pinRequired === true) publish({ panel: 'pin', error: null, errorCode: null })
                    else void doUnlock(undefined)
                  },
                }, tr('settings.unlockNow'))
                : h('button', {
                  key: 'lock', className: 'sv-btn', 'data-primary': 'true',
                  disabled: state?.configured !== true,
                  onClick: () => {
                    void (async () => {
                      const result = await doLock()
                      if (result === null) return
                      if (result.ok !== true) setNote({ text: errorText(result.code), ok: false })
                      else if ((result.held?.length ?? 0) > 0) {
                        setNote({ text: tr('panel.held', { n: result.held.length }), ok: false })
                      }
                      else if ((result.skipped?.length ?? 0) > 0) {
                        setNote({ text: tr('panel.partial', { n: result.skipped.length }), ok: false })
                      }
                      else setNote({ text: tr('settings.saved'), ok: true })
                    })()
                  },
                }, tr('settings.lockNow')),
            ]),
          ]),
          noteText === null ? null : h('p', {
            key: 'note',
            className: `sv-hint${note?.ok === true ? ' sv-ok' : ''}`,
            style: note?.ok === true ? undefined : { color: 'var(--dsw-alias-state-error-primary)' },
          }, noteText),
        ]),

        h('div', { key: 'rescue', className: 'sv-card' }, [
          h('p', { key: 't', className: 'sv-card-title' }, tr('settings.rescue')),
          h('p', { key: 'b', className: 'sv-lead' }, tr('settings.rescueText')),
          h('p', { key: 'h', className: 'sv-hint' }, `${tr('settings.home')}: ${state?.home ?? '—'}`),
          h('div', { key: 'r', className: 'sv-row' }, [
            h('button', { key: 'c', className: 'sv-btn', onClick: copyRescue }, tr('settings.copyRescue')),
          ]),
        ]),
      ])
    }

    // ── 入口 ──────────────────────────────────────────────────────────────
    return {
      inject: ['slots', 'sessions'],
      apply(ctx) {
        clientCtx = ctx
        try {
          localeRef = typeof ctx.get === 'function' ? ctx.get('locale') ?? null : null
        }
        catch {
          localeRef = null
        }
        ctx.effect(installStyles, 'session-vault: styles')
        ctx.effect(() => wireSessionList(ctx), 'session-vault: session list')
        void refresh()

        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'session-vault',
          order: 25,
        }, LockAction))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'session-vault.overlay',
          order: 55,
        }, Overlay))

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'session-vault',
          order: 55,
          label: () => tr('settings.title'),
        }, SettingsSection))
      },
    }
  },
})
