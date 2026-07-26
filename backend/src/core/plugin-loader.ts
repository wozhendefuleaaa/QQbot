import { existsSync, promises as fs } from 'fs';
import path from 'path';
import { Plugin, PluginContext, MessageEvent, CommandDefinition } from './plugin-types.js';
import { addSystemLog, plugins as pluginRegistry, savePluginsToDisk } from './store.js';
import {
  isYunzaiPlugin,
  loadYunzaiPlugin,
  initYunzaiGlobals,
  convertYunzaiPlugin,
  ensureYunzaiRoot,
  getYunzaiPluginsDir,
} from './yunzai/index.js';
import { Handler } from './yunzai/handler.js';
import { loadPythonPlugin } from './python-adapter.js';
import {
  PLUGINS_DIR,
  sharedYunzaiBot,
  createPluginContext,
  ensurePluginsDir,
  registerCronJobs,
  ensurePluginRegistryEntry,
  persistPluginRegistryIfNeeded,
  loadedPlugins,
  setHelpCommandCache,
  buildYunzaiMessageEvent,
} from './plugin-core.js';
import { unloadPlugin } from './plugin-lifecycle.js';

/** 入口文件候选顺序；`package.json` 的 `main` 优先于这个列表 */
const ENTRY_FILE_CANDIDATES = [
  'index.js',
  'index.mjs',
  'index.cjs',
  'main.js',
  'main.mjs',
  'app.js',
  'app.mjs',
];
const LOADABLE_EXTENSIONS = ['.js', '.mjs', '.cjs'];

/** 记录每个插件在 Handler 总线上注册的命名空间，卸载时清理 */
const pluginHandlerNamespaces = new Map<string, string>();

async function registerLoadedPlugin(plugin: Plugin, ctx: PluginContext): Promise<boolean> {
  const registry = pluginRegistry.find((p) => p.id === plugin.id);
  if (registry && !registry.enabled) {
    addSystemLog('INFO', 'plugin', `插件已禁用，跳过加载: ${plugin.name}`);
    return false;
  }
  if (loadedPlugins.has(plugin.id)) await unloadPlugin(plugin.id);
  if (plugin.onLoad) await plugin.onLoad(ctx);
  registerCronJobs(plugin.id, plugin);
  loadedPlugins.set(plugin.id, plugin);
  const changed = ensurePluginRegistryEntry(plugin);
  await persistPluginRegistryIfNeeded(changed);
  setHelpCommandCache(null);
  return true;
}

