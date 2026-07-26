/**
 * QQ 官方消息内容 → 规范化段数组。
 *
 * 官方消息把富媒体放在 `attachments[]`、@ 放在 `mentions[]`、引用放在
 * `message_reference`，正文 `content` 里还夹杂表情 token 与文本链标记。
 *
 * 旧实现（events.ts 的 sanitizeContent + appendImageFromAttachments）：
 *  - 用正则把表情 token 直接删掉
 *  - 只取第一张图，拼成 `<url>` 塞进正文
 *  - 语音/视频/文件附件静默丢弃 → 消息变成 `[非文本消息]`
 *  - `mentions` 与 `message_reference` 从头到尾没被读过
 *
 * 这里按官方字段逐项还原成段。
 */

import {
  MessageSegment,
  normalizeSegments,
  seg,
  type AtSegment,
  type FileSegment,
  type ImageSegment,
  type RecordSegment,
  type VideoSegment,
} from '../message/segment.js';
import type { MessageAttachment } from './types.js';

/** `<faceType=1,faceId="76",ext="...">` —— QQ 系统表情 token */
const FACE_TOKEN = /<faceType=(\d+),faceId="([^"]*)"(?:,ext="[^"]*")?>/g;
/** `<@!123456>` / `<@123456>` —— 旧版 at 标记 */
const LEGACY_AT_TOKEN = /<@!?(\w+)>/g;
/** `<qqbot-at-user id="xxx" />` —— 新版文本链 at 标记 */
const QQBOT_AT_USER = /<qqbot-at-user\s+id="([^"]*)"\s*\/>/g;
/** `<qqbot-at-everyone />` */
const QQBOT_AT_EVERYONE = /<qqbot-at-everyone\s*\/>/g;
/** `<emoji:123>` —— 频道系统表情 */
const EMOJI_TOKEN = /<emoji:(\d+)>/g;

/**
 * 反转义官方入站内容。
 * 官方文档 message_format.md：入站会把 `&`→`&amp;`、`<`→`&lt;`、`>`→`&gt;`。
 * 注意必须最后再还原 `&amp;`，否则 `&amp;lt;` 会被二次解码。
 */
export function unescapeQQContent(text: string): string {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

type Token = { index: number; length: number; segment: MessageSegment };

/**
 * 把正文中的内联标记（表情、at、文本链）抽成段，其余部分作为 text 段。
 */
export function parseContentTokens(content: string): MessageSegment[] {
  if (!content) return [];

  const tokens: Token[] = [];
  const collect = (pattern: RegExp, build: (m: RegExpExecArray) => MessageSegment | null) => {
    pattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(content)) !== null) {
      const segment = build(m);
      if (segment) tokens.push({ index: m.index, length: m[0].length, segment });
    }
  };

  collect(FACE_TOKEN, (m) => seg.face(m[2] || m[1]));
  collect(EMOJI_TOKEN, (m) => seg.face(m[1]));
  collect(QQBOT_AT_EVERYONE, () => seg.atAll());
  collect(QQBOT_AT_USER, (m) => (m[1] ? seg.at(m[1]) : null));
  collect(LEGACY_AT_TOKEN, (m) => (m[1] ? seg.at(m[1]) : null));

  if (tokens.length === 0) return [seg.text(unescapeQQContent(content))];

  tokens.sort((a, b) => a.index - b.index);

  const out: MessageSegment[] = [];
  let cursor = 0;
  for (const token of tokens) {
    // 多个正则可能匹配到重叠区间，跳过已经消费过的
    if (token.index < cursor) continue;
    if (token.index > cursor) {
      out.push(seg.text(unescapeQQContent(content.slice(cursor, token.index))));
    }
    out.push(token.segment);
    cursor = token.index + token.length;
  }
  if (cursor < content.length) {
    out.push(seg.text(unescapeQQContent(content.slice(cursor))));
  }

  return out;
}

/**
 * 单个 attachment → 媒体段。
 *
 * 官方 `content_type` 取值：`image/jpeg` `image/png` `image/gif`
 * `video/mp4` `voice` `file`。注意 voice/file 不是标准 MIME。
 */
