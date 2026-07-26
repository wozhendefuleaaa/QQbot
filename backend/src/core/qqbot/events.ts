/**
 * QQ 机器人事件解析模块
 *
 * 完整适配官方事件类型，并把消息内容归一化成 `MessageSegment[]`：
 * - 群消息、单聊消息、频道消息、频道私信
 * - 互动事件（按钮回调）
 * - 好友事件、群机器人事件、群成员事件 → notice 通道
 * - 频道成员/反应/论坛/音频事件
 * - Ready / Resumed 网关事件
 *
 * 与旧版的关键差异：
 * 1. 富媒体不再只取第一张图并拼成 `<url>`，而是全部附件都转成对应的段。
 * 2. `mentions` 与 `message_reference` 从「从未读取」变成 at / reply 段。
 * 3. FRIEND_ADD / GROUP_ADD_ROBOT / MESSAGE_AUDIT_* 不再当作聊天消息写进会话，
 *    改走 notice 通道（旧实现会把它们变成会话列表里的假消息）。
 */

import type {
  GatewayPayload,
  GatewayReadyData,
  GuildEvent,
  ChannelEvent,
  GuildMemberEvent,
  MessageReactionEvent,
  ForumEvent,
  AudioEvent,
  ParsedInboundEvent,
  NormalizedNotice,
} from './types.js';
import { buildInboundSegments } from './content.js';
import { toPlainText } from '../message/plain.js';
import { seg, type MessageSegment } from '../message/segment.js';

// ==================== 工具 ====================

function firstNonEmptyString(...candidates: unknown[]): string | undefined {
  for (const x of candidates) {
    if (typeof x === 'string' && x.trim()) return x.trim();
  }
  return undefined;
}

function readPath(source: unknown, path: string): unknown {
  return path
    .split('/')
    .reduce<unknown>(
      (acc, key) =>
        acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[key] : undefined,
      source,
    );
}

function getPeerName(d: Record<string, unknown>, defaultPrefix: string, peerId: string): string {
  const author = (d?.author as Record<string, unknown>) || {};
  const member = (d?.member as Record<string, unknown>) || {};
  return (
    firstNonEmptyString(member?.nick, author?.username, author?.id) || `${defaultPrefix} ${peerId}`
  );
}

function getSender(d: Record<string, unknown>): { senderId?: string; senderName?: string } {
  const author = (d?.author as Record<string, unknown>) || {};
  const member = (d?.member as Record<string, unknown>) || {};
  return {
    senderId: firstNonEmptyString(
      author?.member_openid,
      author?.user_openid,
      author?.id,
      d?.user_openid,
    ),
    senderName: firstNonEmptyString(member?.nick, author?.username),
  };
}

/** 构造一个只作为通知、不写入会话的解析结果 */
function noticeEvent(
  eventType: string,
  peerType: 'user' | 'group' | 'channel',
  peerId: string,
  peerName: string,
  notice: NormalizedNotice,
  d: unknown,
  description: string,
): ParsedInboundEvent {
  return {
    eventType,
    shouldRecord: false,
    peerType,
    peerId,
    peerName,
    content: description,
    segments: [seg.text(description)],
    notice,
    rawPayload: d,
  };
}

/** 构造一个纯信息性的、既不记录也不通知的解析结果 */
function infoEvent(
  eventType: string,
  peerType: 'user' | 'group' | 'channel',
  peerId: string,
  peerName: string,
  description: string,
  d: unknown,
): ParsedInboundEvent {
  return {
    eventType,
    shouldRecord: false,
    peerType,
    peerId,
    peerName,
    content: description,
    segments: [seg.text(description)],
    rawPayload: d,
  };
}

// ==================== 事件分发 ====================

