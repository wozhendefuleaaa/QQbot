/**
 * 云崽运行时根目录。
 *
 * 真实的 Yunzai 插件靠**相对路径**引用框架：
 *   plugins/<pkg>/apps/x.js  →  import plugin from '../../../lib/plugins/plugin.js'
 *
 * 也就是说插件必须位于 `<root>/plugins/<pkg>/`，且 `<root>/lib/` 真实存在于磁盘上。
 * 本仓库此前没有 `lib/` 目录，所以任何真实插件包都会在 import 阶段就
 * `ERR_MODULE_NOT_FOUND`（`plugin-loader.ts` 把错误吞掉，只留一行日志）。
 * `globalThis.plugin` 的注入救不了这种情况 —— 插件是 import，不是读全局。
 */

import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** backend/ 目录 */
function backendRoot(): string {
  // 源码运行时是 backend/src/core/yunzai，编译后是 backend/dist/core/yunzai
  return path.resolve(__dirname, '..', '..', '..');
}

/**
 * 云崽运行时根。可用 `YUNZAI_ROOT` 覆盖（例如挂载到持久化卷）。
 * 默认 `backend/yunzai`。
 */
export function getYunzaiRoot(): string {
  return process.env.YUNZAI_ROOT
    ? path.resolve(process.env.YUNZAI_ROOT)
    : path.join(backendRoot(), 'yunzai');
}

export function getYunzaiPluginsDir(): string {
  return path.join(getYunzaiRoot(), 'plugins');
}

export function getYunzaiLibDir(): string {
  return path.join(getYunzaiRoot(), 'lib');
}

export function getYunzaiConfigDir(): string {
  return path.join(getYunzaiRoot(), 'config');
}

export function getYunzaiDataDir(): string {
  return path.join(getYunzaiRoot(), 'data');
}

export function getYunzaiTempDir(): string {
  return path.join(getYunzaiRoot(), 'temp');
}

export function getYunzaiResourcesDir(): string {
  return path.join(getYunzaiRoot(), 'resources');
}

/**
 * 编译产物目录，`lib/` 垫片会 re-export 这里的实现。
 * 源码模式（tsx watch）下指向 `backend/dist`，因此开发时需要先构建一次；
 * 找不到 dist 时垫片会回退到运行时注入的全局对象。
 */
export function getCompiledCoreDir(): string {
  return path.join(backendRoot(), 'dist', 'core');
}
