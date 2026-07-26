/**
 * OneBot v11 动作 API 封装。
 *
 * 旧实现只调用了 4 个动作：`get_login_info`、`send_private_msg`、
 * `send_group_msg`、`delete_msg`。群管理、成员查询、请求处理全部缺失，
 * 因此云崽兼容层里的 `Bot.setGroupBan()` / `Bot.getGroupMemberList()`
 * 之类的调用在 OneBot 账号上永远是静默失败。
 */

import { callOneBotAction } from './server.js';
import { toOneBotSegments, type MessageSegment } from '../../core/message/index.js';
import type { OneBotActionResponse } from './types.js';

function ok(response: OneBotActionResponse): boolean {
  return response.status === 'ok';
}

function num(value: string | number): string | number {
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
}

async function call<T>(
  accountId: string,
  action: string,
  params: Record<string, unknown> = {},
  timeoutMs?: number,
): Promise<T | null> {
  const response = await callOneBotAction(accountId, action, params, timeoutMs);
  return ok(response) ? ((response.data ?? null) as T | null) : null;
}

// ==================== 消息 ====================

export async function sendMsg(
  accountId: string,
  target: { groupId?: string | number; userId?: string | number },
  segments: MessageSegment[],
): Promise<string | null> {
  const message = toOneBotSegments(segments);
  const params: Record<string, unknown> = { message };
  if (target.groupId !== undefined) {
    params.message_type = 'group';
    params.group_id = num(target.groupId);
  } else if (target.userId !== undefined) {
    params.message_type = 'private';
    params.user_id = num(target.userId);
  } else {
    return null;
  }

  const data = await call<{ message_id?: string | number }>(accountId, 'send_msg', params);
  return data?.message_id !== undefined ? String(data.message_id) : null;
}

export type OneBotStoredMessage = {
  message_id?: string | number;
  real_id?: string | number;
  time?: number;
  sender?: { user_id?: number; nickname?: string; card?: string };
  message?: unknown;
  raw_message?: string;
};

export function getMsg(accountId: string, messageId: string | number) {
  return call<OneBotStoredMessage>(accountId, 'get_msg', { message_id: num(messageId) });
}

/** 合并转发。node 段由 `toOneBotSegments` 生成。 */
export async function sendForwardMsg(
  accountId: string,
  target: { groupId?: string | number; userId?: string | number },
  nodes: MessageSegment[],
): Promise<string | null> {
  const messages = toOneBotSegments(nodes);
  if (target.groupId !== undefined) {
    const data = await call<{ message_id?: string | number }>(accountId, 'send_group_forward_msg', {
      group_id: num(target.groupId),
      messages,
    });
    return data?.message_id !== undefined ? String(data.message_id) : null;
  }
  if (target.userId !== undefined) {
    const data = await call<{ message_id?: string | number }>(
      accountId,
      'send_private_forward_msg',
      { user_id: num(target.userId), messages },
    );
    return data?.message_id !== undefined ? String(data.message_id) : null;
  }
  return null;
}

// ==================== 群管理 ====================

export async function setGroupBan(
  accountId: string,
  groupId: string | number,
  userId: string | number,
  duration = 30 * 60,
): Promise<boolean> {
  return ok(
    await callOneBotAction(accountId, 'set_group_ban', {
      group_id: num(groupId),
      user_id: num(userId),
      duration,
    }),
  );
}

export async function setGroupWholeBan(
  accountId: string,
  groupId: string | number,
  enable = true,
): Promise<boolean> {
  return ok(
    await callOneBotAction(accountId, 'set_group_whole_ban', { group_id: num(groupId), enable }),
  );
}

export async function setGroupKick(
  accountId: string,
  groupId: string | number,
  userId: string | number,
  rejectAddRequest = false,
): Promise<boolean> {
  return ok(
    await callOneBotAction(accountId, 'set_group_kick', {
      group_id: num(groupId),
      user_id: num(userId),
      reject_add_request: rejectAddRequest,
    }),
  );
}

