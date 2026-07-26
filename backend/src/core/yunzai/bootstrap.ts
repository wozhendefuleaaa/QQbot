/**
 * 在磁盘上物化云崽运行时根目录。
 *
 * 目标：把一个**未经修改**的真实 Yunzai 插件包丢进 `<root>/plugins/`
 * 就能直接加载。为此必须满足两件事：
 *
 *  1. `<root>/lib/**` 真实存在，因为插件写的是
 *     `import plugin from '../../../lib/plugins/plugin.js'`
 *  2. `<root>/package.json` 提供 `"type": "module"` 与 `imports` 子路径映射
 *     （`#yunzai` / `#miao` / `#miao.models`）
 *
 * lib 垫片故意**不**去 import 编译产物 —— 开发模式用 tsx 跑源码时没有 dist，
 * 而且从 dist 再 import 一次会产生第二份模块实例（两套 Handler、两套 redis）。
 * 垫片改为读取 `globalThis.__yunzaiRuntime`，由 `initYunzaiGlobals()` 在
 * 加载任何插件之前注入，源码模式与编译模式行为一致。
 */

import { existsSync } from 'fs';
import fs from 'fs/promises';
import path from 'path';
import { addSystemLog } from '../store.js';
import {
  getYunzaiConfigDir,
  getYunzaiDataDir,
  getYunzaiLibDir,
  getYunzaiPluginsDir,
  getYunzaiResourcesDir,
  getYunzaiRoot,
  getYunzaiTempDir,
} from './paths.js';

const RUNTIME_GLOBAL = '__yunzaiRuntime';

/** 所有垫片共用的取值前缀 */
const PRELUDE = `// 由 QQbot 自动生成，请勿手工修改。
// 内容来自 globalThis.${RUNTIME_GLOBAL}，由后端在加载插件前注入。
const rt = globalThis.${RUNTIME_GLOBAL}
if (!rt) {
  throw new Error('[Yunzai] 运行时尚未初始化：请确认插件是通过 QQbot 的插件加载器载入的')
}
`;

/** 相对 `<root>` 的垫片文件内容表 */
const SHIMS: Record<string, string> = {
  'lib/plugins/plugin.js': `${PRELUDE}
export default rt.plugin
export { rt as runtime }
`,

  'lib/plugins/loader.js': `${PRELUDE}
export default rt.loader
export const Loader = rt.loader
`,

  'lib/plugins/runtime.js': `${PRELUDE}
export default rt.Runtime
`,

  'lib/plugins/handler.js': `${PRELUDE}
export default rt.Handler
export const Handler = rt.Handler
`,

  'lib/common/common.js': `${PRELUDE}
const common = rt.common
export default common
export const { sleep, relpyPrivate, downFile, makeForwardMsg, mkdirs } = common
`,

  'lib/config/config.js': `${PRELUDE}
export default rt.cfg
export const cfg = rt.cfg
`,

  'lib/puppeteer/puppeteer.js': `${PRELUDE}
export default rt.puppeteer
export const puppeteer = rt.puppeteer
`,

  'lib/renderer/loader.js': `${PRELUDE}
export default rt.puppeteer
`,

  'lib/bot.js': `${PRELUDE}
export default rt.Bot
`,

  'lib/index.js': `${PRELUDE}
export const Bot = rt.Bot
export const segment = rt.segment
export const cfg = rt.cfg
export const common = rt.common
export const Handler = rt.Handler
export const Runtime = rt.Runtime
export const logger = rt.logger
export const redis = rt.redis
export const plugin = rt.plugin
export const puppeteer = rt.puppeteer
export default { Bot, segment, cfg, common, Handler, Runtime, logger, redis, plugin, puppeteer }
`,

  // 部分插件会 import 这个路径拿 segment
  'lib/segment.js': `${PRELUDE}
export default rt.segment
export const segment = rt.segment
`,
};

/**
 * 根 package.json。
 *
 * `imports` 里的 `#miao` / `#miao.models` 指向 miao-plugin 的组件入口 ——
 * 这与 Miao-Yunzai 官方 package.json 的映射一致。miao-plugin 不存在时
 * 这两个映射解析失败，但只影响真正 import 它们的插件。
 */
const ROOT_PACKAGE_JSON = {
  name: 'qqbot-yunzai-root',
  version: '1.0.0',
  private: true,
  type: 'module',
  description: 'QQbot 的云崽兼容运行时根目录。把 Yunzai 插件包整个放进 plugins/ 即可。',
  imports: {
    '#yunzai': './lib/index.js',
    '#miao': './plugins/miao-plugin/components/index.js',
    '#miao.models': './plugins/miao-plugin/models/index.js',
  },
};

