/**
 * CQ 码 ⇄ 段数组。
 *
 * OneBot v11 的 `raw_message` 用 CQ 码承载富媒体（`[CQ:image,file=xxx,url=yyy]`）。
 * 此前 `modules/onebot/adapter.ts` 优先采用 `raw_message` 且不解析 CQ 码，
 * 于是整串 CQ 码被当作消息正文存了下来。
 *
 * 转义规则（OneBot v11 规范）：
 *   文本中：& → &amp;   [ → &#91;   ] → &#93;
 *   参数中：额外 , → &#44;
 */

import { MessageSegment, MessageSegmentType, normalizeSegments, seg } from './segment.js';

export function unescapeCQ(text: string, inParam = false): string {
  let out = text;
  if (inParam) out = out.replace(/&#44;/g, ',');
  return out.replace(/&#91;/g, '[').replace(/&#93;/g, ']').replace(/&amp;/g, '&');
}

export function escapeCQ(text: string, inParam = false): string {
  let out = text.replace(/&/g, '&amp;').replace(/\[/g, '&#91;').replace(/\]/g, '&#93;');
  if (inParam) out = out.replace(/,/g, '&#44;');
  return out;
}

const CQ_PATTERN = /\[CQ:([a-zA-Z0-9_-]+?)(?:,([^\]]*))?\]/g;

function parseParams(raw: string | undefined): Record<string, string> {
  const params: Record<string, string> = {};
  if (!raw) return params;
  for (const pair of raw.split(',')) {
    if (!pair) continue;
    const idx = pair.indexOf('=');
    if (idx < 0) continue;
    const key = pair.slice(0, idx).trim();
    if (!key) continue;
    params[key] = unescapeCQ(pair.slice(idx + 1), true);
  }
  return params;
}

function num(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/** 把一个 CQ 码类型 + 参数表转换为规范化段 */
export function cqToSegment(type: string, p: Record<string, string>): MessageSegment {
  switch (type) {
    case 'text':
      return seg.text(p.text ?? '');
    case 'image':
      return {
        type: 'image',
        url: p.url,
        file: p.file,
        summary: p.summary,
        sub: num(p.subType ?? p.sub_type),
        size: num(p.file_size),
      };
    case 'record':
      return {
        type: 'record',
        url: p.url,
        file: p.file,
        magic: p.magic === '1' || p.magic === 'true',
      };
    case 'video':
      return { type: 'video', url: p.url, file: p.file, cover: p.cover };
    case 'file':
      return {
        type: 'file',
        url: p.url,
        file: p.file,
        name: p.name ?? p.file,
        fileId: p.file_id,
        size: num(p.file_size ?? p.size),
        busid: num(p.busid),
      };
    case 'at':
      return { type: 'at', qq: p.qq ?? 'all', name: p.name };
    case 'reply':
      return { type: 'reply', id: p.id ?? '', userId: p.qq, text: p.text };
    case 'face':
      return { type: 'face', id: p.id ?? '', big: p.big === 'true' };
    case 'forward':
      return { type: 'forward', id: p.id };
    case 'json':
      return { type: 'json', data: p.data ?? '' };
    case 'xml':
      return { type: 'xml', data: p.data ?? '' };
    case 'poke':
      return { type: 'poke', qq: p.qq, pokeType: p.type, id: p.id };
    case 'share':
      return {
        type: 'share',
        url: p.url ?? '',
        title: p.title ?? '',
        content: p.content,
        image: p.image,
      };
    case 'location':
      return {
        type: 'location',
        lat: num(p.lat) ?? 0,
        lon: num(p.lon) ?? 0,
        title: p.title,
        content: p.content,
      };
    case 'music':
      return {
        type: 'music',
        platform: p.type ?? 'custom',
        id: p.id,
        url: p.url,
        audio: p.audio,
        title: p.title,
        content: p.content,
        image: p.image,
      };
    case 'contact':
      return { type: 'contact', contactType: p.type === 'group' ? 'group' : 'qq', id: p.id ?? '' };
    case 'dice':
      return { type: 'dice', result: num(p.result) };
    case 'rps':
      return { type: 'rps', result: num(p.result) };
    case 'shake':
      return { type: 'shake' };
    default:
      // 未知 CQ 码原样保留，避免像旧实现那样丢成 `[type]`
      return { type: 'unknown', raw: { type, params: p }, label: type };
  }
}

/** 解析一整条含 CQ 码的 `raw_message` */
export function parseCQ(raw: string): MessageSegment[] {
  const segments: MessageSegment[] = [];
  let lastIndex = 0;
  CQ_PATTERN.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = CQ_PATTERN.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      segments.push(seg.text(unescapeCQ(raw.slice(lastIndex, match.index))));
    }
    segments.push(cqToSegment(match[1], parseParams(match[2])));
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < raw.length) {
    segments.push(seg.text(unescapeCQ(raw.slice(lastIndex))));
  }

  return normalizeSegments(segments);
}

