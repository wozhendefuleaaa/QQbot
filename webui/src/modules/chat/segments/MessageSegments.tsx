/**
 * 消息段渲染。
 *
 * 此前整个消息体只有一行 `<p>{msg.text}</p>`，图片/语音/视频/文件全部
 * 显示成 `[图片]` 之类的占位字符串 —— 因为后端在存储前就把它们压成了文本。
 * 现在后端提供结构化 segments，这里按类型分别渲染。
 */

import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  Download,
  File as FileIcon,
  Image as ImageIcon,
  MapPin,
  Music,
  Play,
  Quote,
  Share2,
  Sparkles,
} from 'lucide-react';
import type { MessageSegment } from '@/types/segment';
import { formatDuration, formatFileSize, resolveMediaSrc } from '@/types/segment';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

type SegmentProps = { segment: MessageSegment; outbound?: boolean };

/** 无法内联渲染的段统一用这个外框，保证视觉一致 */
function SegmentCard({
  icon,
  title,
  subtitle,
  action,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="my-1 flex items-start gap-3 rounded-md border border-border/60 bg-background/60 px-3 py-2">
      <span className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{title}</div>
        {subtitle ? <div className="truncate text-xs text-muted-foreground">{subtitle}</div> : null}
        {children}
      </div>
      {action}
    </div>
  );
}

