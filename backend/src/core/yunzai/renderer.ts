/**
 * 云崽渲染管线：art-template 模板 → HTML → puppeteer 截图 → image 段。
 *
 * 旧实现的 `e.runtime.render` 只是 `console.log` 一行然后 `return null`，
 * `this.renderImg()` 转发到它，所以所有渲染类插件（miao-plugin 一类）
 * 都只能静默失败。
 *
 * 浏览器不可用时降级为返回 null，调用方会退回文本，不会让整个进程崩。
 */

import { existsSync } from 'fs';
import fs from 'fs/promises';
import path from 'path';
import type { Browser, Page } from 'puppeteer';
import { addSystemLog } from '../store.js';
import { getYunzaiRoot } from './paths.js';
import { seg, type ImageSegment } from '../message/segment.js';

let browserPromise: Promise<Browser | null> | null = null;
let browser: Browser | null = null;
/** 连续启动失败若干次后不再重试，避免每条消息都卡几秒 */
let launchFailures = 0;
const MAX_LAUNCH_FAILURES = 3;

function chromiumExecutablePath(): string | undefined {
  // 容器里常见的几个位置；Playwright 镜像会设置 PLAYWRIGHT_BROWSERS_PATH
  const candidates = [
    process.env.PUPPETEER_EXECUTABLE_PATH,
    process.env.CHROME_PATH,
    process.env.PLAYWRIGHT_BROWSERS_PATH
      ? path.join(process.env.PLAYWRIGHT_BROWSERS_PATH, 'chromium')
      : undefined,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ].filter((x): x is string => !!x);

  return candidates.find((p) => existsSync(p));
}

