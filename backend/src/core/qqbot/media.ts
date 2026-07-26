/**
 * QQ 官方富媒体上传。
 *
 * 旧实现（`messages.ts` 的 `uploadMedia`）把文件当 multipart 表单 POST 到
 * `/v2/{users|groups}/{id}/files`，并硬编码 `Content-Type: image/png`。
 * 官方接口实际要的是 **JSON body**：
 *
 *   { file_type: 1|2|3|4, url?: string, srv_send_msg: boolean,
 *     file_name?: string, upload_id?: string }
 *
 * 并且**没有 `file_data` 字段** —— 本地文件必须走分片上传
 * （upload_prepare → PUT 分片 → upload_part_finish → /files 合并）。
 * 因此旧实现只有「碰巧是 png 的图片」有机会成功，语音/视频/文件必然失败。
 *
 * 文档：develop/api-v2/server-inter/message/send-receive/rich-media.md
 *      develop/api-v2/server-inter/message/send-receive/chunked-upload.md
 */

import crypto from 'crypto';
import { authHeaders, fetchAccessToken, QQ_GATEWAY_API_BASE } from './auth.js';
import type { BotCredentials } from './types.js';

const BASE = QQ_GATEWAY_API_BASE.replace(/\/$/, '');

/** 官方 file_type 枚举 */
export const FileType = {
  IMAGE: 1,
  VIDEO: 2,
  VOICE: 3,
  FILE: 4,
} as const;
export type FileType = (typeof FileType)[keyof typeof FileType];

/** 段类型 → 官方 file_type */
export function segmentTypeToFileType(type: string): FileType {
  switch (type) {
    case 'image':
      return FileType.IMAGE;
    case 'video':
      return FileType.VIDEO;
    case 'record':
      return FileType.VOICE;
    default:
      return FileType.FILE;
  }
}

/**
 * 软限制：超过会被平台静默降级成「文件」类型。
 * 硬限制统一 200MB，超过直接报错。
 */
const SOFT_LIMITS: Record<FileType, number> = {
  [FileType.IMAGE]: 20 * 1024 * 1024,
  [FileType.VIDEO]: 30 * 1024 * 1024,
  [FileType.VOICE]: 20 * 1024 * 1024,
  [FileType.FILE]: 200 * 1024 * 1024,
};
const HARD_LIMIT = 200 * 1024 * 1024;

/** 官方用来做秒传去重的前 10002432 字节 */
const MD5_10M_LENGTH = 10002432;

export type UploadResult = {
  fileInfo: string;
  fileUuid?: string;
  /** 秒；0 表示永不过期 */
  ttl?: number;
  /** srv_send_msg=true 时返回的消息 id */
  messageId?: string;
  rawUrl?: string;
};

export type MediaScope = 'user' | 'group';

function filesPath(scope: MediaScope, targetId: string): string {
  return scope === 'group'
    ? `/v2/groups/${encodeURIComponent(targetId)}/files`
    : `/v2/users/${encodeURIComponent(targetId)}/files`;
}

function scopePath(scope: MediaScope, targetId: string, suffix: string): string {
  return scope === 'group'
    ? `/v2/groups/${encodeURIComponent(targetId)}/${suffix}`
    : `/v2/users/${encodeURIComponent(targetId)}/${suffix}`;
}

async function postJson<T>(
  credentials: BotCredentials,
  path: string,
  body: Record<string, unknown>,
): Promise<T> {
  const token = await fetchAccessToken(credentials);
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { ...authHeaders(credentials, token), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`富媒体接口失败 ${path}: HTTP ${res.status} ${detail.slice(0, 300)}`);
  }

  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

/**
 * 通过 URL 上传富媒体 —— 最常见的路径。
 *
 * 注意：`srv_send_msg=true` 会让平台**直接把消息发出去**，并消耗一次主动消息配额。
 * 我们默认 false，只取 `file_info`，再由调用方用 msg_type=7 发送（可带 msg_id 走被动回复）。
 */
