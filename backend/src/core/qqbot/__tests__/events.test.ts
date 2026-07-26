import { describe, expect, it } from 'vitest';
import { parseGatewayEvent } from '../events.js';
import { buildInboundSegments, parseContentTokens, unescapeQQContent } from '../content.js';
import type { GatewayPayload } from '../types.js';

function payload(t: string, d: unknown, id = 'evt_1'): GatewayPayload {
  return { op: 0, t, d, id, s: 1 };
}

describe('内容 token 解析', () => {
  it('还原官方入站转义', () => {
    expect(unescapeQQContent('a&lt;b&gt;c&amp;d')).toBe('a<b>c&d');
  });

  it('表情 token 转成 face 段而不是被删掉', () => {
    const segments = parseContentTokens('前<faceType=1,faceId="76",ext="abc">后');
    expect(segments.map((s) => s.type)).toEqual(['text', 'face', 'text']);
    expect(segments[1]).toMatchObject({ type: 'face', id: '76' });
  });

  it('新版文本链 at 标记转成 at 段', () => {
    const segments = parseContentTokens('<qqbot-at-user id="U1" />你好');
    expect(segments[0]).toMatchObject({ type: 'at', qq: 'U1' });
  });

  it('@全体成员', () => {
    expect(parseContentTokens('<qqbot-at-everyone />')[0]).toMatchObject({
      type: 'at',
      qq: 'all',
    });
  });

  it('旧版 <@!123> at 标记', () => {
    expect(parseContentTokens('<@!123> hi')[0]).toMatchObject({ type: 'at', qq: '123' });
  });
});

describe('buildInboundSegments', () => {
  it('全部附件都被保留，而不是只取第一张图', () => {
    const segments = buildInboundSegments({
      content: '看图',
      attachments: [
        { content_type: 'image/png', url: 'x.test/a.png', width: 1, height: 2, size: 3 },
        { content_type: 'image/jpeg', url: 'x.test/b.jpg' },
      ],
    });
    const images = segments.filter((s) => s.type === 'image');
    expect(images).toHaveLength(2);
  });

  it('语音附件保留 wav 与 ASR 文本', () => {
    const segments = buildInboundSegments({
      content: '',
      attachments: [
        {
          content_type: 'voice',
          url: 'x.test/v.silk',
          voice_wav_url: 'x.test/v.wav',
          asr_refer_text: '你好',
        },
      ],
    });
    expect(segments[0]).toMatchObject({
      type: 'record',
      wavUrl: 'https://x.test/v.wav',
      asrText: '你好',
    });
  });

  it('视频与文件附件按 content_type 分派', () => {
    const segments = buildInboundSegments({
      content: '',
      attachments: [
        { content_type: 'video/mp4', url: 'x.test/v.mp4' },
        { content_type: 'file', url: 'x.test/a.zip', filename: 'a.zip' },
      ],
    });
    expect(segments.map((s) => s.type)).toEqual(['video', 'file']);
  });

  it('缺协议头的 url 补成 https', () => {
    const segments = buildInboundSegments({
      content: '',
      attachments: [{ content_type: 'image/png', url: 'gchat.qpic.cn/a.png' }],
    });
    expect(segments[0]).toMatchObject({ url: 'https://gchat.qpic.cn/a.png' });
  });

  it('mentions 转成 at 段', () => {
    const segments = buildInboundSegments({
      content: 'hi',
      mentions: [{ id: 'U1', username: 'alice' }],
    });
    expect(segments[0]).toMatchObject({ type: 'at', qq: 'U1', name: 'alice' });
  });

  it('message_reference 转成 reply 段并排在最前', () => {
    const segments = buildInboundSegments({
      content: 'ok',
      messageReference: { message_id: 'M9' },
    });
    expect(segments[0]).toMatchObject({ type: 'reply', id: 'M9' });
  });

  it('mentions 与正文里的 at 不会产生重复段', () => {
    const segments = buildInboundSegments({
      content: '<qqbot-at-user id="U1" />hi',
      mentions: [{ id: 'U1' }],
    });
    expect(segments.filter((s) => s.type === 'at')).toHaveLength(1);
  });

  it('stripLeadingSlash 去掉斜杠命令前缀', () => {
    const segments = buildInboundSegments({ content: '/help', stripLeadingSlash: true });
    expect(segments[0]).toMatchObject({ type: 'text', text: 'help' });
  });
});

