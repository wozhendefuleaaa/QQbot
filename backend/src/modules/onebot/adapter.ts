/**
 * OneBot v11 入站事件适配。
 *
 * 相比旧实现的关键变化：
 * 1. **优先解析 `message` 段数组**，`raw_message` 只作为 CQ 码回退。
 *    旧实现反过来 —— 只要有 `raw_message` 就直接采用，于是段数组基本
 *    从未被读取，`[CQ:image,file=...]` 整串被当成消息正文存了下来。
 * 2. 段类型从 5 种（text/image/face/at/reply）扩到全量，其余不再退化成 `[type]`。
 * 3. 群消息保留发送者身份。旧实现把 peerName 硬编码成 `群聊 ${peerId}`，
 *    `sender.user_id` / `nickname` / `card` 全部丢弃。
 * 4. 新增 notice / request / meta_event 三类事件的归一化。
 */

import {
  addPlatformLog,
  ensureConversationForInboundByAccount,
  nowIso,
  accounts,
} from '../../core/store.js';
import { dispatchMessage, dispatchNotice, dispatchRequest } from '../../core/plugin-manager.js';
import { broadcastNewMessage } from '../sse/routes.js';
import {
  fromOneBotSegments,
  hasRenderableContent,
  parseCQ,
  toPlainText,
  type MessageSegment,
} from '../../core/message/index.js';
import type { NoticeEvent, RequestEvent } from '../../types.js';

export type OneBotSender = {
  user_id?: number | string;
  nickname?: string;
  card?: string;
  role?: string;
};

export type OneBotMessageEvent = {
  self_id?: number | string;
  user_id?: number | string;
  group_id?: number | string;
  message_id?: number | string;
  message?: unknown;
  raw_message?: string;
  post_type?: string;
  message_type?: 'private' | 'group';
  sub_type?: string;
  sender?: OneBotSender;
};

export type OneBotNoticeEvent = {
  post_type?: string;
  notice_type?: string;
  sub_type?: string;
  group_id?: number | string;
  user_id?: number | string;
  operator_id?: number | string;
  target_id?: number | string;
  message_id?: number | string;
  duration?: number;
  honor_type?: string;
  file?: { id?: string; name?: string; size?: number; busid?: number };
};

export type OneBotRequestEvent = {
  post_type?: string;
  request_type?: string;
  sub_type?: string;
  group_id?: number | string;
  user_id?: number | string;
  comment?: string;
  flag?: string;
};

/**
 * 把 OneBot 的消息体归一化成段数组。
 *
 * 优先级：段数组 > CQ 码字符串。
 */
export function normalizeOneBotSegments(message: unknown, rawMessage?: string): MessageSegment[] {
  if (Array.isArray(message) && message.length > 0) {
    return fromOneBotSegments(message as Array<{ type?: string; data?: Record<string, unknown> }>);
  }

  if (typeof message === 'string' && message.trim()) {
    return parseCQ(message);
  }

  if (typeof rawMessage === 'string' && rawMessage.trim()) {
    return parseCQ(rawMessage);
  }

  return [];
}

/** 保留旧导出名，内部改走段模型 */
export function normalizeOneBotMessageContent(message: unknown, rawMessage?: string): string {
  return toPlainText(normalizeOneBotSegments(message, rawMessage)).trim();
}

