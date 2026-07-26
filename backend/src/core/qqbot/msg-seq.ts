/**
 * 被动回复的 msg_seq 管理。
 *
 * 官方规则（send.md / overview.md）：
 *  - 唯一键是 `(msg_id, msg_seq)`，重复发送同一个组合会被服务端拒绝。
 *  - 想对同一条用户消息回复多次，必须保持 msg_id 不变、msg_seq 递增 1,2,3…
 *  - 平台在极端情况下可能把同一个 msg_id 推送多次，如果不自己去重就会重复回复。
 *
 * 旧实现从不设置 msg_seq（等价于恒为默认值 1），所以对同一条消息的
 * 第二条及以后的回复全部被平台静默丢弃。
 */

/** 官方被动回复有效期：群 5 分钟、C2C 60 分钟。取较长者做本地清理阈值。 */
const ENTRY_TTL_MS = 60 * 60 * 1000;
const MAX_ENTRIES = 5000;

type SeqEntry = { seq: number; firstSeenAt: number };

const seqByMsgId = new Map<string, SeqEntry>();

function evictExpired(now: number): void {
  if (seqByMsgId.size < MAX_ENTRIES) {
    // 常规路径下只做过期清理，不做全量扫描
    return;
  }
  for (const [key, entry] of seqByMsgId) {
    if (now - entry.firstSeenAt > ENTRY_TTL_MS) seqByMsgId.delete(key);
  }
  // 仍然超限时，按插入顺序丢弃最旧的
  while (seqByMsgId.size >= MAX_ENTRIES) {
    const oldest = seqByMsgId.keys().next();
    if (oldest.done) break;
    seqByMsgId.delete(oldest.value);
  }
}

/**
 * 取下一个 msg_seq。首次回复返回 1，之后依次 2、3…
 * 传入空 msgId（主动消息）时返回 undefined。
 */
export function nextMsgSeq(msgId: string | undefined | null): number | undefined {
  if (!msgId) return undefined;
  const now = Date.now();
  evictExpired(now);

  const existing = seqByMsgId.get(msgId);
  if (!existing) {
    seqByMsgId.set(msgId, { seq: 1, firstSeenAt: now });
    return 1;
  }
  if (now - existing.firstSeenAt > ENTRY_TTL_MS) {
    seqByMsgId.set(msgId, { seq: 1, firstSeenAt: now });
    return 1;
  }
  existing.seq += 1;
  return existing.seq;
}

/** 测试与热重载用 */
export function resetMsgSeq(): void {
  seqByMsgId.clear();
}
