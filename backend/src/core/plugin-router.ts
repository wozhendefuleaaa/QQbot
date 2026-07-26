import {
  Plugin,
  PluginConfig,
  MessageEvent,
  CommandDefinition,
  CommandPermission,
} from './plugin-types.js';
import { addSystemLog, appConfig, platformStatus } from './store.js';
import { isMaster as yunzaiIsMaster } from './yunzai/config.js';
import type { NoticeEvent, RequestEvent } from '../types.js';
import {
  pluginConfig,
  loadedPlugins,
  sharedYunzaiBot,
  commandCooldowns,
  setHelpCommandCache,
  createPluginContext,
  buildYunzaiMessageEvent,
} from './plugin-core.js';

function isPluginDisabled(
  pluginId: string,
  accountId: string | null,
  groupId: string | undefined,
): boolean {
  if (!accountId) return false;
  const effectiveGroupId = groupId || 'private';
  const permMatrix = appConfig.pluginPermissions[accountId];
  if (!permMatrix) return false;
  if (!permMatrix.groups.includes(effectiveGroupId)) return false;
  const disabledList = permMatrix.disabledPlugins[effectiveGroupId];
  if (!disabledList) return false;
  return disabledList.includes(pluginId);
}

/**
 * 权限判定。语义对齐云崽 `loader.js` 的 `filtPermission`：
 *  - master：仅主人
 *  - owner ：群主（群聊场景）
 *  - admin ：群管理员或主人
 *  - all/public：所有人
 *
 * 此前 `convertYunzaiPlugin` 根本不读 `rule.permission`，命令一律按 public 处理，
 * **任何用户都能执行主人命令**。
 */
function checkPermission(
  permission: CommandPermission,
  senderId: string,
  config: PluginConfig,
  event?: MessageEvent,
): { allowed: boolean; reason?: string } {
  if (permission === 'public' || permission === 'all') return { allowed: true };

  const isMaster = yunzaiIsMaster(senderId) || (config.ownerIds?.includes(senderId) ?? false);

  if (permission === 'master') {
    return isMaster ? { allowed: true } : { allowed: false, reason: '暂无权限，只有主人才能操作' };
  }

  // 主人绕过群维度的权限检查
  if (isMaster) return { allowed: true };

  if (permission === 'owner') {
    if (!event?.isGroup) return { allowed: false, reason: '暂无权限，只有群主才能操作' };
    const role = (event.message as { senderRole?: string } | undefined)?.senderRole;
    return role === 'owner'
      ? { allowed: true }
      : { allowed: false, reason: '暂无权限，只有群主才能操作' };
  }

  if (permission === 'admin') {
    if (config.adminUserIds.includes(senderId)) return { allowed: true };
    if (!event?.isGroup) return { allowed: false, reason: '暂无权限，只有管理员才能操作' };
    const role = (event.message as { senderRole?: string } | undefined)?.senderRole;
    return role === 'admin' || role === 'owner'
      ? { allowed: true }
      : { allowed: false, reason: '暂无权限，只有管理员才能操作' };
  }

  return { allowed: true };
}

function checkCooldown(
  cmdName: string,
  senderId: string,
  cooldown: number | undefined,
): { allowed: boolean; remaining: number } {
  if (!cooldown || cooldown <= 0) return { allowed: true, remaining: 0 };
  const key = `${cmdName}:${senderId}`;
  const lastUsed = commandCooldowns.get(key);
  if (!lastUsed) return { allowed: true, remaining: 0 };
  const elapsed = (Date.now() - lastUsed) / 1000;
  if (elapsed >= cooldown) return { allowed: true, remaining: 0 };
  return { allowed: false, remaining: Math.ceil(cooldown - elapsed) };
}

function recordCommandUse(cmdName: string, senderId: string): void {
  commandCooldowns.set(`${cmdName}:${senderId}`, Date.now());
}

function getAvailableCommands(): Array<{ plugin: string; command: CommandDefinition }> {
  const result: Array<{ plugin: string; command: CommandDefinition }> = [];
  for (const plugin of loadedPlugins.values()) {
    if (plugin.enabled !== false && plugin.commands) {
      for (const cmd of plugin.commands) result.push({ plugin: plugin.name, command: cmd });
    }
  }
  return result;
}

