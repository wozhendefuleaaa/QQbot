# 迁移 Yunzai 插件

目标是**原封不动**：把现成的 Yunzai 插件包整个目录复制进来就能用，
不需要改 import 路径、不需要改写成本平台的格式。

## 快速开始

```bash
# 1. 把插件包放进云崽插件目录
cp -r ~/Yunzai-Bot/plugins/some-plugin backend/yunzai/plugins/

# 2. 重启后端
npm run build && npm start
```

启动时会：

1. 幂等地物化云崽运行时根目录（`lib/` 垫片、默认配置、目录结构）
2. 检测到插件包有 `package.json` 但缺 `node_modules` 时自动 `npm install`
3. 按云崽的约定解析入口并加载插件
4. 在 WebUI 的**云崽兼容**页展示加载结果

在 WebUI「云崽兼容」页可以看到每个包的入口、`apps/` 文件数、依赖安装状态、
已注册的插件 id —— 排查加载失败时先看这里。

## 目录结构

```
backend/yunzai/                  # 运行时根，可用 YUNZAI_ROOT 环境变量覆盖
├── package.json                 # type=module + imports 映射（自动生成）
├── lib/                         # 框架垫片（自动生成，勿手工修改）
│   ├── plugins/plugin.js        # ← 插件 import 的就是这个
│   ├── plugins/loader.js
│   ├── plugins/runtime.js
│   ├── common/common.js
│   ├── config/config.js
│   ├── puppeteer/puppeteer.js
│   └── index.js                 # #yunzai
├── config/
│   ├── config/*.yaml            # 用户配置（首次启动从 default_config 复制）
│   └── default_config/*.yaml    # 出厂默认（每次启动覆盖写）
├── plugins/                     # ← 你的插件包放这里
├── resources/  data/  temp/
```

这个布局是必需的，因为真实 Yunzai 插件用**相对路径**引用框架：

```js
// plugins/<pkg>/apps/foo.js
import plugin from '../../../lib/plugins/plugin.js';
import common from '../../../lib/common/common.js';
```

## 加载规则

对齐云崽官方 `loader.js` 的 `getPlugins()`：

| 情况 | 行为 |
| --- | --- |
| 有入口文件 | 用入口。`package.json` 的 `main` 优先，否则依次尝试 `index.js` / `index.mjs` / `index.cjs` / `main.js` / `app.js` |
| 入口 `export { apps }` | 遍历 `apps` 对象里的每个插件类 |
| 入口没产出插件 | 递归遍历 `apps/` 目录下所有 `.js` / `.mjs` / `.cjs` |
| 一个文件多个导出 | **全部**注册（`default` 与具名指向同一个类时只算一次） |

插件 id 形如 `<包名>_<导出名>`。

## 已支持的 API

### 全局对象

`Bot`、`segment`、`plugin`、`cfg`、`common`、`Handler`、`Runtime`、`redis`、
`logger`、`isMaster`、`isAdmin`、`Data`、`puppeteer`

### 事件对象 `e`

按官方 `dealMsg()` 语义实现：

| 字段 | 说明 |
| --- | --- |
| `e.msg` | 纯文本命令，已做 `＃井#`→`#`、`※＊*`→`*` 归一化与 `botAlias` 剥离 |
| `e.img` | 图片 URL 数组 |
| `e.file` | `{ name, fid }` |
| `e.at` | 被 @ 的 QQ 号（多个以最后一个为准） |
| `e.atBot` | 是否 @ 了机器人 |
| `e.isMaster` | 是否主人 |
| `e.source` / `e.getReply()` | 引用的消息 |
| `e.hasAlias` | 是否命中群别名 |
| `e.logText` | `[群名(昵称)]` / `[私聊][昵称(QQ)]` |
| `e.message` | 消息段数组 |
| `e.sender` / `e.member` / `e.group` / `e.friend` | 发送者与会话对象 |

`e.reply(msg, quote, data)` 支持 `quote`（引用回复）、`data.at`（@发送者）、
`data.recallMsg`（N 秒后撤回）。

### 消息段

`segment.image/record/video/file/at/reply/face/json/xml/poke/forward/node/markdown/button`
都会被真正发送出去（会自动上传富媒体并选用正确的 `msg_type`）。

### 权限

`rule.permission` 支持 `master` / `owner` / `admin` / `all`，按官方
`filtPermission` 语义校验并返回官方文案。主人在 WebUI「配置中心 → 云崽权限」里配置。

### 渲染

`this.renderImg(plugin, tpl, data, cfg)`、`e.runtime.render(...)`、
`puppeteer.screenshot(...)` 走 art-template + puppeteer，模板从
`<root>/plugins/<plugin>/resources/<tpl>.html` 解析，返回 `image` 段，
可以直接 `await this.reply(await this.renderImg(...))`。

浏览器不可用时返回 `null` 并降级为文本，不会让进程崩溃。WebUI「云崽兼容」页
的「渲染可用 / 渲染不可用」就是这个探测结果。

### redis

设置 `REDIS_URL` 时接真实 Redis（ioredis），否则用带 TTL 的内存实现。
node-redis v4 的 `{ EX: n }` 与 ioredis 的 `'EX', n` 两种写法都支持。

### 配置

`cfg.getGroup / getOther / getConfig / getdefSet / getYaml / bot / masterQQ`
读取 `config/config/*.yaml` 与 `config/default_config/*.yaml`。

## 已知边界

这些依赖 QQ 官方开放平台不提供、或依赖 icqq/oicq 私有协议的能力，**无法**支持：

| 能力 | 原因 |
| --- | --- |
| `plugins/genshin` 生态（`MysInfo` / `NoteUser` / `MysUser` / `gsCfg`） | 属于原版仓库自带的业务插件，不是框架的一部分。把 genshin 插件包一起放进 `plugins/` 可以缓解，但它依赖的米游社接口需自行配置 |
| `#miao` / `#miao.models` | 映射已在 `package.json` imports 里就绪，但需要你把 `miao-plugin` 也放进 `plugins/` |
| 群文件系统 `e.group.fs` | QQ 官方 API 未开放 |
| 真实 QQ 号 | 官方机器人用的是 openid，与 QQ 号不通用。主人配置请填 openid |
| 精确的群成员列表 | 官方接口是内邀开放；OneBot 账号不受此限 |
| 合并转发 | OneBot 侧支持；QQ 官方未开放，会降级为多条消息 |
| `Bot.sendApi` / 协议层直调 | 无 icqq 底座 |

## 排查

| 现象 | 检查 |
| --- | --- |
| 插件完全没加载 | WebUI「云崽兼容」页看包是否被识别；系统日志里搜包名 |
| `Cannot find package xxx` | 依赖没装好。删掉包里的 `node_modules` 重启会重新安装 |
| `ERR_MODULE_NOT_FOUND: .../lib/plugins/plugin.js` | 插件不在 `backend/yunzai/plugins/<pkg>/` 下，相对层级不对 |
| 命令不触发 | 确认 `rule.reg` 能匹配 `e.msg`（注意别名剥离与全角归一化） |
| 主人命令提示无权限 | 在「配置中心 → 云崽权限」里把你的 openid 加为主人 |
| 图片发不出去 | 看「云崽兼容」页的渲染探测；容器里需要 Chromium 依赖 |
