/**
 * Yunzai 适配器主模块
 * 提供完整的 Yunzai 插件系统兼容层
 */

// 导出类型定义
export * from './types.js';

import nodeFs from 'fs/promises';
import nodePath from 'path';
import { createRedisClient } from './redis.js';
import { common } from './common.js';
import { Runtime } from './runtime.js';
import { renderTemplate, renderHtml } from './renderer.js';
import { publishYunzaiRuntime } from './bootstrap.js';
import { getYunzaiDataDir } from './paths.js';

// 导出新增的云崽运行时能力
export { ensureYunzaiRoot, publishYunzaiRuntime } from './bootstrap.js';
export {
  getYunzaiRoot,
  getYunzaiPluginsDir,
  getYunzaiLibDir,
  getYunzaiConfigDir,
  getYunzaiDataDir,
  getYunzaiTempDir,
} from './paths.js';
export { common, sleep, downFile, makeForwardMsg, relpyPrivate } from './common.js';
export { Runtime } from './runtime.js';
export { renderTemplate, renderHtml, isRendererAvailable, closeRenderer } from './renderer.js';
export { createRedisClient, MemoryRedis, globToRegExp } from './redis.js';
export { yunzaiToUnified, unifiedToYunzai, yunzaiSegmentToUnified } from './bridge.js';
export type { YunzaiTransport, YunzaiEventInput } from './event.js';

// 导出配置模块
export {
  cfg,
  setYunzaiConfig,
  getYunzaiConfig,
  initYunzaiConfig,
  setPermissionConfig,
  getPermissionConfig,
  addMaster,
  removeMaster,
  addAdmin,
  removeAdmin,
  isMaster,
  isAdmin,
} from './config.js';

// 导出消息段模块
export {
  segment,
  parseMessageToSegments,
  segmentToText,
  segmentToString,
  segmentToQQOfficial,
  segmentsToQQOfficial,
} from './segment.js';

// 导出 Handler 模块
export { Handler, createRuntimeHandler } from './handler.js';

// 导出插件基类
export { YunzaiPlugin, getStateArr, clearExpiredContexts } from './plugin.js';

// 导出事件模块
export {
  createYunzaiEvent,
  createGuildMessageEvent,
  createPrivateMessageEvent,
  createGroupMessageEvent,
} from './event.js';

// 导出 Bot 模块
export { createYunzaiBot, createSimpleYunzaiBot, botManager } from './bot.js';

// 导入所需模块
import { cfg, initYunzaiConfig, isMaster, isAdmin } from './config.js';
import { segment } from './segment.js';
import { Handler, createRuntimeHandler } from './handler.js';
import { YunzaiPlugin, getStateArr, clearExpiredContexts } from './plugin.js';
import {
  createYunzaiEvent,
  createGroupMessageEvent,
  createPrivateMessageEvent,
  createGuildMessageEvent,
} from './event.js';
import { createYunzaiBot, botManager } from './bot.js';
import { YunzaiRule, YunzaiTask, YunzaiEvent, YunzaiBot } from './types.js';

/**
 * 全局 Bot 对象
 * 用于存储当前活跃的 Bot 实例
 */
let globalBot: YunzaiBot | null = null;

/**
 * 全局对象是否已初始化的标志
 */
let globalsInitialized = false;

/**
 * 初始化 Yunzai 全局对象
 * 将 Yunzai 需要的全局对象注入到 globalThis
 */