async function generateHelpText(helpCache: string | null): Promise<string> {
  if (helpCache) return helpCache;
  const commands = getAvailableCommands();
  const prefix = pluginConfig.commandPrefix;
  const lines: string[] = ['📖 可用命令列表：', ''];
  for (const { plugin, command } of commands) {
    if (command.hidden) continue;
    const permLabel =
      command.permission === 'admin'
        ? ' [管理员]'
        : command.permission === 'owner'
          ? ' [所有者]'
          : '';
    const aliases = command.aliases?.length ? ` (${command.aliases.join(', ')})` : '';
    lines.push(`${prefix}${command.name}${aliases}${permLabel}`);
    lines.push(`  ${command.description}`);
    if (command.usage) lines.push(`  用法: ${command.usage}`);
  }
  lines.push('', `共 ${commands.filter((c) => !c.command.hidden).length} 个命令`);
  const text = lines.join('\n');
  setHelpCommandCache(text);
  return text;
}

async function sendPlatformText(
  targetId: string,
  targetType: 'user' | 'group',
  text: string,
  msgId?: string,
  accountId?: string,
): Promise<void> {
  const { sendTextMessage } = await import('../modules/platform/unified-sender.js');
  const { accounts } = await import('./store.js');
  const effectiveAccountId = accountId || platformStatus.connectedAccountId;
  if (!effectiveAccountId) return;
  const account = accounts.find((a) => a.id === effectiveAccountId);
  if (!account) return;
  await sendTextMessage(account, targetId, text, msgId, targetType);
}

async function handleCommand(
  commands: CommandDefinition[],
  text: string,
  event: MessageEvent,
  ctx: ReturnType<typeof createPluginContext>,
): Promise<boolean> {
  const prefix = pluginConfig.commandPrefix;

  if (text === `${prefix}help` || text === `${prefix}帮助` || text === 'help' || text === '帮助') {
    const helpText = await generateHelpText(null);
    const targetId = event.isGroup ? event.groupId : event.senderId;
    const targetType = event.isGroup ? 'group' : 'user';
    await ctx.sendMessage(targetId || '', targetType, helpText);
    return true;
  }

  for (const cmd of commands) {
    if (cmd.pattern) {
      const regex = typeof cmd.pattern === 'string' ? new RegExp(cmd.pattern) : cmd.pattern;
      if (regex.test(text)) {
        const perm = checkPermission(
          cmd.permission || 'public',
          event.senderId,
          pluginConfig,
          event,
        );
        if (!perm.allowed) {
          await ctx.sendMessage(
            event.isGroup ? event.groupId || '' : event.senderId,
            event.isGroup ? 'group' : 'user',
            `⚠️ ${perm.reason || '您没有权限执行此命令'}`,
          );
          return true;
        }
        const cooldownCheck = checkCooldown(cmd.name, event.senderId, cmd.cooldown);
        if (!cooldownCheck.allowed) {
          await ctx.sendMessage(
            event.isGroup ? event.groupId || '' : event.senderId,
            event.isGroup ? 'group' : 'user',
            `⏳ 命令冷却中，请等待 ${cooldownCheck.remaining} 秒`,
          );
          return true;
        }
        const args = text.split(/\s+/).filter(Boolean);
        try {
          const result = await cmd.handler(args, event, ctx);
          // 云崽语义：fnc 返回 false 表示"我没处理"，应继续传给后面的插件。
          // 旧实现无条件 return true，后续插件永远收不到消息。
          if (result === false && cmd.passthroughOnFalse) continue;
          if (typeof result === 'string' && result) {
            await ctx.sendMessage(
              event.isGroup ? event.groupId || '' : event.senderId,
              event.isGroup ? 'group' : 'user',
              result,
            );
          }
          recordCommandUse(cmd.name, event.senderId);
          return true;
        } catch (error) {
          await ctx.sendMessage(
            event.isGroup ? event.groupId || '' : event.senderId,
            event.isGroup ? 'group' : 'user',
            `❌ 命令执行失败: ${error}`,
          );
          return true;
        }
      }
    }

    // 云崽命令的 name 是方法名，不是命令名，只走 pattern 匹配
    if (cmd.patternOnly) continue;

    for (const name of [cmd.name, ...(cmd.aliases || [])]) {
      const cmdWithPrefix = `${prefix}${name}`;
      let matched = false;
      let argsStartIndex = 0;
      if (text === cmdWithPrefix || text.startsWith(`${cmdWithPrefix} `)) {
        matched = true;
        argsStartIndex = cmdWithPrefix.length;
      } else if (text === name || text.startsWith(`${name} `)) {
        matched = true;
        argsStartIndex = name.length;
      }
      if (!matched) continue;

      const perm = checkPermission(cmd.permission || 'public', event.senderId, pluginConfig, event);
      if (!perm.allowed) {
        await ctx.sendMessage(
          event.isGroup ? event.groupId || '' : event.senderId,
          event.isGroup ? 'group' : 'user',
          `⚠️ ${perm.reason || '您没有权限执行此命令'}`,
        );
        return true;
      }
      const cooldownCheck = checkCooldown(cmd.name, event.senderId, cmd.cooldown);
      if (!cooldownCheck.allowed) {
        await ctx.sendMessage(
          event.isGroup ? event.groupId || '' : event.senderId,
          event.isGroup ? 'group' : 'user',
          `⏳ 命令冷却中，请等待 ${cooldownCheck.remaining} 秒`,
        );
        return true;
      }
      const args = text.slice(argsStartIndex).trim().split(/\s+/).filter(Boolean);
      try {
        const result = await cmd.handler(args, event, ctx);
        if (typeof result === 'string' && result) {
          await ctx.sendMessage(
            event.isGroup ? event.groupId || '' : event.senderId,
            event.isGroup ? 'group' : 'user',
            result,
          );
        }
        recordCommandUse(cmd.name, event.senderId);
        return true;
      } catch (error) {
        await ctx.sendMessage(
          event.isGroup ? event.groupId || '' : event.senderId,
          event.isGroup ? 'group' : 'user',
          `❌ 命令执行失败: ${error}`,
        );
        return true;
      }
    }
  }
  return false;
}

