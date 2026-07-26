import { existsSync, promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  Plugin,
  PluginContext,
  PluginConfig,
  MessageEvent,
  CommandDefinition,
} from './plugin-types.js';
import {
  addSystemLog,
  plugins as pluginRegistry,
  savePluginsToDisk,
  accounts,
  platformStatus,
  conversations,
  recordOutboundMessage,
} from './store.js';
import {
  sendTextMessage,
  sendPlatformMarkdown,
  sendPlatformKeyboard,
  sendPlatformMarkdownWithKeyboard,
  sendPlatformSegments,
} from '../modules/platform/unified-sender.js';
import { toPlainText } from './message/index.js';
import { broadcastNewMessage } from '../modules/sse/routes.js';
import { Message } from '../types.js';
import { initYunzaiGlobals, createYunzaiBot, createYunzaiEvent } from './yunzai/index.js';
import type { YunzaiTransport } from './yunzai/event.js';
import { matchesCronPattern } from './plugin-utils.js';
import { MessageBuilder } from './qqbot/segment.js';
import type { MarkdownPayload } from './qqbot/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_PLUGINS_DIR = path.join(__dirname, '..', '..', 'src', 'plugins');
const DIST_PLUGINS_DIR = path.join(__dirname, '..', 'plugins');

/**
 * 内置插件目录。
 *
 * 判断依据是**当前模块自己**跑在 src 还是 dist，而不是 src 目录是否存在。
 * 旧写法只要 `backend/src/plugins` 存在就用它 —— 生产环境下 node 跑的是 dist，
 * 却会去 import `.ts` 源文件，必然 ERR_MODULE_NOT_FOUND。
 */
const runningFromSource = __dirname.split(path.sep).includes('src');
export const PLUGINS_DIR = runningFromSource
  ? SRC_PLUGINS_DIR
  : existsSync(DIST_PLUGINS_DIR)
    ? DIST_PLUGINS_DIR
    : SRC_PLUGINS_DIR;

export const defaultConfig: PluginConfig = {
  commandPrefix: '/',
  allowGroup: true,
  allowPrivate: true,
  adminUserIds: [],
  ownerIds: [],
};

export const loadedPlugins: Map<string, Plugin> = new Map();
export let pluginConfig: PluginConfig = { ...defaultConfig };
export const commandCooldowns: Map<string, number> = new Map();
export let helpCommandCache: string | null = null;
export const pluginCronDisposers: Map<string, Array<() => void>> = new Map();

export function setHelpCommandCache(value: string | null): void {
  helpCommandCache = value;
}
export function setPluginConfig(value: PluginConfig): void {
  pluginConfig = value;
}

async function sendPlatformText(
  targetId: string,
  targetType: 'user' | 'group',
  text: string,
  msgId?: string,
  accountId?: string,
): Promise<void> {
  const effectiveAccountId = accountId || platformStatus.connectedAccountId;
  if (!effectiveAccountId) {
    addSystemLog('WARN', 'plugin', `平台未连接`);
    return;
  }
  const account = accounts.find((a) => a.id === effectiveAccountId);
  if (!account) {
    addSystemLog('WARN', 'plugin', `未找到账号`);
    return;
  }
  await sendTextMessage(account, targetId, text, msgId, targetType);
}

export const sharedYunzaiBot = createYunzaiBot(
  'default',
  {},
  {
    sendMessage: async (targetId, targetType, text, msgId) => {
      await sendPlatformText(targetId, targetType, text, msgId);
    },
  },
);
initYunzaiGlobals(sharedYunzaiBot);

/**
 * 构造云崽事件对象。
 *
 * 关键点：transport 的 `sendSegments` 直接接到平台的段发送通道，
 * 这样 `e.reply(segment.image(url))` 才会真的发出图片。
 * 旧实现传的是一个纯文本回调，富媒体全部被压成 `[图片:url]` 字面量。
 */
