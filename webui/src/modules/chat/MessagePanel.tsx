import { FormEvent, useRef, useState, useEffect, useCallback } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { fmtTime } from '../../services/api';
import { MessageSegments } from './segments/MessageSegments';
import { ChatMessage, Conversation, MessageStatus, PeerType, QuickReply } from '../../types';
import { GroupManagePanel } from './GroupManagePanel';
import { cn } from '../../lib/utils';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Badge } from '../../components/ui/badge';
import { Card } from '../../components/ui/card';

type Props = {
  conversation: Conversation | undefined;
  messages: ChatMessage[];
  sendForm: { targetType: PeerType; targetId: string; text: string };
  onSendFormChange: (next: { targetType: PeerType; targetId: string; text: string }) => void;
  onSendMessage: (e: FormEvent) => void;
  onReplyTo?: (messageId: string) => void;
  onRetry?: (messageId: string) => void;
  onRecall?: (messageId: string) => void;
  onUploadImage?: (file: File) => void;
  quickReplies?: QuickReply[];
  onLoadQuickReplies?: () => void;
  accountId?: string;
  platformConnected?: boolean;
  connectedAccountId?: string | null;
  hasMoreMessages?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  mobileMode?: boolean;
};

function MessageStatusIndicator({ status }: { status?: MessageStatus }) {
  if (!status || status === 'sent') {
    return (
      <span className="text-green-500 text-xs" title="已发送">
        ✓✓
      </span>
    );
  }
  if (status === 'pending') {
    return (
      <span className="text-yellow-500 text-xs animate-pulse" title="发送中">
        ◐
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="text-red-500 text-xs" title="发送失败">
        ✗
      </span>
    );
  }
  return null;
}

/**
 * 引用消息预览。
 *
 * 旧实现无条件在末尾拼 '...'，且只在当前已加载的窗口里查找，
 * 找不到就显示字面量 "原消息..."。
 */
function ReplyPreview({
  replyTo,
  messages,
  outbound,
}: {
  replyTo: string;
  messages: ChatMessage[];
  outbound: boolean;
}) {
  const quoted = messages.find((m) => m.platformMessageId === replyTo || m.id === replyTo);
  const text = quoted?.text ?? '';
  const preview = text.length > 50 ? `${text.slice(0, 50)}…` : text;

  return (
    <div
      className={cn(
        'mb-1.5 flex items-center gap-1 rounded-sm border-l-2 pl-2 text-xs opacity-80',
        outbound ? 'border-primary-foreground/50' : 'border-primary/50',
      )}
    >
      <span aria-hidden="true">↩</span>
      <span className="max-w-[200px] truncate">{preview || '引用的消息不在当前视图'}</span>
    </div>
  );
}

