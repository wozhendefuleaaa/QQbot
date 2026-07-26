/**
 * `lib/plugins/runtime.js` 的 `Runtime` 类。
 *
 * 云崽 v3 在分发每条消息前会 `await Runtime.init(e)`，把 `e.runtime` 挂上，
 * 插件随后用 `this.e.runtime.render(...)` 渲染、用 `e.runtime.user` 取用户数据。
 * 旧兼容层完全没有这个类，`import Runtime from '../../../lib/plugins/runtime.js'`
 * 会直接失败。
 *
 * MysInfo / NoteUser / MysUser / gsCfg 属于 `plugins/genshin` 生态，
 * 本平台不提供；对应属性保持 undefined，并在文档里明确列为边界。
 */

import { cfg } from './config.js';
import { common } from './common.js';
import { renderTemplate, renderHtml } from './renderer.js';
import { Handler } from './handler.js';
import type { YunzaiEvent } from './types.js';

export class Runtime {
  e: YunzaiEvent;
  _mysInfo: unknown = null;

  constructor(e: YunzaiEvent) {
    this.e = e;
  }

  get uid(): string | undefined {
    return (this.e as unknown as { user_id?: string }).user_id;
  }

  get user(): unknown {
    return (this.e as unknown as { user?: unknown }).user;
  }

  get cfg() {
    return cfg;
  }

  get common() {
    return common;
  }

  get puppeteer() {
    return { screenshot: renderTemplate, render: renderTemplate, renderHtml };
  }

  get handler() {
    return {
      has: (key: string) => Handler.has(key),
      call: async (key: string, e: unknown, args?: unknown) => Handler.call(key, e, args),
      callAll: async (key: string, e: unknown, args?: unknown) => Handler.call(key, e, args, true),
    };
  }

  /** 云崽的渲染入口：`this.e.runtime.render(plugin, tpl, data, cfg)` */
  async render(plugin: string, tpl: string, data: unknown = {}, renderCfg: unknown = {}) {
    return renderTemplate(plugin, tpl, data, { ...(renderCfg as object), e: this.e });
  }

  async initUser(): Promise<void> {
    /* 需要 MysInfo/NoteUser 生态，本平台不提供 */
  }

  /** 挂到事件上，返回 runtime 实例 */
  static async init(e: YunzaiEvent): Promise<Runtime> {
    const runtime = new Runtime(e);
    // 保留 createYunzaiEvent 已经挂好的 runtime 字段（两者接口一致），
    // 只在缺失时补上，避免覆盖掉已绑定的 transport 能力
    if (!e.runtime) {
      (e as unknown as { runtime: unknown }).runtime = runtime;
    }
    await runtime.initUser();
    return runtime;
  }
}

export default Runtime;
