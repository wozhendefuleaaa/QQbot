/**
 * 消息段类型，与后端 `backend/src/core/message/segment.ts` 保持一致。
 *
 * 两端类型目前是手写同步的（没有共享包）。改动任意一侧时请同步另一侧，
 * 后端的段构造器是唯一真相来源。
 */

export type KeyboardButton = {
  id?: string;
  label: string;
  visitedLabel?: string;
  style?: 0 | 1;
  actionType: 0 | 1 | 2;
  data: string;
  permissionType?: 0 | 1 | 2 | 3;
  reply?: boolean;
  enter?: boolean;
  unsupportTips?: string;
};

export type KeyboardRow = { buttons: KeyboardButton[] };

export type ArkKV = {
  key: string;
  value?: string;
  obj?: Array<{ objKv: Array<{ key: string; value: string }> }>;
};

export type ForwardNode = {
  userId?: string;
  nickname?: string;
  time?: number;
  content: MessageSegment[];
};

export type MessageSegment =
  | { type: 'text'; text: string }
  | {
      type: 'image';
      url?: string;
      file?: string;
      fileInfo?: string;
      width?: number;
      height?: number;
      size?: number;
      summary?: string;
      sub?: number;
    }
  | {
      type: 'record';
      url?: string;
      file?: string;
      fileInfo?: string;
      size?: number;
      duration?: number;
      wavUrl?: string;
      asrText?: string;
      magic?: boolean;
    }
  | {
      type: 'video';
      url?: string;
      file?: string;
      fileInfo?: string;
      size?: number;
      duration?: number;
      cover?: string;
    }
  | {
      type: 'file';
      url?: string;
      file?: string;
      fileInfo?: string;
      name?: string;
      size?: number;
      fileId?: string;
      busid?: number;
    }
  | { type: 'at'; qq: string; name?: string }
  | { type: 'reply'; id: string; userId?: string; text?: string }
  | { type: 'face'; id: string; name?: string; big?: boolean }
  | {
      type: 'markdown';
      content?: string;
      customTemplateId?: string;
      templateId?: number;
      params?: Array<{ key: string; values: string[] }>;
    }
  | { type: 'keyboard'; customTemplateId?: string; rows?: KeyboardRow[] }
  | { type: 'ark'; templateId: number; kv: ArkKV[] }
  | {
      type: 'embed';
      title?: string;
      prompt?: string;
      thumbnail?: { url: string };
      fields?: Array<{ name: string }>;
    }
  | { type: 'forward'; id?: string; nodes?: ForwardNode[] }
  | {
      type: 'node';
      userId?: string;
      nickname?: string;
      time?: number;
      content: MessageSegment[];
    }
  | { type: 'json'; data: string }
  | { type: 'xml'; data: string }
  | { type: 'poke'; qq?: string; pokeType?: string; id?: string }
  | { type: 'share'; url: string; title: string; content?: string; image?: string }
  | { type: 'location'; lat: number; lon: number; title?: string; content?: string }
  | {
      type: 'music';
      platform: string;
      id?: string;
      url?: string;
      audio?: string;
      title?: string;
      content?: string;
      image?: string;
    }
  | { type: 'contact'; contactType: 'qq' | 'group'; id: string }
  | { type: 'dice'; result?: number }
  | { type: 'rps'; result?: number }
  | { type: 'shake' }
  | { type: 'unknown'; raw: unknown; label?: string };

export type MessageSegmentType = MessageSegment['type'];

/** 段的可解析媒体地址：http(s) 直接用，base64:// 转 data URI */
export function resolveMediaSrc(
  segment: { url?: string; file?: string } | undefined,
): string | null {
  const raw = segment?.url || segment?.file;
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('data:')) return raw;
  if (raw.startsWith('base64://')) return `data:image/png;base64,${raw.slice('base64://'.length)}`;
  return null;
}

export function formatFileSize(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export function formatDuration(seconds: number | undefined): string {
  if (!seconds || seconds <= 0) return '';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