export function MessagePanel({
  conversation,
  messages,
  sendForm,
  onSendFormChange,
  onSendMessage,
  onReplyTo,
  onRetry,
  onRecall,
  onUploadImage,
  quickReplies = [],
  onLoadQuickReplies,
  accountId,
  platformConnected,
  connectedAccountId,
  hasMoreMessages = false,
  loadingMore = false,
  onLoadMore,
  mobileMode = false,
}: Props) {
  const [showContextMenu, setShowContextMenu] = useState(false);
  const [contextMenuPos, setContextMenuPos] = useState({ x: 0, y: 0 });
  const [selectedMsgId, setSelectedMsgId] = useState<string | null>(null);
  const [showQuickReplies, setShowQuickReplies] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [showGroupManage, setShowGroupManage] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => 80,
    overscan: 5,
  });

  const scrollToBottom = useCallback(() => {
    if (messages.length > 0) {
      virtualizer.scrollToIndex(messages.length - 1, { align: 'end' });
    }
  }, [messages.length, virtualizer]);

  // 只在消息条数变化（收到/发出新消息）时滚到底。
  // 旧实现依赖 scrollToBottom 本身，而它依赖每次渲染都新建的 virtualizer 对象，
  // 于是每次渲染都强制滚底，"加载更多历史消息"点了就被拽回去。
  const lastCountRef = useRef(messages.length);
  useEffect(() => {
    const grewAtBottom = messages.length > lastCountRef.current;
    const isFirstRender = lastCountRef.current === 0 && messages.length > 0;
    lastCountRef.current = messages.length;
    if (grewAtBottom || isFirstRender) scrollToBottom();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只跟随条数变化，不跟随 virtualizer 实例
  }, [messages.length]);

  // 常用表情列表
  const commonEmojis = [
    '😀',
    '😂',
    '🤣',
    '😊',
    '😍',
    '🥰',
    '😘',
    '😎',
    '🤔',
    '😅',
    '👍',
    '👎',
    '❤️',
    '💔',
    '🎉',
    '🎂',
    '🌟',
    '✨',
    '🔥',
    '💪',
    '🙏',
    '👏',
    '😢',
    '😭',
    '😤',
    '😠',
    '🤝',
    '💯',
    '✅',
    '❌',
    '⚡',
    '🌈',
  ];

  // 处理右键菜单
  const handleContextMenu = (e: React.MouseEvent, msgId: string) => {
    e.preventDefault();
    setContextMenuPos({ x: e.clientX, y: e.clientY });
    setSelectedMsgId(msgId);
    setShowContextMenu(true);
  };

  // 关闭菜单
  const closeContextMenu = () => {
    setShowContextMenu(false);
    setSelectedMsgId(null);
  };

  // 复制消息
  const handleCopy = () => {
    const msg = messages.find((m) => m.id === selectedMsgId);
    if (msg) {
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(msg.text);
      } else {
        // 降级方案：使用传统的文本选择和复制
        const textArea = document.createElement('textarea');
        textArea.value = msg.text;
        textArea.style.position = 'fixed';
        textArea.style.left = '-999999px';
        textArea.style.top = '-999999px';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        try {
          document.execCommand('copy');
        } catch (err) {
          console.error('复制失败:', err);
        } finally {
          document.body.removeChild(textArea);
        }
      }
    }
    closeContextMenu();
  };

  // 回复消息
  const handleReply = () => {
    if (selectedMsgId && onReplyTo) {
      onReplyTo(selectedMsgId);
    }
    closeContextMenu();
  };

  // 重试发送
  const handleRetry = () => {
    if (selectedMsgId && onRetry) {
      onRetry(selectedMsgId);
    }
    closeContextMenu();
  };

  // 撤回消息
  const handleRecall = () => {
    if (selectedMsgId && onRecall) {
      onRecall(selectedMsgId);
    }
    closeContextMenu();
  };

  // 处理键盘事件
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const form = e.currentTarget.form;
      if (form) {
        form.requestSubmit();
      }
    }
  };

  // 使用快捷回复
  const handleUseQuickReply = (text: string) => {
    onSendFormChange({ ...sendForm, text });
    setShowQuickReplies(false);
  };

  // 切换快捷回复面板
  const handleToggleQuickReplies = () => {
    if (!showQuickReplies && onLoadQuickReplies) {
      onLoadQuickReplies();
    }
    setShowQuickReplies(!showQuickReplies);
    setShowEmojiPicker(false);
  };

  // 切换表情面板
  const handleToggleEmojiPicker = () => {
    setShowEmojiPicker(!showEmojiPicker);
    setShowQuickReplies(false);
  };

  // 插入表情
  const handleInsertEmoji = (emoji: string) => {
    onSendFormChange({ ...sendForm, text: sendForm.text + emoji });
  };

  // 选择图片文件
  const handleSelectImage = () => {
    fileInputRef.current?.click();
  };

  // 上传图片
  const handleImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // 验证文件类型
    if (!file.type.startsWith('image/')) {
      alert('请选择图片文件');
      return;
    }

    // 验证文件大小 (10MB)
    if (file.size > 10 * 1024 * 1024) {
      alert('图片大小不能超过 10MB');
      return;
    }

    if (onUploadImage) {
      setIsUploading(true);
      try {
        await onUploadImage(file);
      } finally {
        setIsUploading(false);
      }
    }

    // 清空文件输入
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  return (
    <div className="flex flex-col flex-1 bg-card overflow-hidden min-w-0 h-full max-h-full">
      {/* 头部 */}
      <div className="flex items-center justify-between px-4 lg:px-6 py-3 lg:py-4 border-b bg-gradient-to-r from-card to-muted/20 shrink-0">
        <div className="flex items-center gap-2 lg:gap-3 min-w-0">
          {conversation && (
            <div
              className={cn(
                'w-8 h-8 lg:w-10 lg:h-10 rounded-full flex items-center justify-center font-medium text-white shadow-sm shrink-0',
                conversation.peerType === 'group'
                  ? 'bg-gradient-to-br from-blue-400 to-blue-600'
                  : 'bg-gradient-to-br from-green-400 to-green-600',
              )}
            >
              {conversation.peerName.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-base lg:text-lg font-semibold truncate">
                {conversation ? conversation.remark || conversation.peerName : '选择会话'}
              </h2>
              {conversation && (
                <Badge
                  variant={conversation.peerType === 'group' ? 'default' : 'secondary'}
                  className="text-[10px] lg:text-xs shrink-0"
                >
                  {conversation.peerType === 'group' ? '👥 群聊' : '👤 私聊'}
                </Badge>
              )}
            </div>
            {conversation && (
              <span className="text-[10px] lg:text-xs text-black truncate block">
                ID: {conversation.peerId}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1 lg:gap-2 shrink-0">
          {conversation && conversation.peerType === 'group' && accountId && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowGroupManage(true)}
              className="gap-1 h-7 lg:h-8 text-[10px] lg:text-xs"
            >
              ⚙️ 群管理
            </Button>
          )}
          {conversation && (
            <Button
              variant="ghost"
              size="sm"
              className="gap-1 text-black h-7 lg:h-8 text-[10px] lg:text-xs"
            >
              ℹ️ 详情
            </Button>
          )}
        </div>
      </div>

      {/* 消息区域 */}
      <div
        ref={scrollContainerRef}
        className="flex-1 min-h-0 overflow-auto p-3 lg:p-4"
        onClick={closeContextMenu}
        style={{
          backgroundImage:
            'radial-gradient(circle at 1px 1px, hsl(var(--muted-foreground) / 0.1) 1px, transparent 0)',
          backgroundSize: '24px 24px',
        }}
      >
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center animate-fade-in">
            <div className="text-4xl lg:text-6xl mb-3 lg:mb-4">💬</div>
            <p className="text-black text-sm lg:text-lg">开始聊天吧</p>
            <p className="text-black text-xs lg:text-sm mt-1">发送消息开始与对方的对话</p>
          </div>
        ) : (
          <>
            {/* 放在虚拟容器外面。旧实现把它作为静态子元素塞进
                position:relative 的虚拟容器里，会直接盖住第 0 条消息 */}
            {hasMoreMessages && (
              <div className="mb-3 flex justify-center lg:mb-4">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onLoadMore}
                  disabled={loadingMore}
                  className="h-7 bg-card/80 text-[10px] backdrop-blur-sm lg:h-8 lg:text-xs"
                >
                  {loadingMore ? '加载中…' : '↑ 加载更多历史消息'}
                </Button>
              </div>
            )}
            <div
              style={{
                height: `${virtualizer.getTotalSize()}px`,
                width: '100%',
                position: 'relative',
              }}
            >
              {virtualizer.getVirtualItems().map((virtualItem) => {
                const msg = messages[virtualItem.index];
                return (
                  <div
                    key={msg.id}
                    data-index={virtualItem.index}
                    ref={virtualizer.measureElement}
                    className={cn(
                      'max-w-[85%] lg:max-w-[75%] group',
                      msg.direction === 'out' ? 'ml-auto' : 'mr-auto',
                    )}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${virtualItem.start}px)`,
                      padding: '4px 0',
                    }}
                  >
                    <div
                      className={cn(
                        'relative p-2 lg:p-3 rounded-2xl cursor-context-menu shadow-sm transition-shadow inline-block max-w-full',
                        msg.direction === 'out'
                          ? 'bg-primary text-primary-foreground rounded-br-sm'
                          : 'bg-muted rounded-bl-sm',
                        'hover:shadow-md hover:scale-[1.01]',
                      )}
                      onContextMenu={(e) => handleContextMenu(e, msg.id)}
                    >
                      {/* 群聊里显示实际发送者，此前群消息的发送者身份完全丢失 */}
                      {msg.direction === 'in' &&
                        msg.senderName &&
                        conversation?.peerType !== 'user' && (
                          <div className="mb-1 text-xs font-medium text-muted-foreground">
                            {msg.senderName}
                          </div>
                        )}
                      {msg.replyTo && (
                        <ReplyPreview
                          replyTo={msg.replyTo}
                          messages={messages}
                          outbound={msg.direction === 'out'}
                        />
                      )}
                      <div className="text-sm leading-relaxed">
                        <MessageSegments
                          segments={msg.segments}
                          outbound={msg.direction === 'out'}
                          fallbackText={msg.text}
                        />
                      </div>
                      <div
                        className={cn(
                          'flex items-center justify-end gap-2 mt-1.5',
                          msg.direction === 'out'
                            ? 'text-primary-foreground/70'
                            : 'text-muted-foreground',
                        )}
                      >
                        <span className="text-xs">{fmtTime(msg.createdAt)}</span>
                        {msg.direction === 'out' && <MessageStatusIndicator status={msg.status} />}
                      </div>
                    </div>
                    <div
                      className={cn(
                        'mt-1 clear-both text-xs text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100',
                        msg.direction === 'out' ? 'text-right' : 'text-left',
                      )}
                    >
                      <button
                        type="button"
                        onClick={(e) => handleContextMenu(e, msg.id)}
                        className="rounded px-1 underline-offset-2 hover:underline focus:opacity-100 focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                        aria-label="打开消息操作菜单"
                      >
                        更多操作
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
        {showContextMenu && (
          <Card
            className="fixed z-50 p-1.5 shadow-xl min-w-[120px] border bg-card/95 backdrop-blur-sm"
            style={{ top: contextMenuPos.y, left: contextMenuPos.x }}
            onClick={(e) => e.stopPropagation()}
          >
            <Button
              variant="ghost"
              size="sm"
              className="w-full justify-start gap-2"
              onClick={handleCopy}
            >
              📋 复制
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="w-full justify-start gap-2"
              onClick={handleReply}
            >
              ↩️ 回复
            </Button>
            {messages.find((m) => m.id === selectedMsgId)?.status === 'failed' && onRetry && (
              <Button
                variant="ghost"
                size="sm"
                className="w-full justify-start gap-2 text-yellow-600"
                onClick={handleRetry}
              >
                🔄 重试
              </Button>
            )}
            {messages.find((m) => m.id === selectedMsgId)?.direction === 'out' && onRecall && (
              <Button
                variant="ghost"
                size="sm"
                className="w-full justify-start gap-2 text-red-600"
                onClick={handleRecall}
              >
                ↩️ 撤回
              </Button>
            )}
          </Card>
        )}
      </div>

      {/* 输入区域 */}
      <form
        onSubmit={onSendMessage}
        className="border-t p-3 lg:p-4 space-y-2 lg:space-y-3 bg-card shrink-0 safe-area-inset-bottom"
      >
        {/* 目标选择 - 简化版 */}
        {conversation && (
          <div className="flex items-center gap-2 text-xs text-black bg-muted/30 px-3 py-2 rounded-lg">
            <span>📤 发送至：</span>
            <Badge variant="outline" className="text-xs">
              {sendForm.targetType === 'group' ? '👥 群聊' : '👤 私聊'}
            </Badge>
            <span className="font-mono">{sendForm.targetId}</span>
          </div>
        )}

        {/* 快捷回复面板 */}
        {showQuickReplies && (
          <Card className="p-3 shadow-lg border bg-card/95 backdrop-blur-sm">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium">📝 快捷回复</span>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 w-6 p-0"
                onClick={() => setShowQuickReplies(false)}
              >
                ×
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              {quickReplies.length === 0 ? (
                <div className="text-center py-4 w-full">
                  <p className="text-sm text-black">暂无快捷回复</p>
                  <p className="text-xs text-black mt-1">可在设置中添加常用回复</p>
                </div>
              ) : (
                quickReplies.map((qr) => (
                  <Button
                    key={qr.id}
                    variant="outline"
                    size="sm"
                    onClick={() => handleUseQuickReply(qr.text)}
                    title={qr.text}
                    className="h-auto py-1.5"
                  >
                    {qr.text.length > 20 ? `${qr.text.slice(0, 20)}...` : qr.text}
                  </Button>
                ))
              )}
            </div>
          </Card>
        )}

        {/* 表情选择面板 */}
        {/* 表情选择面板 */}
        {showEmojiPicker && (
          <Card className="p-3 shadow-lg border bg-card/95 backdrop-blur-sm">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium">😀 选择表情</span>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 w-6 p-0"
                onClick={() => setShowEmojiPicker(false)}
              >
                ×
              </Button>
            </div>
            <div className="grid grid-cols-8 gap-1">
              {commonEmojis.map((emoji) => (
                <Button
                  key={emoji}
                  variant="ghost"
                  size="sm"
                  className="h-8 w-8 p-0 text-lg hover:bg-muted"
                  onClick={() => handleInsertEmoji(emoji)}
                >
                  {emoji}
                </Button>
              ))}
            </div>
          </Card>
        )}

        {/* 工具栏和消息输入 */}
        <div className="flex gap-1.5 lg:gap-2 items-end">
          <div className="flex gap-0.5 lg:gap-1">
            <Button
              type="button"
              variant={showEmojiPicker ? 'default' : 'ghost'}
              size="icon"
              onClick={handleToggleEmojiPicker}
              title="选择表情"
              className="h-8 w-8 lg:h-9 lg:w-9 text-sm lg:text-base"
            >
              😀
            </Button>
            <Button
              type="button"
              variant={showQuickReplies ? 'default' : 'ghost'}
              size="icon"
              onClick={handleToggleQuickReplies}
              title="快捷回复"
              className="h-8 w-8 lg:h-9 lg:w-9 text-sm lg:text-base"
            >
              📝
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={handleSelectImage}
              disabled={isUploading || !conversation}
              title="发送图片"
              className="h-8 w-8 lg:h-9 lg:w-9 text-sm lg:text-base"
            >
              {isUploading ? '⏳' : '🖼️'}
            </Button>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleImageChange}
          />
          <div className="flex-1 relative min-w-0">
            <textarea
              value={sendForm.text}
              onChange={(e) => onSendFormChange({ ...sendForm, text: e.target.value })}
              onKeyDown={handleKeyDown}
              placeholder="输入消息... (Enter 发送，Shift+Enter 换行)"
              rows={1}
              required
              className="w-full min-h-[40px] lg:min-h-[44px] max-h-[100px] lg:max-h-[120px] px-3 lg:px-4 py-2 lg:py-2.5 text-xs lg:text-sm rounded-xl lg:rounded-2xl border border-input bg-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 resize-none transition-all duration-200"
              style={{ height: 'auto' }}
              onInput={(e) => {
                const target = e.target as HTMLTextAreaElement;
                target.style.height = 'auto';
                const maxHeight = window.innerWidth >= 1024 ? 120 : 100;
                target.style.height = Math.min(target.scrollHeight, maxHeight) + 'px';
              }}
            />
          </div>
          <Button
            type="submit"
            size="icon"
            className="h-10 w-10 lg:h-11 lg:w-11 rounded-full shrink-0"
            disabled={!sendForm.text.trim()}
          >
            📤
          </Button>
        </div>

        {/* 提示信息 */}
        <div className="flex items-center justify-between text-[10px] lg:text-xs text-black">
          <span className="truncate">💡 提示：按 Enter 快速发送，Shift+Enter 换行</span>
          {!platformConnected && (
            <span className="text-yellow-600 shrink-0 ml-2">⚠️ 平台未连接</span>
          )}
        </div>
      </form>

      {/* 群管理面板 */}
      {showGroupManage && conversation && conversation.peerType === 'group' && accountId && (
        <GroupManagePanel
          groupId={conversation.peerId}
          accountId={accountId}
          platformConnected={platformConnected || false}
          connectedAccountId={connectedAccountId || null}
          onClose={() => setShowGroupManage(false)}
        />
      )}
    </div>
  );
}
