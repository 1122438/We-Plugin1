# 会话保险箱 · dsh-session-hide

给一个工作文件夹，或者只给几条对话，设一道"隐身"。

上锁 —— 它从侧栏、搜索、计数、Ungrouped 里**彻底消失**；解锁 —— 原样回来，接着聊。
密码是可选项，默认**一点即隐身**。

![设置页](./docs/preview.png)

```text
v1.0.0 · DSH 0.2.x · MIT · zero runtime deps
```

## 它解决的问题

AI 现在一半是工具，一半是陪伴。陪伴的部分天然有私密性，但侧栏是一块公共屏幕：
同事路过、家人递个东西、投屏演示，都可能扫到你不想被扫到的那几段对话。

归档不够用（切到「仅显示已归档」就能翻出来），折叠不够用（搜索还是会命中），
灰掉更不够用（它还在那儿）。这个插件要的是**它不在这里**。

## 两种粒度

| 粒度 | 上锁之后 |
| --- | --- |
| **整个文件夹** | 文件夹行消失，里面所有对话一并不见 |
| **选中的对话** | 文件夹还在，只有勾过的那几条不见 |

第二种靠的是一个事实：侧栏分组对「成员在册但拿不到 summary」的 id 直接跳过渲染，
所以搬走一条会话的目录，行就没了，成员关系根本不用动。

## 安装

**从本地目录**（开发/试用）：

> DSH → 设置 → 插件 → 添加插件 → 选这个目录

或用命令行装进当前 profile：

```bash
dsh plugin install ./dsh-session-vault
```

**从 npm**（发布后）：同上，选 `dsh-session-hide`。

> 包名为什么是 `dsh-session-hide`：npm 上 `dsh-session-vault` 已被另一个功能不同的插件占用
> （`neil-yu/dsh-session-vault`，用来删除归档/空白会话）。显示名仍是「会话保险箱」。

装完刷新页面，侧栏底部、设置按钮左边多一把锁。

## 使用

1. **设置 → 会话保险箱**，选一个已存在的文件夹（`选择…` 或手填路径）
2. 选粒度：整个文件夹 / 选中的对话（后者会列出该目录下的对话，勾选即存）
3. 想加密码就填 4 位两次 → **保存密码** → 打开「解锁需要密码」
4. 回侧栏，点锁 → 上锁（想要防手滑，可在设置里开「上锁前二次确认」）
5. 解锁：没开密码点一下；开了密码输 4 格
6. 设置页的「已隐藏」可以**逐条放回**（仅在没开密码时）

### 顺带的两个小工具

- **工作文件夹置顶**：把一个文件夹排到侧栏最前。上锁时插件会记下保险箱文件夹后面那个工作区，
  解锁后用 `insertBefore` 放回原位——**不再被 `create` 顶到最上面**；置顶的除外，它就该在最上面。
- **自动上锁**：闲置 N 分钟自动隐身（默认 15，可关）。自动行为是温和的：只跳过正在跑的会话，不打断它。

## 原理

```text
上锁：rename( ~/.dsh/sessions/<projectKey>/<sessionId>/
             → ~/.dsh/session-vault/store/<projectKey>/<sessionId>/ )
      workspaces.delete(workspaceId)      # 整目录粒度才删

解锁：workspaces.create(path) → rename 反向 → workspace.attachSession(id) 逐条归队
```

`~/.dsh/sessions/` 是 `session.list` 的唯一输入，所以目录不在，列表、搜索、计数、
"展开其余"全部自动一致——不需要在五条渲染路径上分别说谎。

**store 的目录结构与 sessions 同构**，所以复原路径就是它本身：

```text
store/<projectKey>/<sessionId>/  ←→  sessions/<projectKey>/<sessionId>
```

元数据（标题、原路径、归档位、灰度）只是附加说明；元数据丢了、插件被禁用、DSH 升级，
一条 `mv` 也能把数据搬回去。

## 对会话质量 / 速度 / token 的影响

| 维度 | 影响 |
| --- | --- |
| Token 消耗 | **零**。插件不产生任何模型调用，也不改事件日志 |
| 回答质量 | **零**。同样的 events、同样的 projection、同样的 prompt |
| 对话速度 | 解锁态下**零**：文件回到原路径，`projectKey` 不变 |
| 记忆/上下文连续性 | 不变：历史、fork 关系、标题、pin 全在日志里 |
| 锁/解锁耗时 | 每条一次 `rename`（元数据操作）+ 两次原子写元数据；几十条在一秒内 |
| 解锁后首次打开 | 一次投影重建（搬动会改文件 `ctime`，缓存指纹失效）；超长会话最多多一两秒 |

**唯一会丢东西的操作**：锁一条正在生成的会话时，插件会先请它停（`archiveSession`
带 `stopActivity`）再搬。丢的是"这一轮没说完的话"，不是历史。不想这样就把
「锁定时停止正在跑的回复」关掉，它会跳过那条、并保留文件夹行。

## 边界（务必读）

这是**社交边界，不是数据边界**：

- 会话正文是**明文**，没有加密；
- 任何能读磁盘的工具都能看到 `~/.dsh/session-vault/store/`；
- 别把它当保险柜用——它挡的是"被看见"，不是"被破解"。

设计上如此，不是遗漏。

## 急救

第一次配置时会在数据目录生成 `RESCUE.md`，里面有一条 PowerShell 复原命令。

- 忘了密码：改 `~/.dsh/session-vault/config.json`，把 `pinHash` / `salt` 清空；
- 配置被删坏了：上一版一直留在 `config.json.bak`，复制回来即可；
- 插件被禁用/应用崩溃：数据静止在 `store/`，按 `RESCUE.md` 搬回。

## 已知限制

- 文件夹行**没有可注册的槽位**，所以置顶入口在设置页，不是行内图钉；
- 运行中的会话必须先停（文件句柄）；
- 跨盘时 `rename` 退化成 copy+delete（默认都在 `~/.dsh` 同盘，正常不触发）；
- 只做过 Windows + DSH 0.2.2-rc.5 的实测。

## 兼容性

坐标（v0.2.2-rc.5 实测）：

- `packages/client/ui-workspace/src/client/tree.ts` —— 可见性谓词与分组派生
- `packages/api/workspace-controller` —— `WorkspaceView` / `create` / `delete` / `insertBefore`
- `packages/api/session-controller` —— `session.list`、归档门禁
- `packages/client/ui-workspace/src/client/tree.ts` 的 `summary === undefined` 分支 ——
  会话粒度能成立的全部原因

## 许可

MIT