describe('parseGatewayEvent — 消息事件', () => {
  it('GROUP_AT_MESSAGE_CREATE 解析群号、发送者与富媒体', () => {
    const parsed = parseGatewayEvent(
      payload('GROUP_AT_MESSAGE_CREATE', {
        id: 'M1',
        group_openid: 'G1',
        content: ' 你好',
        author: { member_openid: 'U1' },
        member: { nick: '小明' },
        attachments: [{ content_type: 'image/png', url: 'https://x.test/a.png' }],
      }),
    );

    expect(parsed).toMatchObject({
      peerType: 'group',
      peerId: 'G1',
      shouldRecord: true,
      inboundMsgId: 'M1',
      senderId: 'U1',
      senderName: '小明',
    });
    expect(parsed!.segments.map((s) => s.type)).toEqual(['text', 'image']);
    expect(parsed!.content).toBe('你好[图片]');
  });

  it('C2C_MESSAGE_CREATE 用 user_openid 作为 peerId', () => {
    const parsed = parseGatewayEvent(
      payload('C2C_MESSAGE_CREATE', {
        id: 'M2',
        author: { user_openid: 'U2' },
        content: 'hi',
      }),
    );
    expect(parsed).toMatchObject({ peerType: 'user', peerId: 'U2', inboundMsgId: 'M2' });
  });

  it('AT_MESSAGE_CREATE（频道）现在也解析 attachments', () => {
    const parsed = parseGatewayEvent(
      payload('AT_MESSAGE_CREATE', {
        id: 'M3',
        channel_id: 'C1',
        guild_id: 'GU1',
        content: '看图',
        attachments: [{ content_type: 'image/png', url: 'https://x.test/a.png' }],
      }),
    );
    expect(parsed!.peerType).toBe('channel');
    expect(parsed!.guildId).toBe('GU1');
    expect(parsed!.segments.some((s) => s.type === 'image')).toBe(true);
  });

  it('DIRECT_MESSAGE_CREATE 用 guild_id 作为 peerId（回复要走 /dms/{guild_id}）', () => {
    const parsed = parseGatewayEvent(
      payload('DIRECT_MESSAGE_CREATE', { id: 'M4', guild_id: 'GU2', content: 'dm' }),
    );
    expect(parsed).toMatchObject({ peerType: 'user', peerId: 'GU2', guildId: 'GU2' });
  });

  it('INTERACTION_CREATE 带出 interactionId 供回执使用', () => {
    const parsed = parseGatewayEvent(
      payload(
        'INTERACTION_CREATE',
        {
          id: 'I1',
          chat_type: 1,
          scene: 'group',
          group_openid: 'G1',
          group_member_openid: 'U1',
          data: { resolved: { button_data: 'CLICK' } },
        },
        'I1',
      ),
    );
    expect(parsed).toMatchObject({ interactionId: 'I1', peerType: 'group', peerId: 'G1' });
    expect(parsed!.content).toBe('CLICK');
  });

  it('INTERACTION_CREATE type=13 是回调校验，忽略', () => {
    expect(parseGatewayEvent(payload('INTERACTION_CREATE', { type: 13 }))).toBeNull();
  });
});

describe('parseGatewayEvent — 通知事件不再污染会话', () => {
  it('FRIEND_ADD 走 notice 通道且 shouldRecord=false', () => {
    const parsed = parseGatewayEvent(payload('FRIEND_ADD', { openid: 'U3' }));
    expect(parsed!.shouldRecord).toBe(false);
    expect(parsed!.notice).toMatchObject({ noticeType: 'friend_add', userId: 'U3' });
  });

  it('GROUP_ADD_ROBOT 走 notice 通道', () => {
    const parsed = parseGatewayEvent(
      payload('GROUP_ADD_ROBOT', { group_openid: 'G9', op_member_openid: 'U9' }),
    );
    expect(parsed!.shouldRecord).toBe(false);
    expect(parsed!.notice).toMatchObject({
      noticeType: 'group_bot_add',
      groupId: 'G9',
      operatorId: 'U9',
    });
  });

  it('GROUP_MEMBER_ADD / REMOVE 映射成成员增减', () => {
    expect(
      parseGatewayEvent(payload('GROUP_MEMBER_ADD', { group_openid: 'G1', member_openid: 'U1' }))!
        .notice,
    ).toMatchObject({ noticeType: 'group_member_increase' });
    expect(
      parseGatewayEvent(
        payload('GROUP_MEMBER_REMOVE', { group_openid: 'G1', member_openid: 'U1' }),
      )!.notice,
    ).toMatchObject({ noticeType: 'group_member_decrease' });
  });

  it('MESSAGE_AUDIT_PASS 不再被写成聊天消息', () => {
    const parsed = parseGatewayEvent(
      payload('MESSAGE_AUDIT_PASS', { audit_id: 'A1', message_id: 'M1', guild_id: 'GU1' }),
    );
    expect(parsed!.shouldRecord).toBe(false);
    expect(parsed!.notice).toMatchObject({ noticeType: 'message_audit_pass', messageId: 'M1' });
  });
});

describe('parseGatewayEvent — 其他', () => {
  it('未知事件返回 null', () => {
    expect(parseGatewayEvent(payload('SOMETHING_ELSE', {}))).toBeNull();
  });

  it('缺少 group_openid 的群消息返回 null', () => {
    expect(parseGatewayEvent(payload('GROUP_AT_MESSAGE_CREATE', { content: 'x' }))).toBeNull();
  });

  it('READY 与 RESUMED 不记录', () => {
    expect(parseGatewayEvent(payload('READY', { session_id: 'S1' }))!.shouldRecord).toBe(false);
    expect(parseGatewayEvent(payload('RESUMED', {}))!.shouldRecord).toBe(false);
  });
});