function convertYunzaiPluginInstance(instance: any, pluginId: string): Plugin | null {
  if (!instance.rule || !Array.isArray(instance.rule)) return null;
  const convertedPlugin = convertYunzaiPlugin(instance, sharedYunzaiBot);

  const commands: CommandDefinition[] = convertedPlugin.commands.map((cmd) => ({
    name: cmd.name,
    description: cmd.description,
    // 保留 RegExp 的 flags：旧实现取 `.source` 丢掉了 /i 之类的修饰符
    pattern: typeof cmd.pattern === 'string' ? cmd.pattern : String(cmd.pattern),
    permission: cmd.permission,
    // rule.fnc 是方法名不是命令名，不能拿来当命令匹配
    patternOnly: true,
    // 云崽语义：返回 false 表示未处理，应继续传递
    passthroughOnFalse: true,
    handler: async (_args: string[], event: MessageEvent, ctx: PluginContext) => {
      const yunzaiEvent = buildYunzaiMessageEvent(
        event,
        ctx,
        event.inboundMsgId || event.message.id,
      );
      instance.e = yunzaiEvent;
      return cmd.handler(yunzaiEvent);
    },
  }));

  const eventHandlers = convertedPlugin.handlers.map((handlerDef) => ({
    event: handlerDef.event,
    handler: async (event: MessageEvent, ctx: PluginContext) => {
      const yunzaiEvent = buildYunzaiMessageEvent(
        event,
        ctx,
        event.inboundMsgId || event.message.id,
      );
      instance.e = yunzaiEvent;
      return handlerDef.handler(yunzaiEvent);
    },
  }));

  const cronJobs = convertedPlugin.tasks.map((task) => ({
    pattern: task.cron,
    handler: async () => {
      await task.handler();
    },
  }));

  if (commands.length === 0 && eventHandlers.length === 0 && cronJobs.length === 0) return null;

  const namespace = instance.namespace || pluginId;

  return {
    id: pluginId,
    name: instance.name || convertedPlugin.name || pluginId,
    version: '1.0.0',
    description: instance.dsc || convertedPlugin.description || '',
    enabled: true,
    priority: instance.priority || 5000,
    commands,
    eventHandlers,
    cronJobs,
    onLoad: async () => {
      addSystemLog('INFO', 'plugin', `[云崽] 插件初始化: ${instance.name || pluginId}`);

      // 把 plugin.handler[] 注册到真实的 Handler 总线。
      // 旧实现从不调用 Handler.add，`mys.req.err` 这类 key 被错误地当成
      // 消息事件名去匹配，永远不会触发。
      for (const h of convertedPlugin.handlers) {
        Handler.add({
          ns: namespace,
          key: h.key,
          fn: h.handler as (...args: unknown[]) => unknown,
          self: instance,
          priority: h.priority,
        });
      }
      if (convertedPlugin.handlers.length > 0) {
        pluginHandlerNamespaces.set(pluginId, namespace);
      }

      if (instance.init && typeof instance.init === 'function') {
        try {
          await instance.init();
        } catch (error) {
          addSystemLog('WARN', 'plugin', `插件初始化失败: ${instance.name || pluginId} - ${error}`);
        }
      }
    },
    dispose: async () => {
      const ns = pluginHandlerNamespaces.get(pluginId);
      if (ns) {
        for (const h of convertedPlugin.handlers) Handler.del(ns, h.key);
        pluginHandlerNamespaces.delete(pluginId);
      }
      if (typeof instance.destroy === 'function') await instance.destroy();
    },
  };
}

/** 从一个模块导出里挖出所有云崽插件实例 */
function extractYunzaiInstances(module: Record<string, unknown>): Array<[string, any]> {
  const found: Array<[string, any]> = [];
  // `export { apps }` 是云崽包入口的标准写法
  const sources: Array<Record<string, unknown>> =
    module.apps && typeof module.apps === 'object'
      ? [module.apps as Record<string, unknown>]
      : [module];

  // 同一个类常常同时以 default 和具名两种方式导出，只注册一次
  const seenClasses = new Set<unknown>();

  for (const source of sources) {
    for (const [exportName, exportedValue] of Object.entries(source)) {
      if (seenClasses.has(exportedValue)) continue;

      let instance: any = null;
      if (typeof exportedValue === 'function') {
        try {
          instance = new (exportedValue as new () => unknown)();
        } catch {
          continue;
        }
      } else if (exportedValue && typeof exportedValue === 'object') {
        instance = exportedValue;
      }
      if (!instance?.rule || !Array.isArray(instance.rule)) continue;

      seenClasses.add(exportedValue);
      // default 导出用类名做 id，避免出现 `<pkg>_default` 这种没有信息量的名字
      const id =
        exportName === 'default'
          ? typeof exportedValue === 'function'
            ? exportedValue.name || 'default'
            : 'default'
          : exportName;
      found.push([id, instance]);
    }
  }
  return found;
}

/**
 * 加载一个云崽插件文件里的**全部**插件。
 *
 * 旧实现在注册成功第一个插件后就 `return`，而一个 `apps/xxx.js` 导出多个
 * 插件类在云崽生态里非常常见 —— 后面的全被丢弃。
 */
async function loadYunzaiPluginFile(filePath: string, packageName: string): Promise<Plugin[]> {
  const loaded: Plugin[] = [];
  try {
    const module = await import(`${filePath}?t=${Date.now()}`);
    if (!(globalThis as { plugin?: unknown }).plugin) {
      addSystemLog('WARN', 'plugin', 'YunzaiPlugin 基类未定义');
      return loaded;
    }

    for (const [exportName, instance] of extractYunzaiInstances(module)) {
      const pluginId = `${packageName}_${exportName}`;
      const plugin = convertYunzaiPluginInstance(instance, pluginId);
      if (!plugin) continue;

      const registry = pluginRegistry.find((p) => p.id === plugin.id);
      if (registry && !registry.enabled) continue;

      const ctx = createPluginContext(plugin.id);
      if (await registerLoadedPlugin(plugin, ctx)) loaded.push(plugin);
    }
  } catch (error) {
    addSystemLog('ERROR', 'plugin', `加载云崽插件文件失败: ${filePath} - ${error}`);
  }
  return loaded;
}

