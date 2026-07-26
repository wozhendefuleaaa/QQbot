/**
 * 互动回调回执。
 *
 * 用户点击键盘按钮会推 `INTERACTION_CREATE`，机器人必须在 **3 秒内**
 * `PUT /interactions/{interaction_id}` 回执，否则客户端一直显示加载中直到超时。
 * 旧实现收到事件后从不回执。
 *
 * 文档：develop/api-v2/server-inter/message/trans/msg-btn.md
 */

import { authHeaders, fetchAccessToken, QQ_GATEWAY_API_BASE } from './auth.js';
import type { BotCredentials } from './types.js';

const BASE = QQ_GATEWAY_API_BASE.replace(/\/$/, '');

/** 官方回执 code 枚举 */
export const InteractionCode = {
  SUCCESS: 0,
  FAILED: 1,
  TOO_FREQUENT: 2,
  DUPLICATE: 3,
  NO_PERMISSION: 4,
  ADMIN_ONLY: 5,
} as const;
export type InteractionCode = (typeof InteractionCode)[keyof typeof InteractionCode];

export async function ackInteraction(
  credentials: BotCredentials,
  interactionId: string,
  code: InteractionCode = InteractionCode.SUCCESS,
): Promise<boolean> {
  const token = await fetchAccessToken(credentials);
  const res = await fetch(`${BASE}/interactions/${encodeURIComponent(interactionId)}`, {
    method: 'PUT',
    headers: { ...authHeaders(credentials, token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  return res.ok;
}