/** 出厂默认配置，首次启动写入 config/config/ */
const DEFAULT_CONFIGS: Record<string, string> = {
  'bot.yaml': `# 云崽兼容层的机器人配置
# 这里的值大多由 QQbot 平台接管，保留文件是为了让读取 cfg.bot 的插件不报错
skip_login: true
online_msg: false
online_msg_exp: 86400
white_list: []
black_list: []
`,
  'group.yaml': `# 群配置。default 段对所有群生效，可用群号覆盖
default:
  # 机器人别名，消息以别名开头时会被剥离并置 e.hasAlias
  botAlias:
    - 小助手
  # 0 关闭，1 只回复 @，2 只回复主人
  onlyReplyAt: 0
  # 群聊冷却（秒）
  groupCD: 0
  # 个人冷却（秒）
  singleCD: 0
  # 启用/禁用的功能
  enable: []
  disable: []
`,
  'other.yaml': `# 权限配置。masterQQ 与 QQbot 的「云崽权限」配置项同步
masterQQ: []
master: []
disableGuildMsg: false
disablePrivate: false
blackQQ: []
blackGroup: []
whiteQQ: []
whiteGroup: []
`,
  'redis.yaml': `# 内置 redis 模拟层的配置。设置了 REDIS_URL 时会改用真实 Redis
host: 127.0.0.1
port: 6379
username: ''
password: ''
db: 0
`,
};

const README = `# 云崽插件目录

把**未经修改**的 Yunzai 插件包整个放进这个目录即可，例如：

    backend/yunzai/plugins/
    ├── miao-plugin/
    │   ├── index.js
    │   ├── apps/
    │   └── package.json
    └── my-plugin/
        └── index.js

加载器会：
1. 检测到 \`package.json\` 且缺少 \`node_modules\` 时自动 \`npm install\`
2. 优先读 \`package.json\` 的 \`main\`，否则按 index.js / app.js 顺序找入口
3. 入口导出 \`apps\` 时按 \`apps\` 加载；否则**递归**扫描 \`apps/\` 目录
4. 一个文件里导出的**全部**插件类都会注册

插件通过 \`../../../lib/plugins/plugin.js\` 引用的框架文件由
\`backend/yunzai/lib/\` 下的垫片提供，这些文件是自动生成的，不要手工修改。
`;

let materialized = false;

/**
 * 幂等地创建目录结构、写入垫片与默认配置。
 * 每次启动都会重写 `lib/**`，保证垫片跟随后端版本更新。
 */
export async function ensureYunzaiRoot(): Promise<string> {
  const root = getYunzaiRoot();

  await fs.mkdir(root, { recursive: true });
  for (const dir of [
    getYunzaiPluginsDir(),
    getYunzaiLibDir(),
    getYunzaiConfigDir(),
    getYunzaiDataDir(),
    getYunzaiTempDir(),
    getYunzaiResourcesDir(),
    path.join(getYunzaiConfigDir(), 'config'),
    path.join(getYunzaiConfigDir(), 'default_config'),
  ]) {
    await fs.mkdir(dir, { recursive: true });
  }

  // package.json：存在则只补 imports，不覆盖用户可能加的字段
  const pkgPath = path.join(root, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const current = JSON.parse(await fs.readFile(pkgPath, 'utf-8')) as Record<string, unknown>;
      const merged = {
        ...current,
        type: 'module',
        imports: { ...ROOT_PACKAGE_JSON.imports, ...(current.imports as object) },
      };
      await fs.writeFile(pkgPath, `${JSON.stringify(merged, null, 2)}\n`, 'utf-8');
    } catch {
      await fs.writeFile(pkgPath, `${JSON.stringify(ROOT_PACKAGE_JSON, null, 2)}\n`, 'utf-8');
    }
  } else {
    await fs.writeFile(pkgPath, `${JSON.stringify(ROOT_PACKAGE_JSON, null, 2)}\n`, 'utf-8');
  }

  // lib 垫片：每次覆盖写，跟随后端版本
  for (const [relative, content] of Object.entries(SHIMS)) {
    const target = path.join(root, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, 'utf-8');
  }

  // 默认配置：只在缺失时写，不覆盖用户改动
  for (const [name, content] of Object.entries(DEFAULT_CONFIGS)) {
    const defaultPath = path.join(getYunzaiConfigDir(), 'default_config', name);
    await fs.writeFile(defaultPath, content, 'utf-8');

    const userPath = path.join(getYunzaiConfigDir(), 'config', name);
    if (!existsSync(userPath)) await fs.writeFile(userPath, content, 'utf-8');
  }

  const readmePath = path.join(getYunzaiPluginsDir(), 'README.md');
  if (!existsSync(readmePath)) await fs.writeFile(readmePath, README, 'utf-8');

  if (!materialized) {
    materialized = true;
    addSystemLog('INFO', 'plugin', `[云崽] 运行时根目录已就绪: ${root}`);
  }

  return root;
}

/** 把运行时对象挂到 globalThis，供 lib 垫片读取 */
export function publishYunzaiRuntime(runtime: Record<string, unknown>): void {
  (globalThis as Record<string, unknown>)[RUNTIME_GLOBAL] = runtime;
}

export { RUNTIME_GLOBAL };
