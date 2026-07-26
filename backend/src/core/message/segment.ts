/**
 * 平台无关的规范化消息段模型。
 *
 * 这是全项目消息内容的唯一真相来源：QQ 官方 Gateway 与 OneBot v11 的入站消息
 * 都会被归一化成 `MessageSegment[]`，出站时再由各自的 sender 编排回平台格式。
 *
 * 在引入本模块之前，消息内容只有一个 `text: string`，图片/语音/视频/文件/at/引用
 * 在进入存储之前就被压成了 `[图片]` / `[语音]` / `<url>` 这样的占位字符串，
 * 信息不可逆地丢失，插件和前端都拿不到原始媒体。
 */

/** 键盘按钮的点击行为类型（对齐 QQ 官方 action.type） */
export type ButtonActionType =
  /** 跳转链接（http / 小程序 scheme） */
  | 0
  /** 回调服务端，data 会通过 INTERACTION_CREATE 回传 */
  | 1
  /** 指令按钮，点击后在输入框插入 `@机器人 data` */
  | 2;

/** 按钮可见/可点击范围（对齐 QQ 官方 action.permission.type） */
export type ButtonPermissionType =
  /** 指定用户 */
  | 0
  /** 仅管理员 */
  | 1
  /** 所有人 */
  | 2
  /** 指定身份组（仅频道） */
  | 3;

export type KeyboardButton = {
  id?: string;
  /** 按钮文本 */
  label: string;
  /** 点击后的文本 */
  visitedLabel?: string;
  /** 0 灰色线框，1 蓝色线框 */
  style?: 0 | 1;
  actionType: ButtonActionType;
  /** 跳转 URL / 回调 data / 指令文本 */
  data: string;
  permissionType?: ButtonPermissionType;
  specifyUserIds?: string[];
  specifyRoleIds?: string[];
  /** 指令按钮：点击后引用回复本消息 */
  reply?: boolean;
  /** 指令按钮：点击后直接发送 */
  enter?: boolean;
  /** 客户端不支持该 action 时的提示文案 */
  unsupportTips?: string;
};

/** 一行按钮，QQ 官方限制每行最多 5 个 */
export type KeyboardRow = { buttons: KeyboardButton[] };

/** Ark 模板键值对 */
export type ArkKV = {
  key: string;
  value?: string;
  /** 数组型模板变量用 obj 而不是 value */
  obj?: Array<{ objKv: Array<{ key: string; value: string }> }>;
};

/** Markdown 模板参数 */
export type MarkdownParam = { key: string; values: string[] };

/** 合并转发中的一个节点 */
export type ForwardNode = {
  userId?: string;
  nickname?: string;
  time?: number;
  content: MessageSegment[];
};

export type TextSegment = { type: 'text'; text: string };

export type ImageSegment = {
  type: 'image';
  /** 可直接访问的 URL */
  url?: string;
  /** 本地路径 / base64 / file:// —— 出站时使用 */
  file?: string;
  /** QQ 官方富媒体上传后返回的 file_info，用于 msg_type=7 */
  fileInfo?: string;
  width?: number;
  height?: number;
  size?: number;
  /** 图片摘要/替代文本 */
  summary?: string;
  /** 是否为表情图 */
  sub?: number;
};

export type RecordSegment = {
  type: 'record';
  url?: string;
  file?: string;
  fileInfo?: string;
  size?: number;
  /** 秒 */
  duration?: number;
  /** QQ 官方语音附件会额外给一份 wav */
  wavUrl?: string;
  /** QQ 官方语音的 ASR 转写参考文本 */
  asrText?: string;
  /** 是否变声 */
  magic?: boolean;
};

export type VideoSegment = {
  type: 'video';
  url?: string;
  file?: string;
  fileInfo?: string;
  size?: number;
  duration?: number;
  cover?: string;
};

export type FileSegment = {
  type: 'file';
  url?: string;
  file?: string;
  fileInfo?: string;
  name?: string;
  size?: number;
  /** OneBot 群文件 id */
  fileId?: string;
  busid?: number;
};

/** @某人；qq === 'all' 表示 @全体成员 */
export type AtSegment = { type: 'at'; qq: string; name?: string };