export function initYunzaiGlobals(bot?: YunzaiBot): void {
  if (bot) globalBot = bot;

  // 已初始化时只刷新 Bot，避免重复注入把 redis / Handler 换成新实例
  if (globalsInitialized) {
    (globalThis as any).Bot = globalBot;
    const runtime = (globalThis as any).__yunzaiRuntime;
    if (runtime) runtime.Bot = globalBot;
    return;
  }
  globalsInitialized = true;
  (globalThis as any).Bot = globalBot;
  (globalThis as any).segment = segment;
  (globalThis as any).Handler = Handler;
  (globalThis as any).cfg = cfg;
  (globalThis as any).isMaster = isMaster;
  (globalThis as any).isAdmin = isAdmin;
  (globalThis as any).plugin = YunzaiPlugin;
  (globalThis as any).common = common;
  (globalThis as any).Runtime = Runtime;

  // redis：优先真实 Redis（REDIS_URL），否则用带 TTL 的内存实现。
  // 旧实现是个不支持 { EX: n } 选项形式的 Map 假货，插件的 TTL 全部静默失效。
  // createRedisClient 是异步的，先挂一个待就绪代理，避免插件在启动早期拿到 undefined。
  const redisReady = createRedisClient();
  (globalThis as any).redis = new Proxy({} as Record<string, unknown>, {
    get(_target, prop: string) {
      if (prop === 'then') return undefined; // 不要被误当成 thenable
      return async (...args: unknown[]) => {
        const client = (await redisReady) as Record<string, unknown>;
        const fn = client[prop];
        if (typeof fn !== 'function') {
          throw new Error(`[Yunzai] redis.${String(prop)} 未实现`);
        }
        return (fn as (...a: unknown[]) => unknown).apply(client, args);
      };
    },
  });

  // Data：云崽生态里少数插件会用，落到 <yunzaiRoot>/data 真实读写
  (globalThis as any).Data = createDataApi();
  (globalThis as any).logger = createLogger();
  (globalThis as any).puppeteer = {
    screenshot: async (name: string, data: Record<string, unknown> = {}) =>
      renderTemplate(String(data.saveId || name), String(data.tplFile || name), data, data),
    render: renderTemplate,
    renderHtml,
  };

  initYunzaiConfig();

  // 把运行时挂到 globalThis，供 <yunzaiRoot>/lib/** 垫片读取。
  // 这一步是"真实插件包能直接 import ../../../lib/plugins/plugin.js"的关键。
  publishYunzaiRuntime({
    plugin: YunzaiPlugin,
    segment,
    Bot: globalBot,
    cfg,
    common,
    Handler,
    Runtime,
    logger: (globalThis as any).logger,
    redis: (globalThis as any).redis,
    puppeteer: (globalThis as any).puppeteer,
    loader: { priority: [], plugins: [] },
  });

  console.log('[Yunzai] 全局对象初始化完成');
}

/** 真实文件系统上的 Data API（旧实现是 noop + 内存 Map） */
function createDataApi() {
  const dataDir = () => getYunzaiDataDir();
  const resolve = (file: string) =>
    nodePath.isAbsolute(file) ? file : nodePath.join(dataDir(), file);

  return {
    async createDir(dir: string) {
      await nodeFs.mkdir(resolve(dir), { recursive: true });
      return true;
    },
    async readJSON(file: string) {
      try {
        return JSON.parse(await nodeFs.readFile(resolve(file), 'utf-8'));
      } catch {
        return {};
      }
    },
    async writeJSON(file: string, data: unknown) {
      const target = resolve(file);
      await nodeFs.mkdir(nodePath.dirname(target), { recursive: true });
      await nodeFs.writeFile(target, JSON.stringify(data ?? {}, null, 2), 'utf-8');
      return true;
    },
    async read(file: string) {
      try {
        return await nodeFs.readFile(resolve(file), 'utf-8');
      } catch {
        return '';
      }
    },
    async write(file: string, data: string) {
      const target = resolve(file);
      await nodeFs.mkdir(nodePath.dirname(target), { recursive: true });
      await nodeFs.writeFile(target, data, 'utf-8');
      return true;
    },
  };
}

/** 云崽 logger。颜色方法在无 TTY 环境下退化为恒等函数。 */
function createLogger() {
  const identity = (str: string) => str;
  return {
    info: (...args: any[]) => console.log('[Yunzai]', ...args),
    warn: (...args: any[]) => console.warn('[Yunzai]', ...args),
    error: (...args: any[]) => console.error('[Yunzai]', ...args),
    debug: (...args: any[]) => console.debug('[Yunzai]', ...args),
    trace: (...args: any[]) => console.trace('[Yunzai]', ...args),
    fatal: (...args: any[]) => console.error('[Yunzai]', ...args),
    mark: (...args: any[]) => console.log('[Yunzai]', ...args),
    red: identity,
    green: identity,
    yellow: identity,
    blue: identity,
    magenta: identity,
    cyan: identity,
    white: identity,
    gray: identity,
    bold: identity,
    dim: identity,
    underline: identity,
  };
}

/**
 * 设置全局 Bot
 */
export function setGlobalBot(bot: YunzaiBot): void {
  globalBot = bot;
  (globalThis as any).Bot = bot;
}

/**
 * 获取全局 Bot
 */
export function getGlobalBot(): YunzaiBot | null {
  return globalBot;
}

/**
 * 检查是否是 Yunzai 插件
 */
