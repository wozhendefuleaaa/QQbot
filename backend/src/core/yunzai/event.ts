/**
 * Yunzai 事件对象构造。
 *
 * 语义严格对齐 Yunzai v3 `lib/plugins/loader.js` 的 `dealMsg()`：
 *  - `e.msg`     只由 text 段拼接，并归一化全角 `＃井` → `#`、`※＊` → `*`，最后 trim
 *  - `e.img`     image 段的 url 数组
 *  - `e.file`    `{ name, fid }`
 *  - `e.at`      **被 @ 到的 QQ 号（多个以最后一个为准）**，不是 boolean
 *  - `e.atBot`   是否 @ 了机器人
 *  - `e.isMaster` 是否主人 —— 主人命令的鉴权依据
 *  - `e.hasAlias` 是否命中群配置的 botAlias 前缀（命中后从 e.msg 剥离）
 *  - `e.logText` `[群名(昵称)]` / `[私聊][昵称(QQ)]`
 *
 * 旧实现里 `e.at` 是 boolean、`e.img`/`e.file`/`e.source`/`e.atBot`/`e.isMaster`
 * 全部不存在，`attachments` 被解构出来却从未使用。
 */

import {
  SegmentType,
  YunzaiEvent,
  YunzaiGroup,
  YunzaiFriend,
  YunzaiMember,
  YunzaiRuntime,
} from './types.js';
import { cfg, isMaster as checkIsMaster, isAdmin as checkIsAdmin } from './config.js';
import { unifiedToYunzai, yunzaiToUnified } from './bridge.js';
import { Handler } from './handler.js';
import { renderTemplate } from './renderer.js';
import { toCommandText, type MessageSegment } from '../message/index.js';

/**
 * 事件的平台能力接口。
 * 只有 `sendSegments` 是必需的，其余按平台能力可选实现 —— 未实现时
 * 对应方法返回 false/null，而不是像旧实现那样 console.log 一句然后假装成功。
 */
export type YunzaiTransport = {
  sendSegments: (
    targetId: string,
    targetType: 'user' | 'group',
    segments: MessageSegment[],
    options?: { replyMsgId?: string; quote?: boolean }
  ) => Promise<{ messageId: string | null }>;
  recallMessage?: (
    targetId: string,
    messageId: string,
    targetType: 'user' | 'group'
  ) => Promise<boolean>;
  getGuildId?: (groupId: string) => string | undefined;
  getGroupMemberInfo?: (groupId: string, userId: string) => Promise<Record<string, unknown> | null>;
  getGroupMemberList?: (groupId: string) => Promise<Array<Record<string, unknown>>>;
  setGroupBan?: (groupId: string, userId: string, duration: number) => Promise<boolean>;
  setGroupKick?: (groupId: string, userId: string) => Promise<boolean>;
  setGroupCard?: (groupId: string, userId: string, card: string) => Promise<boolean>;
  getMessage?: (messageId: string) => Promise<Record<string, unknown> | null>;
};

export type YunzaiEventInput = {
  id?: string;
  message_id?: string;
  content?: string;
  /** 结构化内容；优先于 content */
  segments?: MessageSegment[];
  group_id?: string;
  group_name?: string;
  guild_id?: string;
  channel_id?: string;
  author?: { id?: string; username?: string; avatar?: string };
  member?: { nick?: string; roles?: string[] };
  mentions?: Array<{ id?: string; username?: string; avatar?: string }>;
  /** 机器人自身 ID，用于判断 atBot */
  self_id?: string;
};

/** 兼容旧签名的发送回调 */
type LegacySend = (
  targetId: string,
  targetType: 'user' | 'group',
  text: string,
  msgId?: string
) => Promise<void>;

function isLegacySend(value: unknown): value is LegacySend {
  return typeof value === 'function';
}

/** 把旧的纯文本回调包成 transport，保证既有调用点不破 */
function legacyTransport(send: LegacySend): YunzaiTransport {
  return {
    sendSegments: async (targetId, targetType, segments, options) => {
      const { toPlainText } = await import('../message/plain.js');
      await send(targetId, targetType, toPlainText(segments), options?.replyMsgId);
      return { messageId: null };
    },
  };
}

