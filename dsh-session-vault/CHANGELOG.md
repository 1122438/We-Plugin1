# Changelog

## 1.0.5（2026-12-27）

适配 DSH 0.4.0-rc.1。这一版有两个真会坏的地方，都是平台把契约改了：

- **`Workspace.path` 没了**：0.4.0 让工作区拥有一个 environment，目录要经
  `registry.environments.mainDirectory(workspace.defaultEnvironmentId)` 取。
  插件里读 `workspace.path` 的地方（置顶排序、解锁放回原位、`state.workspaces`、按路径兜底查找）
  在 0.4.0 上全部拿到 `undefined` —— 置顶静默失效、设置页的文件夹列表没有路径、点置顶会写进空路径。
  新增 `workspacePath(ctx, workspace)`：有 `.path` 用 `.path`（0.3.x 及更早），没有就走 environment。
- **复原归队可能落进 Ungrouped**：0.4.0 的 `attachSession` 对「记录里已有、但 header 索引里没有」的 id
  是空操作，随后每一次 mutate 又会把未索引的 id 剪掉。会话从 store 搬回后、索引还没重建时正是这个状态。
  现在先 `detachSession` 再 `attachSession`，逼它走 `readSessionHeader` 重新索引。
- 0.4.0 新增 `origin: 'side'` 会话（外壳自己隐藏）：挑选器/标题映射同步过滤，标题缺失时回退 `displayTitle`。
- 自测 33 → 34 组：新增一整个 0.4.0 夹具（`Workspace` 没有 `.path`、目录走 `environments.mainDirectory`），
  跑通「置顶 → 上锁 → 解锁 → detach+attach → 成员回来」。

逐项核对过、没有变化的面：`sessionQuery.listSessions()` 仍是「落盘 ∪ 内存」；`sessionPersistence.list()`
仍带 `location: { kind: 'jsonl', path }`；`SESSION_FORMAT_VERSION` 仍是 4；工作区
`create/delete/insertBefore/resolveByPath/archiveSession(stopActivity)/unarchiveSession/attachSession/detachSession`
都在；`WebRoute.auth` 仍默认 `required`；三个客户端槽位与 `ctx.sessions`（`list` / `refresh()`）仍在。

## 1.0.4（2026-12-14）

对 0.3.0-rc.1 的第二次审计（第一轮只修了「锁不动要排队」，这一轮修排队本身的坑）。

- **不再「先停再发现搬不走」**：新增 `canRelease()` 探针。0.3.0 拿不到会话的 detach 句柄时，
  直接记 `held` 排队，**不调 `stopActivity`、不 dispose agent**——之前会白打断一轮回复，
  还把 agent 摘成半截状态。
- **手动锁把一切摘不掉的都排队**（含正在跑的）；自动锁保持温和，只跳过、不排。
- **排队标记不再早清**：启动补锁后若仍 `held`，`pendingLock` 继续留着，等下一次启动；
  解锁（哪怕是空 store 的解锁）会把 `pendingLock` 一并作废。
- **`lockOnBoot` 不再要求必须有密码**：无密码模式之前永远不触发。
- **启动清理文件夹行前先确认没有漏网会话**：半锁时删行会把漏网的推去 Ungrouped。
- 客户端认 `held[]`：以前只认 `skipped[]`，而 0.3.0 的「被宿主占用」走的是 `held`，
  于是会话粒度下**完全不提示**、文件夹粒度提示「0 条没锁上」。现在给专门文案
  「有 N 条被 DSH 占着（本次打开过），已排队：下次启动时自动锁上」。
- 状态卡在 `pendingLock` 时多一行说明；`webServer.register` 显式写 `auth: 'required'`。
- 自测 33 组：新增「运行中且摘不掉时不许先停」。

## 1.0.3（2026-12-13）

适配 DSH 0.3.0-rc.1。

0.3.0 的 `ctx.sessions` 只剩 `enter / announce / flush / get / list`：会话只能由 AgentHandle 的
teardown 从 store 摘掉，而那个句柄由创建者持有，插件拿不到。于是“本次进程里打开过的会话”
在重启前既搬不动（文件被占用）、也卸不掉——旧实现会静默跳过，表现为“点了上锁没反应”。