export function parseGatewayEvent(payload: GatewayPayload): ParsedInboundEvent | null {
  const eventType = payload.t || '';
  const d = (payload.d || {}) as Record<string, unknown>;

  switch (eventType) {
    // ---- 消息类 ----
    case 'GROUP_AT_MESSAGE_CREATE':
    case 'GROUP_MESSAGE_CREATE':
      return parseGroupMessage(d, eventType);
    case 'C2C_MESSAGE_CREATE':
      return parseC2CMessage(d, eventType);
    case 'AT_MESSAGE_CREATE':
    case 'MESSAGE_CREATE':
      return parseChannelMessage(d, eventType);
    case 'DIRECT_MESSAGE_CREATE':
      return parseDirectMessage(d, eventType);
    case 'INTERACTION_CREATE':
      return parseInteraction(payload);

    // ---- 好友 / 群机器人：通知，不是聊天消息 ----
    case 'FRIEND_ADD':
    case 'FRIEND_DEL':
      return parseFriendEvent(d, eventType);
    case 'GROUP_ADD_ROBOT':
    case 'GROUP_DEL_ROBOT':
      return parseGroupRobotEvent(d, eventType);
    case 'GROUP_MEMBER_ADD':
    case 'GROUP_MEMBER_REMOVE':
      return parseGroupMemberEvent(d, eventType);
    case 'GROUP_MSG_REJECT':
    case 'GROUP_MSG_RECEIVE':
    case 'C2C_MSG_REJECT':
    case 'C2C_MSG_RECEIVE':
      return parseMsgSwitchEvent(d, eventType);

    // ---- 消息审核 ----
    case 'MESSAGE_AUDIT_PASS':
    case 'MESSAGE_AUDIT_REJECT':
      return parseMessageAudit(d, eventType);

    // ---- 网关生命周期 ----
    case 'READY':
      return {
        ...infoEvent('READY', 'user', 'system', 'Gateway Ready', JSON.stringify(d), d),
        content: JSON.stringify(d),
      };
    case 'RESUMED':
      return infoEvent('RESUMED', 'user', 'system', 'Gateway Resumed', 'Session resumed', d);

    default:
      break;
  }

  // ---- 频道 / 子频道 ----
  if (['GUILD_CREATE', 'GUILD_UPDATE', 'GUILD_DELETE'].includes(eventType)) {
    const guild = d as unknown as GuildEvent;
    return infoEvent(
      eventType,
      'channel',
      firstNonEmptyString(d?.id) || 'guild',
      guild?.name || eventType,
      `${eventType}: ${guild?.name || ''}`,
      d,
    );
  }

  if (['CHANNEL_CREATE', 'CHANNEL_UPDATE', 'CHANNEL_DELETE'].includes(eventType)) {
    const channel = d as unknown as ChannelEvent;
    return infoEvent(
      eventType,
      'channel',
      firstNonEmptyString(d?.id) || 'channel',
      channel?.name || eventType,
      `${eventType}: ${channel?.name || ''}`,
      d,
    );
  }

  if (['GUILD_MEMBER_ADD', 'GUILD_MEMBER_UPDATE', 'GUILD_MEMBER_REMOVE'].includes(eventType)) {
    const member = d as unknown as GuildMemberEvent;
    const userId = firstNonEmptyString(member?.user?.id) || 'member';
    return noticeEvent(
      eventType,
      'channel',
      userId,
      member?.user?.username || 'Unknown',
      {
        noticeType:
          eventType === 'GUILD_MEMBER_REMOVE'
            ? 'group_member_decrease'
            : eventType === 'GUILD_MEMBER_ADD'
              ? 'group_member_increase'
              : 'unknown',
        userId,
        groupId: firstNonEmptyString(d?.guild_id),
      },
      d,
      `${eventType}: ${member?.user?.username || ''}`,
    );
  }

  if (['MESSAGE_REACTION_ADD', 'MESSAGE_REACTION_REMOVE'].includes(eventType)) {
    const reaction = d as unknown as MessageReactionEvent;
    return infoEvent(
      eventType,
      'channel',
      firstNonEmptyString(reaction?.user_id) || 'reactor',
      `Reaction: ${eventType}`,
      `emoji_id=${reaction?.emoji?.id}`,
      d,
    );
  }

  if (
    [
      'FORUM_THREAD_CREATE',
      'FORUM_THREAD_UPDATE',
      'FORUM_THREAD_DELETE',
      'FORUM_POST_CREATE',
      'FORUM_POST_DELETE',
      'FORUM_REPLY_CREATE',
      'FORUM_REPLY_DELETE',
      'FORUM_PUBLISH_AUDIT_RESULT',
    ].includes(eventType)
  ) {
    const forum = d as unknown as ForumEvent;
    return infoEvent(
      eventType,
      'channel',
      firstNonEmptyString(forum?.thread_id, d?.channel_id) || 'forum',
      eventType,
      firstNonEmptyString(forum?.content, forum?.title) || eventType,
      d,
    );
  }

  if (['AUDIO_START', 'AUDIO_FINISH', 'AUDIO_ON_MIC', 'AUDIO_OFF_MIC'].includes(eventType)) {
    const audio = d as unknown as AudioEvent;
    return infoEvent(
      eventType,
      'channel',
      firstNonEmptyString(audio?.channel_id) || 'audio',
      eventType,
      eventType,
      d,
    );
  }

  // ---- 通用 MESSAGE 回退 ----
  if (eventType.includes('MESSAGE')) {
    return parseGenericMessage(d, eventType, payload);
  }

  return null;
}

