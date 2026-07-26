/**
 * 配置中心专用的数据 hooks。
 *
 * 这个文件曾经有 38 个 hook，其中 25 个是 `hooks/use*.ts` 各域 hook 的重复实现，
 * 而且 query key 大小写还不一致（`oneBotStatus` vs `onebotStatus`），
 * 导致两套缓存互相失效不到。现在只保留 ConfigPanel 真正在用的那部分，
 * 账号/平台/插件/日志等请统一用 `hooks/useAccounts.ts` 一族。
 */
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';
import {
  AppConfig,
  BotAccount,
  ChatMessage,
  Conversation,
  OneBotConnectionInfo,
  OneBotCreateTokenResponse,
  OneBotStatusOverview,
  OneBotTokenView,
  OpenApiTokenView,
  PlatformLog,
  PlatformStatus,
  PluginInfo,
  StatisticsSnapshot,
  SystemLog,
  QuickReply,
  PluginPermissionMatrix,
  YunzaiPermissionConfig,
} from '../types';

// Query Keys
export const queryKeys = {
  accounts: ['accounts'] as const,
  conversations: (accountId: string) => ['conversations', accountId] as const,
  messages: (conversationId: string) => ['messages', conversationId] as const,
  platformStatus: ['platformStatus'] as const,
  platformLogs: ['platformLogs'] as const,
  onebotStatus: ['onebotStatus'] as const,
  onebotConnections: ['onebotConnections'] as const,
  config: ['config'] as const,
  logs: (type: string) => ['logs', type] as const,
  statistics: ['statistics'] as const,
  plugins: ['plugins'] as const,
  openApiTokens: ['openApiTokens'] as const,
  quickReplies: ['quickReplies'] as const,
  contacts: ['contacts'] as const,
};

// 联系人类型定义
export interface AccountContacts {
  accountId: string;
  accountName: string;
  groups: Array<{ id: string; name: string }>;
}

export interface AccountPrivateChats {
  accountId: string;
  accountName: string;
  peers: Array<{ id: string; name: string }>;
}

export interface ContactsResponse {
  groups: AccountContacts[];
  privateChats: AccountPrivateChats[];
}

// 获取所有账号的群组和私聊列表
export function useContacts() {
  return useQuery({
    queryKey: queryKeys.contacts,
    queryFn: () => api<ContactsResponse>('/api/platform/contacts'),
  });
}

// 账号相关 hooks
export function useAccounts() {
  return useQuery({
    queryKey: queryKeys.accounts,
    queryFn: () => api<{ items: BotAccount[] }>('/api/accounts'),
    select: (data) => data.items,
  });
}

export function usePlugins() {
  return useQuery({
    queryKey: queryKeys.plugins,
    queryFn: () => api<{ items: PluginInfo[] }>('/api/plugins'),
    select: (data) => data.items,
  });
}

// 插件权限矩阵 Query Keys
export const pluginPermissionKeys = {
  matrix: (accountId: string) => ['pluginPermissions', accountId] as const,
};

export function usePluginPermissionMatrix(accountId: string | null) {
  return useQuery({
    queryKey: pluginPermissionKeys.matrix(accountId || ''),
    queryFn: () => {
      if (!accountId) return null;
      return api<PluginPermissionMatrix>(`/api/config/plugin-permissions/${accountId}`);
    },
    enabled: !!accountId,
  });
}

export function useAddGroupToMatrix() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ accountId, groupId }: { accountId: string; groupId: string }) =>
      api<{ ok: boolean; data: PluginPermissionMatrix }>(
        `/api/config/plugin-permissions/${accountId}/groups`,
        {
          method: 'POST',
          body: JSON.stringify({ groupId }),
        },
      ),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: pluginPermissionKeys.matrix(variables.accountId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.config });
    },
  });
}

export function useRemoveGroupFromMatrix() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ accountId, groupId }: { accountId: string; groupId: string }) =>
      api<{ ok: boolean; data: PluginPermissionMatrix }>(
        `/api/config/plugin-permissions/${accountId}/groups/${encodeURIComponent(groupId)}`,
        {
          method: 'DELETE',
        },
      ),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: pluginPermissionKeys.matrix(variables.accountId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.config });
    },
  });
}

export function useTogglePluginPermission() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      accountId,
      groupId,
      pluginId,
      disabled,
    }: {
      accountId: string;
      groupId: string;
      pluginId: string;
      disabled: boolean;
    }) =>
      api<{ ok: boolean; data: PluginPermissionMatrix }>(
        `/api/config/plugin-permissions/${accountId}/toggle`,
        {
          method: 'PATCH',
          body: JSON.stringify({ groupId, pluginId, disabled }),
        },
      ),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: pluginPermissionKeys.matrix(variables.accountId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.config });
    },
  });
}

export function useBatchTogglePluginPermission() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      accountId,
      groupId,
      pluginIds,
      disabled,
    }: {
      accountId: string;
      groupId: string;
      pluginIds: string[];
      disabled: boolean;
    }) => {
      await Promise.all(
        pluginIds.map((pluginId) =>
          api<{ ok: boolean; data: PluginPermissionMatrix }>(
            `/api/config/plugin-permissions/${accountId}/toggle`,
            {
              method: 'PATCH',
              body: JSON.stringify({ groupId, pluginId, disabled }),
            },
          ),
        ),
      );
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: pluginPermissionKeys.matrix(variables.accountId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.config });
    },
  });
}

export function useYunzaiPermission() {
  return useQuery({
    queryKey: ['yunzaiPermission'],
    queryFn: () => api<YunzaiPermissionConfig>('/api/config/yunzai-permission'),
  });
}

export function useAddYunzaiMaster() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (userId: string) =>
      api<{ ok: boolean; data: YunzaiPermissionConfig }>('/api/config/yunzai-permission/master', {
        method: 'POST',
        body: JSON.stringify({ userId }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['yunzaiPermission'] });
      queryClient.invalidateQueries({ queryKey: queryKeys.config });
    },
  });
}

export function useRemoveYunzaiMaster() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (userId: string) =>
      api<{ ok: boolean; data: YunzaiPermissionConfig }>(
        `/api/config/yunzai-permission/master/${encodeURIComponent(userId)}`,
        {
          method: 'DELETE',
        },
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['yunzaiPermission'] });
      queryClient.invalidateQueries({ queryKey: queryKeys.config });
    },
  });
}

export function useAddYunzaiAdmin() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (userId: string) =>
      api<{ ok: boolean; data: YunzaiPermissionConfig }>('/api/config/yunzai-permission/admin', {
        method: 'POST',
        body: JSON.stringify({ userId }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['yunzaiPermission'] });
      queryClient.invalidateQueries({ queryKey: queryKeys.config });
    },
  });
}

export function useRemoveYunzaiAdmin() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (userId: string) =>
      api<{ ok: boolean; data: YunzaiPermissionConfig }>(
        `/api/config/yunzai-permission/admin/${encodeURIComponent(userId)}`,
        {
          method: 'DELETE',
        },
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['yunzaiPermission'] });
      queryClient.invalidateQueries({ queryKey: queryKeys.config });
    },
  });
}