function ImageSegmentView({ segment }: SegmentProps) {
  const [failed, setFailed] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  if (segment.type !== 'image') return null;

  const src = resolveMediaSrc(segment);
  if (!src || failed) {
    return (
      <SegmentCard
        icon={<ImageIcon className="h-4 w-4" />}
        title="图片"
        subtitle={failed ? '加载失败' : segment.summary || '无可用地址'}
      />
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setZoomed(true)}
        className="my-1 block max-w-full overflow-hidden rounded-md border border-border/60"
        aria-label={`查看大图${segment.summary ? `：${segment.summary}` : ''}`}
      >
        <img
          src={src}
          alt={segment.summary || '图片消息'}
          loading="lazy"
          onError={() => setFailed(true)}
          className="max-h-64 w-auto max-w-full object-contain"
          width={segment.width}
          height={segment.height}
        />
      </button>

      {zoomed ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="图片预览"
          tabIndex={-1}
          onClick={() => setZoomed(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') setZoomed(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          <img src={src} alt={segment.summary || '图片消息'} className="max-h-full max-w-full" />
        </div>
      ) : null}
    </>
  );
}

function RecordSegmentView({ segment }: SegmentProps) {
  if (segment.type !== 'record') return null;
  const src = resolveMediaSrc(segment) || segment.wavUrl || null;

  return (
    <SegmentCard
      icon={<Play className="h-4 w-4" />}
      title="语音"
      subtitle={
        [formatDuration(segment.duration), formatFileSize(segment.size)]
          .filter(Boolean)
          .join(' · ') || undefined
      }
    >
      {src ? (
        // silk 格式浏览器放不了，wavUrl 才是能播的那个
        <audio
          controls
          preload="none"
          src={segment.wavUrl || src}
          className="mt-1 h-8 w-full max-w-xs"
        >
          <track kind="captions" />
        </audio>
      ) : null}
      {segment.asrText ? (
        <p className="mt-1 text-xs text-muted-foreground">识别文本：{segment.asrText}</p>
      ) : null}
    </SegmentCard>
  );
}

function VideoSegmentView({ segment }: SegmentProps) {
  if (segment.type !== 'video') return null;
  const src = resolveMediaSrc(segment);

  if (!src) {
    return (
      <SegmentCard
        icon={<Play className="h-4 w-4" />}
        title="视频"
        subtitle={formatFileSize(segment.size) || '无可用地址'}
      />
    );
  }

  return (
    <video
      controls
      preload="metadata"
      poster={segment.cover}
      src={src}
      className="my-1 max-h-64 max-w-full rounded-md border border-border/60"
    >
      <track kind="captions" />
    </video>
  );
}

function FileSegmentView({ segment }: SegmentProps) {
  if (segment.type !== 'file') return null;
  const src = resolveMediaSrc(segment);

  return (
    <SegmentCard
      icon={<FileIcon className="h-4 w-4" />}
      title={segment.name || '文件'}
      subtitle={formatFileSize(segment.size) || undefined}
      action={
        src ? (
          <a
            href={src}
            download={segment.name}
            target="_blank"
            rel="noreferrer"
            aria-label={`下载 ${segment.name || '文件'}`}
            className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Download className="h-4 w-4" />
          </a>
        ) : undefined
      }
    />
  );
}

function KeyboardSegmentView({ segment }: SegmentProps) {
  if (segment.type !== 'keyboard') return null;

  if (segment.customTemplateId) {
    return (
      <SegmentCard
        icon={<Sparkles className="h-4 w-4" />}
        title="模板按钮"
        subtitle={`模板 ID：${segment.customTemplateId}`}
      />
    );
  }

  return (
    <div className="my-1 space-y-1">
      {(segment.rows || []).map((row, rowIndex) => (
        <div key={rowIndex} className="flex flex-wrap gap-1">
          {row.buttons.map((button, buttonIndex) => (
            // 控制台只做预览，按钮不可交互
            <span
              key={button.id || `${rowIndex}-${buttonIndex}`}
              className={cn(
                'rounded border px-2 py-1 text-xs',
                button.style === 1
                  ? 'border-primary/60 text-primary'
                  : 'border-border text-muted-foreground',
              )}
            >
              {button.label}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

function ForwardSegmentView({ segment }: SegmentProps) {
  const [expanded, setExpanded] = useState(false);
  if (segment.type !== 'forward') return null;

  const nodes = segment.nodes || [];

  return (
    <div className="my-1 rounded-md border border-border/60 bg-background/60">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium hover:bg-muted/50"
      >
        <Quote className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        合并转发{nodes.length ? `（${nodes.length} 条）` : ''}
      </button>
      {expanded && nodes.length > 0 ? (
        <div className="space-y-2 border-t border-border/60 px-3 py-2">
          {nodes.map((node, index) => (
            <div key={index} className="text-sm">
              <div className="text-xs text-muted-foreground">{node.nickname || node.userId}</div>
              <MessageSegments segments={node.content} />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ArkSegmentView({ segment }: SegmentProps) {
  if (segment.type !== 'ark') return null;
  const desc = segment.kv.find((kv) => kv.key === '#DESC#')?.value;
  const title = segment.kv.find((kv) => kv.key === '#TITLE#' || kv.key === '#METATITLE#')?.value;

  return (
    <SegmentCard
      icon={<Sparkles className="h-4 w-4" />}
      title={title || `Ark 卡片（模板 ${segment.templateId}）`}
      subtitle={desc}
    />
  );
}

function SingleSegment({ segment, outbound }: SegmentProps) {
  switch (segment.type) {
    case 'text':
      return <span className="whitespace-pre-wrap break-words">{segment.text}</span>;

    case 'at':
      return (
        <span
          className={cn(
            'mx-0.5 rounded px-1 font-medium',
            outbound ? 'bg-primary-foreground/20' : 'bg-primary/10 text-primary',
          )}
        >
          @{segment.qq === 'all' ? '全体成员' : segment.name || segment.qq}
        </span>
      );

    case 'face':
      return (
        <span className="mx-0.5" title={segment.name || `表情 ${segment.id}`}>
          {segment.name ? `[${segment.name}]` : `[表情${segment.id}]`}
        </span>
      );

    case 'reply':
      // 引用在气泡顶部单独渲染，正文里不重复出现
      return null;

    case 'image':
      return <ImageSegmentView segment={segment} />;
    case 'record':
      return <RecordSegmentView segment={segment} />;
    case 'video':
      return <VideoSegmentView segment={segment} />;
    case 'file':
      return <FileSegmentView segment={segment} />;
    case 'keyboard':
      return <KeyboardSegmentView segment={segment} />;
    case 'forward':
      return <ForwardSegmentView segment={segment} />;
    case 'ark':
      return <ArkSegmentView segment={segment} />;

    case 'markdown':
      return (
        <div className="prose prose-sm my-1 max-w-none dark:prose-invert [&_a]:text-primary [&_pre]:overflow-x-auto">
          {segment.content ? (
            <ReactMarkdown>{segment.content}</ReactMarkdown>
          ) : (
            <span className="text-xs text-muted-foreground">
              Markdown 模板：{segment.customTemplateId || segment.templateId}
            </span>
          )}
        </div>
      );

    case 'embed':
      return (
        <SegmentCard
          icon={<Sparkles className="h-4 w-4" />}
          title={segment.title || 'Embed 卡片'}
          subtitle={segment.prompt}
        />
      );

    case 'share':
      return (
        <SegmentCard
          icon={<Share2 className="h-4 w-4" />}
          title={segment.title}
          subtitle={segment.content || segment.url}
          action={
            <a
              href={segment.url}
              target="_blank"
              rel="noreferrer"
              aria-label={`打开分享链接 ${segment.title}`}
              className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Download className="h-4 w-4" />
            </a>
          }
        />
      );

    case 'location':
      return (
        <SegmentCard
          icon={<MapPin className="h-4 w-4" />}
          title={segment.title || '位置'}
          subtitle={segment.content || `${segment.lat}, ${segment.lon}`}
        />
      );

    case 'music':
      return (
        <SegmentCard
          icon={<Music className="h-4 w-4" />}
          title={segment.title || '音乐分享'}
          subtitle={segment.content || segment.platform}
        />
      );

    case 'poke':
      return <Badge variant="outline">戳一戳</Badge>;
    case 'dice':
      return <Badge variant="outline">骰子{segment.result ? ` ${segment.result}` : ''}</Badge>;
    case 'rps':
      return <Badge variant="outline">猜拳{segment.result ? ` ${segment.result}` : ''}</Badge>;
    case 'shake':
      return <Badge variant="outline">窗口抖动</Badge>;
    case 'contact':
      return (
        <SegmentCard
          icon={<Share2 className="h-4 w-4" />}
          title={segment.contactType === 'group' ? '群聊推荐' : '好友推荐'}
          subtitle={segment.id}
        />
      );

    case 'json':
    case 'xml':
      return (
        <details className="my-1 rounded-md border border-border/60 bg-background/60 px-3 py-2 text-xs">
          <summary className="cursor-pointer font-medium">结构化消息（{segment.type}）</summary>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all">
            {segment.data}
          </pre>
        </details>
      );

    case 'node':
      return <MessageSegments segments={segment.content} outbound={outbound} />;

    case 'unknown':
      return (
        <Badge variant="outline" title={JSON.stringify(segment.raw)}>
          {segment.label || '未知消息'}
        </Badge>
      );

    default:
      return null;
  }
}

export function MessageSegments({
  segments,
  outbound,
  fallbackText,
}: {
  segments: MessageSegment[] | undefined;
  outbound?: boolean;
  /** segments 缺失时（段模型上线前的历史消息）回退显示的纯文本 */
  fallbackText?: string;
}) {
  if (!segments || segments.length === 0) {
    return fallbackText ? (
      <span className="whitespace-pre-wrap break-words">{fallbackText}</span>
    ) : null;
  }

  return (
    <>
      {segments.map((segment, index) => (
        <SingleSegment key={index} segment={segment} outbound={outbound} />
      ))}
    </>
  );
}
