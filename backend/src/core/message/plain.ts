/**
 * 段数组 → 纯文本。
 *
 * 用途有两个：
 *  1. 会话列表的 `lastMessage` 预览
 *  2. 填充 `Message.text`，让不理解段模型的旧代码/前端继续可用
 *
 * 注意这是**有损**的展示层转换，不要用它做平台发送——发送走
 * `unified-sender.sendSegments()`。此前 Yunzai 兼容层正是把这个转换
 * 当成了发送路径，导致 `e.reply(segment.image(url))` 实际发出字面文本
 * `[图片:https://...]`。
 */

import type { MessageSegment } from './segment.js';

export type PlainTextOptions = {
  /** at 段的渲染方式：'name' 优先用昵称，'id' 用 QQ 号 */
  atStyle?: 'name' | 'id';
  /** 是否把图片渲染成 URL 而不是 [图片] */
  imageAsUrl?: boolean;
};

function segmentToPlain(s: MessageSegment, opts: PlainTextOptions): string {
  switch (s.type) {
    case 'text':
      return s.text;
    case 'at':
      if (s.qq === 'all') return '@全体成员';
      return opts.atStyle === 'id' ? `@${s.qq}` : `@${s.name || s.qq}`;
    case 'image':
      if (opts.imageAsUrl && s.url) return s.url;
      return s.summary ? `[图片:${s.summary}]` : '[图片]';
    case 'record':
      return s.asrText ? `[语音:${s.asrText}]` : '[语音]';
    case 'video':
      return '[视频]';
    case 'file':
      return s.name ? `[文件:${s.name}]` : '[文件]';
    case 'face':
      return s.name ? `[${s.name}]` : `[表情:${s.id}]`;
    case 'reply':
      return '';
    case 'markdown':
      return s.content || '[Markdown]';
    case 'keyboard':
      return '[按钮]';
    case 'ark':
      return '[卡片消息]';
    case 'embed':
      return s.title ? `[卡片:${s.title}]` : '[卡片]';
    case 'forward':
      return '[合并转发]';
    case 'node':
      return toPlainText(s.content, opts);
    case 'json':
    case 'xml':
      return '[结构化消息]';
    case 'poke':
      return '[戳一戳]';
    case 'share':
      return `[分享:${s.title}]`;
    case 'location':
      return s.title ? `[位置:${s.title}]` : '[位置]';
    case 'music':
      return s.title ? `[音乐:${s.title}]` : '[音乐]';
    case 'contact':
      return s.contactType === 'group' ? '[群聊推荐]' : '[好友推荐]';
    case 'dice':
      return '[骰子]';
    case 'rps':
      return '[猜拳]';
    case 'shake':
      return '[窗口抖动]';
    case 'unknown':
      return s.label ? `[${s.label}]` : '[未知消息]';
    default: {
      // 穷尽性检查：新增段类型时这里会编译报错，提醒补充渲染分支
      const _exhaustive: never = s;
      void _exhaustive;
      return '';
    }
  }
}

export function toPlainText(
  segments: MessageSegment[] | undefined | null,
  opts: PlainTextOptions = {},
): string {
  if (!segments || segments.length === 0) return '';
  return segments.map((s) => segmentToPlain(s, opts)).join('');
}

/**
 * 只取文本段拼接，用于命令匹配。
 * 对齐 Yunzai `dealMsg` 的 `e.msg`：只有 text 段参与，
 * 并把全角 `＃井` 归一为 `#`、`※＊` 归一为 `*`，最后 trim。
 */
export function toCommandText(segments: MessageSegment[] | undefined | null): string {
  if (!segments) return '';
  return segments
    .filter((s): s is Extract<MessageSegment, { type: 'text' }> => s.type === 'text')
    .map((s) =>
      s.text
        .replace(/^\s*[＃井#]+\s*/, '#')
        .replace(/^\s*[\\*※＊]+\s*/, '*')
        .trim(),
    )
    .join('');
}

/** 会话列表预览用：截断到指定长度 */
export function toPreviewText(segments: MessageSegment[] | undefined | null, max = 80): string {
  const text = toPlainText(segments);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}