export function buildYunzaiMessageEvent(event: MessageEvent, ctx: PluginContext, msgId?: string) {
  const accountId = ctx.getConnectedAccountId() || 'default';
  const account = accounts.find((a) => a.id === accountId);
  const effectiveMsgId = msgId || event.inboundMsgId || event.message.id;

  const transport: YunzaiTransport = {
    sendSegments: async (targetId, targetType, segments, options) => {
      if (!account) {
        addSystemLog('WARN', 'plugin', '[云崽] 平台未连接，消息未发送');
        return { messageId: null };
      }
      const result = await sendPlatformSegments(account, targetId, segments, {
        targetType,
        replyMsgId: options?.replyMsgId ?? effectiveMsgId,
      });

      const conv = conversations.find(
        (c) => c.accountId === accountId && c.peerId === targetId && c.peerType === targetType,
      );
      if (conv) {
        const outbound = recordOutboundMessage(accountId, conv.id, toPlainText(segments), {
          segments,
          status: result.success ? 'sent' : 'failed',
          platformMessageId: result.platformMessageId,
        });
        broadcastNewMessage(conv.id, outbound);
      }
      return { messageId: result.platformMessageId };
    },

    recallMessage: async (targetId, messageId, targetType) => {
      if (!account) return false;
      const { recallPlatformMessage } = await import('../modules/platform/unified-sender.js');
      const result = await recallPlatformMessage(account, targetId, messageId, targetType);
      return result.success;
    },

    getGroupMemberInfo: async (groupId, userId) => {
      if (account?.platformType !== 'onebot_v11') return null;
      const { getGroupMemberInfo } = await import('../modules/onebot/actions.js');
      return (await getGroupMemberInfo(account.id, groupId, userId)) as Record<
        string,
        unknown
      > | null;
    },

    getGroupMemberList: async (groupId) => {
      if (account?.platformType !== 'onebot_v11') return [];
      const { getGroupMemberList } = await import('../modules/onebot/actions.js');
      return ((await getGroupMemberList(account.id, groupId)) ?? []) as Array<
        Record<string, unknown>
      >;
    },

    setGroupBan: async (groupId, userId, duration) => {
      if (!account) return false;
      if (account.platformType === 'onebot_v11') {
        const { setGroupBan } = await import('../modules/onebot/actions.js');
        return setGroupBan(account.id, groupId, userId, duration);
      }
      const { muteGroupMember } = await import('../modules/platform/gateway-group.js');
      const result = await muteGroupMember(account, groupId, userId, duration);
      return result.success;
    },

    setGroupKick: async (groupId, userId) => {
      if (!account) return false;
      if (account.platformType === 'onebot_v11') {
        const { setGroupKick } = await import('../modules/onebot/actions.js');
        return setGroupKick(account.id, groupId, userId);
      }
      const { kickGroupMember } = await import('../modules/platform/gateway-group.js');
      const result = await kickGroupMember(account, groupId, userId);
      return result.success;
    },

    getMessage: async (messageId) => {
      if (account?.platformType !== 'onebot_v11') return null;
      const { getMsg } = await import('../modules/onebot/actions.js');
      return (await getMsg(account.id, messageId)) as Record<string, unknown> | null;
    },
  };

  const yunzaiEvent = createYunzaiEvent(
    {
      author: { id: event.senderId, username: event.senderName || '' },
      content: event.message.text,
      segments: event.segments ?? event.message.segments,
      group_id: event.groupId,
      guild_id: event.guildId,
      channel_id: event.peerType === 'channel' ? event.groupId : undefined,
      id: effectiveMsgId,
      message_id: effectiveMsgId,
      group_name: event.groupId || '',
      self_id: accountId,
      member: { nick: event.senderName || '', roles: [] },
    },
    accountId,
    transport,
  );
  yunzaiEvent.message_id = effectiveMsgId;
  return yunzaiEvent;
}