export async function uploadMediaByUrl(
  credentials: BotCredentials,
  targetId: string,
  url: string,
  fileType: FileType,
  scope: MediaScope = 'user',
  options: { srvSendMsg?: boolean; fileName?: string } = {},
): Promise<UploadResult> {
  if (!/^https?:\/\//i.test(url)) {
    throw new Error(`富媒体 URL 必须以 http(s) 开头: ${url.slice(0, 80)}`);
  }

  const data = await postJson<{
    file_uuid?: string;
    file_info?: string;
    ttl?: number;
    id?: string;
  }>(credentials, filesPath(scope, targetId), {
    file_type: fileType,
    url,
    srv_send_msg: options.srvSendMsg ?? false,
    ...(options.fileName ? { file_name: options.fileName } : {}),
  });

  if (!data.file_info) throw new Error('富媒体上传响应缺少 file_info');
  return {
    fileInfo: data.file_info,
    fileUuid: data.file_uuid,
    ttl: data.ttl,
    messageId: data.id,
  };
}

type PreparePart = { index: number; presigned_url: string; block_size?: number | string };
type PrepareResponse = {
  upload_id: string;
  block_size?: number | string;
  parts?: PreparePart[];
  upload_config?: { concurrency?: number; retry_timeout?: number; retry_delay?: number };
};

function md5(buf: Buffer): string {
  return crypto.createHash('md5').update(buf).digest('hex');
}

/**
 * 通过本地 Buffer 上传富媒体（分片上传流程）。
 *
 * upload_prepare → 对每个分片 PUT 预签名地址 → upload_part_finish → /files 合并
 */
export async function uploadMediaByBuffer(
  credentials: BotCredentials,
  targetId: string,
  buffer: Buffer,
  fileName: string,
  fileType: FileType,
  scope: MediaScope = 'user',
): Promise<UploadResult> {
  if (buffer.length > HARD_LIMIT) {
    throw new Error(`文件超过 200MB 硬上限：${(buffer.length / 1024 / 1024).toFixed(1)}MB`);
  }

  // 超过软限制会被平台降级为「文件」，这里提前对齐，避免后续 file_info 场景不匹配
  const effectiveType = buffer.length > SOFT_LIMITS[fileType] ? FileType.FILE : fileType;

  const prepare = await postJson<PrepareResponse>(
    credentials,
    scopePath(scope, targetId, 'upload_prepare'),
    {
      file_type: effectiveType,
      file_name: fileName,
      file_size: String(buffer.length),
      md5: md5(buffer),
      sha1: crypto.createHash('sha1').update(buffer).digest('hex'),
      md5_10m: md5(buffer.subarray(0, Math.min(MD5_10M_LENGTH, buffer.length))),
    },
  );

  const parts = prepare.parts ?? [];
  // parts 为空表示服务端已秒传（md5_10m 命中），直接进合并
  if (parts.length > 0) {
    const defaultBlock = Number(prepare.block_size) || 5 * 1024 * 1024;
    const concurrency = Math.max(1, Number(prepare.upload_config?.concurrency) || 1);

    const jobs = parts.map((part) => async () => {
      const blockSize = Number(part.block_size) || defaultBlock;
      const start = part.index * blockSize;
      const chunk = buffer.subarray(start, Math.min(start + blockSize, buffer.length));

      const put = await fetch(part.presigned_url, { method: 'PUT', body: new Uint8Array(chunk) });
      if (!put.ok) {
        throw new Error(`分片 ${part.index} 上传失败: HTTP ${put.status}`);
      }

      await postJson(credentials, scopePath(scope, targetId, 'upload_part_finish'), {
        upload_id: prepare.upload_id,
        part_index: part.index,
        block_size: String(chunk.length),
        md5: md5(chunk),
      });
    });

    for (let i = 0; i < jobs.length; i += concurrency) {
      await Promise.all(jobs.slice(i, i + concurrency).map((job) => job()));
    }
  }

  const merged = await postJson<{
    file_uuid?: string;
    file_info?: string;
    ttl?: number;
    id?: string;
    raw_url?: string;
  }>(credentials, filesPath(scope, targetId), {
    file_type: effectiveType,
    upload_id: prepare.upload_id,
    file_name: fileName,
    srv_send_msg: false,
  });

  if (!merged.file_info) throw new Error('富媒体合并响应缺少 file_info');
  return {
    fileInfo: merged.file_info,
    fileUuid: merged.file_uuid,
    ttl: merged.ttl,
    messageId: merged.id,
    rawUrl: merged.raw_url,
  };
}
