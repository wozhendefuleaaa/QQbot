/**
 * 段渲染组件测试。
 * 回归目标：富媒体不再被渲染成 `[图片]` 占位文本。
 */

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MessageSegments } from '../MessageSegments';
import type { MessageSegment } from '@/types/segment';

describe('MessageSegments', () => {
  it('文本段原样渲染', () => {
    render(<MessageSegments segments={[{ type: 'text', text: '你好世界' }]} />);
    expect(screen.getByText('你好世界')).toBeInTheDocument();
  });

  it('segments 缺失时回退到纯文本（段模型上线前的历史消息）', () => {
    render(<MessageSegments segments={undefined} fallbackText="旧消息" />);
    expect(screen.getByText('旧消息')).toBeInTheDocument();
  });

  it('图片段渲染成真正的 <img>，不是 [图片] 文本', () => {
    render(
      <MessageSegments
        segments={[{ type: 'image', url: 'https://x.test/a.png', summary: '测试图' }]}
      />,
    );
    const img = screen.getByAltText('测试图');
    expect(img).toBeInTheDocument();
    expect(img).toHaveAttribute('src', 'https://x.test/a.png');
    expect(screen.queryByText('[图片]')).not.toBeInTheDocument();
  });

  it('base64:// 地址转成 data URI', () => {
    render(<MessageSegments segments={[{ type: 'image', file: 'base64://aGVsbG8=' }]} />);
    expect(screen.getByAltText('图片消息')).toHaveAttribute(
      'src',
      'data:image/png;base64,aGVsbG8=',
    );
  });

  it('at 段内联高亮，@全体成员有专属文案', () => {
    render(
      <MessageSegments
        segments={[
          { type: 'at', qq: '123', name: '小明' },
          { type: 'at', qq: 'all' },
        ]}
      />,
    );
    expect(screen.getByText('@小明')).toBeInTheDocument();
    expect(screen.getByText('@全体成员')).toBeInTheDocument();
  });

  it('文件段显示文件名、大小与下载链接', () => {
    render(
      <MessageSegments
        segments={[{ type: 'file', name: 'report.zip', size: 2048, url: 'https://x.test/r.zip' }]}
      />,
    );
    expect(screen.getByText('report.zip')).toBeInTheDocument();
    expect(screen.getByText('2.0 KB')).toBeInTheDocument();
    expect(screen.getByLabelText('下载 report.zip')).toHaveAttribute(
      'href',
      'https://x.test/r.zip',
    );
  });

  it('语音段带 ASR 转写文本', () => {
    render(
      <MessageSegments
        segments={[{ type: 'record', url: 'https://x.test/v.silk', asrText: '你好' }]}
      />,
    );
    expect(screen.getByText('语音')).toBeInTheDocument();
    expect(screen.getByText(/识别文本：你好/)).toBeInTheDocument();
  });

  it('markdown 段真正渲染 Markdown（react-markdown 此前从未被使用）', () => {
    render(<MessageSegments segments={[{ type: 'markdown', content: '# 标题\n**加粗**' }]} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('标题');
    expect(screen.getByText('加粗').tagName).toBe('STRONG');
  });

  it('键盘段渲染按钮预览', () => {
    const segments: MessageSegment[] = [
      {
        type: 'keyboard',
        rows: [
          {
            buttons: [
              { label: '确认', actionType: 2, data: '/confirm' },
              { label: '取消', actionType: 2, data: '/cancel' },
            ],
          },
        ],
      },
    ];
    render(<MessageSegments segments={segments} />);
    expect(screen.getByText('确认')).toBeInTheDocument();
    expect(screen.getByText('取消')).toBeInTheDocument();
  });

  it('合并转发默认折叠，标题带条数', () => {
    const segments: MessageSegment[] = [
      {
        type: 'forward',
        nodes: [
          { nickname: 'A', content: [{ type: 'text', text: '第一条' }] },
          { nickname: 'B', content: [{ type: 'text', text: '第二条' }] },
        ],
      },
    ];
    render(<MessageSegments segments={segments} />);
    expect(screen.getByText(/合并转发（2 条）/)).toBeInTheDocument();
    // 折叠状态下内容不可见
    expect(screen.queryByText('第一条')).not.toBeInTheDocument();
  });

  it('reply 段不在正文中产生内容（引用在气泡顶部单独渲染）', () => {
    const { container } = render(
      <MessageSegments
        segments={[
          { type: 'reply', id: 'M1' },
          { type: 'text', text: 'ok' },
        ]}
      />,
    );
    expect(container.textContent).toBe('ok');
  });

  it('未知段显示标签而不是崩溃', () => {
    render(<MessageSegments segments={[{ type: 'unknown', raw: { foo: 1 }, label: 'mystery' }]} />);
    expect(screen.getByText('mystery')).toBeInTheDocument();
  });
});
