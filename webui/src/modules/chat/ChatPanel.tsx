import { FormEvent, useCallback, useEffect, useState, useRef } from 'react';
import { toast } from 'sonner';
import { api, apiUpload } from '../../services/api';
import {
  BotAccount,
  ChatMessage,
  Conversation,
  PeerType,
  PlatformStatus,
  QuickReply,
} from '../../types';
import { useSSE } from '../../hooks/useSSE';
import { useSwipeBack } from '../../hooks/useSwipe';
import { AccountNav } from './AccountNav';
import { ConversationList } from './ConversationList';
import { MessagePanel } from './MessagePanel';
import { cn } from '../../lib/utils';

type Props = {
  accounts: BotAccount[];
  platformStatus: PlatformStatus;
};

// 移动端视图模式
type MobileViewMode = 'list' | 'chat';

export function ChatPanel({ accounts, platformStatus }: Props) {
  // 状态
  const [filterAccountId, setFilterAccountId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedConversation, setSelectedConversation] = useState<Conversation | undefined>();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [sendForm, setSendForm] = useState<{
    targetType: PeerType;
    targetId: string;
    text: string;
  }>({
    targetType: 'user',
    targetId: '',
    text: '',
  });
  const [loading, setLoading] = useState(false);
  const [quickReplies, setQuickReplies] = useState<QuickReply[]>([]);

  // 移动端视图状态
  const [mobileView, setMobileView] = useState<MobileViewMode>('list');

  // 滑动返回手势
  const {
    swipeProgress,
    isSwipingBack,
    handlers: swipeBackHandlers,
  } = useSwipeBack(() => {
    if (mobileView === 'chat') {
      handleBackToList();
    }
  }, 100);

  // 加载所有会话（多账号聚合）
  const loadAllConversations = useCallback(async () => {
    try {
      // 获取所有账号的会话
      const allConvs: Conversation[] = [];
      for (const account of accounts) {
        const result = await api<{ items: Conversation[] }>(
          `/api/conversations?accountId=${account.id}`,
        );
        allConvs.push(...result.items);
      }
      // 按更新时间排序
      allConvs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      setConversations(allConvs);
    } catch (error) {
      console.error('加载会话失败:', error);
    }
  }, [accounts]);

  // 根据筛选账号加载会话
  const loadConversations = useCallback(async () => {
    if (!filterAccountId) {
      await loadAllConversations();
      return;
    }

    try {
      const result = await api<{ items: Conversation[] }>(
        `/api/conversations?accountId=${filterAccountId}`,
      );
      setConversations(result.items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
    } catch (error) {
      console.error('加载会话失败:', error);
    }
  }, [filterAccountId, loadAllConversations]);

  // 加载消息
  const loadMessages = useCallback(async (conversationId: string) => {
    try {
      const result = await api<{ items: ChatMessage[]; hasMore: boolean }>(
        `/api/conversations/${conversationId}/messages?limit=50`,
      );
      setMessages(result.items);
      setHasMoreMessages(result.hasMore);
    } catch (error) {
      console.error('加载消息失败:', error);
    }
  }, []);

  // 加载更多消息（向上翻页）
  const loadMoreMessages = useCallback(async () => {
    if (!selectedConversation || loadingMore || !hasMoreMessages) return;

    setLoadingMore(true);
    try {
      // 获取最早消息的时间戳作为游标
      const oldestMessage = messages[0];
      if (!oldestMessage) {
        setLoadingMore(false);
        return;
      }

      const result = await api<{ items: ChatMessage[]; hasMore: boolean }>(
        `/api/conversations/${selectedConversation.id}/messages?before=${oldestMessage.createdAt}&limit=50`,
      );

      // 将旧消息插入到前面
      setMessages((prev) => [...result.items, ...prev]);
      setHasMoreMessages(result.hasMore);
    } catch (error) {
      console.error('加载更多消息失败:', error);
    } finally {
      setLoadingMore(false);
    }
  }, [selectedConversation, loadingMore, hasMoreMessages, messages]);

  // 加载快捷回复
  const loadQuickReplies = useCallback(async () => {
    try {
      const result = await api<{ items: QuickReply[] }>('/api/quick-replies');
      setQuickReplies(result.items);
    } catch (error) {
      console.error('加载快捷回复失败:', error);
    }
  }, []);

  // 初始化加载
  useEffect(() => {
    if (accounts.length > 0) {
      loadConversations();
    }
  }, [accounts, loadConversations]);

  // SSE 实时消息连接 - 使用改进的 useSSE hook
  const { connected: sseConnected, error: sseError } = useSSE({
    url: '/api/sse/events',
    maxRetries: 10,
    onMessage: (data) => {
      console.log('[SSE] 收到消息:', data);

      // 如果消息属于当前选中的会话，添加到消息列表
      if (data && typeof data === 'object' && 'conversationId' in data && 'message' in data) {
        const typedData = data as { conversationId: string; message: ChatMessage };
        const newMsg = typedData.message;
        const convId = typedData.conversationId;

        setMessages((prev) => {
          // 检查是否是当前会话的消息
          if (prev.length > 0 && prev[0].conversationId === convId) {
            // 避免重复添加
            if (prev.some((m) => m.id === newMsg.id)) return prev;
            return [...prev, newMsg];
          }
          // 如果消息列表为空，也添加
          if (prev.length === 0) {
            return [newMsg];
          }
          return prev;
        });
      }

      // 刷新会话列表以更新最后消息
      loadConversations();
    },
    onPlatformStatus: (data) => {
      console.log('[SSE] 平台状态变化:', data);
    },
    onConnectionChange: (connected) => {
      console.log('[SSE] 连接状态:', connected ? '已连接' : '已断开');
    },
  });

  // 选择会话时加载消息
  useEffect(() => {
    if (selectedConversation) {
      loadMessages(selectedConversation.id);
      // 更新发送表单的目标
      setSendForm((prev) => ({
        ...prev,
        targetType: selectedConversation.peerType,
        targetId: selectedConversation.peerId,
      }));
    }
  }, [selectedConversation, loadMessages]);

  /**
   * 实际的发送逻辑。抽出来是为了让"重试"能直接复用 ——
   * 旧实现的重试靠 `document.querySelector('.msg-input-area')` 找表单，
   * 而这个类名在仓库里根本不存在。
   */
  const doSendMessage = async (text: string) => {
    if (!sendForm.targetId || !text || loading) return;

    const activeAccountId =
      filterAccountId || selectedConversation?.accountId || platformStatus.connectedAccountId;
    if (!activeAccountId) {
      toast.error('请先选择一个账号或连接平台');
      return;
    }

    setLoading(true);

    // 乐观更新：先添加一个 pending 状态的消息
    const tempMsgId = `temp-${Date.now()}`;
    const tempMsg: ChatMessage = {
      id: tempMsgId,
      accountId: activeAccountId,
      conversationId: selectedConversation?.id || '',
      direction: 'out',
      text,
      segments: [{ type: 'text', text }],
      createdAt: new Date().toISOString(),
      status: 'pending',
    };

    // 乐观更新：先把消息显示出来
    setMessages((prev) => [...prev, tempMsg]);
    setSendForm((prev) => ({ ...prev, text: '' }));

    try {
      const result = await api<{
        accepted: boolean;
        messageId: string;
        conversationId: string;
        messageStatus?: 'sent' | 'failed';
      }>('/api/messages/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: activeAccountId,
          targetId: sendForm.targetId,
          text: tempMsg.text,
          targetType: sendForm.targetType,
        }),
      });

      // 更新消息状态：用服务器返回的真实消息替换临时消息
      if (result.messageStatus === 'sent') {
        setMessages((prev) =>
          prev.map((m) => (m.id === tempMsgId ? { ...m, status: 'sent' as const } : m)),
        );
      }

      // 刷新会话和消息（获取服务器端完整数据）
      await loadConversations();
      if (selectedConversation) {
        await loadMessages(selectedConversation.id);
      }
    } catch (error) {
      setMessages((prev) =>
        prev.map((m) => (m.id === tempMsgId ? { ...m, status: 'failed' as const } : m)),
      );
      toast.error(`发送失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setLoading(false);
    }
  };

  const sendMessage = async (e: FormEvent) => {
    e.preventDefault();
    await doSendMessage(sendForm.text);
  };

  // 回复消息
  const handleReplyTo = (messageId: string) => {
    const msg = messages.find((m) => m.id === messageId);
    if (msg) {
      setSendForm((prev) => ({
        ...prev,
        text: `> ${msg.text.slice(0, 100)}\n----------\n${prev.text}`,
      }));
    }
  };

  // 重试发送失败的消息
  const handleRetry = (messageId: string) => {
    const msg = messages.find((m) => m.id === messageId);
    if (!msg || msg.status !== 'failed') return;

    // 从消息列表中移除失败的消息
    setMessages((prev) => prev.filter((m) => m.id !== messageId));

    // 重新填充发送表单并触发发送
    setSendForm((prev) => ({
      ...prev,
      text: msg.text,
    }));

    // 旧实现靠 document.querySelector('.msg-input-area') 找表单，
    // 而这个类名在整个仓库里根本不存在，重试点了等于什么都没发生。
    // 改为直接复用发送逻辑。
    void doSendMessage(msg.text);
  };

  // 撤回消息
  const handleRecall = async (messageId: string) => {
    if (!window.confirm('确定要撤回这条消息吗？撤回后对方也将看不到。')) return;

    try {
      const res = await api<{ success: boolean; message?: string }>(`/api/messages/${messageId}`, {
        method: 'DELETE',
      });

      if (res.success) {
        // 从本地消息列表中移除
        setMessages((prev) => prev.filter((m) => m.id !== messageId));
      } else {
        toast.error(res.message || '撤回失败');
      }
    } catch (err) {
      console.error('撤回消息失败:', err);
      toast.error('撤回消息失败');
    }
  };

  // 上传图片
  const handleUploadImage = async (file: File) => {
    if (!selectedConversation) {
      toast.error('请先选择会话');
      return;
    }

    const account = accounts.find((a) => a.id === selectedConversation.accountId);
    if (!account) {
      toast.error('找不到对应账号');
      return;
    }

    if (
      !platformStatus.connected ||
      platformStatus.connectedAccountId !== selectedConversation.accountId
    ) {
      toast.error('平台未连接，无法发送图片');
      return;
    }

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('accountId', selectedConversation.accountId);
      formData.append('targetId', selectedConversation.peerId);
      formData.append('targetType', selectedConversation.peerType);

      // 走 apiUpload 而不是裸 fetch —— 后者没有 Authorization 头，必然 401
      const data = await apiUpload<{
        success: boolean;
        messageId: string;
        fileInfo?: string;
        error?: string;
      }>('/api/messages/upload-image', formData);

      if (data.success) {
        const newMsg: ChatMessage = {
          id: data.messageId,
          conversationId: selectedConversation.id,
          accountId: selectedConversation.accountId,
          direction: 'out',
          text: '[图片]',
          // 保留 image 段，前端才能真正渲染出图而不是显示 [图片] 字样
          segments: [{ type: 'image', fileInfo: data.fileInfo, file: URL.createObjectURL(file) }],
          createdAt: new Date().toISOString(),
          status: 'sent',
        };
        setMessages((prev) => [...prev, newMsg]);
        toast.success('图片已发送');
      } else {
        toast.error(data.error || '图片发送失败');
      }
    } catch (err) {
      toast.error(`上传图片失败：${err instanceof Error ? err.message : String(err)}`);
      toast.error('上传图片失败');
    }
  };

  // 选择账号筛选
  const handleSelectAccount = (accountId: string | null) => {
    setFilterAccountId(accountId);
    setSelectedConversation(undefined);
    setMessages([]);
  };

  // 选择会话 - 移动端切换到聊天视图
  const handleSelectConversation = (conv: Conversation) => {
    setSelectedConversation(conv);
    // 移动端：切换到聊天视图
    setMobileView('chat');
  };

  // 返回会话列表 - 移动端专用
  const handleBackToList = () => {
    setMobileView('list');
    // 可选：清空选中的会话
    // setSelectedConversation(undefined);
  };

  // 获取会话显示名称
  const getConversationTitle = () => {
    if (!selectedConversation) return '聊天';
    return selectedConversation.peerName || selectedConversation.peerId;
  };

  return (
    <section className="panel-chat-v2 flex flex-1 overflow-hidden h-full w-full relative">
      {/* 桌面端布局：三栏并排 */}
      <div className="hidden md:flex flex-1 overflow-hidden">
        {/* 左侧：账号导航 */}
        <AccountNav
          accounts={accounts}
          selectedAccountId={filterAccountId}
          onSelectAccount={handleSelectAccount}
          platformConnectedId={platformStatus.connectedAccountId}
        />

        {/* 中间：会话列表 */}
        <ConversationList
          conversations={conversations}
          accounts={accounts}
          selectedConversationId={selectedConversation?.id || ''}
          onSelectConversation={handleSelectConversation}
          filterAccountId={filterAccountId}
          onConversationUpdate={loadConversations}
        />

        {/* 右侧：消息面板 */}
        <MessagePanel
          conversation={selectedConversation}
          messages={messages}
          sendForm={sendForm}
          onSendFormChange={setSendForm}
          onSendMessage={sendMessage}
          onReplyTo={handleReplyTo}
          onRetry={handleRetry}
          onRecall={handleRecall}
          onUploadImage={handleUploadImage}
          quickReplies={quickReplies}
          onLoadQuickReplies={loadQuickReplies}
          accountId={filterAccountId || undefined}
          platformConnected={platformStatus.connected}
          connectedAccountId={platformStatus.connectedAccountId}
          hasMoreMessages={hasMoreMessages}
          loadingMore={loadingMore}
          onLoadMore={loadMoreMessages}
        />
      </div>

      {/* 移动端布局：双视图切换 */}
      <div className="md:hidden absolute inset-0 flex flex-col overflow-hidden">
        {/* 会话列表视图 */}
        <div
          className={cn(
            'absolute inset-0 flex flex-col bg-background transition-transform duration-300 ease-out',
            mobileView === 'chat' && ' -translate-x-full pointer-events-none',
          )}
        >
          {/* 移动端头部 */}
          <header className="flex items-center justify-between px-4 py-3 border-b bg-card shrink-0 safe-area-inset-top">
            <div className="flex items-center gap-2">
              <span className="text-xl">💬</span>
              <h1 className="text-base font-semibold">聊天</h1>
            </div>
            {/* 账号筛选指示器 */}
            {filterAccountId && (
              <div className="text-xs text-black">
                {accounts.find((a) => a.id === filterAccountId)?.name || '已筛选'}
              </div>
            )}
          </header>

          {/* 账号导航 - 移动端简化版 */}
          <div className="flex items-center gap-2 px-4 py-2 border-b bg-muted/30 overflow-x-auto">
            <button
              onClick={() => handleSelectAccount(null)}
              className={cn(
                'flex-shrink-0 px-3 py-1.5 text-xs rounded-full transition-colors',
                !filterAccountId
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted hover:bg-muted/80',
              )}
            >
              全部
            </button>
            {accounts.map((account) => (
              <button
                key={account.id}
                onClick={() => handleSelectAccount(account.id)}
                className={cn(
                  'flex-shrink-0 px-3 py-1.5 text-xs rounded-full transition-colors',
                  filterAccountId === account.id
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted hover:bg-muted/80',
                )}
              >
                <span className="flex items-center gap-1">
                  {account.name}
                  {platformStatus.connectedAccountId === account.id && (
                    <span className="w-1.5 h-1.5 rounded-full bg-green-500" />
                  )}
                </span>
              </button>
            ))}
          </div>

          {/* 会话列表 */}
          <div className="flex-1 overflow-auto">
            <ConversationList
              conversations={conversations}
              accounts={accounts}
              selectedConversationId={selectedConversation?.id || ''}
              onSelectConversation={handleSelectConversation}
              filterAccountId={filterAccountId}
              onConversationUpdate={loadConversations}
              mobileMode={true}
            />
          </div>
        </div>

        {/* 聊天详情视图 */}
        <div
          {...swipeBackHandlers}
          className={cn(
            'absolute inset-0 flex flex-col bg-background transition-transform duration-300 ease-out md:inset-0',
            'bottom-14 md:bottom-0', // 移动端为底部导航栏留出空间
            mobileView === 'list' && 'translate-x-full pointer-events-none',
          )}
          style={{
            transform:
              mobileView === 'chat' && isSwipingBack
                ? `translateX(${swipeProgress * 100}%)`
                : undefined,
          }}
        >
          {/* 滑动返回指示器 */}
          {isSwipingBack && swipeProgress > 0.1 && (
            <div
              className="absolute left-0 top-0 bottom-0 w-16 bg-gradient-to-r from-primary/20 to-transparent pointer-events-none z-50 flex items-center justify-start pl-2"
              style={{ opacity: swipeProgress }}
            >
              <svg
                className="w-6 h-6 text-primary"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M15 19l-7-7 7-7"
                />
              </svg>
            </div>
          )}
          {/* 移动端聊天头部 */}
          <header className="flex items-center gap-3 px-4 py-3 border-b bg-card shrink-0 safe-area-inset-top">
            <button
              onClick={handleBackToList}
              className="flex items-center justify-center w-8 h-8 -ml-1 rounded-lg hover:bg-muted active:scale-95 transition-all"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M15 19l-7-7 7-7"
                />
              </svg>
            </button>
            <div className="flex-1 min-w-0">
              <h2 className="text-base font-semibold truncate">{getConversationTitle()}</h2>
              {selectedConversation && (
                <p className="text-xs text-black truncate">
                  {selectedConversation.peerType === 'group' ? '群聊' : '私聊'}
                  {selectedConversation.unreadCount && selectedConversation.unreadCount > 0 && (
                    <span className="ml-2 text-primary">
                      {selectedConversation.unreadCount}条未读
                    </span>
                  )}
                </p>
              )}
            </div>
            {/* 更多操作按钮 */}
            {selectedConversation && (
              <button className="p-2 rounded-lg hover:bg-muted">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 5v.01M12 12v.01M12 19v.01M12 6a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2z"
                  />
                </svg>
              </button>
            )}
          </header>

          {/* 消息面板 */}
          <div className="flex-1 min-h-0 overflow-hidden">
            <MessagePanel
              conversation={selectedConversation}
              messages={messages}
              sendForm={sendForm}
              onSendFormChange={setSendForm}
              onSendMessage={sendMessage}
              onReplyTo={handleReplyTo}
              onRetry={handleRetry}
              onRecall={handleRecall}
              onUploadImage={handleUploadImage}
              quickReplies={quickReplies}
              onLoadQuickReplies={loadQuickReplies}
              accountId={filterAccountId || undefined}
              platformConnected={platformStatus.connected}
              connectedAccountId={platformStatus.connectedAccountId}
              hasMoreMessages={hasMoreMessages}
              loadingMore={loadingMore}
              onLoadMore={loadMoreMessages}
              mobileMode={true}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
