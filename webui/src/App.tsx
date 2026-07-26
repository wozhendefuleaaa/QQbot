import React, { FormEvent, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuth } from './contexts/AuthContext';
import { useAccounts } from './hooks/useAccounts';
import { usePlatform } from './hooks/usePlatform';
import { usePlugins } from './hooks/usePlugins';
import { useOpenApi } from './hooks/useOpenApi';
import { useConfig } from './hooks/useConfig';
import { useStatistics } from './hooks/useStatistics';
import { useLogs } from './hooks/useLogs';
import { useSseEvents } from './hooks/useSseEvents';
import { api } from './services/api';
import { LoginPage } from './modules/auth/LoginPage';
import { ChangePasswordDialog } from './modules/auth/ChangePasswordDialog';
import { AppShell } from './components/layout/AppShell';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  HomePageSkeleton,
  AccountsPanelSkeleton,
  ChatPanelSkeleton,
  PlatformPanelSkeleton,
  ConfigPanelSkeleton,
  LogsPanelSkeleton,
  StatisticsPanelSkeleton,
  PluginsPanelSkeleton,
  GenericSkeleton,
} from './components/ui/skeleton';
import type {
  AppConfig,
  MenuKey,
  OneBotCreateTokenResponse,
  PluginConfig,
  SystemLog,
} from './types';

const HomePage = React.lazy(() =>
  import('./modules/home/HomePage').then((m) => ({ default: m.HomePage })),
);
const AccountsPanel = React.lazy(() =>
  import('./modules/accounts/AccountsPanel').then((m) => ({ default: m.AccountsPanel })),
);
const ChatPanel = React.lazy(() =>
  import('./modules/chat/ChatPanel').then((m) => ({ default: m.ChatPanel })),
);
const PlatformPanel = React.lazy(() =>
  import('./modules/platform/PlatformPanel').then((m) => ({ default: m.PlatformPanel })),
);
const ConfigPanel = React.lazy(() =>
  import('./modules/config/ConfigPanel').then((m) => ({ default: m.ConfigPanel })),
);
const LogsPanel = React.lazy(() =>
  import('./modules/logs/LogsPanel').then((m) => ({ default: m.LogsPanel })),
);
const StatisticsPanel = React.lazy(() =>
  import('./modules/statistics/StatisticsPanel').then((m) => ({ default: m.StatisticsPanel })),
);
const OpenApiPanel = React.lazy(() =>
  import('./modules/openapi/OpenApiPanel').then((m) => ({ default: m.OpenApiPanel })),
);
const PluginsPanel = React.lazy(() =>
  import('./modules/plugins/PluginsPanel').then((m) => ({ default: m.PluginsPanel })),
);
const YunzaiPanel = React.lazy(() =>
  import('./modules/yunzai/YunzaiPanel').then((m) => ({ default: m.YunzaiPanel })),
);

type LogType = 'all' | 'framework' | 'plugin' | 'openapi' | 'config';

/**
 * 页面骨架屏映射。定义在组件外部，避免每次渲染重建，
 * 也避免它成为一个必须在 early return 之后调用的 Hook。
 */
const SKELETON_MAP: Record<MenuKey, React.ReactNode> = {
  home: <HomePageSkeleton />,
  accounts: <AccountsPanelSkeleton />,
  chat: <ChatPanelSkeleton />,
  platform: <PlatformPanelSkeleton />,
  config: <ConfigPanelSkeleton />,
  logs: <LogsPanelSkeleton />,
  statistics: <StatisticsPanelSkeleton />,
  openapi: <GenericSkeleton />,
  plugins: <PluginsPanelSkeleton />,
  yunzai: <GenericSkeleton />,
};

const DEFAULT_CONFIG: AppConfig = {
  webName: 'Wawa-QQbot',
  notice: '欢迎使用 Wawa-QQbot 智能机器人管理平台',
  allowOpenApi: false,
  defaultIntent: 0,
  pluginPermissions: {},
  updatedAt: '',
};

function LoadingSpinner() {
  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="flex items-center gap-3">
        <svg className="animate-spin h-6 w-6" viewBox="0 0 24 24" role="img" aria-label="加载中">
          <circle
            className="opacity-25"
            cx="12"
            cy="12"
            r="10"
            stroke="currentColor"
            strokeWidth="4"
            fill="none"
          />
          <path
            className="opacity-75"
            fill="currentColor"
            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
          />
        </svg>
        <span>加载中...</span>
      </div>
    </div>
  );
}