/** 引用回复 */
export type ReplySegment = { type: 'reply'; id: string; userId?: string; text?: string };

/** QQ 系统表情 */
export type FaceSegment = { type: 'face'; id: string; name?: string; big?: boolean };

export type MarkdownSegment = {
  type: 'markdown';
  /** 原生 markdown 文本，与模板二选一 */
  content?: string;
  /** 群/C2C 场景的字符串模板 id */
  customTemplateId?: string;
  /** 频道场景的数字模板 id */
  templateId?: number;
  params?: MarkdownParam[];
};

export type KeyboardSegment = {
  type: 'keyboard';
  /** 后台配置的模板键盘 id */
  customTemplateId?: string;
  /** 内联键盘 */
  rows?: KeyboardRow[];
};

export type ArkSegment = { type: 'ark'; templateId: number; kv: ArkKV[] };

/** 仅频道 / 私信可用 */
export type EmbedSegment = {
  type: 'embed';
  title?: string;
  prompt?: string;
  thumbnail?: { url: string };
  fields?: Array<{ name: string }>;
};

export type ForwardSegment = { type: 'forward'; id?: string; nodes?: ForwardNode[] };

export type NodeSegment = {
  type: 'node';
  userId?: string;
  nickname?: string;
  time?: number;
  content: MessageSegment[];
};

export type JsonSegment = { type: 'json'; data: string };
export type XmlSegment = { type: 'xml'; data: string };
export type PokeSegment = { type: 'poke'; qq?: string; pokeType?: string; id?: string };
export type ShareSegment = {
  type: 'share';
  url: string;
  title: string;
  content?: string;
  image?: string;
};
export type LocationSegment = {
  type: 'location';
  lat: number;
  lon: number;
  title?: string;
  content?: string;
};
export type MusicSegment = {
  type: 'music';
  platform: string;
  id?: string;
  url?: string;
  audio?: string;
  title?: string;
  content?: string;
  image?: string;
};
export type ContactSegment = { type: 'contact'; contactType: 'qq' | 'group'; id: string };
export type DiceSegment = { type: 'dice'; result?: number };
export type RpsSegment = { type: 'rps'; result?: number };
export type ShakeSegment = { type: 'shake' };
/** 无法识别的段：原样保留，避免信息丢失 */
export type UnknownSegment = { type: 'unknown'; raw: unknown; label?: string };

export type MessageSegment =
  | TextSegment
  | ImageSegment
  | RecordSegment
  | VideoSegment
  | FileSegment
  | AtSegment
  | ReplySegment
  | FaceSegment
  | MarkdownSegment
  | KeyboardSegment
  | ArkSegment
  | EmbedSegment
  | ForwardSegment
  | NodeSegment
  | JsonSegment
  | XmlSegment
  | PokeSegment
  | ShareSegment
  | LocationSegment
  | MusicSegment
  | ContactSegment
  | DiceSegment
  | RpsSegment
  | ShakeSegment
  | UnknownSegment;

export type MessageSegmentType = MessageSegment['type'];

/** 需要先上传到平台才能发送的媒体段 */
export const MEDIA_SEGMENT_TYPES = ['image', 'record', 'video', 'file'] as const;
export type MediaSegmentType = (typeof MEDIA_SEGMENT_TYPES)[number];

export function isMediaSegment(
  seg: MessageSegment,
): seg is ImageSegment | RecordSegment | VideoSegment | FileSegment {
  return (MEDIA_SEGMENT_TYPES as readonly string[]).includes(seg.type);
}

/**
 * 段构造器。命名与 Yunzai / OneBot 的 `segment` 对齐，方便兼容层直接转发。
 */
