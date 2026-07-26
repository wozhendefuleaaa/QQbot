/**
 * 统一消息段模型。
 *
 * 所有平台适配器（QQ 官方 Gateway、OneBot v11）在入站时把原始 payload
 * 归一化成 `MessageSegment[]`，出站时再由各自的 sender 编排回平台格式。
 */

export * from './segment.js';
export * from './plain.js';
export * from './cq.js';