export function attachmentToSegment(
  att: MessageAttachment,
): ImageSegment | RecordSegment | VideoSegment | FileSegment | null {
  const url = att.url || att.proxy_url;
  if (!url && !att.filename) return null;

  // 官方返回的 url 常常不带协议头
  const absolute = (value: string | undefined) =>
    value && !/^https?:\/\//i.test(value) ? `https://${value}` : value;

  const absoluteUrl = absolute(url);
  const contentType = String(att.content_type || '').toLowerCase();

  if (contentType.startsWith('image/')) {
    return {
      type: 'image',
      url: absoluteUrl,
      width: att.width,
      height: att.height,
      size: att.size,
      summary: att.filename,
    };
  }

  if (contentType.startsWith('video/')) {
    return { type: 'video', url: absoluteUrl, size: att.size };
  }

  if (contentType === 'voice' || contentType.startsWith('audio/')) {
    return {
      type: 'record',
      url: absoluteUrl,
      size: att.size,
      wavUrl: absolute(att.voice_wav_url),
      asrText: att.asr_refer_text,
    };
  }

  return {
    type: 'file',
    url: absoluteUrl,
    name: att.filename,
    size: att.size,
  };
}

/** 全部 attachments → 段数组（旧实现只取第一张图） */
export function attachmentsToSegments(attachments: unknown): MessageSegment[] {
  if (!Array.isArray(attachments)) return [];
  const out: MessageSegment[] = [];
  for (const raw of attachments) {
    if (!raw || typeof raw !== 'object') continue;
    const segment = attachmentToSegment(raw as MessageAttachment);
    if (segment) out.push(segment);
  }
  return out;
}

/** `mentions[]` → at 段（旧实现完全没读这个字段） */
export function mentionsToSegments(mentions: unknown): AtSegment[] {
  if (!Array.isArray(mentions)) return [];
  const out: AtSegment[] = [];
  for (const raw of mentions) {
    if (!raw || typeof raw !== 'object') continue;
    const m = raw as Record<string, unknown>;
    const id = m.id ?? m.user_openid ?? m.member_openid;
    if (typeof id !== 'string' || !id) continue;
    out.push(seg.at(id, typeof m.username === 'string' ? m.username : undefined));
  }
  return out;
}

export type BuildSegmentsInput = {
  content?: unknown;
  attachments?: unknown;
  mentions?: unknown;
  messageReference?: unknown;
  mentionEveryone?: unknown;
  /** 群/C2C 场景需要剥掉开头的斜杠命令前缀 */
  stripLeadingSlash?: boolean;
};

/**
 * 组装一条入站消息的完整段数组。
 * 顺序：引用 → @ → 正文（含内联表情/at）→ 附件
 */
export function buildInboundSegments(input: BuildSegmentsInput): MessageSegment[] {
  const out: MessageSegment[] = [];

  const ref = input.messageReference as { message_id?: string } | undefined;
  if (ref && typeof ref.message_id === 'string' && ref.message_id) {
    out.push(seg.reply(ref.message_id));
  }

  if (input.mentionEveryone === true) out.push(seg.atAll());
  out.push(...mentionsToSegments(input.mentions));

  let content = typeof input.content === 'string' ? input.content : '';
  if (input.stripLeadingSlash) content = content.replace(/^\/+/, '');
  // 群 @ 消息的正文常以一个空格开头（@机器人 被平台剥掉后留下的）
  content = content.replace(/^\s+/, '');

  const contentSegments = parseContentTokens(content);
  // 已经从 mentions[] 拿到 at 的情况下，正文里重复的 at 段去掉，避免双份
  const seenAt = new Set(out.filter((s): s is AtSegment => s.type === 'at').map((s) => s.qq));
  for (const s of contentSegments) {
    if (s.type === 'at' && seenAt.has(s.qq)) continue;
    if (s.type === 'at') seenAt.add(s.qq);
    out.push(s);
  }

  out.push(...attachmentsToSegments(input.attachments));

  return normalizeSegments(out);
}