export function createYunzaiEvent(
  messageEvent: YunzaiEventInput,
  botId: string,
  transportOrSend: YunzaiTransport | LegacySend,
  getGuildId?: (groupId: string) => string | undefined
): YunzaiEvent {
  const transport: YunzaiTransport = isLegacySend(transportOrSend)
    ? legacyTransport(transportOrSend)
    : transportOrSend;

  const {
    author,
    content,
    group_id,
    guild_id,
    channel_id,
    id: message_id,
    mentions,
  } = messageEvent;

  const selfId = messageEvent.self_id || botId;

  // 优先使用结构化段；没有时才从纯文本反推
  const unified: MessageSegment[] =
    messageEvent.segments && messageEvent.segments.length > 0
      ? messageEvent.segments
      : content
        ? [{ type: 'text', text: content }]
        : [];

  const messageSegments: SegmentType[] = unifiedToYunzai(unified);

  const isGroup = !!(group_id || guild_id || channel_id);
  const isPrivate = !isGroup;
  const actualGroupId = group_id || channel_id || '';

  const user_id = author?.id || '';
  const user_name = author?.username || '';

  // ---------- dealMsg 语义 ----------

  /** e.msg：只取 text 段，做前缀归一化 */
  let msg = toCommandText(unified);

  /** e.img：全部图片 URL */
  const img = unified
    .filter((s): s is Extract<MessageSegment, { type: 'image' }> => s.type === 'image')
    .map((s) => s.url || s.file || '')
    .filter(Boolean);

  /** e.file：第一个文件段 */
  const fileSeg = unified.find(
    (s): s is Extract<MessageSegment, { type: 'file' }> => s.type === 'file'
  );
  const file = fileSeg ? { name: fileSeg.name || '', fid: fileSeg.fileId || fileSeg.file || '' } : undefined;

  /** e.at / e.atBot：多个 at 以最后一个为准，@到自己算 atBot */
  let at: string | undefined;
  let atBot = false;
  for (const s of unified) {
    if (s.type !== 'at') continue;
    if (s.qq === selfId || s.qq === botId) {
      atBot = true;
    } else {
      at = s.qq;
    }
  }

  /** e.source / e.getReply()：引用的消息 */
  const replySeg = unified.find(
    (s): s is Extract<MessageSegment, { type: 'reply' }> => s.type === 'reply'
  );
  const source: { message_id: string; user_id?: string } | undefined = replySeg
    ? { message_id: replySeg.id, user_id: replySeg.userId }
    : undefined;

  const atUser = (mentions || [])
    .filter((m) => m?.id)
    .map((m) => ({ id: m.id as string, name: m.username || '', avatar: m.avatar || '' }));

  /** e.isMaster / 群配置别名剥离 */
  const isMasterUser = checkIsMaster(user_id);

  let hasAlias = false;
  if (msg && isGroup) {
    const groupCfg = cfg.getGroup(botId, actualGroupId);
    const aliases = Array.isArray(groupCfg.botAlias)
      ? groupCfg.botAlias
      : groupCfg.botAlias
        ? [groupCfg.botAlias]
        : [];
    for (const alias of aliases) {
      if (alias && msg.startsWith(alias)) {
        msg = msg.slice(alias.length).trim();
        hasAlias = true;
        break;
      }
    }
  }

  const card = messageEvent.member?.nick || user_name || '';
  const role: 'owner' | 'admin' | 'member' = messageEvent.member?.roles?.includes('owner')
    ? 'owner'
    : messageEvent.member?.roles?.includes('admin')
      ? 'admin'
      : 'member';

  const groupName = messageEvent.group_name || '';
  const logText = isGroup
    ? `[${groupName || actualGroupId}(${card || user_id})]`
    : `[私聊][${user_name || user_id}(${user_id})]`;

  // ---------- 发送辅助 ----------

  const targetId = isGroup ? actualGroupId : user_id;
  const targetType: 'user' | 'group' = isGroup ? 'group' : 'user';

  async function doSend(
    to: string,
    type: 'user' | 'group',
    message: unknown,
    options: { quote?: boolean; recallMsg?: number; at?: boolean | string; msgId?: string } = {}
  ) {
    const segments = yunzaiToUnified(message as SegmentType | SegmentType[] | string);

    // data.at：在消息开头插入 @
    if (options.at) {
      const atTarget = typeof options.at === 'string' ? options.at : user_id;
      if (atTarget) segments.unshift({ type: 'at', qq: atTarget });
    }

    // quote=true：引用原消息
    const replyMsgId = options.msgId ?? (options.quote ? message_id : undefined);
    if (options.quote && message_id && !segments.some((s) => s.type === 'reply')) {
      segments.unshift({ type: 'reply', id: message_id });
    }

    const result = await transport.sendSegments(to, type, segments, {
      replyMsgId: replyMsgId || message_id,
      quote: options.quote,
    });

    // data.recallMsg：N 秒后撤回
    if (options.recallMsg && options.recallMsg > 0 && result.messageId && transport.recallMessage) {
      setTimeout(
        () => {
          void transport.recallMessage?.(to, result.messageId as string, type).catch(() => {
            /* 撤回失败不影响主流程 */
          });
        },
        options.recallMsg * 1000
      );
    }

    return { message_id: result.messageId || '' };
  }

  // ---------- group / friend / member ----------

  let group: YunzaiGroup | undefined;
  if (isGroup) {
    group = {
      group_id: actualGroupId,
      group_name: groupName,
      guild_id: guild_id || (getGuildId ?? transport.getGuildId)?.(actualGroupId),
      sendMsg: async (m) => doSend(actualGroupId, 'group', m),
      recallMsg: async (messageId: string) =>
        (await transport.recallMessage?.(actualGroupId, messageId, 'group')) ?? false,
      makeForwardMsg: async (messages: unknown[]) => {
        const bot = (globalThis as { Bot?: { makeForwardMsg?: (m: unknown[]) => unknown } }).Bot;
        if (bot?.makeForwardMsg) return bot.makeForwardMsg(messages);
        return { type: 'forward', data: messages };
      },
      pickMember: (userId: string): YunzaiMember => ({
        user_id: userId,
        nickname: '',
        card: '',
        role: 'member',
        info: {},
        sendMsg: async (m: unknown) => doSend(actualGroupId, 'group', m),
        kick: async () => (await transport.setGroupKick?.(actualGroupId, userId)) ?? false,
        ban: async (duration = 0) =>
          (await transport.setGroupBan?.(actualGroupId, userId, duration)) ?? false,
        getInfo: async () => transport.getGroupMemberInfo?.(actualGroupId, userId) ?? null,
      }),
      getMemberMap: async () => {
        const list = (await transport.getGroupMemberList?.(actualGroupId)) ?? [];
        const map = new Map<string, Record<string, unknown>>();
        for (const m of list) map.set(String(m.user_id ?? m.member_openid ?? ''), m);
        return map;
      },
      getInfo: async () => ({ group_id: actualGroupId, group_name: groupName }),
      kickMember: async (userId: string) =>
        (await transport.setGroupKick?.(actualGroupId, userId)) ?? false,
      muteMember: async (userId: string, duration = 0) =>
        (await transport.setGroupBan?.(actualGroupId, userId, duration)) ?? false,
    } as YunzaiGroup;
  }

  let friend: YunzaiFriend | undefined;
  if (isPrivate) {
    friend = {
      user_id,
      nickname: user_name,
      sendMsg: async (m) => doSend(user_id, 'user', m),
      recallMsg: async (messageId: string) =>
        (await transport.recallMessage?.(user_id, messageId, 'user')) ?? false,
    } as YunzaiFriend;
  }

  let member: YunzaiMember | undefined;
  if (isGroup) {
    member = {
      user_id,
      nickname: user_name,
      card,
      role,
      is_owner: role === 'owner',
      is_admin: role === 'admin' || role === 'owner',
      // Yunzai 的 filtPermission 会先检查 `e.member?._info` 是否已就绪
      _info: messageEvent.member || {},
      info: messageEvent.member || {},
      getInfo: async () => transport.getGroupMemberInfo?.(actualGroupId, user_id) ?? null,
    } as YunzaiMember;
  }

  // ---------- runtime ----------

  const runtime: YunzaiRuntime = {
    cfg,
    // 接到真实的 Handler 总线（旧实现这里是硬编码的 false/null）
    handler: {
      has: (key: string) => Handler.has(key),
      call: async (key: string, e: unknown, args?: unknown) => Handler.call(key, e, args),
      callAll: async (key: string, e: unknown, args?: unknown) => Handler.call(key, e, args, true),
    },
    render: async (plugin: string, tplPath: string, data?: unknown, renderCfg?: unknown) =>
      renderTemplate(plugin, tplPath, data, renderCfg),
    initUser: async () => {
      /* 需要 MysInfo/NoteUser 生态，本平台不提供 */
    },
  };

  const e: Record<string, unknown> = {
    user_id,
    self_id: selfId,
    message_id: message_id || messageEvent.message_id || '',
    message: messageSegments,
    raw_message: content || '',
    msg,
    time: Math.floor(Date.now() / 1000),

    message_type: isGroup ? 'group' : 'private',
    sub_type: isGroup ? 'normal' : 'friend',
    post_type: 'message',

    group_id: isGroup ? actualGroupId : undefined,
    group_name: groupName,
    group,
    guild_id,
    channel_id,

    friend,
    member,

    sender: {
      user_id,
      nickname: user_name,
      card,
      role,
    },

    isGroup,
    isPrivate,
    isGuild: !!guild_id,
    isMaster: isMasterUser,
    isAdminUser: checkIsAdmin(user_id),

    // dealMsg 产出的字段
    img,
    file,
    at,
    atBot,
    source,
    hasAlias,
    logText,
    logFnc: '',

    atUser,
    segments: messageSegments,
    /** 平台无关的段数组，插件可以直接拿去做富媒体处理 */
    unifiedSegments: unified,

    originalEvent: messageEvent,
    runtime,

    reply: async (m: unknown, quote = false, data: Record<string, unknown> = {}) =>
      doSend(targetId, targetType, m, {
        quote,
        recallMsg: typeof data.recallMsg === 'number' ? data.recallMsg : undefined,
        at: data.at as boolean | string | undefined,
        msgId: data.msgId as string | undefined,
      }),

    replyMsg: async (m: unknown) => doSend(targetId, targetType, m),

    /** 取回被引用的消息 */
    getReply: async () => {
      if (!source?.message_id) return null;
      return transport.getMessage?.(source.message_id) ?? null;
    },

    bot: (globalThis as { Bot?: unknown }).Bot,

    recall: async () => {
      if (!message_id) return false;
      return (await transport.recallMessage?.(targetId, message_id, targetType)) ?? false;
    },

    getAtUser: () => atUser.map((u) => u.id),
    hasAt: () => atUser.length > 0 || !!at,
    isAt: (userId: string) => atUser.some((u) => u.id === userId) || at === userId,

    log: {
      info: (...args: unknown[]) => console.log('[Yunzai]', ...args),
      warn: (...args: unknown[]) => console.warn('[Yunzai]', ...args),
      error: (...args: unknown[]) => console.error('[Yunzai]', ...args),
      debug: (...args: unknown[]) => console.debug('[Yunzai]', ...args),
    },
  };

  // 云崽插件习惯用 e.msg_id，做成 message_id 的别名。
  // 对象字面量里的 get/set 无法声明 this 类型，所以用 defineProperty。
  Object.defineProperty(e, 'msg_id', {
    enumerable: true,
    configurable: true,
    get(): string {
      return e.message_id as string;
    },
    set(v: string | undefined) {
      e.message_id = v || '';
    },
  });

  return e as unknown as YunzaiEvent;
}

/** 频道消息事件 */
export function createGuildMessageEvent(
  messageEvent: YunzaiEventInput,
  botId: string,
  transport: YunzaiTransport | LegacySend
): YunzaiEvent {
  const event = createYunzaiEvent(messageEvent, botId, transport);
  event.guild_id = messageEvent.guild_id;
  event.channel_id = messageEvent.channel_id;
  event.sub_type = 'guild';
  return event;
}

/** 私聊消息事件 */
export function createPrivateMessageEvent(
  messageEvent: YunzaiEventInput,
  botId: string,
  transport: YunzaiTransport | LegacySend
): YunzaiEvent {
  const event = createYunzaiEvent(messageEvent, botId, transport);
  event.message_type = 'private';
  event.sub_type = 'friend';
  return event;
}

/** 群消息事件 */
export function createGroupMessageEvent(
  messageEvent: YunzaiEventInput,
  botId: string,
  transport: YunzaiTransport | LegacySend,
  getGuildId?: (groupId: string) => string | undefined
): YunzaiEvent {
  const event = createYunzaiEvent(messageEvent, botId, transport, getGuildId);
  event.message_type = 'group';
  event.sub_type = 'normal';
  return event;
}