export async function setGroupCard(
  accountId: string,
  groupId: string | number,
  userId: string | number,
  card: string,
): Promise<boolean> {
  return ok(
    await callOneBotAction(accountId, 'set_group_card', {
      group_id: num(groupId),
      user_id: num(userId),
      card,
    }),
  );
}

export async function setGroupAdmin(
  accountId: string,
  groupId: string | number,
  userId: string | number,
  enable = true,
): Promise<boolean> {
  return ok(
    await callOneBotAction(accountId, 'set_group_admin', {
      group_id: num(groupId),
      user_id: num(userId),
      enable,
    }),
  );
}

export async function setGroupLeave(
  accountId: string,
  groupId: string | number,
  isDismiss = false,
): Promise<boolean> {
  return ok(
    await callOneBotAction(accountId, 'set_group_leave', {
      group_id: num(groupId),
      is_dismiss: isDismiss,
    }),
  );
}

export async function setGroupSpecialTitle(
  accountId: string,
  groupId: string | number,
  userId: string | number,
  specialTitle: string,
): Promise<boolean> {
  return ok(
    await callOneBotAction(accountId, 'set_group_special_title', {
      group_id: num(groupId),
      user_id: num(userId),
      special_title: specialTitle,
    }),
  );
}

// ==================== 信息查询 ====================

export type OneBotGroupInfo = {
  group_id: number;
  group_name: string;
  member_count?: number;
  max_member_count?: number;
};

export type OneBotGroupMember = {
  group_id: number;
  user_id: number;
  nickname?: string;
  card?: string;
  role?: 'owner' | 'admin' | 'member';
  join_time?: number;
  last_sent_time?: number;
  title?: string;
  shut_up_timestamp?: number;
};

export type OneBotFriend = { user_id: number; nickname?: string; remark?: string };

export function getGroupList(accountId: string) {
  return call<OneBotGroupInfo[]>(accountId, 'get_group_list');
}

export function getGroupInfo(accountId: string, groupId: string | number, noCache = false) {
  return call<OneBotGroupInfo>(accountId, 'get_group_info', {
    group_id: num(groupId),
    no_cache: noCache,
  });
}

export function getGroupMemberList(accountId: string, groupId: string | number) {
  return call<OneBotGroupMember[]>(accountId, 'get_group_member_list', { group_id: num(groupId) });
}

export function getGroupMemberInfo(
  accountId: string,
  groupId: string | number,
  userId: string | number,
  noCache = false,
) {
  return call<OneBotGroupMember>(accountId, 'get_group_member_info', {
    group_id: num(groupId),
    user_id: num(userId),
    no_cache: noCache,
  });
}

export function getFriendList(accountId: string) {
  return call<OneBotFriend[]>(accountId, 'get_friend_list');
}

export function getStrangerInfo(accountId: string, userId: string | number, noCache = false) {
  return call<{ user_id: number; nickname?: string; sex?: string; age?: number }>(
    accountId,
    'get_stranger_info',
    { user_id: num(userId), no_cache: noCache },
  );
}

export function getLoginInfo(accountId: string) {
  return call<{ user_id: number; nickname: string }>(accountId, 'get_login_info');
}

export function getStatus(accountId: string) {
  return call<{ online?: boolean; good?: boolean }>(accountId, 'get_status');
}

export function getVersionInfo(accountId: string) {
  return call<{ app_name?: string; app_version?: string; protocol_version?: string }>(
    accountId,
    'get_version_info',
  );
}

// ==================== 请求处理 ====================

export async function setFriendAddRequest(
  accountId: string,
  flag: string,
  approve: boolean,
  remark?: string,
): Promise<boolean> {
  return ok(await callOneBotAction(accountId, 'set_friend_add_request', { flag, approve, remark }));
}

export async function setGroupAddRequest(
  accountId: string,
  flag: string,
  subType: 'add' | 'invite',
  approve: boolean,
  reason?: string,
): Promise<boolean> {
  return ok(
    await callOneBotAction(accountId, 'set_group_add_request', {
      flag,
      sub_type: subType,
      approve,
      reason,
    }),
  );
}
