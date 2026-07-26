import type { MessageSegment } from './core/message/segment.js';

export type { MessageSegment };

export type AccountStatus = 'DISABLED' | 'CONNECTING' | 'ONLINE' | 'OFFLINE';
export type LogLevel = 'INFO' | 'WARN' | 'ERROR';
export type PlatformType = 'qq_official' | 'onebot_v11';

export type BotAccount = {
  id: string;
  name: string;
  platformType?: PlatformType;
  appId: string;
  appSecret: string;
  appSecretMasked: string;
  onebotSelfId?: string;
  status: AccountStatus;
  createdAt: string;
  updatedAt: string;
};

export type PublicBotAccount = Omit<BotAccount, 'appSecret'>;

/**
 * 会话对端类型。
 * `channel` 是频道子频道；此前它被强行折叠成 `group`，导致频道会话
 * 与群会话无法区分，撤回/发送时会走错 API。
 */
export type PeerType = 'user' | 'group' | 'channel';

export type Conversation = {
  id: string;
  accountId: string;
  peerId: string;
  peerType: PeerType;
  peerName: string;
  lastMessage: string;
  lastInboundMsgId: string | null;
  updatedAt: string;
  // 扩展字段
  unreadCount?: number;
  isPinned?: boolean;
  tags?: string[];
  remark?: string;
  avatar?: string;
};

export type MessageStatus = 'pending' | 'sent' | 'failed';

export type Message = {
  id: string;
  accountId: string;
  conversationId: string;
  direction: 'in' | 'out';
  /**
   * 纯文本表示，由 `toPlainText(segments)` 生成。
   * 保留是为了让不理解段模型的旧代码与前端预览继续可用；
   * 需要富媒体时请读 `segments`。
   */
  text: string;
  /**
   * 结构化消息内容。旧数据没有这个字段，`store` 加载时会由 `text` 反推出
   * 单个 text 段，因此不需要数据迁移脚本。
   */
  segments?: MessageSegment[];
  createdAt: string;
  // 扩展字段
  status?: MessageStatus;
  /** 平台返回的真实消息 ID —— 撤回、引用都必须用它而不是本地 id */
  platformMessageId?: string | null;
  /** 群聊中的实际发送者（此前群消息的发送者身份完全丢失） */
  senderId?: string;
  senderName?: string;
  /** 被引用消息的平台 ID，由 reply 段填充 */
  replyTo?: string;
  /** 被 @ 的用户，由 at 段填充 */
  mentionedUsers?: string[];
};

/** 归一化后的通知类事件（进群/退群/撤回/戳一戳等） */
export type NoticeEvent = {
  id: string;
  accountId: string;
  /** 平台无关的通知类型 */
  noticeType:
    | 'group_member_increase'
    | 'group_member_decrease'
    | 'group_admin_change'
    | 'group_ban'
    | 'group_recall'
    | 'group_upload'
    | 'group_bot_add'
    | 'group_bot_remove'
    | 'group_msg_reject'
    | 'group_msg_receive'
    | 'friend_add'
    | 'friend_remove'
    | 'friend_recall'
    | 'friend_msg_reject'
    | 'friend_msg_receive'
    | 'poke'
    | 'honor'
    | 'lucky_king'
    | 'message_audit_pass'
    | 'message_audit_reject'
    | 'unknown';
  subType?: string;
  groupId?: string;
  userId?: string;
  operatorId?: string;
  targetId?: string;
  messageId?: string;
  duration?: number;
  createdAt: string;
  raw?: unknown;
};

/** 归一化后的请求类事件（加好友/加群） */
export type RequestEvent = {
  id: string;
  accountId: string;
  requestType: 'friend' | 'group';
  subType?: 'add' | 'invite';
  groupId?: string;
  userId?: string;
  comment?: string;
  flag?: string;
  createdAt: string;
  raw?: unknown;
};

export type QuickReply = {
  id: string;
  category: string;
  text: string;
  shortcut?: string;
  createdAt: string;
};

export type PlatformLog = {
  id: string;
  level: LogLevel;
  message: string;
  createdAt: string;
};

export type PlatformStatus = {
  connected: boolean;
  connecting: boolean;
  connectedAccountId: string | null;
  connectedAccountName: string | null;
  lastConnectedAt: string | null;
  tokenExpiresAt: string | null;
  lastError: string | null;
};

export type SystemLog = {
  id: string;
  level: LogLevel;
  category: 'framework' | 'plugin' | 'openapi' | 'config' | 'market';
  message: string;
  createdAt: string;
};

export type PluginInfo = {
  id: string;
  name: string;
  enabled: boolean;
  version: string;
  description: string;
  author?: string;
  priority?: number;
  commands?: Array<{
    name: string;
    description: string;
    usage?: string;
    permission?: string;
  }>;
  hasOnMessage?: boolean;
  hasCronJobs?: boolean;
  loaded?: boolean;
  updatedAt: string;
};

// 插件权限矩阵 - 按机器人账号存储
// 每个机器人有自己的群组列表和插件权限配置
export type PluginPermissionMatrix = {
  accountId: string;                    // 机器人账号ID
  groups: string[];                     // 群组ID列表 (包含 'private' 表示私聊)
  disabledPlugins: Record<string, string[]>;  // key: groupId, value: 禁用的插件ID列表
};

export type AppConfig = {
  webName: string;
  notice: string;
  allowOpenApi: boolean;
  defaultIntent: number;
  // 插件权限矩阵配置 - 按机器人账号索引
  pluginPermissions: Record<string, PluginPermissionMatrix>;  // key: accountId
  // 云崽权限配置
  yunzaiPermission: YunzaiPermissionConfig;
  updatedAt: string;
};

// 云崽权限配置
export type YunzaiPermissionConfig = {
  /** 主人ID列表（最高权限） */
  masterIds: string[];
  /** 管理员ID列表 */
  adminIds: string[];
};

export type OpenApiToken = {
  id: string;
  name: string;
  token: string;
  enabled: boolean;
  createdAt: string;
};

export type StatisticsSnapshot = {
  date: string;
  activeAccounts: number;
  totalAccounts: number;
  conversations: number;
  privateConversations: number;
  groupConversations: number;
  inboundMessages: number;
  outboundMessages: number;
  platformConnected: boolean;
  platformUptime: number;
  quickReplies: number;
  plugins: number;
  topGroups: Array<{ id: string; name: string; messageCount: number }>;
  topUsers: Array<{ id: string; name: string; messageCount: number }>;
};

// 认证相关类型
export type User = {
  id: string;
  username: string;
  role: 'admin' | 'user';
  createdAt: string;
  lastLoginAt: string | null;
  /** 是否需要强制修改密码（使用默认密码登录时为true） */
  requirePasswordChange?: boolean;
};

export type UserWithPassword = User & {
  passwordHash: string;
};

export type JwtPayload = {
  userId: string;
  username: string;
  role: 'admin' | 'user';
  iat: number;
  exp: number;
};

export type LoginRequest = {
  username: string;
  password: string;
};

export type LoginResponse = {
  success: true;
  user: User;
  token: string;
  expiresIn: number;
};

export type AuthStatus = {
  authenticated: boolean;
  user?: User;
};
