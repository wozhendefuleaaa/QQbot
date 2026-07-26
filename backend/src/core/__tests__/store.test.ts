/**
 * store 的索引一致性测试。
 *
 * 回归重点：新增消息/会话必须同步维护 `messagesByConversationId` 与
 * `conversationById`。此前 `chat/routes.ts` 直接 `messages.push()`，
 * `findMessagesByConversationId()` 会一直返回过期结果，直到下一次
 * `rebuildIndexes()`（只在磁盘加载或消息裁剪时触发）。
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  appendConversation,
  appendMessage,
  conversations,
  ensureConversationForInboundByAccount,
  findConversationById,
  findMessagesByConversationId,
  id,
  messages,
  nowIso,
  recordOutboundMessage,
} from '../store.js';

function reset() {
  conversations.splice(0, conversations.length);
  messages.splice(0, messages.length);
}

beforeEach(reset);

describe('索引一致性', () => {
  it('appendConversation 会同步 conversationById 索引', () => {
    const conv = appendConversation({
      id: id('conv'),
      accountId: 'acc1',
      peerId: 'G1',
      peerType: 'group',
      peerName: '测试群',
      lastMessage: '',
      lastInboundMsgId: null,
      updatedAt: nowIso(),
    });

    expect(findConversationById(conv.id)).toBe(conv);
  });

  it('appendMessage 立刻可以通过索引查到，不需要等 rebuildIndexes', () => {
    const conv = appendConversation({
      id: id('conv'),
      accountId: 'acc1',
      peerId: 'G1',
      peerType: 'group',
      peerName: '群',
      lastMessage: '',
      lastInboundMsgId: null,
      updatedAt: nowIso(),
    });

    const msg = appendMessage({
      id: id('msg'),
      accountId: 'acc1',
      conversationId: conv.id,
      direction: 'in',
      text: 'hi',
      segments: [{ type: 'text', text: 'hi' }],
      createdAt: nowIso(),
    });

    expect(findMessagesByConversationId(conv.id)).toEqual([msg]);
  });

  it('recordOutboundMessage 保留段与平台消息 ID', () => {
    const conv = appendConversation({
      id: id('conv'),
      accountId: 'acc1',
      peerId: 'U1',
      peerType: 'user',
      peerName: '用户',
      lastMessage: '',
      lastInboundMsgId: null,
      updatedAt: nowIso(),
    });

    const msg = recordOutboundMessage('acc1', conv.id, '[图片]', {
      segments: [{ type: 'image', url: 'https://x.test/a.png' }],
      status: 'sent',
      platformMessageId: 'PLATFORM_1',
    });

    expect(msg.segments).toEqual([{ type: 'image', url: 'https://x.test/a.png' }]);
    // 撤回接口要用平台 ID，不是本地 id
    expect(msg.platformMessageId).toBe('PLATFORM_1');
    expect(findMessagesByConversationId(conv.id)).toHaveLength(1);
  });
});

describe('ensureConversationForInboundByAccount', () => {
  it('首次入站创建会话并写入消息', () => {
    const result = ensureConversationForInboundByAccount('acc1', 'G1', '你好', 'group', {
      peerName: '测试群',
      inboundMsgId: 'M1',
      segments: [{ type: 'text', text: '你好' }],
      senderId: 'U1',
      senderName: '小明',
    });

    expect(result).not.toBeNull();
    const conv = findConversationById(result!.conversationId)!;
    expect(conv.peerName).toBe('测试群');
    expect(conv.lastInboundMsgId).toBe('M1');

    const stored = findMessagesByConversationId(conv.id);
    expect(stored).toHaveLength(1);
    // 群消息的发送者身份此前完全丢失
    expect(stored[0].senderId).toBe('U1');
    expect(stored[0].senderName).toBe('小明');
  });

  it('同一 peer 的后续消息复用会话', () => {
    const first = ensureConversationForInboundByAccount('acc1', 'G1', 'a', 'group');
    const second = ensureConversationForInboundByAccount('acc1', 'G1', 'b', 'group');

    expect(second!.conversationId).toBe(first!.conversationId);
    expect(findMessagesByConversationId(first!.conversationId)).toHaveLength(2);
    expect(conversations).toHaveLength(1);
  });

  it('peerType 不同视为不同会话（群 / 频道不再被混为一谈）', () => {
    const group = ensureConversationForInboundByAccount('acc1', 'X1', 'a', 'group');
    const channel = ensureConversationForInboundByAccount('acc1', 'X1', 'b', 'channel');

    expect(group!.conversationId).not.toBe(channel!.conversationId);
    expect(conversations).toHaveLength(2);
  });

  it('缺省 segments 时由 text 反推出 text 段', () => {
    const result = ensureConversationForInboundByAccount('acc1', 'U1', '纯文本', 'user');
    const stored = findMessagesByConversationId(result!.conversationId);
    expect(stored[0].segments).toEqual([{ type: 'text', text: '纯文本' }]);
  });

  it('reply / at 段填充 replyTo 与 mentionedUsers', () => {
    const result = ensureConversationForInboundByAccount('acc1', 'G2', 'ok', 'group', {
      segments: [
        { type: 'reply', id: 'M0' },
        { type: 'at', qq: 'U9' },
        { type: 'text', text: 'ok' },
      ],
      replyTo: 'M0',
      mentionedUsers: ['U9'],
    });

    const stored = findMessagesByConversationId(result!.conversationId);
    expect(stored[0].replyTo).toBe('M0');
    expect(stored[0].mentionedUsers).toEqual(['U9']);
  });
});
