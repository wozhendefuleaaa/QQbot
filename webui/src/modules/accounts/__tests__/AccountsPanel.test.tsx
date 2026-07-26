/**
 * 回归测试：账号创建表单必须真的调用回调。
 *
 * App.tsx 曾经把 `onCreateAccount` / `onNewAccountChange` 等 12 个写操作回调
 * 硬编码成 `() => {}`，并且把 `newAccount` 传成每次渲染新建的空对象字面量，
 * 于是输入框根本存不住字符、提交也什么都不做。
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AccountsPanel } from '../AccountsPanel';

function renderPanel(overrides: Partial<Parameters<typeof AccountsPanel>[0]> = {}) {
  const props = {
    accounts: [],
    selectedAccountId: '',
    newAccount: { name: '', appId: '', appSecret: '' },
    newOneBotAccount: { name: '', selfId: '' },
    onNewAccountChange: vi.fn(),
    onNewOneBotAccountChange: vi.fn(),
    onCreateAccount: vi.fn((e: { preventDefault: () => void }) => e.preventDefault()),
    onCreateOneBotAccount: vi.fn((e: { preventDefault: () => void }) => e.preventDefault()),
    onSelectAccount: vi.fn(),
    onToggleAccount: vi.fn(),
    ...overrides,
  };
  render(<AccountsPanel {...(props as Parameters<typeof AccountsPanel>[0])} />);
  return props;
}

describe('AccountsPanel', () => {
  it('输入 QQ 官方账号信息会向上冒泡 onNewAccountChange', () => {
    const props = renderPanel();
    const inputs = screen.getAllByRole('textbox');
    expect(inputs.length).toBeGreaterThan(0);

    fireEvent.change(inputs[0], { target: { value: '我的机器人' } });
    expect(props.onNewAccountChange).toHaveBeenCalled();
  });

  it('提交表单会触发 onCreateAccount', () => {
    const props = renderPanel({
      newAccount: { name: '我的机器人', appId: '123', appSecret: 'secret' },
    });

    const forms = document.querySelectorAll('form');
    expect(forms.length).toBeGreaterThan(0);
    fireEvent.submit(forms[0]);

    expect(props.onCreateAccount).toHaveBeenCalledTimes(1);
  });

  it('已有账号时渲染出账号名并可切换启停', () => {
    const props = renderPanel({
      accounts: [
        {
          id: 'a1',
          name: '测试账号',
          platformType: 'qq_official',
          appId: '123',
          appSecretMasked: '12***45',
          status: 'OFFLINE',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    });

    expect(screen.getByText('测试账号')).toBeInTheDocument();

    const toggle = screen
      .getAllByRole('button')
      .find((b) => /启动|停止/.test(b.textContent || ''));
    expect(toggle).toBeDefined();
    fireEvent.click(toggle!);
    expect(props.onToggleAccount).toHaveBeenCalled();
  });
});
