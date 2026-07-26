import { Message, NoticeEvent, RequestEvent } from '../types.js';
import type { MessageSegment } from './message/segment.js';
import type { MarkdownPayload, ArkPayload, EmbedPayload, KeyboardPayload } from './qqbot/types.js';

/**
 * 插件上下文 - 提供给插件的API接口
 */
export type PluginContext = {
  /** 发送文本消息到指定目标 */
  sendMessage: (targetId: string, targetType: 'user' | 'group', text: string) => Promise<void>;

  /**
   * 发送富文本消息 (支持 MessageBuilder 链式构建)
   *
   * @example
   * ctx.sendRichMessage(targetId, targetType, b => b.text('Hello ').at(userId))
   */
  sendRichMessage: (
    targetId: string,
    targetType: 'user' | 'group',
    builder: (b: unknown) => unknown,
  ) => Promise<void>;

  /** 发送 Markdown 消息 */
  sendMarkdown: (
    targetId: string,
    targetType: 'user' | 'group',
    markdown: MarkdownPayload,
  ) => Promise<void>;

  /** 发送键盘按钮消息（可附带文本） */
  sendKeyboard: (
    targetId: string,
    targetType: 'user' | 'group',
    keyboard: KeyboardPayload,
    content?: string,
  ) => Promise<void>;

  /** 发送 Markdown + 键盘组合消息 */
  sendMarkdownKeyboard: (
    targetId: string,
    targetType: 'user' | 'group',
    markdown: MarkdownPayload,
    keyboard: KeyboardPayload,
  ) => Promise<void>;

  /**
   * 回复消息（自动处理 msg_id）
   * 会自动引用原始消息进行回复
   */
  reply: (text: string) => Promise<void>;

  /** 记录日志 */
  log: (level: 'info' | 'warn' | 'error', message: string) => void;

  /** 获取当前连接的账号ID */
  getConnectedAccountId: () => string | null;

  /**
   * 发送结构化消息段。
   * 这是唯一能真正发出图片/语音/视频/文件/合并转发的接口——
   * `sendMessage` 只发纯文本。
   */
  sendSegments: (
    targetId: string,
    targetType: 'user' | 'group' | 'channel',
    segments: MessageSegment[],
    options?: { replyMsgId?: string; quote?: boolean },
  ) => Promise<void>;

  /** 获取原始消息事件 */
  getMessageEvent: () => MessageEvent;
};

/**
 * 消息事件数据
 */
export type MessageEvent = {
  message: Message;
  /** 是否为群消息（频道消息也算群维度） */
  isGroup: boolean;
  /** 发送者ID */
  senderId: string;
  /** 发送者名称 */
  senderName?: string;
  /** 群ID（如果是群消息） */
  groupId?: string;
  /** 对端类型，区分群 / 频道 / 私聊 */
  peerType?: 'user' | 'group' | 'channel';
  /** 频道场景的 guild id */
  guildId?: string;
  /** 结构化消息内容；等价于 `message.segments` */
  segments?: MessageSegment[];
  /** 入站消息 ID，被动回复要用 */
  inboundMsgId?: string;
};

/** 通知类事件（进群/退群/撤回/戳一戳…） */
export type PluginNoticeEvent = NoticeEvent;

/** 请求类事件（加好友/加群） */
export type PluginRequestEvent = RequestEvent;

/**
 * 命令权限级别
 */
/**
 * 命令权限级别。
 * `public`/`all` 等价；`master` 是云崽语义的主人权限。
 */
export type CommandPermission = 'public' | 'all' | 'admin' | 'owner' | 'master';

/**
 * 命令定义
 */
export type CommandDefinition = {
  /** 命令名称（不含前缀） */
  name: string;
  /** 命令别名 */
  aliases?: string[];
  /** 命令描述 */
  description: string;
  /** 使用示例 */
  usage?: string;
  /** 参数模式（正则或描述） */
  pattern?: string;
  /** 权限级别 */
  permission?: CommandPermission;
  /** 冷却时间（秒） */
  cooldown?: number;
  /** 是否在帮助中隐藏 */
  hidden?: boolean;
  /**
   * 只按 pattern 匹配，不把 name 当命令名。
   * 云崽的 `rule.fnc` 是**方法名**而不是命令名，旧实现把它也注册成命令，
   * 于是 `{ reg: '^#天气$', fnc: 'weather' }` 会被用户输入 `weather` 意外触发。
   */
  patternOnly?: boolean;
  /**
   * 处理函数返回 `false` 时是否继续把消息传给后面的插件。
   * 云崽语义里 `return false` 表示"我没处理"，旧实现无条件中断链路。
   */
  passthroughOnFalse?: boolean;
  /** 处理函数 */
  /**
   * 返回 string 会被自动发送；返回 false 表示未处理（配合 passthroughOnFalse
   * 可继续传给后面的插件）；返回 void/true 表示已处理。
   */
  handler: (
    args: string[],
    event: MessageEvent,
    ctx: PluginContext,
  ) => Promise<string | boolean | void>;
};

/**
 * 插件接口
 */
export type Plugin = {
  /** 插件ID */
  id: string;
  /** 插件名称 */
  name: string;
  /** 插件版本 */
  version: string;
  /** 插件描述 */
  description: string;
  /** 插件作者 */
  author?: string;
  /** 是否启用 */
  enabled: boolean;
  /** 插件优先级（数字越小越先执行） */
  priority?: number;

  /** 生命周期：插件加载时调用 */
  onLoad?: (ctx: PluginContext) => Promise<void> | void;
  /** 生命周期：插件卸载时调用 */
  onUnload?: () => Promise<void> | void;

  /** 消息处理器 - 接收到消息时调用 */
  onMessage?: (event: MessageEvent, ctx: PluginContext) => Promise<boolean | void>;

  /** 命令列表 */
  commands?: CommandDefinition[];

  /** 定时任务 */
  cronJobs?: {
    pattern: string;
    handler: (ctx: PluginContext) => Promise<void> | void;
  }[];

  /** 云崽事件处理器 */
  eventHandlers?: {
    event: string;
    handler: (event: MessageEvent, ctx: PluginContext) => Promise<boolean | void>;
  }[];

  /** 通知事件处理器（进群/退群/撤回/戳一戳…） */
  onNotice?: (event: PluginNoticeEvent, ctx: PluginContext) => Promise<boolean | void>;

  /** 请求事件处理器（加好友/加群） */
  onRequest?: (event: PluginRequestEvent, ctx: PluginContext) => Promise<boolean | void>;

  /** 清理回调，用于移除运行时注册内容 */
  dispose?: () => Promise<void> | void;
};

/**
 * 插件配置
 */
export type PluginConfig = {
  /** 命令前缀 */
  commandPrefix: string;
  /** 是否允许群消息 */
  allowGroup: boolean;
  /** 是否允许私聊 */
  allowPrivate: boolean;
  /** 管理员用户ID列表 */
  adminUserIds: string[];
  /** 机器人所有者ID列表 */
  ownerIds?: string[];
};