/** 递归收集目录下所有可加载的 JS 文件（旧实现只扫一层） */
async function collectJsFiles(dir: string, depth = 0): Promise<string[]> {
  if (depth > 4 || !existsSync(dir)) return [];
  const out: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await collectJsFiles(full, depth + 1)));
    } else if (LOADABLE_EXTENSIONS.includes(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out.sort();
}

/** 异步安装依赖，不阻塞事件循环（旧实现用 execSync，启动时最多卡 120s/包） */
async function installPackageDeps(packageDir: string, packageName: string): Promise<void> {
  const { spawn } = await import('child_process');
  await new Promise<void>((resolve) => {
    const child = spawn(
      'npm',
      ['install', '--omit=dev', '--no-audit', '--no-fund', '--legacy-peer-deps'],
      {
        cwd: packageDir,
        env: { ...process.env },
        stdio: 'pipe',
      },
    );
    const timer = setTimeout(() => child.kill('SIGKILL'), 300000);
    let stderr = '';
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        addSystemLog(
          'WARN',
          'plugin',
          `插件包 ${packageName} 依赖安装失败(code=${code}): ${stderr.slice(-400)}`,
        );
      } else {
        addSystemLog('INFO', 'plugin', `插件包 ${packageName} 依赖安装完成`);
      }
      resolve();
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      addSystemLog('WARN', 'plugin', `插件包 ${packageName} 依赖安装启动失败: ${error.message}`);
      resolve();
    });
  });
}

/** 读 package.json 的 main 字段解析入口（旧实现完全忽略 main） */
async function resolveEntryFile(packageDir: string): Promise<string | null> {
  const pkgJsonPath = path.join(packageDir, 'package.json');
  if (existsSync(pkgJsonPath)) {
    try {
      const pkg = JSON.parse(await fs.readFile(pkgJsonPath, 'utf-8')) as {
        main?: string;
        exports?: unknown;
      };
      if (typeof pkg.main === 'string') {
        const mainPath = path.join(packageDir, pkg.main);
        if (existsSync(mainPath)) return mainPath;
      }
      if (typeof pkg.exports === 'string') {
        const exportPath = path.join(packageDir, pkg.exports);
        if (existsSync(exportPath)) return exportPath;
      }
    } catch {
      /* package.json 损坏时退回文件名探测 */
    }
  }

  for (const name of ENTRY_FILE_CANDIDATES) {
    const fp = path.join(packageDir, name);
    if (existsSync(fp)) return fp;
  }
  return null;
}

/**
 * 加载一个目录型插件包。
 *
 * 加载顺序对齐云崽官方 `getPlugins()`：
 *  - 有入口文件 → 用入口（入口导出 `apps` 时里面的插件全部加载）
 *  - 否则 → 递归遍历 `apps/`（官方只遍历一层，这里放宽到递归）
 *
 * 旧实现的问题：入口只要加载出 ≥1 个插件就完全跳过 `apps/`；`apps/` 只扫一层；
 * 忽略 package.json 的 main；npm install 用 execSync 阻塞事件循环。
 */
