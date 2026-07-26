import { beforeEach, describe, expect, it } from 'vitest';
import { nextMsgSeq, resetMsgSeq } from '../msg-seq.js';

describe('nextMsgSeq', () => {
  beforeEach(() => resetMsgSeq());

  it('主动消息（无 msg_id）不带 msg_seq', () => {
    expect(nextMsgSeq(undefined)).toBeUndefined();
    expect(nextMsgSeq(null)).toBeUndefined();
    expect(nextMsgSeq('')).toBeUndefined();
  });

  it('同一 msg_id 依次递增，这是多次回复能送达的前提', () => {
    expect(nextMsgSeq('M1')).toBe(1);
    expect(nextMsgSeq('M1')).toBe(2);
    expect(nextMsgSeq('M1')).toBe(3);
  });

  it('不同 msg_id 各自独立计数', () => {
    expect(nextMsgSeq('M1')).toBe(1);
    expect(nextMsgSeq('M2')).toBe(1);
    expect(nextMsgSeq('M1')).toBe(2);
  });

  it('大量 msg_id 不会无限增长（有淘汰上限）', () => {
    for (let i = 0; i < 6000; i++) nextMsgSeq(`bulk_${i}`);
    // 只要不抛错、不 OOM 即可；最新的 key 仍然可用
    expect(nextMsgSeq('bulk_5999')).toBe(2);
  });
});