// ==================== 消息解析器 ====================

function finish(
  base: Omit<ParsedInboundEvent, 'content' | 'segments'>,
  segments: MessageSegment[],
  emptyLabel: string,
): ParsedInboundEvent {
  const content = toPlainText(segments);
  return {
    ...base,
    segments,
    content: content || emptyLabel,
  };
}

function parseGroupMessage(
  d: Record<string, unknown>,
  eventType: string,
): ParsedInboundEvent | null {
  const groupId = firstNonEmptyString(d?.group_openid, d?.group_id);
  if (!groupId) return null;

  const segments = buildInboundSegments({
    content:
      firstNonEmptyString(d?.content, (d?.message as Record<string, unknown>)?.content) ?? '',
    attachments: d?.attachments,
    mentions: d?.mentions,
    messageReference: d?.message_reference,
    mentionEveryone: d?.mention_everyone,
    stripLeadingSlash: true,
  });

  return finish(
    {
      eventType,
      shouldRecord: true,
      peerType: 'group',
      peerId: groupId,
      peerOpenId: firstNonEmptyString(d?.group_openid),
      peerName: `群聊 ${groupId}`,
      inboundMsgId: firstNonEmptyString(d?.id, d?.message_id),
      ...getSender(d),
      rawPayload: d,
    },
    segments,
    '[非文本消息]',
  );
}

function parseC2CMessage(d: Record<string, unknown>, eventType: string): ParsedInboundEvent | null {
  const author = (d?.author as Record<string, unknown>) || {};
  const userId = firstNonEmptyString(
    author?.user_openid,
    author?.member_openid,
    d?.user_openid,
    author?.id,
  );
  if (!userId) return null;

  const segments = buildInboundSegments({
    content: d?.content ?? '',
    attachments: d?.attachments,
    mentions: d?.mentions,
    messageReference: d?.message_reference,
    stripLeadingSlash: true,
  });

  return finish(
    {
      eventType,
      shouldRecord: true,
      peerType: 'user',
      peerId: userId,
      peerOpenId: firstNonEmptyString(author?.user_openid),
      peerName: getPeerName(d, '用户', userId),
      inboundMsgId: firstNonEmptyString(d?.id),
      ...getSender(d),
      rawPayload: d,
    },
    segments,
    '[非文本消息]',
  );
}

/**
 * 频道消息（公域 AT_MESSAGE_CREATE / 私域 MESSAGE_CREATE）。
 * 旧实现这两条路径完全不看 attachments，频道里的图片全部丢失。
 */
function parseChannelMessage(
  d: Record<string, unknown>,
  eventType: string,
): ParsedInboundEvent | null {
  const channelId = firstNonEmptyString(
    d?.channel_id,
    eventType === 'AT_MESSAGE_CREATE' ? d?.id : undefined,
  );
  if (!channelId) return null;

  const segments = buildInboundSegments({
    content: d?.content ?? '',
    attachments: d?.attachments,
    mentions: d?.mentions,
    messageReference: d?.message_reference,
    mentionEveryone: d?.mention_everyone,
  });

  return finish(
    {
      eventType,
      shouldRecord: true,
      peerType: 'channel',
      peerId: channelId,
      peerName: getPeerName(d, '频道', channelId),
      guildId: firstNonEmptyString(d?.guild_id),
      inboundMsgId: firstNonEmptyString(d?.id),
      ...getSender(d),
      rawPayload: d,
    },
    segments,
    '[频道消息]',
  );
}

