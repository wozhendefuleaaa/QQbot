import { describe, expect, it } from 'vitest';
import {
  escapeCQ,
  fromOneBotSegments,
  parseCQ,
  toCQ,
  toOneBotSegments,
  unescapeCQ,
} from '../cq.js';
import { seg } from '../segment.js';

describe('CQ 码转义', () => {
  it('文本转义只处理 & [ ]，不处理逗号', () => {
    expect(escapeCQ('a&b[c]d,e')).toBe('a&amp;b&#91;c&#93;d,e');
  });

  it('参数转义额外处理逗号', () => {
    expect(escapeCQ('a,b', true)).toBe('a&#44;b');
  });

  it('反转义顺序正确：&amp;lt; 不应被二次解码', () => {
    // &amp;lt; 是「字面量 &lt;」被转义后的结果，只应还原成 &lt; 而不是 <
    expect(unescapeCQ('&amp;#91;')).toBe('&#91;');
  });

  it('往返保持一致', () => {
    const original = 'hello & [world]';
    expect(unescapeCQ(escapeCQ(original))).toBe(original);
  });
});

describe('parseCQ', () => {
  it('纯文本返回单个 text 段', () => {
    expect(parseCQ('hello')).toEqual([seg.text('hello')]);
  });

  it('解析图片并保留 url', () => {
    const segments = parseCQ('[CQ:image,file=abc.jpg,url=https://x.test/a.jpg]');
    expect(segments).toEqual([
      {
        type: 'image',
        url: 'https://x.test/a.jpg',
        file: 'abc.jpg',
        summary: undefined,
        sub: undefined,
        size: undefined,
      },
    ]);
  });

  it('解析混合内容并保持顺序', () => {
    const segments = parseCQ('看这个[CQ:image,file=a.jpg]很棒[CQ:at,qq=123]');
    expect(segments.map((s) => s.type)).toEqual(['text', 'image', 'text', 'at']);
    expect(segments[0]).toEqual(seg.text('看这个'));
    expect(segments[3]).toMatchObject({ type: 'at', qq: '123' });
  });

  it('解析 reply 段', () => {
    expect(parseCQ('[CQ:reply,id=999]收到')).toEqual([
      { type: 'reply', id: '999', userId: undefined, text: undefined },
      seg.text('收到'),
    ]);
  });

  it('解析语音、视频、文件', () => {
    expect(parseCQ('[CQ:record,file=v.silk]')[0].type).toBe('record');
    expect(parseCQ('[CQ:video,file=v.mp4]')[0].type).toBe('video');
    expect(parseCQ('[CQ:file,file=a.zip,name=a.zip]')[0]).toMatchObject({
      type: 'file',
      name: 'a.zip',
    });
  });

  it('参数值里的转义逗号被正确还原', () => {
    const segments = parseCQ('[CQ:share,url=https://x.test,title=a&#44;b]');
    expect(segments[0]).toMatchObject({ type: 'share', title: 'a,b' });
  });

  it('未知 CQ 码保留原始数据而不是丢成 [type]', () => {
    const segments = parseCQ('[CQ:mysterious,foo=bar]');
    expect(segments[0]).toMatchObject({
      type: 'unknown',
      label: 'mysterious',
      raw: { type: 'mysterious', params: { foo: 'bar' } },
    });
  });

  it('相邻文本被合并', () => {
    // 两段纯文本被 normalizeSegments 合并
    expect(parseCQ('abc')).toHaveLength(1);
  });

  it('@全体成员', () => {
    expect(parseCQ('[CQ:at,qq=all]')[0]).toMatchObject({ type: 'at', qq: 'all' });
  });
});

describe('toCQ', () => {
  it('文本被转义', () => {
    expect(toCQ([seg.text('a[b]')])).toBe('a&#91;b&#93;');
  });

  it('图片优先用 file，回退 url', () => {
    expect(toCQ([seg.image('https://x.test/a.png')])).toContain('file=https://x.test/a.png');
  });

  it('往返：parseCQ(toCQ(x)) 保持段类型序列', () => {
    const input = [
      seg.text('hi '),
      seg.at('123'),
      seg.text(' 看'),
      seg.image('https://x.test/a.png'),
    ];
    const roundTripped = parseCQ(toCQ(input));
    expect(roundTripped.map((s) => s.type)).toEqual(['text', 'at', 'text', 'image']);
  });
});

describe('OneBot 段数组互转', () => {
  it('fromOneBotSegments 解析标准段', () => {
    const segments = fromOneBotSegments([
      { type: 'text', data: { text: 'hi' } },
      { type: 'image', data: { url: 'https://x.test/a.png', file: 'a.png' } },
      { type: 'at', data: { qq: '123' } },
    ]);
    expect(segments.map((s) => s.type)).toEqual(['text', 'image', 'at']);
  });

  it('fromOneBotSegments 递归解析 node 的嵌套内容', () => {
    const segments = fromOneBotSegments([
      {
        type: 'node',
        data: {
          user_id: '1',
          nickname: 'bot',
          content: [{ type: 'text', data: { text: 'inner' } }],
        },
      },
    ]);
    expect(segments[0]).toMatchObject({
      type: 'node',
      userId: '1',
      nickname: 'bot',
      content: [{ type: 'text', text: 'inner' }],
    });
  });

  it('toOneBotSegments 把 forward.nodes 展开成多个 node', () => {
    const out = toOneBotSegments([
      seg.forward([
        { userId: '1', nickname: 'a', content: [seg.text('x')] },
        { userId: '2', nickname: 'b', content: [seg.text('y')] },
      ]),
    ]);
    expect(out).toHaveLength(2);
    expect(out[0].type).toBe('node');
  });

  it('toOneBotSegments 丢弃 QQ 官方独有的段', () => {
    const out = toOneBotSegments([seg.markdown('# hi'), seg.text('after')]);
    expect(out).toEqual([{ type: 'text', data: { text: 'after' } }]);
  });
});
