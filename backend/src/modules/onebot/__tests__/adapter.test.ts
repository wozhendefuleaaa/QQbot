import { describe, expect, it } from 'vitest';
import { normalizeOneBotMessageContent, normalizeOneBotSegments } from '../adapter.js';

describe('normalizeOneBotSegments', () => {
  it('优先解析段数组，而不是 raw_message', () => {
    // 旧实现只要有 raw_message 就直接用，段数组基本从不被读取
    const segments = normalizeOneBotSegments(
      [
        { type: 'text', data: { text: '看图' } },
        { type: 'image', data: { url: 'https://x.test/a.png', file: 'a.png' } },
      ],
      '看图[CQ:image,file=a.png]',
    );
    expect(segments.map((s) => s.type)).toEqual(['text', 'image']);
    expect(segments[1]).toMatchObject({ url: 'https://x.test/a.png' });
  });

  it('没有段数组时回退解析 raw_message 的 CQ 码', () => {
    const segments = normalizeOneBotSegments(undefined, '你好[CQ:at,qq=123]');
    expect(segments.map((s) => s.type)).toEqual(['text', 'at']);
  });

  it('message 是 CQ 字符串时也能解析', () => {
    const segments = normalizeOneBotSegments('[CQ:face,id=1]hi');
    expect(segments.map((s) => s.type)).toEqual(['face', 'text']);
  });

  it('全量段类型不再退化成 [type]', () => {
    const segments = normalizeOneBotSegments([
      { type: 'record', data: { file: 'v.silk' } },
      { type: 'video', data: { file: 'v.mp4' } },
      { type: 'file', data: { file: 'a.zip', name: 'a.zip' } },
      { type: 'json', data: { data: '{}' } },
      { type: 'poke', data: { qq: '1' } },
      { type: 'dice', data: {} },
    ]);
    expect(segments.map((s) => s.type)).toEqual([
      'record',
      'video',
      'file',
      'json',
      'poke',
      'dice',
    ]);
  });

  it('reply 段被保留，引用信息不再丢失', () => {
    const segments = normalizeOneBotSegments([
      { type: 'reply', data: { id: '888' } },
      { type: 'text', data: { text: '收到' } },
    ]);
    expect(segments[0]).toMatchObject({ type: 'reply', id: '888' });
  });

  it('空输入返回空数组', () => {
    expect(normalizeOneBotSegments(undefined, undefined)).toEqual([]);
    expect(normalizeOneBotSegments([], '')).toEqual([]);
  });
});

describe('normalizeOneBotMessageContent', () => {
  it('纯图片消息的纯文本表示是 [图片]（而不是空串被丢弃）', () => {
    expect(normalizeOneBotMessageContent([{ type: 'image', data: { file: 'a.png' } }])).toBe(
      '[图片]',
    );
  });

  it('at 段渲染成 @号', () => {
    expect(
      normalizeOneBotMessageContent([
        { type: 'at', data: { qq: '123' } },
        { type: 'text', data: { text: ' hi' } },
      ]),
    ).toBe('@123 hi');
  });

  it('reply 段不产生可见文本', () => {
    expect(
      normalizeOneBotMessageContent([
        { type: 'reply', data: { id: '1' } },
        { type: 'text', data: { text: 'ok' } },
      ]),
    ).toBe('ok');
  });
});