function parseDirectMessage(
  d: Record<string, unknown>,
  eventType: string,
): ParsedInboundEvent | null {
  const guildId = firstNonEmptyString(d?.guild_id);
  if (!guildId) return null;

  const segments = buildInboundSegments({
    content: d?.content ?? '',
    attachments: d?.attachments,
    mentions: d?.mentions,
    messageReference: d?.message_reference,
  });

  return finish(
    {
      eventType,
      shouldRecord: true,
      peerType: 'user',
      // 频道私信必须用 guild_id 回复（POST /dms/{guild_id}/messages）
      peerId: guildId,
      peerName: getPeerName(d, '私信', guildId),
      guildId,
      inboundMsgId: firstNonEmptyString(d?.id),
      ...getSender(d),
      rawPayload: d,
    },
    segments,
    '[私信消息]',
  );
}

function parseInteraction(payload: GatewayPayload): ParsedInboundEvent | null {
  const d = (payload.d || {}) as Record<string, unknown>;

  // type=13 是回调地址校验，不是用户交互
  if (Number(readPath(payload, 'd/type')) === 13) return null;

  const chatType = Number(readPath(payload, 'd/chat_type'));
  const scene = String(readPath(payload, 'd/scene') || '');
  const isGroup = chatType === 1 || scene === 'group';

  const groupId = firstNonEmptyString(
    readPath(payload, 'd/group_openid'),
    readPath(payload, 'd/group_id'),
  );
  const userId = firstNonEmptyString(
    readPath(payload, 'd/group_member_openid'),
    readPath(payload, 'd/user_openid'),
    readPath(payload, 'd/author/id'),
  );

  const peerId = isGroup ? groupId : userId;
  if (!peerId) return null;

  const buttonData = firstNonEmptyString(readPath(payload, 'd/data/resolved/button_data')) || '';
  const segments = buttonData ? [seg.text(buttonData)] : [];

  return finish(
    {
      eventType: 'INTERACTION_CREATE',
      shouldRecord: true,
      peerType: isGroup ? 'group' : 'user',
      peerId,
      peerOpenId: firstNonEmptyString(groupId, userId),
      peerName: isGroup ? `群聊 ${peerId}` : `用户 ${peerId}`,
      // 官方要求 3 秒内 PUT /interactions/{id} 回执，否则客户端一直转圈
      interactionId: firstNonEmptyString(payload.id, d?.id),
      inboundMsgId: firstNonEmptyString(payload.id),
      senderId: userId,
      rawPayload: d,
    },
    segments,
    '[交互事件]',
  );
}

// ==================== 通知类解析器 ====================

function parseFriendEvent(d: Record<string, unknown>, eventType: string): ParsedInboundEvent {
  const openid = firstNonEmptyString(d?.openid) || 'unknown';
  const added = eventType === 'FRIEND_ADD';
  return noticeEvent(
    eventType,
    'user',
    openid,
    added ? `新好友 ${openid}` : `好友移除 ${openid}`,
    {
      noticeType: added ? 'friend_add' : 'friend_remove',
      userId: openid,
    },
    d,
    added ? `用户 ${openid} 添加了机器人` : `用户 ${openid} 移除了机器人`,
  );
}

function parseGroupRobotEvent(d: Record<string, unknown>, eventType: string): ParsedInboundEvent {
  const groupId = firstNonEmptyString(d?.group_openid) || 'unknown';
  const operator = firstNonEmptyString(d?.op_member_openid);
  const added = eventType === 'GROUP_ADD_ROBOT';
  return noticeEvent(
    eventType,
    'group',
    groupId,
    added ? `机器人入群 ${groupId}` : `机器人退群 ${groupId}`,
    {
      noticeType: added ? 'group_bot_add' : 'group_bot_remove',
      groupId,
      operatorId: operator,
    },
    d,
    `${added ? '机器人加入' : '机器人退出'}群 ${groupId}${operator ? `（操作者 ${operator}）` : ''}`,
  );
}

