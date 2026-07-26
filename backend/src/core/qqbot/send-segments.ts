/**
 * 段数组 → QQ 官方 API 调用编排。
 *
 * QQ 官方的一条消息只能承载一种 msg_type，富媒体还必须先上传拿 file_info。
 * 所以一个段数组通常要拆成多次 API 调用：
 *
 *   [text, image, image]  → 1 次文本 + 2 次 msg_type=7
 *   [markdown, keyboard]  → 1 次 msg_type=2 且带 keyboard 字段（可组合）
 *   [ark]                 → 1 次 msg_type=3
 *
 * at / reply 段不单独发送：at 会内联进文本（`<qqbot-at-user id="..."/>`），
 * reply 走被动回复的 msg_id。
 */

import type { MessageSegment } from '../message/segment.js';
import { toPlainText } from '../message/plain.js';
import type {
  ArkPayload,
  BotCredentials,
  KeyboardPayload,
  MarkdownPayload,
  SendMessageResponse,
} from './types.js';
import {
  sendArkMessage,
  sendEmbedMessage,
  sendKeyboardMessage,
  sendMarkdownMessage,
  sendMarkdownWithKeyboard,
  sendMediaMessage,
  sendTextMessage,
} from './messages.js';
import {
  FileType,
  segmentTypeToFileType,
  uploadMediaByBuffer,
  uploadMediaByUrl,
  type MediaScope,
} from './media.js';

export type QQTargetType = 'user' | 'group' | 'channel' | 'dm';

export type SendSegmentsOptions = {
  /** 被动回复的消息 ID */
  msgId?: string;
  /** 被动回复的事件 ID（与 msgId 互斥） */
  eventId?: string;
  /** 本地文件读取器；提供后 `file` 段才能上传本地文件 */
  readLocalFile?: (file: string) => Promise<Buffer | null>;
};

export type SendSegmentsResult = {
  /** 每次成功的 API 调用返回的消息 ID */
  messageIds: string[];
  /** 首个消息 ID，供上层记录 platformMessageId */
  platformMessageId: string | null;
  /** 无法在本平台表达的段类型 */
  unsupported: string[];
};

/** 富媒体上传只支持 user / group 两种 scope */
function toMediaScope(targetType: QQTargetType): MediaScope | null {
  if (targetType === 'group') return 'group';
  if (targetType === 'user') return 'user';
  return null;
}

/** 把 at 段内联成官方文本链标记 */
function renderTextWithMentions(segments: MessageSegment[]): string {
  return segments
    .map((s) => {
      if (s.type === 'text') return s.text;
      if (s.type === 'at') {
        return s.qq === 'all' ? '<qqbot-at-everyone />' : `<qqbot-at-user id="${s.qq}" />`;
      }
      if (s.type === 'face') return `<emoji:${s.id}>`;
      return '';
    })
    .join('');
}

function toMarkdownPayload(s: Extract<MessageSegment, { type: 'markdown' }>): MarkdownPayload {
  if (s.content) return { content: s.content } as MarkdownPayload;
  return {
    custom_template_id: s.customTemplateId,
    params: s.params?.map((p) => ({ key: p.key, values: p.values })),
  } as MarkdownPayload;
}

function toKeyboardPayload(s: Extract<MessageSegment, { type: 'keyboard' }>): KeyboardPayload {
  if (s.customTemplateId) return { id: s.customTemplateId } as KeyboardPayload;
  return {
    content: {
      rows: (s.rows || []).map((row) => ({
        buttons: row.buttons.map((b) => ({
          id: b.id,
          render_data: {
            label: b.label,
            visited_label: b.visitedLabel ?? b.label,
            style: b.style ?? 0,
          },
          action: {
            type: b.actionType,
            permission: {
              type: b.permissionType ?? 2,
              specify_user_ids: b.specifyUserIds,
              specify_role_ids: b.specifyRoleIds,
            },
            data: b.data,
            reply: b.reply,
            enter: b.enter,
            unsupport_tips: b.unsupportTips ?? '当前客户端不支持该操作',
          },
        })),
      })),
    },
  } as KeyboardPayload;
}

function toArkPayload(s: Extract<MessageSegment, { type: 'ark' }>): ArkPayload {
  return {
    template_id: s.templateId,
    kv: s.kv.map((item) => ({
      key: item.key,
      value: item.value,
      obj: item.obj?.map((o) => ({ obj_kv: o.objKv })),
    })),
  } as ArkPayload;
}

/**
 * 解析一个媒体段并上传，返回 file_info。
 * 优先用 URL 直传（官方推荐）；只有本地文件才走分片上传。
 */
async function resolveMediaFileInfo(
  credentials: BotCredentials,
  targetId: string,
  scope: MediaScope,
  segment: Extract<MessageSegment, { type: 'image' | 'record' | 'video' | 'file' }>,
  readLocalFile?: SendSegmentsOptions['readLocalFile'],
): Promise<string | null> {
  // 已经带 file_info（例如从入站消息转发过来）就直接用
  if (segment.fileInfo) return segment.fileInfo;

  const fileType: FileType = segmentTypeToFileType(segment.type);
  const name = (segment.type === 'file' ? segment.name : undefined) || `upload_${Date.now()}`;

  if (segment.url) {
    const result = await uploadMediaByUrl(credentials, targetId, segment.url, fileType, scope, {
      fileName: name,
    });
    return result.fileInfo;
  }

  if (segment.file) {
    // data URI / base64 直接解码
    const base64Match = /^(?:data:[^;]+;base64,|base64:\/\/)(.+)$/.exec(segment.file);
    if (base64Match) {
      const buffer = Buffer.from(base64Match[1], 'base64');
      const result = await uploadMediaByBuffer(
        credentials,
        targetId,
        buffer,
        name,
        fileType,
        scope,
      );
      return result.fileInfo;
    }

    if (/^https?:\/\//i.test(segment.file)) {
      const result = await uploadMediaByUrl(credentials, targetId, segment.file, fileType, scope, {
        fileName: name,
      });
      return result.fileInfo;
    }

    if (readLocalFile) {
      const buffer = await readLocalFile(segment.file);
      if (buffer) {
        const result = await uploadMediaByBuffer(
          credentials,
          targetId,
          buffer,
          name,
          fileType,
          scope,
        );
        return result.fileInfo;
      }
    }
  }

  return null;
}

