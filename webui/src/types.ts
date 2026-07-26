export type { MessageSegment, MessageSegmentType, KeyboardRow, KeyboardButton, ForwardNode, ArkKV } from './types/segment';
export { resolveMediaSrc, formatFileSize, formatDuration } from './types/segment';
import type { MessageSegment } from './types/segment';

export type AccountStatus = 'DISABLED' | 'CONNECTING' | 'ONLINE' | 'OFFLINE';
export type PlatformType = 'qq_official' | 'onebot_v11';
export type MenuKey =
  | 'home'
  | 'accounts'
  | 'chat'
  | 'platform'
  | 'config'
  | 'logs'
  | 'statistics'
  | 'openapi'
  | 'plugins'
  | 'yunzai';
export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export type BotAccount = {
  id: string;
  name: string;
  platformType?: PlatformType;
  appId: string;
  appSecretMasked: string;
  onebotSelfId?: string;
  status: AccountStatus;
  createdAt: string;
  updatedAt: string;
};

/** 与后端 PeerType 对齐；channel 是频道子频道 */
export type PeerType = 'user' | 'group' | 'channel';

export type Conversation = {
  id: string;
  accountId: string;
  peerId: string;
  peerType: PeerType;
  peerName: string;
  lastMessage: string;
  lastInboundMsgId?: string | null;
  updatedAt: string;
  // 扩展字段
  unreadCount?: number;
  isPinned?: boolean;
  tags?: string[];
  remark?: string;
  avatar?: string;
};

export type MessageStatus = 'pending' | 'sent' | 'failed';

export type ChatMessage = {
  id: string;
  accountId: string;
  conversationId: string;
  direction: 'in' | 'out';
  /** 纯文本表示，由后端从 segments 生成，用于预览与降级渲染 */
  text: string;
  /** 结构化消息内容，富媒体渲染的依据 */
  segments?: MessageSegment[];
  createdAt: string;
  // 扩展字段
  status?: MessageStatus;
  /** 平台返回的真实消息 ID，撤回要用 */
  platformMessageId?: string | null;
  /** 群聊中的实际发送者 */
  senderId?: string;
  senderName?: string;
  replyTo?: string;
  mentionedUsers?: string[];
};

export type QuickReply = {
  id: string;
  category: string;
  text: string;
  shortcut?: string;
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

export type PlatformLog = {
  id: string;
  level: LogLevel;
  message: string;
  createdAt: string;
};

export type OneBotStatusOverview = {
  enabledAccounts: number;
  onlineAccounts: number;
  totalConnections: number;
  lastEventAt: string | null;
  totalTokens: number;
  activeTokens: number;
};

export type OneBotConnectionInfo = {
  connectionId: string;
  accountId: string;
  accountName: string;
  selfId: string | null;
  tokenId: string;
  remoteAddress: string | null;
  userAgent: string | null;
  connectedAt: string;
  lastSeenAt: string;
  lastHeartbeatAt: string | null;
};

export type OneBotConnectionsResponse = {
  items: OneBotConnectionInfo[];
};

export type OneBotTokenView = {
  id: string;
  name: string;
  accountId: string;
  enabled: boolean;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type OneBotCreateTokenResponse = {
  item: OneBotTokenView;
  token: string;
};

// 插件权限矩阵 - 按机器人账号存储
export type PluginPermissionMatrix = {
  accountId: string;                    // 机器人账号ID
  groups: string[];                     // 群组ID列表 (包含 'private' 表示私聊)
  disabledPlugins: Record<string, string[]>;  // key: groupId, value: 禁用的插件ID列表
};

// 云崽权限配置
export type YunzaiPermissionConfig = {
  masterIds: string[];   // 主人ID列表
  adminIds: string[];    // 管理员ID列表
};

export type AppConfig = {
  webName: string;
  notice: string;
  allowOpenApi: boolean;
  defaultIntent: number;
  // 插件权限矩阵配置 - 按机器人账号索引
  pluginPermissions: Record<string, PluginPermissionMatrix>;  // key: accountId
  // 云崽权限配置
  yunzaiPermission?: YunzaiPermissionConfig;
  updatedAt: string;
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

export type PluginConfig = {
  commandPrefix: string;
  allowGroup: boolean;
  allowPrivate: boolean;
  adminUserIds: string[];
  ownerIds?: string[];
};

export type PluginHealthEntry = {
  id: string;
  name: string;
  version: string;
  status: 'healthy' | 'error' | 'disabled';
  enabled: boolean;
  commandCount: number;
  messageCount: number;
  errorCount: number;
  lastActiveAt: string | null;
  loadedAt: string;
  uptime: number;
};

export type PluginHealthOverview = {
  total: number;
  loaded: number;
  errored: number;
  disabled: number;
  plugins: PluginHealthEntry[];
};

export type PluginCommand = {
  plugin: string;
  name: string;
  description: string;
  usage?: string;
  permission?: string;
};

export type SystemLog = {
  id: string;
  level: LogLevel;
  category: 'framework' | 'plugin' | 'openapi' | 'config';
  message: string;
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

export type OpenApiTokenView = {
  id: string;
  name: string;
  tokenMasked: string;
  enabled: boolean;
  createdAt: string;
};

// 认证相关类型
export type User = {
  id: string;
  username: string;
  role: 'admin' | 'user';
  createdAt: string;
  lastLoginAt: string | null;
  /** 是否需要强制修改密码 */
  requirePasswordChange?: boolean;
};

export type LoginRequest = {
  username: string;
  password: string;
};

export type LoginResponse = {
  success: boolean;
  message: string;
  token: string;
  user: User;
};

export type AuthStatus = {
  authenticated: boolean;
  user: User | null;
};

// 插件市场类型
export type MarketPlugin = {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  repository: string;
  downloadUrl: string;
  category: string;
  tags: string[];
  yunzaiCompatible: boolean;
  homepage?: string;
  updatedAt: string;
  stars?: number;
  downloads?: number;
  installed?: boolean;
  readme?: string;
  dependencies?: string[];
};

export type MarketIndex = {
  version: string;
  updatedAt: string;
  plugins: MarketPlugin[];
};

export type InstallProgress = {
  pluginId: string;
  status: 'downloading' | 'extracting' | 'installing' | 'loading' | 'completed' | 'failed';
  progress: number;
  message: string;
  error?: string;
};

// 安装日志类型
export type InstallLog = {
  id: string;
  pluginId: string;
  pluginName: string;
  status: 'success' | 'failed';
  message: string;
  duration: number;
  timestamp: string;
  error?: string;
};

// 市场统计类型
export type MarketStats = {
  totalPlugins: number;
  totalDownloads: number;
  localInstalls: number;
  categories: Record<string, number>;
  recentInstalls: InstallLog[];
  popularPlugins: Array<{ id: string; name: string; downloads: number }>;
};

// 插件更新检测类型
export type PluginUpdate = {
  id: string;
  currentVersion: string;
  latestVersion: string;
  name: string;
};
