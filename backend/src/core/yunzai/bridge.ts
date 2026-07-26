/**
 * 云崽 `segment` ⇄ 平台无关 `MessageSegment` 的双向桥接。
 *
 * 这是让云崽插件真正能发出富媒体的关键一环。此前所有发送路径都调用
 * `segmentToText()`，于是 `e.reply(segment.image(url))` 实际发出的是
 * 字面文本 `[图片:https://…]`；`segment.ts` 里写好的 `segmentsToQQOfficial`
 * 被 import 了却从未被调用过。
 */

import { seg, type MessageSegment } from '../message/segment.js';
import { toPlainText } from '../message/plain.js';
import type { SegmentType } from './types.js';

function str(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

/** 单个云崽段 → 统一段 */
export function yunzaiSegmentToUnified(s: SegmentType): MessageSegment | null {
  if (!s || typeof s !== 'object') return null;
  const raw = s as unknown as Record<string, unknown>;

  switch (s.type) {
    case 'text':
      return seg.text(str(raw.text));

    case 'image': {
      const file = str(raw.file ?? raw.url);
      if (!file) return null;
      return seg.image(file, { summary: raw.name ? str(raw.name) : undefined });
    }

    case 'record':
      return seg.record(str(raw.file ?? raw.url));

    case 'video':
      return seg.video(str(raw.file ?? raw.url));

    case 'file':
      return seg.file(str(raw.file ?? raw.url), { name: raw.name ? str(raw.name) : undefined });

    case 'at':
      return seg.at(str(raw.qq), raw.name ? str(raw.name) : undefined);

    case 'reply':
      return seg.reply(str(raw.id));

    case 'face':
      return seg.face(str(raw.id));

    case 'json':
      return { type: 'json', data: str(raw.data) };

    case 'xml':
      return { type: 'xml', data: str(raw.data) };

    case 'poke':
      return {
        type: 'poke',
        qq: raw.qq ? str(raw.qq) : undefined,
        id: raw.id ? str(raw.id) : undefined,
      };

    case 'forward': {
      // 云崽的 forward 段可能带 id（已生成的转发），也可能带 data（节点数组）
      if (raw.id) return { type: 'forward', id: str(raw.id) };
      const nodes = Array.isArray(raw.data) ? raw.data : [];
      return {
        type: 'forward',
        nodes: nodes.map((n) => {
          const node = (n || {}) as Record<string, unknown>;
          return {
            userId: node.user_id ? str(node.user_id) : undefined,
            nickname: node.nickname ? str(node.nickname) : undefined,
            content: yunzaiToUnified(node.message as SegmentType | SegmentType[] | string),
          };
        }),
      };
    }

    case 'node': {
      const data = raw.data;
      return {
        type: 'node',
        userId: raw.user_id ? str(raw.user_id) : undefined,
        nickname: raw.nickname ? str(raw.nickname) : undefined,
        content: yunzaiToUnified(data as SegmentType | SegmentType[] | string),
      };
    }

    case 'markdown': {
      const data = raw.data;
      if (typeof data === 'string') return seg.markdown(data);
      const md = (data || {}) as Record<string, unknown>;
      if (typeof md.content === 'string') return seg.markdown(md.content);
      if (typeof md.custom_template_id === 'string') {
        return {
          type: 'markdown',
          customTemplateId: md.custom_template_id,
          params: Array.isArray(md.params)
            ? (md.params as Array<{ key: string; values: string[] }>)
            : undefined,
        };
      }
      return seg.markdown(str(data));
    }

    case 'button': {
      // 云崽的 button 段就是一整个键盘
      const data = (raw.data || {}) as Record<string, unknown>;
      if (typeof data.id === 'string') return { type: 'keyboard', customTemplateId: data.id };
      const rows = Array.isArray(data.rows) ? data.rows : Array.isArray(raw.data) ? raw.data : [];
      return {
        type: 'keyboard',
        rows: (rows as Array<Record<string, unknown>>).map((row) => ({
          buttons: (Array.isArray(row.buttons) ? row.buttons : []).map(
            (b: Record<string, unknown>) => {
              const render = (b.render_data || {}) as Record<string, unknown>;
              const action = (b.action || {}) as Record<string, unknown>;
              const permission = (action.permission || {}) as Record<string, unknown>;
              return {
                id: b.id ? str(b.id) : undefined,
                label: str(render.label),
                visitedLabel: render.visited_label ? str(render.visited_label) : undefined,
                style: (Number(render.style) === 1 ? 1 : 0) as 0 | 1,
                actionType: (Number(action.type) || 2) as 0 | 1 | 2,
                data: str(action.data),
                permissionType: (Number(permission.type) || 2) as 0 | 1 | 2 | 3,
                unsupportTips: action.unsupport_tips ? str(action.unsupport_tips) : undefined,
              };
            },
          ),
        })),
      };
    }

    case 'raw':
      return { type: 'unknown', raw: raw.data, label: 'raw' };

    default:
      return { type: 'unknown', raw: s, label: str((s as { type?: unknown }).type) };
  }
}

/**
 * 云崽的消息内容（字符串 / 单段 / 段数组 / 嵌套数组）→ 统一段数组。
 */
export function yunzaiToUnified(
  message: string | SegmentType | SegmentType[] | null | undefined,
): MessageSegment[] {
  if (message === null || message === undefined) return [];
  if (typeof message === 'string') return message ? [seg.text(message)] : [];
  if (typeof message === 'number' || typeof message === 'boolean') {
    return [seg.text(String(message))];
  }

  if (Array.isArray(message)) {
    return message.flatMap((item) => yunzaiToUnified(item as SegmentType));
  }

  const converted = yunzaiSegmentToUnified(message);
  return converted ? [converted] : [];
}

/** 统一段 → 云崽段，用于把入站消息塞进 `e.message` */
export function unifiedToYunzai(segments: MessageSegment[]): SegmentType[] {
  const out: SegmentType[] = [];
  for (const s of segments) {
    switch (s.type) {
      case 'text':
        out.push({ type: 'text', text: s.text });
        break;
      case 'image':
        out.push({ type: 'image', file: s.file ?? s.url ?? '', url: s.url } as SegmentType);
        break;
      case 'record':
        out.push({ type: 'record', file: s.file ?? s.url ?? '', url: s.url } as SegmentType);
        break;
      case 'video':
        out.push({ type: 'video', file: s.file ?? s.url ?? '', url: s.url } as SegmentType);
        break;
      case 'file':
        out.push({
          type: 'file',
          file: s.file ?? s.url ?? '',
          name: s.name,
          fid: s.fileId,
        } as SegmentType);
        break;
      case 'at':
        // 云崽用 qq 字段；@全体是 qq='all'
        out.push({ type: 'at', qq: s.qq, name: s.name } as SegmentType);
        break;
      case 'reply':
        out.push({ type: 'reply', id: s.id } as SegmentType);
        break;
      case 'face':
        out.push({ type: 'face', id: Number(s.id) || s.id } as unknown as SegmentType);
        break;
      case 'json':
        out.push({ type: 'json', data: s.data } as SegmentType);
        break;
      case 'xml':
        out.push({ type: 'xml', data: s.data } as SegmentType);
        break;
      case 'poke':
        out.push({ type: 'poke', qq: s.qq, id: s.id } as unknown as SegmentType);
        break;
      case 'forward':
        out.push({ type: 'forward', id: s.id, data: s.nodes } as unknown as SegmentType);
        break;
      case 'markdown':
        out.push({ type: 'markdown', data: s.content ?? s } as unknown as SegmentType);
        break;
      case 'keyboard':
        out.push({ type: 'button', data: s } as unknown as SegmentType);
        break;
      default:
        out.push({ type: 'text', text: toPlainText([s]) });
        break;
    }
  }
  return out;
}
