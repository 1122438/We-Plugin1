# 市场与竞品速查（2026-12-09）

上架前先看这张表。结论：**有直接竞品，但定位不同；生态还很新，窗口没关。**

## 1. 直接竞品

### `dsh-plugin-locked-chats`（phao1）

> PIN-protected chat and workspace UI vault plugin for DeepSeek Harness
> <https://github.com/phao1/dsh-plugin-locked-chats>

这是功能上最接近的一个：PIN 打开锁定区、锁定单条聊天、锁定整个工作区，并从
「已适配的普通历史、置顶与搜索入口」隐藏。卖点是"开会共享屏幕，私人聊天标题不想露出来"。

**它的描述里有一句关键的话：「已适配的……入口」。** 这说明它是**渲染层隐藏**（我说的 L3）——
在若干已知入口上分别做处理。这条路的问题是可枚举性：每多一条渲染路径（悬浮卡、计数、
"展开其余"、Ungrouped、搜索建议），就多一个漏点。

**我的差别**：搬目录 + 删注册行（L1/L2），`session.list` 的唯一输入被断掉，
所以列表/搜索/计数/Ungrouped **在构造上**一致，不需要逐个适配。代价是动了用户的数据位置。

| | locked-chats | 本插件 |
| --- | --- | --- |
| 隐藏层 | 渲染入口适配 | 文件系统 + 注册表 |
| 漏点风险 | 取决于覆盖了多少入口 | 结构性不可漏 |
| 数据风险 | 不动磁盘 | 搬目录（有 rescue + 崩溃自愈） |
| 粒度 | 单聊 / 工作区 | 单聊 / 整个文件夹 / 子目录 |
| 回原位 | 未标注 | 记锚点 `insertBefore` 回原位 |
| 密码 | 必需（PIN） | 可选（默认一键隐身） |
| 已知用户 | 有 | 零 |

**要盯的东西**：它是否支持"解锁后回到原来的位置"、是否支持逐条放回、是否处理驻留会话
（搬不动 / 列表里还在）。这三件是它这个架构里最麻烦的部分。

## 2. 同名不同物（重要）

`dsh-session-vault` 在 npm 上**已被占用**：`neil-yu/dsh-session-vault@0.1.2`
（设置页里列出并删除归档会话/空白会话，功能完全不同）。
<https://registry.npmjs.org/dsh-session-vault>

所以本包改名 **`dsh-session-hide`**（已确认 npm 上可用，404），显示名仍是「会话保险箱」。
如果之后想要更好的名字，只需要改三处：`package.json` 的 `name`、`cordis.patch.yml` 的 `name`、
`client.js` 的 `id`（三者必须一致）。

## 3. 相邻但不冲突