- **待补锁队列**：这类会话记为 `held`，并写 `pendingLock: true`；下次启动时（还没有任何 agent
  驻留）由 boot 自动续做，成功后清标记。用户看到的是“这次没锁上，重启后自动锁上”，而不是无声失败。
- `lock` 结果新增 `held[]`；`state` 新增 `pendingLock`。
- 解锁成功会一并清掉 `pendingLock`。
- 自测 31 → 34 组：新增“宿主持有 → 排队 → 重启补锁 → 文件夹行删除”全链路。

其余接口在 0.3.0 上核对无变化：`workspaces.create/delete/insertBefore/resolveByPath/
archiveSession/unarchiveSession/attachSession`、`sessionPersistence.list()` 的 jsonl location、
`agents.detachEntered`（TS private，运行时仍在）、`webServer.register({ kind, path, handler, auth })`。
0.3.0 的路由鉴权默认 `required`，所以本插件的 HTTP 入口现在由宿主把关；插件自己的
“同源 + JSON”校验作为第二道。

## 1.0.2（2026-12-13）

市场维护者复核代码时指出：插件的 HTTP 路由挂在 `webServer` 上、不经过 Connection 准入层，
且没有限定 `engines.dsh`。这一版按其中可确定性验证的部分收紧。

- **路由入口校验**：只接受 `Origin` 与 `Host` 一致、且 `content-type: application/json` 的请求。
  浏览器对 JSON 的跨站请求会先发 CORS preflight，本服务从不答应，因此网页无法再调用这些路由；
  `sendBeacon`、表单这类简单请求也因类型不符被拒。`x-session-vault` 头作为可选断言（带则必须是 `1`），
  这样尚未刷新的旧页面不会被升级本身挡住。
- **`engines.dsh: ">=0.2.2"`**：标出实际测试下限，安装时由宿主校验。
- 文档补一段「关于那几个 HTTP 路由」，写清边界：网页调不动，本机进程仍可调用。

未采用 `connection.admit`：它依赖宿主的凭据链路，从旧式 `webServer` 路由里接入有把桌面端
自己的请求一并拒掉的风险；等 DSH 0.2.3+ 的原生路由鉴权可用再迁移。
- 自测从 28 组扩到 31 组（入口校验三条）。

## 1.0.1（2026-12-11）

只改文档，不动代码。

- 修掉安装说明里的错误命令：原来写 `dsh plugin add dsh-session-hide`，但 npm 包尚未发布（Registry 限流），
  这条跑不通。现在写明三条真实可用的路：本地目录、Release 压缩包、市场收录后的一键安装。
- README 补充市场条目状态；`MARKET.md` 记录收录路径与仓库 1 天门槛的实际结果。

## 1.0.0（2026-12-09）

第一个稳定版：功能冻结。

- 两种粒度（整个文件夹 / 选中的对话）、逐条放回、工作文件夹置顶、解锁回原位；
- 密码可选，默认一键隐身；闲置自动上锁；上锁前二次确认可开；
- 配置自愈（`config.json` 丢失时从 store 反推）、`config.json.bak`、`RESCUE.md`；
- 28 组真文件自测；零运行时依赖。

## 0.2.1（2026-12-09）

发布前的逐行审计，修掉 25 处；其中 3 处会真的做错事：

- **解锁会把用户的文件夹改名**：`ensureWorkspace` 对已存在的工作区也会 `setTitle(config.title)`，
  于是「项目 A」在解锁后变成「保险箱」。现在只在新创建时命名，已有的一律不动。
- **重启后会话粒度锁定的文件夹行被删**：`reconcile` 见到 store 非空就删该目录的注册行，
  但那个注册行在会话粒度下是**故意留着**的。现在只在存在整目录条目时才删。
- **整目录锁定后逐条放回会掉进 Ungrouped**：`restoreOne` 只 `resolveByPath`，没有重建注册行。
  现在和整体解锁一样走 `ensureWorkspace`。

健壮性：

- **配置自愈**：`config.json` 丢失但 store 还有条目时，从条目 meta 的 `cwd` / `mode`
  反推目录与粒度写回（正是下面那次事故的对策）。