export type DispatchOptions = {
  /** 会话对端 ID（群号 / openid） */
  peerId?: string;
  peerType?: 'user' | 'group' | 'channel';
  /** 入站消息 ID，被动回复要用 */
  inboundMsgId?: string;
  /** 群聊中的实际发送者。缺省时回退到 peerId（旧行为） */
  senderId?: string;
  senderName?: string;
  guildId?: string;
};

/**
 * 分发一条入站消息给插件系统。
 *
 * 旧签名是 `(message, peerId, peerType, inboundMsgId)` 的位置参数形式，
 * 且把 `senderId` 直接设成 `peerId` —— 群聊里这等于把群号当发送者，
 * 插件永远拿不到真实发言人。
 */
export async function dispatchMessage(
  message: import('../types.js').Message,
  options: DispatchOptions = {},
): Promise<boolean> {
  const { peerId, peerType, inboundMsgId, guildId } = options;
  const isGroup =
    peerType === 'group' || peerType === 'channel' || message.conversationId.includes('_group_');

  const senderId =
    options.senderId ||
    message.senderId ||
    (isGroup ? '' : peerId || '') ||
    (message.direction === 'in' ? message.conversationId.split('_').pop() || '' : '');

  const event: MessageEvent = {
    message,
    isGroup,
    senderId,
    groupId: isGroup ? peerId || message.conversationId.split('_')[1] : undefined,
    senderName: options.senderName || message.senderName || senderId,
    peerType: peerType || (isGroup ? 'group' : 'user'),
    guildId,
    segments: message.segments,
    inboundMsgId,
  };

  if (isGroup && !pluginConfig.allowGroup) return false;
  if (!isGroup && !pluginConfig.allowPrivate) return false;

  const currentAccountId = message.accountId || platformStatus.connectedAccountId;

  const sortedPlugins = Array.from(loadedPlugins.values())
    .filter((p) => p.enabled !== false)
    .filter((p) => !isPluginDisabled(p.id, currentAccountId, event.groupId))
    .sort((a, b) => (a.priority || 100) - (b.priority || 100));

  const replyInfo = {
    accountId: currentAccountId || undefined,
    targetId: peerId || senderId,
    targetType: (isGroup ? 'group' : 'user') as 'user' | 'group',
    msgId: inboundMsgId,
  };

  sharedYunzaiBot.emit('message', event);
  sharedYunzaiBot.emit(isGroup ? 'message.group' : 'message.private', event);
  if (isGroup) sharedYunzaiBot.emit('message.group.normal', event);

  const yunzaiRuntimeEvent = (await import('./yunzai/event.js')).createYunzaiEvent(
    {
      id: inboundMsgId || message.id,
      content: message.text,
      group_id: isGroup ? peerId || event.groupId || '' : undefined,
      channel_id: peerType === 'channel' ? peerId : undefined,
      guild_id: guildId,
      group_name: isGroup ? `群聊${peerId || event.groupId || ''}` : undefined,
      author: { id: senderId, username: event.senderName || senderId, avatar: '' },
      member: isGroup ? { nick: event.senderName || senderId, roles: [] } : undefined,
      mentions: [],
      segments: message.segments,
    },
    currentAccountId || 'default',
    async (targetId, targetType, text, msgId) => {
      await sendPlatformText(targetId, targetType, text, msgId, currentAccountId || undefined);
    },
  );
  sharedYunzaiBot.emit(isGroup ? 'message.group.raw' : 'message.private.raw', yunzaiRuntimeEvent);

  for (const plugin of sortedPlugins) {
    try {
      const ctx = createPluginContext(plugin.id, replyInfo);

      if (plugin.commands) {
        const handled = await handleCommand(plugin.commands, message.text.trim(), event, ctx);
        if (handled) return true;
      }

      if (plugin.eventHandlers?.length) {
        for (const handler of plugin.eventHandlers) {
          const ne = handler.event.toLowerCase();
          const shouldRun =
            ne === 'message' ||
            ne === (isGroup ? 'message.group' : 'message.private') ||
            (isGroup && ne === 'message.group.normal');
          if (!shouldRun) continue;
          const result = await handler.handler(event, ctx);
          if (result === true) return true;
        }
      }

      if (plugin.onMessage) {
        const result = await plugin.onMessage(event, ctx);
        if (result === true) return true;
      }
    } catch (error) {
      addSystemLog('ERROR', 'plugin', `插件处理消息失败: ${plugin.id} - ${error}`);
    }
  }

  return false;
}