async function launchBrowser(): Promise<Browser | null> {
  if (launchFailures >= MAX_LAUNCH_FAILURES) return null;
  try {
    const puppeteer = await import('puppeteer');
    const executablePath = chromiumExecutablePath();
    const launched = await puppeteer.default.launch({
      headless: true,
      executablePath,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--font-render-hinting=none',
      ],
    });
    launchFailures = 0;
    addSystemLog(
      'INFO',
      'plugin',
      `[云崽渲染] 浏览器已启动${executablePath ? ` (${executablePath})` : ''}`,
    );
    return launched;
  } catch (error) {
    launchFailures += 1;
    addSystemLog(
      'WARN',
      'plugin',
      `[云崽渲染] 浏览器启动失败（第 ${launchFailures} 次），渲染类插件将降级为文本: ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  }
}

async function getBrowser(): Promise<Browser | null> {
  if (browser?.connected) return browser;
  if (!browserPromise) {
    browserPromise = launchBrowser().then((b) => {
      browser = b;
      browserPromise = null;
      // 浏览器意外退出时清空缓存，下次调用重新启动
      b?.on('disconnected', () => {
        browser = null;
      });
      return b;
    });
  }
  return browserPromise;
}

export async function closeRenderer(): Promise<void> {
  try {
    await browser?.close();
  } catch {
    /* 关闭已崩溃的浏览器会报错，忽略 */
  }
  browser = null;
  browserPromise = null;
}

export type RenderConfig = {
  /** 截图元素选择器，默认 body */
  selector?: string;
  /** 截图类型 */
  imgType?: 'png' | 'jpeg';
  quality?: number;
  /** 视口宽高 */
  width?: number;
  height?: number;
  /** 缩放 */
  scale?: number;
  /** 直接返回 base64 而不是段 */
  retType?: 'default' | 'base64';
  /** 模板根目录，默认 <yunzaiRoot>/plugins/<plugin> */
  tplRoot?: string;
  /** 云崽会把事件塞进 cfg.e */
  e?: unknown;
};

/**
 * 解析模板文件路径。
 * 云崽的调用形如 `render('genshin', 'html/xxx/xxx', data)`，
 * 实际文件在 `<root>/plugins/<plugin>/resources/<tpl>.html`。
 */
async function resolveTemplatePath(
  plugin: string,
  tpl: string,
  tplRoot?: string,
): Promise<string | null> {
  const root = getYunzaiRoot();
  const withExt = tpl.endsWith('.html') ? tpl : `${tpl}.html`;

  const candidates = [
    tplRoot ? path.join(tplRoot, withExt) : null,
    path.join(root, 'plugins', plugin, 'resources', withExt),
    path.join(root, 'plugins', plugin, withExt),
    path.join(root, 'resources', plugin, withExt),
    path.isAbsolute(withExt) ? withExt : null,
  ].filter((x): x is string => !!x);

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * 渲染模板并截图。
 *
 * @returns image 段；渲染不可用时返回 null，调用方应降级为文本
 */
export async function renderTemplate(
  plugin: string,
  tpl: string,
  data: unknown = {},
  config: unknown = {},
): Promise<ImageSegment | string | null> {
  const cfg = (config || {}) as RenderConfig;

  const tplPath = await resolveTemplatePath(plugin, tpl, cfg.tplRoot);
  if (!tplPath) {
    addSystemLog('WARN', 'plugin', `[云崽渲染] 找不到模板: ${plugin}/${tpl}`);
    return null;
  }

  const page = await newPage();
  if (!page) return null;

  try {
    const artTemplate = (await import('art-template')).default;
    const source = await fs.readFile(tplPath, 'utf-8');

    // 模板里的相对资源路径要相对模板文件本身解析
    const html = artTemplate.render(source, {
      ...(data as Record<string, unknown>),
      _res_path: path.dirname(tplPath).replace(/\\/g, '/'),
      pluResPath: path.dirname(tplPath).replace(/\\/g, '/'),
    });

    await page.setViewport({
      width: cfg.width ?? 800,
      height: cfg.height ?? 600,
      deviceScaleFactor: cfg.scale ?? 1,
    });

    // 先 goto 模板文件所在位置，让 html 里的相对资源路径能解析
    await page.goto(`file://${tplPath}`, { waitUntil: 'domcontentloaded' });
    await page.setContent(html, { waitUntil: 'load', timeout: 30000 });
    // 等字体与图片就绪，否则截图可能是半成品
    await page.evaluate(() => document.fonts?.ready).catch(() => undefined);

    const target = cfg.selector ? await page.$(cfg.selector) : await page.$('body');
    if (!target) {
      addSystemLog('WARN', 'plugin', `[云崽渲染] 选择器未命中: ${cfg.selector || 'body'}`);
      return null;
    }

    const buffer = (await target.screenshot({
      type: cfg.imgType ?? 'png',
      ...(cfg.imgType === 'jpeg' ? { quality: cfg.quality ?? 90 } : {}),
    })) as Buffer;

    const base64 = `base64://${Buffer.from(buffer).toString('base64')}`;
    if (cfg.retType === 'base64') return base64;

    return seg.image(base64, { summary: `${plugin}/${tpl}` }) as ImageSegment;
  } catch (error) {
    addSystemLog(
      'ERROR',
      'plugin',
      `[云崽渲染] 渲染失败 ${plugin}/${tpl}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  } finally {
    await page.close().catch(() => {
      /* 页面可能已随浏览器崩溃一起消失 */
    });
  }
}

async function newPage(): Promise<Page | null> {
  const b = await getBrowser();
  if (!b) return null;
  try {
    return await b.newPage();
  } catch (error) {
    addSystemLog(
      'WARN',
      'plugin',
      `[云崽渲染] 创建页面失败: ${error instanceof Error ? error.message : String(error)}`,
    );
    browser = null;
    return null;
  }
}

/** 渲染能力探测，供 WebUI 显示 */
export async function isRendererAvailable(): Promise<boolean> {
  if (launchFailures >= MAX_LAUNCH_FAILURES) return false;
  return (await getBrowser()) !== null;
}

/** 直接把一段 HTML 截图，供不用模板的插件使用 */
export async function renderHtml(
  html: string,
  config: RenderConfig = {},
): Promise<ImageSegment | null> {
  const page = await newPage();
  if (!page) return null;
  try {
    await page.setViewport({
      width: config.width ?? 800,
      height: config.height ?? 600,
      deviceScaleFactor: config.scale ?? 1,
    });
    await page.setContent(html, { waitUntil: 'load', timeout: 30000 });
    await page.evaluate(() => document.fonts?.ready).catch(() => undefined);
    const target = config.selector ? await page.$(config.selector) : await page.$('body');
    if (!target) return null;
    const buffer = (await target.screenshot({ type: config.imgType ?? 'png' })) as Buffer;
    return seg.image(`base64://${Buffer.from(buffer).toString('base64')}`) as ImageSegment;
  } catch (error) {
    addSystemLog(
      'ERROR',
      'plugin',
      `[云崽渲染] HTML 渲染失败: ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  } finally {
    await page.close().catch(() => {
      /* 忽略 */
    });
  }
}