export async function sendSegmentsToQQ(
  credentials: BotCredentials,
  targetId: string,
  targetType: QQTargetType,
  segments: MessageSegment[],
  options: SendSegmentsOptions = {},
): Promise<SendSegmentsResult> {
  const messageIds: string[] = [];
  const unsupported: string[] = [];
  const mediaScope = toMediaScope(targetType);

  // 被动回复的 msg_id 只对第一条生效，后续同 msg_id 由 nextMsgSeq 递增 msg_seq
  let msgId = options.msgId;

  const record = (res: SendMessageResponse | undefined) => {
    if (res?.id) messageIds.push(res.id);
  };

  // ---- 1. 先把内联部分（text / at / face）聚合成一条文本 ----
  const inline = segments.filter((s) => s.type === 'text' || s.type === 'at' || s.type === 'face');
  const markdownSeg = segments.find((s) => s.type === 'markdown');
  const keyboardSeg = segments.find((s) => s.type === 'keyboard');
  const arkSeg = segments.find((s) => s.type === 'ark');
  const embedSeg = segments.find((s) => s.type === 'embed');
  const mediaSegs = segments.filter(
    (s): s is Extract<MessageSegment, { type: 'image' | 'record' | 'video' | 'file' }> =>
      s.type === 'image' || s.type === 'record' || s.type === 'video' || s.type === 'file',
  );

  // markdown 与 content 互斥（官方 50037），有 markdown 时文本并入 markdown
  if (markdownSeg && markdownSeg.type === 'markdown') {
    const payload = toMarkdownPayload(markdownSeg);
    if (keyboardSeg && keyboardSeg.type === 'keyboard') {
      record(
        await sendMarkdownWithKeyboard(
          credentials,
          targetId,
          payload,
          toKeyboardPayload(keyboardSeg),
          msgId,
          targetType,
        ),
      );
    } else {
      record(await sendMarkdownMessage(credentials, targetId, payload, msgId, targetType));
    }
    msgId = options.msgId;
  } else {
    const text = renderTextWithMentions(inline).trim();
    if (text || (keyboardSeg && keyboardSeg.type === 'keyboard')) {
      if (keyboardSeg && keyboardSeg.type === 'keyboard') {
        record(
          await sendKeyboardMessage(
            credentials,
            targetId,
            toKeyboardPayload(keyboardSeg),
            text || undefined,
            msgId,
            targetType,
          ),
        );
      } else {
        record(await sendTextMessage(credentials, targetId, text, msgId, targetType));
      }
    }
  }

  // ---- 2. Ark ----
  if (arkSeg && arkSeg.type === 'ark') {
    record(await sendArkMessage(credentials, targetId, toArkPayload(arkSeg), msgId, targetType));
  }

  // ---- 3. Embed（仅频道/私信） ----
  if (embedSeg && embedSeg.type === 'embed') {
    if (targetType === 'channel' || targetType === 'dm') {
      record(
        await sendEmbedMessage(
          credentials,
          targetId,
          {
            title: embedSeg.title,
            prompt: embedSeg.prompt,
            thumbnail: embedSeg.thumbnail,
            fields: embedSeg.fields,
          } as never,
          msgId,
          targetType as 'user' | 'group',
        ),
      );
    } else {
      unsupported.push('embed');
    }
  }

  // ---- 4. 富媒体：逐个上传并发送 ----
  for (const media of mediaSegs) {
    if (!mediaScope) {
      unsupported.push(media.type);
      continue;
    }
    const fileInfo = await resolveMediaFileInfo(
      credentials,
      targetId,
      mediaScope,
      media,
      options.readLocalFile,
    );
    if (!fileInfo) {
      unsupported.push(media.type);
      continue;
    }
    record(await sendMediaMessage(credentials, targetId, fileInfo, mediaScope, msgId));
  }

  // ---- 5. 本平台无法表达的段 ----
  for (const s of segments) {
    if (
      [
        'forward',
        'node',
        'json',
        'xml',
        'poke',
        'share',
        'location',
        'music',
        'contact',
        'dice',
        'rps',
        'shake',
      ].includes(s.type)
    ) {
      unsupported.push(s.type);
    }
  }

  // 没有任何段能发出去时，退化为纯文本，避免消息彻底丢失
  if (messageIds.length === 0 && unsupported.length > 0) {
    const fallback = toPlainText(segments).trim();
    if (fallback) {
      record(await sendTextMessage(credentials, targetId, fallback, msgId, targetType));
    }
  }

  return {
    messageIds,
    platformMessageId: messageIds[0] ?? null,
    unsupported: Array.from(new Set(unsupported)),
  };
}