function App() {
  const {
    isAuthenticated,
    isLoading,
    user,
    logout,
    requirePasswordChange,
    clearRequirePasswordChange,
  } = useAuth();
  const queryClient = useQueryClient();

  const [activeMenu, setActiveMenu] = useState<MenuKey>('home');
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [showMoreMenu, setShowMoreMenu] = useState(false);

  // 表单状态（此前被硬编码为空字面量，导致所有创建表单失效）
  const [newAccount, setNewAccount] = useState({ name: '', appId: '', appSecret: '' });
  const [newOneBotAccount, setNewOneBotAccount] = useState({ name: '', selfId: '' });
  const [oneBotTokenName, setOneBotTokenName] = useState('');
  const [createdOneBotToken, setCreatedOneBotToken] = useState<OneBotCreateTokenResponse | null>(
    null,
  );
  const [openApiTokenName, setOpenApiTokenName] = useState('');
  const [configDraft, setConfigDraft] = useState<AppConfig | null>(null);
  const [logType, setLogType] = useState<LogType>('all');

  const {
    accounts,
    createAccountMutation,
    createOneBotAccountMutation,
    createOneBotTokenMutation,
    toggleAccountMutation,
  } = useAccounts();
  const {
    platformStatus,
    platformLogs,
    oneBotStatus,
    oneBotConnections,
    connectPlatformMutation,
    disconnectPlatformMutation,
    refreshPlatform,
  } = usePlatform();
  const { config, saveConfigMutation } = useConfig();
  const {
    plugins,
    pluginConfig,
    togglePluginMutation,
    reloadPluginMutation,
    deletePluginMutation,
    uploadPluginMutation,
    savePluginSourceMutation,
  } = usePlugins();
  const {
    openApiTokens,
    createOpenApiTokenMutation,
    toggleOpenApiTokenMutation,
    deleteOpenApiTokenMutation,
  } = useOpenApi();
  const statistics = useStatistics();
  const { logs } = useLogs();
  useSseEvents();

  const mutations = useMemo(
    () => [
      createAccountMutation,
      createOneBotAccountMutation,
      createOneBotTokenMutation,
      toggleAccountMutation,
      connectPlatformMutation,
      disconnectPlatformMutation,
      saveConfigMutation,
      togglePluginMutation,
      reloadPluginMutation,
      deletePluginMutation,
      uploadPluginMutation,
      savePluginSourceMutation,
      createOpenApiTokenMutation,
      toggleOpenApiTokenMutation,
      deleteOpenApiTokenMutation,
    ],
    [
      createAccountMutation,
      createOneBotAccountMutation,
      createOneBotTokenMutation,
      toggleAccountMutation,
      connectPlatformMutation,
      disconnectPlatformMutation,
      saveConfigMutation,
      togglePluginMutation,
      reloadPluginMutation,
      deletePluginMutation,
      uploadPluginMutation,
      savePluginSourceMutation,
      createOpenApiTokenMutation,
      toggleOpenApiTokenMutation,
      deleteOpenApiTokenMutation,
    ],
  );

  const isMutating = mutations.some((m) => m.isPending);

  useEffect(() => {
    if (accounts.length > 0 && !selectedAccountId) setSelectedAccountId(accounts[0].id);
  }, [accounts, selectedAccountId]);

  // 服务端配置到达后填充草稿；用户已开始编辑则不覆盖
  useEffect(() => {
    if (config && !configDraft) setConfigDraft(config);
  }, [config, configDraft]);

  const handleCreateAccount = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      if (!newAccount.name.trim() || !newAccount.appId.trim() || !newAccount.appSecret.trim()) {
        toast.error('请填写完整的账号信息');
        return;
      }
      createAccountMutation.mutate(newAccount, {
        onSuccess: () => {
          setNewAccount({ name: '', appId: '', appSecret: '' });
          toast.success('账号创建成功');
        },
        onError: (err: unknown) => toast.error(`创建失败：${(err as Error).message}`),
      });
    },
    [newAccount, createAccountMutation],
  );

  const handleCreateOneBotAccount = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      if (!newOneBotAccount.name.trim() || !newOneBotAccount.selfId.trim()) {
        toast.error('请填写完整的 OneBot 账号信息');
        return;
      }
      createOneBotAccountMutation.mutate(newOneBotAccount, {
        onSuccess: () => {
          setNewOneBotAccount({ name: '', selfId: '' });
          toast.success('OneBot 账号创建成功');
        },
        onError: (err: unknown) => toast.error(`创建失败：${(err as Error).message}`),
      });
    },
    [newOneBotAccount, createOneBotAccountMutation],
  );

  const handleCreateOneBotToken = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      if (!selectedAccountId) {
        toast.error('请先选择一个账号');
        return;
      }
      if (!oneBotTokenName.trim()) {
        toast.error('请填写 Token 名称');
        return;
      }
      createOneBotTokenMutation.mutate(
        { accountId: selectedAccountId, name: oneBotTokenName },
        {
          onSuccess: (data) => {
            setCreatedOneBotToken(data);
            setOneBotTokenName('');
            toast.success('Token 创建成功，请立即保存明文');
          },
          onError: (err: unknown) => toast.error(`创建失败：${(err as Error).message}`),
        },
      );
    },
    [selectedAccountId, oneBotTokenName, createOneBotTokenMutation],
  );

  // OpenApiPanel 自己已经处理了 submit 事件，回调是无参的
  const handleCreateOpenApiToken = useCallback(
    (e?: FormEvent) => {
      e?.preventDefault();
      if (!openApiTokenName.trim()) {
        toast.error('请填写 Token 名称');
        return;
      }
      createOpenApiTokenMutation.mutate(openApiTokenName, {
        onSuccess: () => {
          setOpenApiTokenName('');
          toast.success('OpenAPI Token 创建成功');
        },
        onError: (err: unknown) => toast.error(`创建失败：${(err as Error).message}`),
      });
    },
    [openApiTokenName, createOpenApiTokenMutation],
  );

  const handleSaveConfig = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      if (!configDraft) return;
      saveConfigMutation.mutate(configDraft, {
        onSuccess: () => toast.success('配置已保存'),
        onError: (err: unknown) => toast.error(`保存失败：${(err as Error).message}`),
      });
    },
    [configDraft, saveConfigMutation],
  );

  const handleUpdatePluginConfig = useCallback(
    async (next: Partial<PluginConfig>) => {
      await api('/api/plugins/config', { method: 'PUT', body: JSON.stringify(next) });
      queryClient.invalidateQueries({ queryKey: ['pluginConfig'] });
      toast.success('插件配置已更新');
    },
    [queryClient],
  );

  const handleLoadPluginSource = useCallback(async (id: string) => {
    return api<{ source: string; filename: string }>(
      `/api/plugins/${encodeURIComponent(id)}/source`,
    );
  }, []);

  const filteredLogs = useMemo<SystemLog[]>(
    () => (logType === 'all' ? logs : logs.filter((log) => log.category === logType)),
    [logs, logType],
  );

  const renderPage = useMemo(() => {
    switch (activeMenu) {
      case 'home':
        return (
          <HomePage
            accounts={accounts}
            platformStatus={platformStatus}
            snapshot={statistics}
            plugins={plugins}
            config={config || DEFAULT_CONFIG}
            onNavigate={setActiveMenu}
          />
        );
      case 'accounts':
        return (
          <AccountsPanel
            accounts={accounts}
            selectedAccountId={selectedAccountId}
            newAccount={newAccount}
            newOneBotAccount={newOneBotAccount}
            onNewAccountChange={setNewAccount}
            onNewOneBotAccountChange={setNewOneBotAccount}
            onCreateAccount={handleCreateAccount}
            onCreateOneBotAccount={handleCreateOneBotAccount}
            onSelectAccount={setSelectedAccountId}
            onToggleAccount={(a) =>
              toggleAccountMutation.mutate({
                accountId: a.id,
                action: a.status === 'ONLINE' ? 'stop' : 'start',
              })
            }
          />
        );
      case 'chat':
        return <ChatPanel accounts={accounts} platformStatus={platformStatus} />;
      case 'platform':
        return (
          <PlatformPanel
            platformStatus={platformStatus}
            platformLogs={platformLogs}
            accounts={accounts}
            selectedAccountId={selectedAccountId}
            oneBotStatus={oneBotStatus || null}
            oneBotConnections={oneBotConnections}
            tokenName={oneBotTokenName}
            createdToken={createdOneBotToken}
            onTokenNameChange={setOneBotTokenName}
            onCreateToken={handleCreateOneBotToken}
            onConnect={() => selectedAccountId && connectPlatformMutation.mutate(selectedAccountId)}
            onDisconnect={() => disconnectPlatformMutation.mutate()}
            onRefresh={refreshPlatform}
          />
        );
      case 'config':
        return configDraft ? (
          <ConfigPanel config={configDraft} onChange={setConfigDraft} onSave={handleSaveConfig} />
        ) : null;
      case 'logs':
        return (
          <LogsPanel
            logs={filteredLogs}
            logType={logType}
            onChangeType={setLogType}
            onRefresh={() => queryClient.invalidateQueries({ queryKey: ['logs'] })}
          />
        );
      case 'statistics':
        return (
          <StatisticsPanel
            snapshot={statistics}
            onRefresh={() => queryClient.invalidateQueries({ queryKey: ['statistics'] })}
          />
        );
      case 'openapi':
        return (
          <OpenApiPanel
            enabled={config?.allowOpenApi ?? true}
            tokens={openApiTokens}
            newTokenName={openApiTokenName}
            onTokenNameChange={setOpenApiTokenName}
            onCreateToken={handleCreateOpenApiToken}
            onToggleToken={(id: string) => toggleOpenApiTokenMutation.mutate(id)}
            onDeleteToken={(id: string) => deleteOpenApiTokenMutation.mutate(id)}
            onRefresh={() => queryClient.invalidateQueries({ queryKey: ['openApi'] })}
          />
        );
      case 'plugins':
        return (
          <PluginsPanel
            plugins={plugins}
            pluginConfig={pluginConfig}
            onTogglePlugin={(id: string) => togglePluginMutation.mutate(id)}
            onReloadPlugin={async (id: string) => {
              await reloadPluginMutation.mutateAsync(id);
            }}
            onDeletePlugin={async (id: string) => {
              await deletePluginMutation.mutateAsync(id);
            }}
            onUpdateConfig={handleUpdatePluginConfig}
            onUploadPlugin={async (filename: string, content: string) => {
              await uploadPluginMutation.mutateAsync({ filename, content });
            }}
            onLoadPluginSource={handleLoadPluginSource}
            onSavePluginSource={async (pluginId: string, content: string) => {
              await savePluginSourceMutation.mutateAsync({ pluginId, content });
            }}
          />
        );
      case 'yunzai':
        return <YunzaiPanel />;
      default:
        return null;
    }
  }, [
    activeMenu,
    accounts,
    platformStatus,
    statistics,
    plugins,
    config,
    configDraft,
    selectedAccountId,
    platformLogs,
    oneBotStatus,
    oneBotConnections,
    filteredLogs,
    logType,
    openApiTokens,
    pluginConfig,
    newAccount,
    newOneBotAccount,
    oneBotTokenName,
    createdOneBotToken,
    openApiTokenName,
    handleCreateAccount,
    handleCreateOneBotAccount,
    handleCreateOneBotToken,
    handleCreateOpenApiToken,
    handleSaveConfig,
    handleUpdatePluginConfig,
    handleLoadPluginSource,
    toggleAccountMutation,
    connectPlatformMutation,
    disconnectPlatformMutation,
    togglePluginMutation,
    reloadPluginMutation,
    deletePluginMutation,
    uploadPluginMutation,
    savePluginSourceMutation,
    toggleOpenApiTokenMutation,
    deleteOpenApiTokenMutation,
    refreshPlatform,
    queryClient,
  ]);

  // ---- 所有 Hook 调用必须在下面这些 early return 之前完成 ----

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-900 to-slate-800">
        <LoadingSpinner />
      </div>
    );
  }

  if (!isAuthenticated) return <LoginPage />;

  if (requirePasswordChange) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-900 to-slate-800">
        <ChangePasswordDialog onSuccess={clearRequirePasswordChange} />
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <AppShell
        activeMenu={activeMenu}
        onMenuChange={setActiveMenu}
        platformStatus={platformStatus}
        isMutating={isMutating}
        user={user}
        onLogout={logout}
        showMoreMenu={showMoreMenu}
        onToggleMoreMenu={() => setShowMoreMenu(!showMoreMenu)}
      >
        <Suspense fallback={SKELETON_MAP[activeMenu] || <LoadingSpinner />}>{renderPage}</Suspense>
      </AppShell>
    </ErrorBoundary>
  );
}

export default App;
