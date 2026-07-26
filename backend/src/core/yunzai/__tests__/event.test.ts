/**
 * 验证 `e` 对象严格遵循 Yunzai v3 `dealMsg()` 的语义。
 * 这些字段旧实现要么不存在，要么类型是错的。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createYunzaiEvent, type YunzaiTransport } from '../event.js';
import { setPermissionConfig, setYunzaiConfig } from '../config.js';
import { seg, type MessageSegment } from '../../message/segment.js';

function makeTransport() {
  const sent: Array<{
    targetId: string;
    targetType: string;
    segments: MessageSegment[];
    options?: { replyMsgId?: string; quote?: boolean };
  }> = [];
  const recalled: string[] = [];

  const transport: YunzaiTransport = {
    sendSegments: async (targetId, targetType, segments, options) => {
      sent.push({ targetId, targetType, segments, options });
      return { messageId: `sent_${sent.length}` };
    },
    recallMessage: async (_t, messageId) => {
      recalled.push(messageId);
      return true;
    },
  };
  return { transport, sent, recalled };
}

const BOT = 'BOT_SELF';

beforeEach(() => {
  setPermissionConfig({ masterIds: ['MASTER_1'], adminIds: [] });
});

describe('dealMsg 语义', () => {
  it('e.msg 只取 text 段，并归一化全角前缀', () => {
    const { transport } = makeTransport();
    const e = createYunzaiEvent(
      {
        id: 'M1',
        segments: [seg.text('＃天气 北京'), seg.image('https://x.test/a.png')],
        author: { id: 'U1' },
      },
      BOT,
      transport
    );
    expect(e.msg).toBe('#天气 北京');
  });

  it('e.img 收集全部图片 URL（旧实现不存在这个字段）', () => {
    const { transport } = makeTransport();
    const e = createYunzaiEvent(
      {
        segments: [
          seg.text('看'),
          seg.image('https://x.test/a.png'),
          seg.image('https://x.test/b.png'),
        ],
        author: { id: 'U1' },
      },
      BOT,
      transport
    );
    expect(e.img).toEqual(['https://x.test/a.png', 'https://x.test/b.png']);
  });

  it('e.file 暴露收到的文件', () => {
    const { transport } = makeTransport();
    const e = createYunzaiEvent(
      {
        segments: [{ type: 'file', name: 'a.zip', fileId: 'FID1' }],
        author: { id: 'U1' },
      },
      BOT,
      transport
    );
    expect(e.file).toEqual({ name: 'a.zip', fid: 'FID1' });
  });

  it('e.at 是被 @ 的 QQ 号且多个以最后一个为准（旧实现是 boolean）', () => {
    const { transport } = makeTransport();
    const e = createYunzaiEvent(
      {
        segments: [seg.at('U2'), seg.at('U3'), seg.text('hi')],
        group_id: 'G1',
        author: { id: 'U1' },
      },
      BOT,
      transport
    );
    expect(e.at).toBe('U3');
    expect(typeof e.at).toBe('string');
  });

  it('@机器人时置 atBot 且不计入 e.at', () => {
    const { transport } = makeTransport();
    const e = createYunzaiEvent(
      { segments: [seg.at(BOT), seg.text('hi')], group_id: 'G1', author: { id: 'U1' } },
      BOT,
      transport
    );
    expect(e.atBot).toBe(true);
    expect(e.at).toBeUndefined();
  });

  it('e.isMaster 由主人列表决定 —— 主人命令鉴权的依据', () => {
    const { transport } = makeTransport();
    const master = createYunzaiEvent({ author: { id: 'MASTER_1' }, content: 'x' }, BOT, transport);
    const normal = createYunzaiEvent({ author: { id: 'U1' }, content: 'x' }, BOT, transport);
    expect(master.isMaster).toBe(true);
    expect(normal.isMaster).toBe(false);
  });

  it('e.source 与 e.getReply 暴露被引用的消息', async () => {
    const { transport } = makeTransport();
    transport.getMessage = async (id) => ({ message_id: id, raw_message: '原消息' });
    const e = createYunzaiEvent(
      { segments: [seg.reply('M0'), seg.text('收到')], author: { id: 'U1' } },
      BOT,
      transport
    );
    expect(e.source).toEqual({ message_id: 'M0', user_id: undefined });
    await expect(e.getReply!()).resolves.toMatchObject({ raw_message: '原消息' });
  });

  it('e.logText 按群聊/私聊生成', () => {
    const { transport } = makeTransport();
    const group = createYunzaiEvent(
      { group_id: 'G1', group_name: '测试群', author: { id: 'U1' }, member: { nick: '小明' } },
      BOT,
      transport
    );
    const priv = createYunzaiEvent({ author: { id: 'U1', username: '小红' } }, BOT, transport);
    expect(group.logText).toBe('[测试群(小明)]');
    expect(priv.logText).toBe('[私聊][小红(U1)]');
  });
});

describe('e.reply', () => {
  it('segment.image 发出的是真正的 image 段，不是 [图片:url] 文本', async () => {
    const { transport, sent } = makeTransport();
    const e = createYunzaiEvent({ group_id: 'G1', author: { id: 'U1' } }, BOT, transport);

    await e.reply({ type: 'image', file: 'https://x.test/a.png' } as never);

    expect(sent).toHaveLength(1);
    expect(sent[0].segments).toEqual([
      { type: 'image', url: 'https://x.test/a.png', summary: undefined },
    ]);
  });

  it('quote=true 会插入 reply 段', async () => {
    const { transport, sent } = makeTransport();
    const e = createYunzaiEvent(
      { id: 'M1', group_id: 'G1', author: { id: 'U1' } },
      BOT,
      transport
    );

    await e.reply('收到', true);

    expect(sent[0].segments[0]).toEqual({ type: 'reply', id: 'M1' });
  });

  it('data.at 会在开头插入 @发送者', async () => {
    const { transport, sent } = makeTransport();
    const e = createYunzaiEvent({ group_id: 'G1', author: { id: 'U1' } }, BOT, transport);

    await e.reply('收到', false, { at: true });

    expect(sent[0].segments[0]).toMatchObject({ type: 'at', qq: 'U1' });
  });

  it('data.recallMsg 会在指定秒数后撤回', async () => {
    vi.useFakeTimers();
    const { transport, recalled } = makeTransport();
    const e = createYunzaiEvent({ group_id: 'G1', author: { id: 'U1' } }, BOT, transport);

    await e.reply('临时消息', false, { recallMsg: 10 });
    expect(recalled).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(recalled).toEqual(['sent_1']);
    vi.useRealTimers();
  });

  it('数组形式的混合消息按顺序发出', async () => {
    const { transport, sent } = makeTransport();
    const e = createYunzaiEvent({ group_id: 'G1', author: { id: 'U1' } }, BOT, transport);

    await e.reply([
      { type: 'text', text: '看图' },
      { type: 'image', file: 'https://x.test/a.png' },
    ] as never);

    expect(sent[0].segments.map((s) => s.type)).toEqual(['text', 'image']);
  });
});

describe('群别名剥离', () => {
  beforeEach(() => {
    // 模拟 config/config/group.yaml 里配置了别名
    setYunzaiConfig({ group: { default: { botAlias: ['小助手'] } } });
  });

  it('命中 botAlias 时剥离前缀并置 hasAlias', () => {
    const { transport } = makeTransport();
    const e = createYunzaiEvent(
      { group_id: 'G1', segments: [seg.text('小助手天气')], author: { id: 'U1' } },
      BOT,
      transport
    );
    expect(e.hasAlias).toBe(true);
    expect(e.msg).toBe('天气');
  });

  it('未命中别名时保持原样', () => {
    const { transport } = makeTransport();
    const e = createYunzaiEvent(
      { group_id: 'G1', segments: [seg.text('天气')], author: { id: 'U1' } },
      BOT,
      transport
    );
    expect(e.hasAlias).toBe(false);
    expect(e.msg).toBe('天气');
  });
});