export { getAvailableCommands };

export function cleanupCooldowns(): void {
  const now = Date.now();
  for (const [key, timestamp] of commandCooldowns.entries()) {
    if (now - timestamp > 3600000) commandCooldowns.delete(key);
  }
}

setInterval(cleanupCooldowns, 600000);
// ==================== 通知 / 请求事件通道 ====================

/**
 * 分发通知类事件（进群、退群、撤回、戳一戳、消息审核…）。
 *
 * 引入之前，这类事件在 QQ 侧被当成聊天消息写进会话列表，在 OneBot 侧
 * 则被 `server.ts` 直接丢弃（只处理 `post_type === 'message'`）。
 */
export async function dispatchNotice(notice: NoticeEvent): Promise<boolean> {
  const sortedPlugins = Array.from(loadedPlugins.values())
    .filter((p) => p.enabled !== false)
    .filter((p) => !isPluginDisabled(p.id, notice.accountId || null, notice.groupId))
    .sort((a, b) => (a.priority || 100) - (b.priority || 100));

  sharedYunzaiBot.emit('notice', notice);
  sharedYunzaiBot.emit(`notice.${notice.noticeType}`, notice);

  for (const plugin of sortedPlugins) {
    if (!plugin.onNotice) continue;
    try {
      const ctx = createPluginContext(plugin.id, {
        accountId: notice.accountId || undefined,
        targetId: notice.groupId || notice.userId || '',
        targetType: notice.groupId ? 'group' : 'user',
      });
      const handled = await plugin.onNotice(notice, ctx);
      if (handled === true) return true;
    } catch (error) {
      addSystemLog('ERROR', 'plugin', `插件处理通知事件失败: ${plugin.id} - ${error}`);
    }
  }
  return false;
}

/** 分发请求类事件（加好友 / 加群） */
export async function dispatchRequest(request: RequestEvent): Promise<boolean> {
  const sortedPlugins = Array.from(loadedPlugins.values())
    .filter((p) => p.enabled !== false)
    .filter((p) => !isPluginDisabled(p.id, request.accountId || null, request.groupId))
    .sort((a, b) => (a.priority || 100) - (b.priority || 100));

  sharedYunzaiBot.emit('request', request);
  sharedYunzaiBot.emit(`request.${request.requestType}`, request);

  for (const plugin of sortedPlugins) {
    if (!plugin.onRequest) continue;
    try {
      const ctx = createPluginContext(plugin.id, {
        accountId: request.accountId || undefined,
        targetId: request.groupId || request.userId || '',
        targetType: request.groupId ? 'group' : 'user',
      });
      const handled = await plugin.onRequest(request, ctx);
      if (handled === true) return true;
    } catch (error) {
      addSystemLog('ERROR', 'plugin', `插件处理请求事件失败: ${plugin.id} - ${error}`);
    }
  }
  return false;
}