async function loadPluginPackage(packageDir: string): Promise<void> {
  const packageName = path.basename(packageDir);
  initYunzaiGlobals(sharedYunzaiBot);

  const pkgJsonPath = path.join(packageDir, 'package.json');
  const nodeModulesPath = path.join(packageDir, 'node_modules');
  if (existsSync(pkgJsonPath) && !existsSync(nodeModulesPath)) {
    addSystemLog('INFO', 'plugin', `插件包 ${packageName} 缺少依赖，正在安装…`);
    await installPackageDeps(packageDir, packageName);
  }

  const entryFile = await resolveEntryFile(packageDir);
  let loadedCount = 0;

  if (entryFile) {
    try {
      const loaded = await loadPluginFromFile(entryFile);
      loadedCount += Array.isArray(loaded) ? loaded.length : loaded ? 1 : 0;
    } catch (error) {
      addSystemLog('ERROR', 'plugin', `加载插件包入口失败 ${packageName}: ${error}`);
    }
  }

  // 入口没产出插件时，按云崽的目录约定遍历 apps/
  if (loadedCount === 0) {
    const appsDir = path.join(packageDir, 'apps');
    const files = existsSync(appsDir)
      ? await collectJsFiles(appsDir)
      : // 没有 apps/ 的包，官方会直接遍历包根下的 .js
        entryFile
        ? []
        : (await collectJsFiles(packageDir)).filter((f) => path.dirname(f) === packageDir);

    for (const file of files) {
      try {
        loadedCount += (await loadYunzaiPluginFile(file, packageName)).length;
      } catch (error) {
        addSystemLog('ERROR', 'plugin', `加载 ${path.relative(packageDir, file)} 失败: ${error}`);
      }
    }
  }

  if (loadedCount === 0) {
    addSystemLog('WARN', 'plugin', `插件包 ${packageName} 未加载到任何插件`);
  } else {
    addSystemLog('INFO', 'plugin', `插件包 ${packageName} 已加载 ${loadedCount} 个插件`);
  }
}

export async function loadPythonPluginFile(filePath: string): Promise<Plugin | null> {
  try {
    const ctx = createPluginContext(path.basename(filePath, '.py'));
    const plugin = await loadPythonPlugin(filePath, ctx);
    if (!plugin) return null;

    const registry = pluginRegistry.find((p) => p.id === plugin.id);
    if (registry && !registry.enabled) return null;
    if (loadedPlugins.has(plugin.id)) await unloadPlugin(plugin.id);
    if (plugin.onLoad) await plugin.onLoad(ctx);
    loadedPlugins.set(plugin.id, plugin);

    if (!registry) {
      pluginRegistry.unshift({
        id: plugin.id,
        name: plugin.name,
        enabled: true,
        version: plugin.version,
        description: plugin.description,
        updatedAt: new Date().toISOString(),
      });
      await savePluginsToDisk();
    }
    setHelpCommandCache(null);
    return plugin;
  } catch (error) {
    addSystemLog('ERROR', 'plugin', `加载 Python 插件失败: ${filePath} - ${error}`);
    return null;
  }
}

/** 扫描一个插件目录（内置目录或云崽根的 plugins/） */
async function scanPluginDir(dir: string): Promise<void> {
  if (!existsSync(dir)) return;
  const files = await fs.readdir(dir, { withFileTypes: true });
  for (const file of files) {
    if (file.name.startsWith('.') || file.name === 'node_modules') continue;
    const fullPath = path.join(dir, file.name);
    try {
      if (file.isDirectory()) {
        await loadPluginPackage(fullPath);
      } else if (
        file.isFile() &&
        ['.js', '.mjs', '.cjs', '.ts'].includes(path.extname(file.name))
      ) {
        await loadPluginFromFile(fullPath);
      } else if (file.isFile() && file.name.endsWith('.py')) {
        await loadPythonPluginFile(fullPath);
      }
    } catch (error) {
      addSystemLog('ERROR', 'plugin', `加载插件失败: ${file.name} - ${error}`);
    }
  }
}

export async function loadAllPlugins(): Promise<void> {
  await ensurePluginsDir();
  // 物化云崽运行时根目录，让真实插件包的 ../../../lib/... 能解析
  await ensureYunzaiRoot();
  initYunzaiGlobals(sharedYunzaiBot);

  loadedPlugins.clear();
  pluginHandlerNamespaces.clear();

  const seenIds = new Set<string>();
  for (let i = pluginRegistry.length - 1; i >= 0; i--) {
    const item = pluginRegistry[i];
    if (!item?.id || seenIds.has(item.id)) {
      pluginRegistry.splice(i, 1);
      continue;
    }
    seenIds.add(item.id);
  }

  // 内置插件目录 + 云崽插件根目录
  await scanPluginDir(PLUGINS_DIR);
  const yunzaiPluginsDir = getYunzaiPluginsDir();
  if (path.resolve(yunzaiPluginsDir) !== path.resolve(PLUGINS_DIR)) {
    await scanPluginDir(yunzaiPluginsDir);
  }

  await savePluginsToDisk();
  setHelpCommandCache(null);
  addSystemLog('INFO', 'plugin', `已加载 ${loadedPlugins.size} 个插件`);
}