- 配置写入改成「重读 + 局部合并」：不再用陈旧快照回滚并发改动（上锁/解锁/密码计数三处）。
- `store/<projectKey>/<id>.partial` 不再被当成会话条目（跨盘拷贝的暂存目录）。
- 跨盘拷贝完成后源目录删不掉时，不再判定整个搬移失败（目标已完整发布）。
- 插件重载时重置模块级 `busy`/`lastError`，否则一次卡死的操作会让新实例永远返回 `busy`。
- 空 store 解锁也会清 `lockAnchor`；`config.schema` 不匹配时出声而不是静默用默认值。
- `attachSession` 在当前 DSH 上不存在时告警一次（未来内部面变化能被看见）。

性能：

- 解锁时 `inferSessionsRoot` 只解析一次。原来每条条目都调一次，等于每条都全量
  `session.list()`（每条还 stat 每个会话文件）。
- `vaultState` 里 `pinnedSet` 不再按工作区逐个重算。

客户端：

- **PIN 自动提交的副作用挪出 `setState` updater**：原来在 updater 里发请求，StrictMode
  下 updater 跑两次 → 可能发两次解锁。
- 侧栏上的上锁/解锁失败现在会浮出提示（原来只有设置页有反馈，点锁没反应）。
- 「有 N 条没锁上」会明确提示，而不是静默保留文件夹行。
- 补齐 8 个错误码文案（原来会显示成 `error.xxx`）。
- 标题表上限 400 条 / 200 字；路径没变时不再重复 POST；取消系统选择器不再报错。
- 逐条放回失败有反馈；连错密码时提示还剩几次。
- 设置页首段不再声称「必须设 4 位密码」（默认是无密码）。

测试从 21 组扩到 28 组：新增「解锁不改名」「整目录锁后单条放回要重建工作区」
「.partial 不算条目」「会话粒度不删文件夹行」「配置丢失自愈」。

## 0.2.0（2026-12-09）

- **会话粒度**：`scope: 'sessions'` 只藏勾选的那几条，文件夹行保留。设置页有搜索/全选/清空的挑选器，勾选即存。
- **逐条放回**：`/session-vault/restore`，仅在没开密码时可用（否则设置页点几下就能绕过密码）。
- **工作文件夹置顶**：置顶块排最前；解锁时用 `lockAnchor` 回原位，不再被 `create` 顶到最上面。
- **解锁不再是"跑到最上面"**：上锁记锚点，解锁 `insertBefore` 放回原位。
- **驻留卸载**：搬目录之前先 `detachEntered` 把 agent/session 从内存摘掉——否则 `listSessions()` 的
  「落盘 ∪ 内存」还认得它，搬了等于白搬。空闲直接卸；在跑先 `archiveSession(stopActivity)` 再卸；
  都做不到就跳过并保留文件夹行。
- **归档位按原样还原**：`wasArchived` 在请停之前就记进 meta，`stopArchive` 的副作用不会被误还原。
- **单击即锁**：默认一次点击就上锁，二次确认变成可选开关。
- **无密码模式**：`pinRequired` 默认关，一键隐身、一键回来。
- **配置备份**：每次写配置前留 `config.json.bak`，主文件缺失时自动恢复。
- **配色修正**：`--dsw-alias-brand-primary` 在深色主题里是近白色（`rgb(249,250,251)`），
  不能当填充配白字。主按钮改成「强调色文字 + 描边 + 极淡底色」，开关/复选框改用 `state-business-primary`。
- 子目录匹配按「路径 + 分隔符」前缀，`D:\私人` 不命中 `D:\私人2`。
- 复原位置优先用「此刻真实存在的 sessions 根」，DSH home 换过盘也能回去。

## 0.1.0（2026-12-09）

- 首个可用版本：整目录上锁/解锁、PIN（sha256 + salt + 指数限速）、启动自检、急救文档、
  侧栏锁入口、4 格 PIN 浮层、设置页。
- 三种失败处置：`partial`（有会话没锁上就不删文件夹行）、`conflict`（原位置被占不覆盖）、
  `duplicate`（store 里已有则跳过）。