function scheduleCronJob(
  pluginId: string,
  job: NonNullable<Plugin['cronJobs']>[number],
  disposers: Array<() => void>,
): void {
  let lastRunKey = '';
  let timeout: ReturnType<typeof setTimeout>;

  const run = () => {
    const now = new Date();
    const runKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}-${now.getMinutes()}`;
    if (runKey !== lastRunKey && matchesCronPattern(job.pattern, now)) {
      lastRunKey = runKey;
      Promise.resolve(job.handler(createPluginContext(pluginId))).catch((error: unknown) => {
        addSystemLog('ERROR', 'plugin', `[云崽任务] ${pluginId} 执行失败: ${error}`);
      });
    }
    // 计算到下一个整分钟的时间，减小 CPU 消耗
    const nextMinute = new Date(now);
    nextMinute.setMinutes(nextMinute.getMinutes() + 1, 0, 0);
    const delay = nextMinute.getTime() - Date.now();
    timeout = setTimeout(run, Math.max(1000, delay));
  };

  // 首次执行延迟到下一个整分钟后
  const now = new Date();
  const firstDelay = (60 - now.getSeconds()) * 1000;
  timeout = setTimeout(run, Math.max(100, firstDelay));

  disposers.push(() => clearTimeout(timeout));
}

export function registerCronJobs(pluginId: string, plugin: Plugin): void {
  const disposers: Array<() => void> = [];
  if (plugin.cronJobs) {
    for (const job of plugin.cronJobs) {
      scheduleCronJob(pluginId, job, disposers);
    }
  }
  if (disposers.length > 0) pluginCronDisposers.set(pluginId, disposers);
}

export async function disposePluginRuntime(pluginId: string, plugin?: Plugin): Promise<void> {
  const disposers = pluginCronDisposers.get(pluginId) || [];
  disposers.forEach((d) => d());
  pluginCronDisposers.delete(pluginId);
  if (plugin?.dispose) await plugin.dispose();
}

export function ensurePluginRegistryEntry(plugin: Plugin): boolean {
  const existing = pluginRegistry.find((p) => p.id === plugin.id);
  if (existing) {
    existing.name = plugin.name;
    existing.version = plugin.version;
    existing.description = plugin.description;
    existing.updatedAt = new Date().toISOString();
    return false;
  }
  pluginRegistry.unshift({
    id: plugin.id,
    name: plugin.name,
    enabled: true,
    version: plugin.version,
    description: plugin.description,
    updatedAt: new Date().toISOString(),
  });
  return true;
}

export async function persistPluginRegistryIfNeeded(changed: boolean): Promise<void> {
  if (changed) await savePluginsToDisk();
}

export function createPluginContext(
  pluginId: string,
  replyInfo?: {
    accountId?: string;
    targetId: string;
    targetType: 'user' | 'group';
    msgId?: string;
  },
): PluginContext {
  const accountId = replyInfo?.accountId || platformStatus.connectedAccountId;

  const sendAndLog = async (
    finalTargetId: string,
    finalTargetType: 'user' | 'group',
    text: string,
    replyMsgId?: string,
  ) => {
    if (!accountId) {
      addSystemLog('WARN', 'plugin', `[${pluginId}] 平台未连接`);
      return;
    }
    const account = accounts.find((a) => a.id === accountId);
    if (!account) {
      addSystemLog('WARN', 'plugin', `[${pluginId}] 未找到账号`);
      return;
    }
    if (!finalTargetId) throw new Error('未指定发送目标');
    await sendTextMessage(account, finalTargetId, text, replyMsgId, finalTargetType);
    const conv = conversations.find(
      (c) =>
        c.accountId === accountId && c.peerId === finalTargetId && c.peerType === finalTargetType,
    );
    if (conv) {
      const outboundMsg = recordOutboundMessage(accountId, conv.id, text, { status: 'sent' });
      broadcastNewMessage(conv.id, outboundMsg);
    }
  };

  const resolveTarget = (targetId?: string, targetType?: 'user' | 'group') => ({
    id: targetId || replyInfo?.targetId || '',
    type: targetType || replyInfo?.targetType || ('user' as const),
  });

  return {
    sendMessage: async (targetId, targetType, text) => {
      const t = resolveTarget(targetId, targetType);
      await sendAndLog(t.id, t.type, text, replyInfo?.msgId);
    },

    sendRichMessage: async (targetId, targetType, builderFn) => {
      const t = resolveTarget(targetId, targetType);
      const builder = new MessageBuilder();
      builderFn(builder);
      const request = builder.build();
      const text = request.content || builder.buildText();
      await sendAndLog(t.id, t.type, text, replyInfo?.msgId);
    },

    sendMarkdown: async (targetId, targetType, markdown) => {
      const t = resolveTarget(targetId, targetType);
      if (!accountId) {
        addSystemLog('WARN', 'plugin', `[${pluginId}] 平台未连接`);
        return;
      }
      const account = accounts.find((a) => a.id === accountId);
      if (!account) {
        addSystemLog('WARN', 'plugin', `[${pluginId}] 未找到账号`);
        return;
      }
      await sendPlatformMarkdown(account, t.id, markdown, replyInfo?.msgId, t.type);
    },

    sendKeyboard: async (targetId, targetType, keyboard, content) => {
      const t = resolveTarget(targetId, targetType);
      if (!accountId) {
        addSystemLog('WARN', 'plugin', `[${pluginId}] 平台未连接`);
        return;
      }
      const account = accounts.find((a) => a.id === accountId);
      if (!account) {
        addSystemLog('WARN', 'plugin', `[${pluginId}] 未找到账号`);
        return;
      }
      await sendPlatformKeyboard(account, t.id, keyboard, content, replyInfo?.msgId, t.type);
    },

    sendMarkdownKeyboard: async (targetId, targetType, markdown, keyboard) => {
      const t = resolveTarget(targetId, targetType);
      if (!accountId) {
        addSystemLog('WARN', 'plugin', `[${pluginId}] 平台未连接`);
        return;
      }
      const account = accounts.find((a) => a.id === accountId);
      if (!account) {
        addSystemLog('WARN', 'plugin', `[${pluginId}] 未找到账号`);
        return;
      }
      await sendPlatformMarkdownWithKeyboard(
        account,
        t.id,
        markdown,
        keyboard,
        replyInfo?.msgId,
        t.type,
      );
    },

    sendSegments: async (targetId, targetType, segments, options) => {
      const t = resolveTarget(targetId, targetType === 'channel' ? 'group' : targetType);
      if (!accountId) {
        addSystemLog('WARN', 'plugin', `[${pluginId}] 平台未连接`);
        return;
      }
      const account = accounts.find((a) => a.id === accountId);
      if (!account) {
        addSystemLog('WARN', 'plugin', `[${pluginId}] 未找到账号`);
        return;
      }
      if (!t.id) throw new Error('未指定发送目标');

      // quote=true 表示引用原消息；否则仍会带 msgId 走被动回复（不引用）
      const replyMsgId = options?.replyMsgId ?? replyInfo?.msgId;
      const result = await sendPlatformSegments(account, t.id, segments, {
        targetType: targetType === 'channel' ? 'channel' : t.type,
        replyMsgId,
      });

      const conv = conversations.find(
        (c) => c.accountId === accountId && c.peerId === t.id && c.peerType === t.type,
      );
      if (conv) {
        const outboundMsg = recordOutboundMessage(accountId, conv.id, toPlainText(segments), {
          segments,
          status: result.success ? 'sent' : 'failed',
          platformMessageId: result.platformMessageId,
        });
        broadcastNewMessage(conv.id, outboundMsg);
      }
    },

    reply: async (text) => {
      const t = resolveTarget();
      await sendAndLog(t.id, t.type, text, replyInfo?.msgId);
    },

    log: (level, message) => {
      addSystemLog(
        level.toUpperCase() as 'INFO' | 'WARN' | 'ERROR',
        'plugin',
        `[${pluginId}] ${message}`,
      );
    },

    getConnectedAccountId: () => accountId,

    getMessageEvent: () => ({
      message: {
        id: '',
        accountId: accountId || '',
        conversationId: '',
        direction: 'in' as const,
        text: '',
        createdAt: new Date().toISOString(),
      },
      isGroup: replyInfo?.targetType === 'group',
      senderId: replyInfo?.targetId || '',
      senderName: '',
      groupId: replyInfo?.targetType === 'group' ? replyInfo?.targetId : undefined,
    }),
  };
}

export async function ensurePluginsDir(): Promise<void> {
  if (!existsSync(PLUGINS_DIR)) await fs.mkdir(PLUGINS_DIR, { recursive: true });
}

export function getPluginsDir(): string {
  return PLUGINS_DIR;
}
