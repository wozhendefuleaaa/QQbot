/**
 * API 封装测试。
 *
 * 回归重点：`apiUpload` 必须带 Authorization 头 —— 此前图片上传走裸 fetch
 * 没带 token，而路由在 authMiddleware 之后，生产环境必然 401。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, apiUpload, hasAuthToken } from '../api';

const TOKEN_KEY = 'auth_token';

function mockFetch(response: Partial<Response> & { jsonBody?: unknown }) {
  const impl = vi.fn().mockResolvedValue({
    ok: response.ok ?? true,
    status: response.status ?? 200,
    json: async () => response.jsonBody ?? {},
    text: async () => JSON.stringify(response.jsonBody ?? {}),
  });
  vi.stubGlobal('fetch', impl);
  return impl;
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('hasAuthToken', () => {
  it('无 token 时为 false —— 各域 query 靠它避免登录页刷 401', () => {
    expect(hasAuthToken()).toBe(false);
    localStorage.setItem(TOKEN_KEY, 'tok');
    expect(hasAuthToken()).toBe(true);
  });
});

describe('api', () => {
  it('注入 Bearer token 与 JSON Content-Type', async () => {
    localStorage.setItem(TOKEN_KEY, 'tok123');
    const fetchMock = mockFetch({ jsonBody: { ok: true } });

    await api('/api/test');

    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.Authorization).toBe('Bearer tok123');
    expect(init.headers['Content-Type']).toBe('application/json');
  });

  it('没有 token 时不带 Authorization', async () => {
    const fetchMock = mockFetch({ jsonBody: {} });
    await api('/api/test');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
  });

  it('401 时清除 token 并派发 auth:unauthorized', async () => {
    localStorage.setItem(TOKEN_KEY, 'expired');
    mockFetch({ ok: false, status: 401 });
    const listener = vi.fn();
    window.addEventListener('auth:unauthorized', listener);

    await expect(api('/api/test')).rejects.toThrow('登录已过期，请重新登录');
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);

    window.removeEventListener('auth:unauthorized', listener);
  });

  it('合并 error 与 hint 作为错误信息', async () => {
    mockFetch({ ok: false, status: 400, jsonBody: { error: '参数错误', hint: '检查 accountId' } });
    await expect(api('/api/test')).rejects.toThrow('参数错误 | 检查 accountId');
  });

  it('网络失败转成中文提示', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    );
    await expect(api('/api/test')).rejects.toThrow('网络连接失败，请检查网络后重试');
  });
});

describe('apiUpload', () => {
  it('带 Authorization 头（此前图片上传缺这个头，必然 401）', async () => {
    localStorage.setItem(TOKEN_KEY, 'tok456');
    const fetchMock = mockFetch({ jsonBody: { success: true } });

    const form = new FormData();
    form.append('file', new Blob(['x']), 'a.png');
    await apiUpload('/api/messages/upload-image', form);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/messages/upload-image');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer tok456');
  });

  it('不设置 Content-Type，交给浏览器带 multipart boundary', async () => {
    localStorage.setItem(TOKEN_KEY, 'tok');
    const fetchMock = mockFetch({ jsonBody: {} });

    await apiUpload('/api/upload', new FormData());

    expect(fetchMock.mock.calls[0][1].headers['Content-Type']).toBeUndefined();
  });

  it('401 同样触发登出流程', async () => {
    localStorage.setItem(TOKEN_KEY, 'expired');
    mockFetch({ ok: false, status: 401 });
    const listener = vi.fn();
    window.addEventListener('auth:unauthorized', listener);

    await expect(apiUpload('/api/upload', new FormData())).rejects.toThrow('登录已过期，请重新登录');
    expect(listener).toHaveBeenCalledTimes(1);

    window.removeEventListener('auth:unauthorized', listener);
  });
});