| 项目 | 做什么 | 与本插件的关系 |
| --- | --- | --- |
| [dsh-conversation-vault](https://github.com/xskhy-kongyi/dsh-conversation-vault) | 「收起来」的去处 + 只删对话不删文件 | 归档语义，不是隐身 |
| [dsh-plugin-session-cleaner](https://www.dshplugin.store/plugin/gcggcg/dsh-plugin-session-cleaner) | 侧栏开关：显示/隐藏归档会话 | 全局开关，不针对某几条 |
| [dsh-incognito-chat](https://github.com/shinji00222/dsh-incognito-chat) | 会话只在内存里，不写盘 | 另一条轴：从一开始就不留 |
| [dsh-incognito](https://deepseekharness.io/plugins/dsh-incognito) | 独立浮窗子代理，关闭即销毁 | 同上 |
| [dsh-privmask](https://www.dsh.so/zh/artifact/dsh-privmask/) | 上云前脱敏密钥/PII | 防泄露给模型方，不是防窥屏 |
| [dsh-no-telemetry](https://github.com/ScarletKc/dsh-no-telemetry) | 关遥测/日志上传 | 防泄露给官方，不是防窥屏 |

这些都在"隐私"这个大类下，但**没有一个解决"侧栏上不要出现"**。这是本插件的位置。

## 4. 差异化（可以写进 README 的三句话）

1. **它是真的不在这里**——不是灰掉、不是归档、不是折叠。列表、搜索、计数、Ungrouped 同时不认识它。
2. **两种粒度**——整个文件夹消失，或文件夹留着只藏几条；后者复用 DSH 自己的
   「成员在册但拿不到 summary 就跳过渲染」语义，零额外机制。
3. **诚实的边界**——明文、可绕、社交边界。附 `RESCUE.md` 一条命令复原，忘密码不等于丢数据。

## 5. 风险（写给自己看的）

| 风险 | 说明 | 缓解 |
| --- | --- | --- |
| 搬文件 = 可用性风险 | 插件被禁用/崩溃时数据在 store 里 | 启动自检 + `config.json.bak` + `RESCUE.md` |
| 升级敏感 | 依赖「会话是目录」这一条 | 只用最底层三条约定；§退出策略：官方出 `hidden` 字段就退场 |
| 竞品先发 | locked-chats 已有用户 | 主打"结构性不可漏"和"会话粒度"，别拼功能数量 |
| 名字 | npm 原名被占 | 已改 `dsh-session-hide` |

## 6. 上架：一条 PR，不需要 npm 账号

这条是实测结论（`We-Plugin0` 就是这么上去的）：**市场目录收的是 GitHub 仓库/子目录，不是 npm 包。**

- 目录数据在 `awesome-dsh-plugin/awesome-dsh-plugin` 的 `data/plugins/`，一个插件一个 YAML；
- `dshmarket`（应用内那个市场）和 `awesome-dsh-plugin.com` 都从这份数据自动收录，合并后通常一天内生效；
- `We-Plugin0` 的条目：`data/plugins/1122438__We-Plugin--dsh-cosplay-script.yml`，PR #12717，`url:` 指向
  `https://github.com/1122438/We-Plugin/tree/main/dsh-cosplay-script`；
- 索引里那些 `source: { type: npm }` 是**已发 npm 的条目**的形态，不是准入门槛。

### 本插件要提交的条目

文件名：`data/plugins/1122438__We-Plugin1--dsh-session-vault.yml`

```yaml
url: https://github.com/1122438/We-Plugin1/tree/main/dsh-session-vault
name: 1122438/We-Plugin1#dsh-session-vault
category: security
description:
  en: "Hides a workspace folder or selected conversations from the DSH sidebar, search and counters by moving their session directories out of the sessions tree, then restores them on unlock."
  zh: "把工作文件夹或选中的对话从 DSH 侧栏、搜索和计数里藏起来：上锁时把会话目录搬出 sessions 树，解锁原样搬回。"
```

`category` 可选值里 `security` 与 `session` 都沾边；选 `security`（隐私向），维护者觉得不准会自己改，不会打回。

### 硬性门槛（CI 自动查）

| 门槛 | 本仓库 |
| --- | --- |
| `package.json` 声明 `dsh.bundle` | ✅ 子包已声明 |
| 仓库里有真实可用的代码 | ✅ |
| 仓库带 `dsh-plugin` topic | ✅ 已加 |
| **仓库创建满 1 天** | ✅ 2026-12-09 建，已满 |
| 文件名与 `url` 推出的 slug 一致 | ✅ `1122438__We-Plugin1--dsh-session-vault.yml` |
| 描述只有一行、不以营销词堆砌、属实 | ✅ |

### 步骤（已执行）

```bash
gh repo fork awesome-dsh-plugin/awesome-dsh-plugin --clone
cd awesome-dsh-plugin
# 新建 data/plugins/1122438__We-Plugin1--dsh-session-vault.yml
npm ci && node scripts/generate-readme.mjs   # 本地自查（跑的是 CI 同一套校验）
gh pr create --title "Add 1122438/We-Plugin1#dsh-session-vault"
```

### npm 还要不要发

可选。GitHub 来源已经能被 `dsh plugin add` 安装，npm 只带来两件事：更快的安装、可版本化更新。
Registry 429 解决了再发也不迟，条目不用改。

## 7. 上架前 checklist

- [x] 截图（`assets/settings.png`，设置页）
- [ ] 英文 README（现在正文是中文；目录只要求 `description.en`，README 可以先这样）
- [x] `npm run verify` 通过、`npm pack` 出 tgz、挂 GitHub Release
- [x] 提 PR（2026-12-11，`Add 1122438/We-Plugin1#dsh-session-vault`）
- [x] GitHub topic `dsh-plugin`
- [ ] 在竞品仓库 Issues 里看用户抱怨了什么（最有价值的需求来源）