export const seg = {
  text: (text: string): TextSegment => ({ type: 'text', text }),
  image: (fileOrUrl: string, extra: Partial<ImageSegment> = {}): ImageSegment =>
    /^https?:\/\//.test(fileOrUrl)
      ? { type: 'image', url: fileOrUrl, ...extra }
      : { type: 'image', file: fileOrUrl, ...extra },
  record: (fileOrUrl: string, extra: Partial<RecordSegment> = {}): RecordSegment =>
    /^https?:\/\//.test(fileOrUrl)
      ? { type: 'record', url: fileOrUrl, ...extra }
      : { type: 'record', file: fileOrUrl, ...extra },
  video: (fileOrUrl: string, extra: Partial<VideoSegment> = {}): VideoSegment =>
    /^https?:\/\//.test(fileOrUrl)
      ? { type: 'video', url: fileOrUrl, ...extra }
      : { type: 'video', file: fileOrUrl, ...extra },
  file: (fileOrUrl: string, extra: Partial<FileSegment> = {}): FileSegment =>
    /^https?:\/\//.test(fileOrUrl)
      ? { type: 'file', url: fileOrUrl, ...extra }
      : { type: 'file', file: fileOrUrl, ...extra },
  at: (qq: string | number, name?: string): AtSegment => ({ type: 'at', qq: String(qq), name }),
  atAll: (): AtSegment => ({ type: 'at', qq: 'all' }),
  reply: (id: string, extra: Partial<ReplySegment> = {}): ReplySegment => ({
    type: 'reply',
    id,
    ...extra,
  }),
  face: (id: string | number, name?: string): FaceSegment => ({
    type: 'face',
    id: String(id),
    name,
  }),
  markdown: (content: string): MarkdownSegment => ({ type: 'markdown', content }),
  markdownTemplate: (customTemplateId: string, params: MarkdownParam[] = []): MarkdownSegment => ({
    type: 'markdown',
    customTemplateId,
    params,
  }),
  keyboard: (rows: KeyboardRow[]): KeyboardSegment => ({ type: 'keyboard', rows }),
  keyboardTemplate: (customTemplateId: string): KeyboardSegment => ({
    type: 'keyboard',
    customTemplateId,
  }),
  ark: (templateId: number, kv: ArkKV[]): ArkSegment => ({ type: 'ark', templateId, kv }),
  embed: (embed: Omit<EmbedSegment, 'type'>): EmbedSegment => ({ type: 'embed', ...embed }),
  forward: (nodes: ForwardNode[]): ForwardSegment => ({ type: 'forward', nodes }),
  node: (
    content: MessageSegment[],
    extra: Omit<NodeSegment, 'type' | 'content'> = {},
  ): NodeSegment => ({
    type: 'node',
    content,
    ...extra,
  }),
  json: (data: string): JsonSegment => ({ type: 'json', data }),
  xml: (data: string): XmlSegment => ({ type: 'xml', data }),
  poke: (qq?: string): PokeSegment => ({ type: 'poke', qq }),
  share: (url: string, title: string, extra: Partial<ShareSegment> = {}): ShareSegment => ({
    type: 'share',
    url,
    title,
    ...extra,
  }),
  location: (lat: number, lon: number, extra: Partial<LocationSegment> = {}): LocationSegment => ({
    type: 'location',
    lat,
    lon,
    ...extra,
  }),
  music: (platform: string, extra: Partial<MusicSegment> = {}): MusicSegment => ({
    type: 'music',
    platform,
    ...extra,
  }),
};

/**
 * 把任意「消息内容」宽松地归一化成段数组。
 * 接受：字符串、单个段、段数组、嵌套数组，以及 null/undefined（返回空数组）。
 */
export function toSegments(input: unknown): MessageSegment[] {
  if (input === null || input === undefined) return [];
  if (typeof input === 'string') return input ? [seg.text(input)] : [];
  if (typeof input === 'number' || typeof input === 'boolean') return [seg.text(String(input))];
  if (Array.isArray(input)) return input.flatMap((item) => toSegments(item));
  if (typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    if (typeof obj.type === 'string') return [obj as unknown as MessageSegment];
    return [{ type: 'unknown', raw: input }];
  }
  return [{ type: 'unknown', raw: input }];
}

/** 合并相邻的 text 段，并丢弃空文本，减少下游噪声 */
export function normalizeSegments(segments: MessageSegment[]): MessageSegment[] {
  const out: MessageSegment[] = [];
  for (const s of segments) {
    if (s.type === 'text') {
      if (!s.text) continue;
      const prev = out[out.length - 1];
      if (prev && prev.type === 'text') {
        out[out.length - 1] = { type: 'text', text: prev.text + s.text };
        continue;
      }
    }
    out.push(s);
  }
  return out;
}