function parseGroupMemberEvent(d: Record<string, unknown>, eventType: string): ParsedInboundEvent {
  const groupId = firstNonEmptyString(d?.group_openid) || 'unknown';
  const memberId = firstNonEmptyString(d?.member_openid);
  const added = eventType === 'GROUP_MEMBER_ADD';
  return noticeEvent(
    eventType,
    'group',
    groupId,
    `群成员变动 ${groupId}`,
    {
      noticeType: added ? 'group_member_increase' : 'group_member_decrease',
      groupId,
      userId: memberId,
    },
    d,
    `${added ? '成员加入' : '成员退出'} ${memberId || ''} @ 群 ${groupId}`,
  );
}

/** 群/单聊的「消息接收开关」与「拒绝」事件 */
function parseMsgSwitchEvent(d: Record<string, unknown>, eventType: string): ParsedInboundEvent {
  const isGroup = eventType.startsWith('GROUP');
  const groupId = firstNonEmptyString(d?.group_openid);
  const userId = firstNonEmptyString(d?.openid);
  const reject = eventType.endsWith('REJECT');

  const noticeType = isGroup
    ? reject
      ? 'group_msg_reject'
      : 'group_msg_receive'
    : reject
      ? 'friend_msg_reject'
      : 'friend_msg_receive';

  return noticeEvent(
    eventType,
    isGroup ? 'group' : 'user',
    groupId || userId || 'unknown',
    eventType,
    { noticeType, groupId, userId, operatorId: firstNonEmptyString(d?.op_member_openid) },
    d,
    reject ? '对方关闭了主动消息接收' : '对方开启了主动消息接收',
  );
}

function parseMessageAudit(d: Record<string, unknown>, eventType: string): ParsedInboundEvent {
  const pass = eventType === 'MESSAGE_AUDIT_PASS';
  const auditId = firstNonEmptyString(d?.audit_id) || 'unknown';
  return noticeEvent(
    eventType,
    'channel',
    firstNonEmptyString(d?.channel_id, d?.guild_id) || 'audit',
    `消息审核 ${auditId}`,
    {
      noticeType: pass ? 'message_audit_pass' : 'message_audit_reject',
      messageId: firstNonEmptyString(d?.message_id),
      groupId: firstNonEmptyString(d?.guild_id),
    },
    d,
    `消息审核${pass ? '通过' : '拒绝'}: audit_id=${auditId}`,
  );
}

function parseGenericMessage(
  d: Record<string, unknown>,
  eventType: string,
  payload: GatewayPayload,
): ParsedInboundEvent | null {
  const groupId = firstNonEmptyString(d?.group_openid, d?.group_id);
  const channelId = firstNonEmptyString(d?.channel_id);
  const author = (d?.author as Record<string, unknown>) || {};
  const userId = firstNonEmptyString(
    author?.member_openid,
    author?.user_openid,
    d?.user_openid,
    author?.id,
  );
  const peerId = groupId || channelId || userId;
  if (!peerId) return null;

  const segments = buildInboundSegments({
    content: d?.content ?? '',
    attachments: d?.attachments,
    mentions: d?.mentions,
    messageReference: d?.message_reference,
    mentionEveryone: d?.mention_everyone,
    stripLeadingSlash: true,
  });

  const peerType = groupId ? 'group' : channelId ? 'channel' : 'user';

  return finish(
    {
      eventType,
      shouldRecord: true,
      peerType,
      peerId,
      peerOpenId: firstNonEmptyString(groupId, userId),
      peerName: getPeerName(d, groupId ? '群聊' : channelId ? '频道' : '用户', peerId),
      guildId: firstNonEmptyString(d?.guild_id),
      inboundMsgId: firstNonEmptyString(payload.id, d?.id),
      ...getSender(d),
      rawPayload: d,
    },
    segments,
    '[非文本消息]',
  );
}

/** 从 READY 事件中提取 session_id */
export function extractSessionId(parsed: ParsedInboundEvent): string | null {
  if (parsed.eventType !== 'READY') return null;
  try {
    const data = typeof parsed.content === 'string' ? JSON.parse(parsed.content) : parsed.content;
    return (data as GatewayReadyData)?.session_id || null;
  } catch {
    return null;
  }
}