function buildCQ(type: string, params: Record<string, string | number | undefined>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${escapeCQ(String(v), true)}`);
  return parts.length ? `[CQ:${type},${parts.join(',')}]` : `[CQ:${type}]`;
}

/** 段数组 → CQ 码字符串（用于需要 string 形式的 OneBot 实现） */
export function toCQ(segments: MessageSegment[]): string {
  return segments
    .map((s) => {
      switch (s.type) {
        case 'text':
          return escapeCQ(s.text);
        case 'image':
          return buildCQ('image', { file: s.file ?? s.url, url: s.url, summary: s.summary });
        case 'record':
          return buildCQ('record', { file: s.file ?? s.url, url: s.url });
        case 'video':
          return buildCQ('video', { file: s.file ?? s.url, url: s.url, cover: s.cover });
        case 'file':
          return buildCQ('file', { file: s.file ?? s.url, name: s.name, url: s.url });
        case 'at':
          return buildCQ('at', { qq: s.qq, name: s.name });
        case 'reply':
          return buildCQ('reply', { id: s.id });
        case 'face':
          return buildCQ('face', { id: s.id });
        case 'forward':
          return buildCQ('forward', { id: s.id });
        case 'json':
          return buildCQ('json', { data: s.data });
        case 'xml':
          return buildCQ('xml', { data: s.data });
        case 'poke':
          return buildCQ('poke', { qq: s.qq, type: s.pokeType, id: s.id });
        case 'share':
          return buildCQ('share', {
            url: s.url,
            title: s.title,
            content: s.content,
            image: s.image,
          });
        case 'location':
          return buildCQ('location', {
            lat: s.lat,
            lon: s.lon,
            title: s.title,
            content: s.content,
          });
        case 'music':
          return buildCQ('music', {
            type: s.platform,
            id: s.id,
            url: s.url,
            audio: s.audio,
            title: s.title,
          });
        case 'contact':
          return buildCQ('contact', { type: s.contactType, id: s.id });
        case 'dice':
          return buildCQ('dice', {});
        case 'rps':
          return buildCQ('rps', {});
        case 'shake':
          return buildCQ('shake', {});
        default:
          return '';
      }
    })
    .join('');
}

/**
 * 段数组 → OneBot v11 段数组格式（`{type, data}`）。
 * 这是发送时的首选格式，比 CQ 码字符串更不容易出转义问题。
 */
export function toOneBotSegments(segments: MessageSegment[]): Array<{
  type: string;
  data: Record<string, unknown>;
}> {
  const out: Array<{ type: string; data: Record<string, unknown> }> = [];
  for (const s of segments) {
    switch (s.type) {
      case 'text':
        out.push({ type: 'text', data: { text: s.text } });
        break;
      case 'image':
        out.push({ type: 'image', data: { file: s.file ?? s.url, summary: s.summary } });
        break;
      case 'record':
        out.push({ type: 'record', data: { file: s.file ?? s.url } });
        break;
      case 'video':
        out.push({ type: 'video', data: { file: s.file ?? s.url } });
        break;
      case 'file':
        out.push({ type: 'file', data: { file: s.file ?? s.url, name: s.name } });
        break;
      case 'at':
        out.push({ type: 'at', data: { qq: s.qq } });
        break;
      case 'reply':
        out.push({ type: 'reply', data: { id: s.id } });
        break;
      case 'face':
        out.push({ type: 'face', data: { id: s.id } });
        break;
      case 'json':
        out.push({ type: 'json', data: { data: s.data } });
        break;
      case 'xml':
        out.push({ type: 'xml', data: { data: s.data } });
        break;
      case 'poke':
        out.push({ type: 'poke', data: { qq: s.qq, type: s.pokeType, id: s.id } });
        break;
      case 'share':
        out.push({
          type: 'share',
          data: { url: s.url, title: s.title, content: s.content, image: s.image },
        });
        break;
      case 'location':
        out.push({
          type: 'location',
          data: { lat: s.lat, lon: s.lon, title: s.title, content: s.content },
        });
        break;
      case 'music':
        out.push({
          type: 'music',
          data: {
            type: s.platform,
            id: s.id,
            url: s.url,
            audio: s.audio,
            title: s.title,
            content: s.content,
            image: s.image,
          },
        });
        break;
      case 'node':
        out.push({
          type: 'node',
          data: {
            user_id: s.userId,
            nickname: s.nickname,
            content: toOneBotSegments(s.content),
          },
        });
        break;
      case 'forward':
        if (s.id) {
          out.push({ type: 'forward', data: { id: s.id } });
        } else if (s.nodes) {
          for (const n of s.nodes) {
            out.push({
              type: 'node',
              data: {
                user_id: n.userId,
                nickname: n.nickname,
                content: toOneBotSegments(n.content),
              },
            });
          }
        }
        break;
      case 'contact':
        out.push({ type: 'contact', data: { type: s.contactType, id: s.id } });
        break;
      case 'dice':
        out.push({ type: 'dice', data: {} });
        break;
      case 'rps':
        out.push({ type: 'rps', data: {} });
        break;
      // markdown / keyboard / ark / embed 是 QQ 官方独有，OneBot 侧降级为文本
      default:
        break;
    }
  }
  return out;
}

/** OneBot 入站段数组 → 规范化段 */
export function fromOneBotSegments(
  raw: Array<{ type?: string; data?: Record<string, unknown> }> | undefined,
): MessageSegment[] {
  if (!Array.isArray(raw)) return [];
  const segments: MessageSegment[] = [];
  for (const item of raw) {
    if (!item || typeof item.type !== 'string') continue;
    const data = (item.data || {}) as Record<string, unknown>;
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(data)) {
      if (v === null || v === undefined) continue;
      params[k] = typeof v === 'string' ? v : String(v);
    }

    if (item.type === 'node') {
      // node 的 content 是嵌套段数组，不能走字符串参数表
      const content = Array.isArray(data.content)
        ? fromOneBotSegments(
            data.content as Array<{ type?: string; data?: Record<string, unknown> }>,
          )
        : typeof data.content === 'string'
          ? parseCQ(data.content)
          : [];
      segments.push({
        type: 'node',
        userId: params.user_id,
        nickname: params.nickname,
        content,
      });
      continue;
    }

    segments.push(cqToSegment(item.type, params));
  }
  return normalizeSegments(segments);
}

/** 该段类型在展示层是否算「有内容」 */
export function hasRenderableContent(segments: MessageSegment[]): boolean {
  const ignorable: MessageSegmentType[] = ['reply'];
  return segments.some((s) => {
    if (ignorable.includes(s.type)) return false;
    if (s.type === 'text') return s.text.trim().length > 0;
    return true;
  });
}