export function isYunzaiPlugin(pluginModule: any): boolean {
  // 检查是否是 YunzaiPlugin 类的实例或子类
  if (pluginModule instanceof YunzaiPlugin) return true;

  // 检查 prototype 继承链
  if (typeof pluginModule === 'function') {
    try {
      if (pluginModule.prototype instanceof YunzaiPlugin) return true;
    } catch {
      /* 无 prototype 的值（箭头函数、普通对象）走下面的特征检查 */
    }
    // 也检查 rule 特征（非继承类自有定义）
    const proto = pluginModule.prototype;
    if (proto?.rule && Array.isArray(proto.rule)) return true;
  }

  // 检查是否有 Yunzai 插件的特征属性（rule 数组是云崽插件的核心特征）
  if (pluginModule.rule && Array.isArray(pluginModule.rule)) return true;

  // 检查导出对象默认也有 rule
  if (pluginModule.default) {
    if (pluginModule.default instanceof YunzaiPlugin) return true;
    if (pluginModule.default.rule && Array.isArray(pluginModule.default.rule)) return true;
  }

  // 检查 apps 导出 (package 入口格式)
  if (pluginModule.apps && typeof pluginModule.apps === 'object') {
    for (const v of Object.values(pluginModule.apps)) {
      if (v && typeof v === 'object' && 'rule' in v && Array.isArray((v as any).rule)) return true;
    }
  }

  return false;
}

/**
 * 加载 Yunzai 插件
 */
export async function loadYunzaiPlugin(
  pluginPath: string,
  bot: YunzaiBot,
  event: YunzaiEvent,
): Promise<YunzaiPlugin | null> {
  try {
    // 动态导入插件模块
    const pluginModule = await import(pluginPath);

    // 获取插件类
    let PluginClass: typeof YunzaiPlugin | null = null;

    if (pluginModule.default && pluginModule.default.prototype instanceof YunzaiPlugin) {
      PluginClass = pluginModule.default;
    } else if (pluginModule.prototype instanceof YunzaiPlugin) {
      PluginClass = pluginModule;
    } else if (typeof pluginModule === 'function') {
      // 可能是普通函数导出
      const instance = new pluginModule();
      if (instance instanceof YunzaiPlugin) {
        return instance;
      }
    }

    if (!PluginClass) {
      console.warn(`[Yunzai] 无法识别的插件格式: ${pluginPath}`);
      return null;
    }

    // 创建插件实例
    const plugin = new PluginClass();

    // 设置插件的 e 属性
    plugin.e = event;

    return plugin;
  } catch (error) {
    console.error(`[Yunzai] 加载插件失败: ${pluginPath}`, error);
    return null;
  }
}

/**
 * 转换 Yunzai 插件为内部插件格式
 */
export function convertYunzaiPlugin(
  plugin: YunzaiPlugin,
  bot: YunzaiBot,
): {
  name: string;
  description: string;
  commands: Array<{
    name: string;
    description: string;
    pattern: string | RegExp;
    /** 云崽 rule.permission：master / owner / admin / all */
    permission: 'master' | 'owner' | 'admin' | 'all';
    /** rule.event，用于事件过滤 */
    event?: string;
    /** rule.log === false 时不打执行日志 */
    log?: boolean;
    handler: (event: YunzaiEvent) => Promise<any>;
  }>;
  handlers: Array<{
    event: string;
    key: string;
    priority: number;
    handler: (event: YunzaiEvent, args?: any, reject?: any) => Promise<any>;
  }>;
  tasks: Array<{
    name: string;
    cron: string;
    handler: () => Promise<any>;
  }>;
} {
  const commands: Array<{
    name: string;
    description: string;
    pattern: string | RegExp;
    permission: 'master' | 'owner' | 'admin' | 'all';
    event?: string;
    log?: boolean;
    handler: (event: YunzaiEvent) => Promise<any>;
  }> = [];

  const handlers: Array<{
    event: string;
    key: string;
    priority: number;
    handler: (event: YunzaiEvent, args?: any, reject?: any) => Promise<any>;
  }> = [];

  const tasks: Array<{
    name: string;
    cron: string;
    handler: () => Promise<any>;
  }> = [];

  // 处理规则（命令）
  if (plugin.rule && Array.isArray(plugin.rule)) {
    for (const rule of plugin.rule as YunzaiRule[]) {
      if (rule.reg && rule.fnc) {
        const handler = typeof rule.fnc === 'string' ? (plugin as any)[rule.fnc] : rule.fnc;
        if (typeof handler === 'function') {
          commands.push({
            name: rule.fnc || 'handler',
            // 原写法 `rule.describe || rule.log !== false ? A : B` 因运算符优先级
            // 等价于 `(rule.describe || (rule.log !== false)) ? A : B`，
            // describe 永远不会被采用。
            description: rule.describe || `匹配: ${rule.reg?.toString() || ''}`,
            // 保留 RegExp 对象本身，否则 /x/i 的 i flag 会在下游丢失
            pattern: rule.reg,
            permission: (rule.permission as 'master' | 'owner' | 'admin' | 'all') || 'all',
            event: rule.event,
            log: rule.log !== false,
            handler: async (event: YunzaiEvent) => {
              plugin.e = event;
              return handler.call(plugin, event);
            },
          });
        }
      }
    }
  }

  // 处理事件处理器
  if (plugin.handler && Array.isArray(plugin.handler)) {
    for (const h of plugin.handler) {
      if (h.key && h.fn) {
        const handler = typeof h.fn === 'string' ? (plugin as any)[h.fn] : h.fn;
        if (typeof handler === 'function') {
          handlers.push({
            event: h.key,
            key: h.key,
            priority: (h as { priority?: number }).priority ?? plugin.priority ?? 5000,
            handler: async (event: YunzaiEvent, args?: any, reject?: any) => {
              plugin.e = event;
              return handler.call(plugin, event, args, reject);
            },
          });
        }
      }
    }
  }

  // 处理定时任务。云崽允许 task 是单个对象，旧实现只认数组，
  // 单对象形式的定时任务会被静默丢弃。
  const taskList: YunzaiTask[] = Array.isArray(plugin.task)
    ? (plugin.task as YunzaiTask[])
    : plugin.task
      ? [plugin.task as YunzaiTask]
      : [];
  if (taskList.length > 0) {
    for (const t of taskList) {
      if (t.cron && t.fnc) {
        const handler = typeof t.fnc === 'string' ? (plugin as any)[t.fnc] : t.fnc;
        if (typeof handler === 'function') {
          tasks.push({
            name: t.name || t.fnc,
            cron: t.cron,
            handler: async () => {
              return handler.call(plugin);
            },
          });
        }
      }
    }
  }

  return {
    name: plugin.name || 'unnamed-plugin',
    description: plugin.dsc || '',
    commands,
    handlers,
    tasks,
  };
}