export async function loadPluginFromFile(
  filePath: string,
  /** 内部使用：依赖安装后的重试标记，避免无限递归 */
  isRetry = false,
): Promise<Plugin | Plugin[] | null> {
  try {
    const module = await import(`${filePath}?t=${Date.now()}`);

    // ---- 云崽包入口：export { apps } / 一个文件多个插件类 ----
    // 必须先于单类分支判断：入口模块本身不是插件，
    // 但 isYunzaiPlugin(module) 会对它误判，随后在 loadYunzaiPlugin 里抛
    // "Cannot read properties of undefined (reading 'rule')"
    const yunzaiInstances = extractYunzaiInstances(module);
    if (yunzaiInstances.length > 0) {
      initYunzaiGlobals(sharedYunzaiBot);
      const packageName = path.basename(path.dirname(filePath));
      const plugins: Plugin[] = [];
      for (const [exportName, instance] of yunzaiInstances) {
        const pluginId = `${packageName}_${exportName}`;
        const plugin = convertYunzaiPluginInstance(instance, pluginId);
        if (!plugin) continue;
        const registry = pluginRegistry.find((p) => p.id === plugin.id);
        if (registry && !registry.enabled) continue;
        const ctx = createPluginContext(plugin.id);
        if (await registerLoadedPlugin(plugin, ctx)) plugins.push(plugin);
      }
      if (plugins.length > 0) {
        await savePluginsToDisk();
        setHelpCommandCache(null);
        return plugins;
      }
    }

    // ---- 云崽单类插件 ----
    if (isYunzaiPlugin(module.default) || isYunzaiPlugin(module)) {
      initYunzaiGlobals(sharedYunzaiBot);
      const emptyEvent = (await import('./yunzai/event.js')).createYunzaiEvent(
        { author: { id: '' }, content: '' },
        'default',
        async () => {},
      );
      const yunzaiPlugin = await loadYunzaiPlugin(filePath, sharedYunzaiBot, emptyEvent);
      if (yunzaiPlugin) {
        const pluginId = path.basename(filePath, path.extname(filePath));
        const plugin = convertYunzaiPluginInstance(yunzaiPlugin, pluginId);
        if (!plugin) return null;
        const registry = pluginRegistry.find((p) => p.id === plugin.id);
        if (registry && !registry.enabled) return null;
        const ctx = createPluginContext(plugin.id);
        return (await registerLoadedPlugin(plugin, ctx)) ? plugin : null;
      }
    }

    // ---- 标准插件 ----
    const plugin: Plugin =
      module.default || module.plugin || (module.id && module.name ? module : null);
    if (!plugin || !plugin.id || !plugin.name) return null;

    const registry = pluginRegistry.find((p) => p.id === plugin.id);
    if (registry && !registry.enabled) return null;
    const ctx = createPluginContext(plugin.id);
    return (await registerLoadedPlugin(plugin, ctx)) ? plugin : null;
  } catch (error) {
    const errorMessage = String(error);
    const isDependencyError =
      errorMessage.includes('Cannot find package') ||
      errorMessage.includes('MODULE_NOT_FOUND') ||
      errorMessage.includes('Error: Cannot find module');

    if (isDependencyError && !isRetry) {
      const pluginDir = path.dirname(filePath);
      const pkgJsonPath = path.join(pluginDir, 'package.json');
      if (existsSync(pkgJsonPath)) {
        addSystemLog('INFO', 'plugin', `检测到缺失依赖，正在为 ${path.basename(pluginDir)} 安装…`);
        await installPackageDeps(pluginDir, path.basename(pluginDir));
        try {
          // 装完依赖后重跑**完整**分派逻辑。
          // 旧实现的重试分支只认标准插件形态，云崽包装完依赖也永远恢复不了。
          return await loadPluginFromFile(filePath, true);
        } catch (retryError) {
          addSystemLog('ERROR', 'plugin', `依赖安装后重试仍失败: ${retryError}`);
          return null;
        }
      }
    }

    addSystemLog('ERROR', 'plugin', `加载插件失败: ${filePath} - ${error}`);
    return null;
  }
}