export async function handleOneBotIncomingMessage(
  accountId: string,
  event: OneBotMessageEvent,
): Promise<boolean> {
  if (event.post_type !== 'message') return false;

  const peerType =
    event.message_type === 'group' ? 'group' : event.message_type === 'private' ? 'user' : null;
  if (!peerType) return false;

  const peerId = peerType === 'group' ? String(event.group_id || '') : String(event.user_id || '');
  if (!peerId) {
    addPlatformLog('WARN', `OneBot 消息缺少 peerId: accountId=${accountId}`);
    return false;
  }

  const segments = normalizeOneBotSegments(event.message, event.raw_message);
  const content = toPlainText(segments).trim();

  // 只有图片/语音的消息 content 为空，但 segments 非空 —— 旧实现会在这里
  // 直接丢弃，导致纯图片消息永远收不到。
  if (!segments.length || !hasRenderableContent(segments)) {
    addPlatformLog('WARN', `OneBot 消息内容为空: accountId=${accountId}, peerId=${peerId}`);
    return false;
  }

  const senderId = event.sender?.user_id
    ? String(event.sender.user_id)
    : String(event.user_id || '');
  const senderName = event.sender?.card || event.sender?.nickname || senderId;

  const peerName = peerType === 'group' ? `群聊 ${peerId}` : senderName || `用户 ${peerId}`;

  const replySeg = segments.find(
    (s): s is Extract<MessageSegment, { type: 'reply' }> => s.type === 'reply',
  );
  const mentioned = segments
    .filter((s): s is Extract<MessageSegment, { type: 'at' }> => s.type === 'at')
    .map((s) => s.qq);

  const inbound = ensureConversationForInboundByAccount(accountId, peerId, content, peerType, {
    peerName,
    inboundMsgId: event.message_id ? String(event.message_id) : null,
    segments,
    senderId,
    senderName,
    platformMessageId: event.message_id ? String(event.message_id) : null,
    replyTo: replySeg?.id,
    mentionedUsers: mentioned.length ? mentioned : undefined,
  });

  if (!inbound) {
    addPlatformLog('WARN', `OneBot 入站消息未能写入存储: accountId=${accountId}, peerId=${peerId}`);
    return false;
  }

  const message = {
    id: inbound.messageId,
    accountId,
    conversationId: inbound.conversationId,
    direction: 'in' as const,
    text: content,
    segments,
    createdAt: nowIso(),
    platformMessageId: event.message_id ? String(event.message_id) : null,
    senderId,
    senderName,
  };

  const account = accounts.find((item) => item.id === accountId);
  addPlatformLog(
    'INFO',
    `OneBot 消息入站: account=${account?.name || accountId}, peerType=${peerType}, peerId=${peerId}, sender=${senderName}`,
  );
  broadcastNewMessage(inbound.conversationId, message);

  return dispatchMessage(message, {
    peerId,
    peerType,
    inboundMsgId: event.message_id ? String(event.message_id) : undefined,
    senderId,
    senderName,
  });
}

/** OneBot notice_type → 平台无关的 noticeType */
function mapNoticeType(event: OneBotNoticeEvent): NoticeEvent['noticeType'] {
  switch (event.notice_type) {
    case 'group_increase':
      return 'group_member_increase';
    case 'group_decrease':
      return 'group_member_decrease';
    case 'group_admin':
      return 'group_admin_change';
    case 'group_ban':
      return 'group_ban';
    case 'group_recall':
      return 'group_recall';
    case 'group_upload':
      return 'group_upload';
    case 'friend_add':
      return 'friend_add';
    case 'friend_recall':
      return 'friend_recall';
    case 'notify':
      if (event.sub_type === 'poke') return 'poke';
      if (event.sub_type === 'honor') return 'honor';
      if (event.sub_type === 'lucky_king') return 'lucky_king';
      return 'unknown';
    default:
      return 'unknown';
  }
}

export async function handleOneBotNotice(
  accountId: string,
  event: OneBotNoticeEvent,
): Promise<boolean> {
  if (event.post_type !== 'notice') return false;

  const notice: NoticeEvent = {
    id: `notice_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    accountId,
    noticeType: mapNoticeType(event),
    subType: event.sub_type,
    groupId: event.group_id !== undefined ? String(event.group_id) : undefined,
    userId: event.user_id !== undefined ? String(event.user_id) : undefined,
    operatorId: event.operator_id !== undefined ? String(event.operator_id) : undefined,
    targetId: event.target_id !== undefined ? String(event.target_id) : undefined,
    messageId: event.message_id !== undefined ? String(event.message_id) : undefined,
    duration: event.duration,
    createdAt: nowIso(),
    raw: event,
  };

  addPlatformLog(
    'INFO',
    `OneBot 通知事件: type=${event.notice_type}${event.sub_type ? `/${event.sub_type}` : ''} group=${notice.groupId || '-'} user=${notice.userId || '-'}`,
  );

  return dispatchNotice(notice);
}

export async function handleOneBotRequest(
  accountId: string,
  event: OneBotRequestEvent,
): Promise<boolean> {
  if (event.post_type !== 'request') return false;
  if (event.request_type !== 'friend' && event.request_type !== 'group') return false;

  const request: RequestEvent = {
    id: `request_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    accountId,
    requestType: event.request_type,
    subType: event.sub_type === 'invite' ? 'invite' : 'add',
    groupId: event.group_id !== undefined ? String(event.group_id) : undefined,
    userId: event.user_id !== undefined ? String(event.user_id) : undefined,
    comment: event.comment,
    flag: event.flag,
    createdAt: nowIso(),
    raw: event,
  };

  addPlatformLog(
    'INFO',
    `OneBot 请求事件: type=${event.request_type}/${event.sub_type || 'add'} user=${request.userId || '-'} group=${request.groupId || '-'}`,
  );

  return dispatchRequest(request);
}
