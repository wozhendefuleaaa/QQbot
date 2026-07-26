/**
 * 云崽兼容层面板。
 *
 * 用户排查「为什么我的 Yunzai 插件没加载」时第一眼要看的东西：
 * 运行时根目录在哪、lib 垫片是否就位、插件包依赖装没装、apps 扫到了几个文件、
 * 渲染能力可不可用。
 */

import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  FolderTree,
  ImageIcon,
  Package,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { api } from '../../services/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

type ShimStatus = { file: string; present: boolean };

type YunzaiStatus = {
  root: string;
  pluginsDir: string;
  ready: boolean;
  shims: ShimStatus[];
  imports: Record<string, string>;
  configFiles: string[];
  rendererAvailable: boolean;
};

type YunzaiPackage = {
  name: string;
  path: string;
  hasPackageJson: boolean;
  hasNodeModules: boolean;
  dependencyCount: number;
  entryFile: string | null;
  appFiles: string[];
  loadedPluginIds: string[];
  hasResources: boolean;
};

function StatusPill({ ok, okText, failText }: { ok: boolean; okText: string; failText: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
        ok
          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
          : 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
      )}
    >
      {ok ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
      {ok ? okText : failText}
    </span>
  );
}

function PackageCard({ pkg }: { pkg: YunzaiPackage }) {
  const loaded = pkg.loadedPluginIds.length;
  const needsInstall = pkg.hasPackageJson && !pkg.hasNodeModules;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2 text-base">
              <Package className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="truncate">{pkg.name}</span>
            </CardTitle>
            <CardDescription className="mt-1 truncate font-mono text-xs">
              {pkg.entryFile ? `入口 ${pkg.entryFile}` : '无入口文件，按 apps/ 目录加载'}
            </CardDescription>
          </div>
          <StatusPill
            ok={loaded > 0}
            okText={`已加载 ${loaded}`}
            failText={needsInstall ? '待装依赖' : '未加载'}
          />
        </div>
      </CardHeader>

      <CardContent className="space-y-3 text-sm">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
          <div>
            <dt className="text-xs text-muted-foreground">依赖</dt>
            <dd>
              {pkg.hasPackageJson
                ? `${pkg.dependencyCount} 个 · ${pkg.hasNodeModules ? '已安装' : '未安装'}`
                : '无 package.json'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">apps 文件</dt>
            <dd>{pkg.appFiles.length} 个</dd>
          </div>
        </dl>

        {pkg.hasResources ? (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />带 resources/
            模板目录，渲染出图需要浏览器可用
          </p>
        ) : null}

        {pkg.appFiles.length > 0 ? (
          <details className="rounded-md border border-border/60 px-3 py-2">
            <summary className="cursor-pointer text-xs font-medium">
              apps 目录（{pkg.appFiles.length}）
            </summary>
            <ul className="mt-2 space-y-0.5 font-mono text-xs text-muted-foreground">
              {pkg.appFiles.map((file) => (
                <li key={file} className="truncate">
                  {file}
                </li>
              ))}
            </ul>
          </details>
        ) : null}

        {loaded > 0 ? (
          <div className="flex flex-wrap gap-1">
            {pkg.loadedPluginIds.map((id) => (
              <Badge key={id} variant="secondary" className="font-mono text-xs">
                {id}
              </Badge>
            ))}
          </div>
        ) : (
          <p className="text-xs text-amber-600 dark:text-amber-400">
            {needsInstall
              ? '依赖尚未安装，重启后会自动 npm install 并重试加载。'
              : '未加载到插件。检查入口是否导出了带 rule 数组的插件类，或查看系统日志中的加载错误。'}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export function YunzaiPanel() {
  const statusQuery = useQuery({
    queryKey: ['yunzaiStatus'],
    queryFn: () => api<YunzaiStatus>('/api/yunzai/status'),
  });

  const packagesQuery = useQuery({
    queryKey: ['yunzaiPackages'],
    queryFn: () => api<{ items: YunzaiPackage[] }>('/api/yunzai/packages'),
  });

  const refresh = () => {
    void statusQuery.refetch();
    void packagesQuery.refetch();
  };

  const status = statusQuery.data;
  const packages = packagesQuery.data?.items ?? [];
  const isLoading = statusQuery.isLoading || packagesQuery.isLoading;
  const error = statusQuery.error || packagesQuery.error;

  return (
    <div className="flex-1 space-y-6 overflow-auto p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">云崽兼容层</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            把未经修改的 Yunzai 插件包整个放进 plugins 目录即可，重启后自动加载。
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={refresh}
          disabled={isLoading}
          className="gap-2"
        >
          <RefreshCw className={cn('h-4 w-4', isLoading && 'animate-spin')} aria-hidden="true" />
          刷新
        </Button>
      </div>

      {error ? (
        <Card className="border-destructive/50">
          <CardContent className="flex items-center gap-3 py-4 text-sm">
            <XCircle className="h-5 w-5 text-destructive" aria-hidden="true" />
            <span>加载失败：{error instanceof Error ? error.message : String(error)}</span>
            <Button variant="outline" size="sm" onClick={refresh} className="ml-auto">
              重试
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {status ? (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">运行时</CardTitle>
            <CardDescription>
              插件通过 <code className="font-mono">../../../lib/plugins/plugin.js</code>{' '}
              引用框架，这些垫片文件由后端启动时自动生成。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill ok={status.ready} okText="垫片完整" failText="垫片缺失" />
              <StatusPill
                ok={status.rendererAvailable}
                okText="渲染可用"
                failText="渲染不可用（将降级为文本）"
              />
            </div>

            <dl className="space-y-2">
              <div>
                <dt className="text-xs text-muted-foreground">运行时根目录</dt>
                <dd className="break-all font-mono text-xs">{status.root}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">插件目录</dt>
                <dd className="break-all font-mono text-xs">{status.pluginsDir}</dd>
              </div>
            </dl>

            <div>
              <div className="mb-2 text-xs text-muted-foreground">框架垫片</div>
              <ul className="grid gap-1 sm:grid-cols-2">
                {status.shims.map((shim) => (
                  <li key={shim.file} className="flex items-center gap-1.5 font-mono text-xs">
                    {shim.present ? (
                      <CheckCircle2
                        className="h-3.5 w-3.5 shrink-0 text-emerald-500"
                        aria-label="已生成"
                      />
                    ) : (
                      <XCircle
                        className="h-3.5 w-3.5 shrink-0 text-destructive"
                        aria-label="缺失"
                      />
                    )}
                    <span className="truncate">{shim.file}</span>
                  </li>
                ))}
              </ul>
            </div>

            {Object.keys(status.imports).length > 0 ? (
              <div>
                <div className="mb-2 text-xs text-muted-foreground">
                  子路径映射（package.json imports）
                </div>
                <ul className="space-y-0.5 font-mono text-xs">
                  {Object.entries(status.imports).map(([key, value]) => (
                    <li key={key} className="truncate">
                      <span className="text-primary">{key}</span> → {value}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <div>
        <h2 className="mb-3 flex items-center gap-2 text-base font-semibold">
          <FolderTree className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          插件包（{packages.length}）
        </h2>

        {isLoading ? (
          <p className="text-sm text-muted-foreground">加载中…</p>
        ) : packages.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              <p>还没有云崽插件包。</p>
              <p className="mt-2">
                把插件包整个目录放到{' '}
                <code className="break-all font-mono text-xs">
                  {status?.pluginsDir ?? 'backend/yunzai/plugins'}
                </code>{' '}
                后重启即可。
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {packages.map((pkg) => (
              <PackageCard key={pkg.name} pkg={pkg} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