/**
 * 匹配消息与插件规则
 */
export function matchRule(message: string, rule: YunzaiRule): boolean {
  if (!rule.reg) return false;

  if (rule.reg instanceof RegExp) {
    return rule.reg.test(message);
  }

  // 如果是字符串，转换为正则
  try {
    const regex = new RegExp(rule.reg);
    return regex.test(message);
  } catch {
    return false;
  }
}

/**
 * 执行插件命令
 */
export async function executePluginCommand(
  plugin: YunzaiPlugin,
  handler: string | ((...args: unknown[]) => unknown),
  event: YunzaiEvent,
): Promise<any> {
  const fn = typeof handler === 'string' ? (plugin as any)[handler] : handler;

  if (typeof fn !== 'function') {
    console.warn(`[Yunzai] 插件方法不存在: ${handler}`);
    return false;
  }

  try {
    plugin.e = event;
    const result = await fn.call(plugin, event);
    return result;
  } catch (error) {
    console.error(`[Yunzai] 执行插件命令失败:`, error);
    return false;
  }
}

/**
 * 创建完整的 Yunzai 适配器
 */
export function createYunzaiAdapter(
  botId: string,
  api: {
    sendMessage: (
      targetId: string,
      targetType: 'user' | 'group',
      text: string,
      msgId?: string,
    ) => Promise<void>;
    getGroupList?: () => Promise<any[]>;
    getFriendList?: () => Promise<any[]>;
    getGroupMemberList?: (groupId: string) => Promise<any[]>;
    getGroupMemberInfo?: (groupId: string, userId: string) => Promise<any>;
    setGroupBan?: (groupId: string, userId: string, duration: number) => Promise<void>;
    setGroupWholeBan?: (groupId: string, enable: boolean) => Promise<void>;
    setGroupKick?: (groupId: string, userId: string) => Promise<void>;
    deleteMsg?: (messageId: string) => Promise<void>;
    getMsg?: (messageId: string) => Promise<any>;
  },
): {
  bot: YunzaiBot;
  createEvent: (messageEvent: any) => YunzaiEvent;
  init: () => void;
} {
  // 创建 Bot 实例
  const bot = createYunzaiBot(botId, {}, api);

  // 注册到管理器
  botManager.addBot(botId, bot);

  // 创建事件工厂函数
  const createEvent = (messageEvent: any) => {
    return createYunzaiEvent(messageEvent, botId, api.sendMessage);
  };

  // 初始化函数
  const init = () => {
    initYunzaiGlobals(bot);
  };

  return {
    bot,
    createEvent,
    init,
  };
}

// 默认导出
export default {
  initYunzaiGlobals,
  setGlobalBot,
  getGlobalBot,
  isYunzaiPlugin,
  loadYunzaiPlugin,
  convertYunzaiPlugin,
  matchRule,
  executePluginCommand,
  createYunzaiAdapter,
  segment,
  Handler,
  cfg,
  YunzaiPlugin,
  botManager,
};
