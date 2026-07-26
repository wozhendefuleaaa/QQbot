const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

const TOKEN_KEY = 'auth_token';

function getAuthToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

/**
 * 是否已持有登录令牌。
 *
 * 用于给各域 query 加 `enabled` 守卫：App 组件必须无条件调用所有 hook
 * （Hooks 规则），所以未登录时这些查询也会发出去，导致登录页疯狂刷 401，
 * 每个 401 还会再派发一次 auth:unauthorized。
 */
export function hasAuthToken(): boolean {
  return !!getAuthToken();
}

export function api<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) || {}),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  return fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    signal: controller.signal,
  })
    .then(async (res) => {
      clearTimeout(timeoutId);
      if (!res.ok) {
        if (res.status === 401) {
          localStorage.removeItem(TOKEN_KEY);
          // 派发自定义事件，由 AuthContext 集中处理登出
          window.dispatchEvent(new CustomEvent('auth:unauthorized'));
          throw new Error('登录已过期，请重新登录');
        }
        const err = await res.json().catch(() => ({}));
        const message = [err.error, err.hint].filter(Boolean).join(' | ');
        throw new Error(message || `请求失败：${res.status}`);
      }
      return res.json() as Promise<T>;
    })
    .catch((error) => {
      clearTimeout(timeoutId);
      if (error.name === 'AbortError') {
        throw new Error('请求超时，请检查网络连接后重试');
      }
      if (error instanceof TypeError && error.message === 'Failed to fetch') {
        throw new Error('网络连接失败，请检查网络后重试');
      }
      throw error;
    });
}

/**
 * 上传 FormData（文件）。
 *
 * 不能直接用 `api()`：它会强制 `Content-Type: application/json`，
 * 而 multipart 必须让浏览器自己带 boundary。
 *
 * 此前上传图片走的是裸 `fetch('/api/messages/upload-image')`，**完全没有
 * Authorization 头**，而该路由在 `app.use('/api', authMiddleware)` 之后，
 * 所以图片上传在生产环境必然 401。
 */
export function apiUpload<T>(path: string, formData: FormData): Promise<T> {
  const token = getAuthToken();
  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const controller = new AbortController();
  // 文件上传给更长的超时
  const timeoutId = setTimeout(() => controller.abort(), 60000);

  return fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers,
    body: formData,
    signal: controller.signal,
  })
    .then(async (res) => {
      clearTimeout(timeoutId);
      if (!res.ok) {
        if (res.status === 401) {
          localStorage.removeItem(TOKEN_KEY);
          window.dispatchEvent(new CustomEvent('auth:unauthorized'));
          throw new Error('登录已过期，请重新登录');
        }
        const err = await res.json().catch(() => ({}));
        const message = [err.error, err.hint].filter(Boolean).join(' | ');
        throw new Error(message || `上传失败：${res.status}`);
      }
      return res.json() as Promise<T>;
    })
    .catch((error) => {
      clearTimeout(timeoutId);
      if (error.name === 'AbortError') throw new Error('上传超时，请检查网络后重试');
      if (error instanceof TypeError && error.message === 'Failed to fetch') {
        throw new Error('网络连接失败，请检查网络后重试');
      }
      throw error;
    });
}

export function fmtTime(input?: string | null) {
  if (!input) return '-';
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return input;
  return date.toLocaleString('zh-CN');
}
