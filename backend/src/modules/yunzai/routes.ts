/**
 * 云崽运行时状态 API。
 *
 * 供 WebUI 展示：运行时根目录、lib 垫片是否就位、已放入的插件包、
 * 依赖安装状态、渲染能力探测。用户排查「为什么我的 Yunzai 插件没加载」
 * 时第一眼要看的就是这些。
 */

import { Express } from 'express';
import { existsSync } from 'fs';
import fs from 'fs/promises';
import path from 'path';
import {
  getYunzaiRoot,
  getYunzaiPluginsDir,
  getYunzaiLibDir,
  getYunzaiConfigDir,
  isRendererAvailable,
} from '../../core/yunzai/index.js';
import { getLoadedPlugins } from '../../core/plugin-lifecycle.js';
import { asyncHandler } from '../../core/middleware/error-handler.js';

/** 真实 Yunzai 插件会 import 的框架文件 */
const REQUIRED_SHIMS = [
  'plugins/plugin.js',
  'plugins/loader.js',
  'plugins/runtime.js',
  'common/common.js',
  'config/config.js',
  'puppeteer/puppeteer.js',
  'index.js',
];

export type YunzaiPackageInfo = {
  name: string;
  path: string;
  hasPackageJson: boolean;
  hasNodeModules: boolean;
  /** package.json 里声明的依赖数量 */
  dependencyCount: number;
  entryFile: string | null;
  /** apps/ 下的插件文件（递归） */
  appFiles: string[];
  /** 已成功加载并注册的插件 id */
  loadedPluginIds: string[];
  /** 是否带 resources/ 模板目录（渲染类插件的特征） */
  hasResources: boolean;
};

async function collectAppFiles(dir: string, base: string, depth = 0): Promise<string[]> {
  if (depth > 4 || !existsSync(dir)) return [];
  const out: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await collectAppFiles(full, base, depth + 1)));
    } else if (['.js', '.mjs', '.cjs'].includes(path.extname(entry.name))) {
      out.push(path.relative(base, full));
    }
  }
  return out.sort();
}

async function resolveEntry(packageDir: string): Promise<string | null> {
  const pkgJson = path.join(packageDir, 'package.json');
  if (existsSync(pkgJson)) {
    try {
      const pkg = JSON.parse(await fs.readFile(pkgJson, 'utf-8')) as { main?: string };
      if (pkg.main && existsSync(path.join(packageDir, pkg.main))) return pkg.main;
    } catch {
      /* package.json 损坏时退回文件名探测 */
    }
  }
  for (const name of ['index.js', 'index.mjs', 'main.js', 'app.js']) {
    if (existsSync(path.join(packageDir, name))) return name;
  }
  return null;
}

export function registerYunzaiRoutes(app: Express) {
  /**
   * @openapi
   * /api/yunzai/status:
   *   get:
   *     summary: 云崽运行时状态
   *     tags: [Yunzai]
   *     responses:
   *       200:
   *         description: 运行时根目录、垫片完整性与渲染能力
   */
  app.get(
    '/api/yunzai/status',
    asyncHandler(async (_req, res) => {
      const root = getYunzaiRoot();
      const libDir = getYunzaiLibDir();

      const shims = REQUIRED_SHIMS.map((relative) => ({
        file: `lib/${relative}`,
        present: existsSync(path.join(libDir, relative)),
      }));

      let imports: Record<string, string> = {};
      const pkgPath = path.join(root, 'package.json');
      if (existsSync(pkgPath)) {
        try {
          const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf-8')) as {
            imports?: Record<string, string>;
          };
          imports = pkg.imports || {};
        } catch {
          /* 忽略损坏的 package.json */
        }
      }

      const configDir = path.join(getYunzaiConfigDir(), 'config');
      const configFiles = existsSync(configDir)
        ? (await fs.readdir(configDir)).filter((f) => f.endsWith('.yaml'))
        : [];

      res.json({
        root,
        pluginsDir: getYunzaiPluginsDir(),
        ready: shims.every((s) => s.present),
        shims,
        imports,
        configFiles,
        // 渲染能力探测会尝试启动浏览器，失败时不抛异常
        rendererAvailable: await isRendererAvailable(),
      });
    })
  );

  /**
   * @openapi
   * /api/yunzai/packages:
   *   get:
   *     summary: 已放入云崽 plugins 目录的插件包
   *     tags: [Yunzai]
   */
  app.get(
    '/api/yunzai/packages',
    asyncHandler(async (_req, res) => {
      const pluginsDir = getYunzaiPluginsDir();
      if (!existsSync(pluginsDir)) {
        res.json({ items: [] });
        return;
      }

      const loaded = getLoadedPlugins();
      const entries = await fs.readdir(pluginsDir, { withFileTypes: true });
      const items: YunzaiPackageInfo[] = [];

      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue;

        const packageDir = path.join(pluginsDir, entry.name);
        const pkgJsonPath = path.join(packageDir, 'package.json');
        let dependencyCount = 0;
        if (existsSync(pkgJsonPath)) {
          try {
            const pkg = JSON.parse(await fs.readFile(pkgJsonPath, 'utf-8')) as {
              dependencies?: Record<string, string>;
            };
            dependencyCount = Object.keys(pkg.dependencies || {}).length;
          } catch {
            /* 忽略 */
          }
        }

        items.push({
          name: entry.name,
          path: packageDir,
          hasPackageJson: existsSync(pkgJsonPath),
          hasNodeModules: existsSync(path.join(packageDir, 'node_modules')),
          dependencyCount,
          entryFile: await resolveEntry(packageDir),
          appFiles: await collectAppFiles(path.join(packageDir, 'apps'), packageDir),
          // 加载器用 `<包名>_<导出名>` 作为插件 id
          loadedPluginIds: loaded
            .filter((p) => p.id.startsWith(`${entry.name}_`))
            .map((p) => p.id),
          hasResources: existsSync(path.join(packageDir, 'resources')),
        });
      }

      res.json({ items });
    })
  );
}
