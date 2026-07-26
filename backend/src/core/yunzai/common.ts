/**
 * `lib/common/common.js` 的实现。
 *
 * 语义照搬 Yunzai v3 官方实现：`sleep` / `relpyPrivate` / `downFile` /
 * `makeForwardMsg` / `mkdirs`。旧兼容层完全没有这个模块，任何
 * `import common from '../../../lib/common/common.js'` 都直接失败。
 */

import { createWriteStream, existsSync, mkdirSync } from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import { addSystemLog } from '../store.js';
import type { SegmentType } from './types.js';

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function mkdirs(dirname: string): boolean {
  if (existsSync(dirname)) return true;
  mkdirSync(dirname, { recursive: true });
  return true;
}

/** 给好友发私聊消息 */
export async function relpyPrivate(
  userId: string | number,
  msg: unknown,
  uin?: string | number,
): Promise<unknown> {
  const bot = (globalThis as Record<string, any>).Bot;
  if (!bot) return null;
  const target = uin && bot[uin] ? bot[uin] : bot;
  try {
    return await target.pickUser(String(userId)).sendMsg(msg);
  } catch (error) {
    addSystemLog('WARN', 'plugin', `[云崽] relpyPrivate 失败: ${error}`);
    return null;
  }
}

/** 下载文件到本地 */
export async function downFile(
  fileUrl: string,
  savePath: string,
  param: RequestInit = {},
): Promise<boolean> {
  try {
    mkdirs(path.dirname(savePath));
    const response = await fetch(fileUrl, param);
    if (!response.ok || !response.body) {
      addSystemLog('WARN', 'plugin', `[云崽] 下载失败 HTTP ${response.status}: ${fileUrl}`);
      return false;
    }
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(savePath));
    return true;
  } catch (error) {
    addSystemLog('ERROR', 'plugin', `[云崽] 下载文件错误: ${error}`);
    return false;
  }
}

type ForwardNodeInput = {
  user_id?: string | number;
  nickname?: string;
  message?: unknown;
};

/**
 * 制作合并转发。
 *
 * 官方实现会优先调用 `e.group.makeForwardMsg` / `e.friend.makeForwardMsg`，
 * 都不可用时退化为把消息用换行拼起来 —— 这里保持一致。
 */
export async function makeForwardMsg(
  e:
    | {
        isGroup?: boolean;
        user_id?: string;
        sender?: { card?: string };
        bot?: unknown;
        group?: { makeForwardMsg?: (m: unknown[]) => unknown };
        friend?: { makeForwardMsg?: (m: unknown[]) => unknown };
      }
    | undefined,
  msg: unknown[] = [],
  dec = '',
  msgsscr = false,
): Promise<unknown> {
  const messages = Array.isArray(msg) ? msg : [msg];
  const bot = (globalThis as Record<string, any>).Bot;

  const nickname = msgsscr ? e?.sender?.card || e?.user_id : bot?.nickname;
  const userId = msgsscr ? e?.user_id : bot?.uin;

  const nodes: ForwardNodeInput[] = messages
    .filter((m) => m !== null && m !== undefined && m !== '')
    .map((message) => ({ user_id: userId, nickname, message }));

  try {
    if (e?.group?.makeForwardMsg) return await e.group.makeForwardMsg(nodes);
    if (e?.friend?.makeForwardMsg) return await e.friend.makeForwardMsg(nodes);
  } catch (error) {
    addSystemLog('WARN', 'plugin', `[云崽] makeForwardMsg 失败: ${error}`);
  }

  // 平台不支持合并转发时，返回一个 forward 段，由发送层决定如何降级
  const segment: SegmentType = {
    type: 'forward',
    data: nodes,
    dec,
  } as unknown as SegmentType;
  return segment;
}

export const common = { sleep, relpyPrivate, downFile, makeForwardMsg, mkdirs };
export default common;
