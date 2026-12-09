import { memo, useEffect, useState } from 'react';
import {
  RiCloseLine,
  RiComputerLine,
  RiExternalLinkLine,
  RiGlobalLine,
  RiRefreshLine,
  RiSmartphoneLine,
  RiTabletLine,
} from '@remixicon/react';

import { openExternalUrl } from '@/api/bridge';
import { Button } from '@/components/base/buttons/button';
import { InputBase } from '@/components/base/input/input';
import { cx } from '@/utils/cx';

export type ViewportMode = 'desktop' | 'tablet' | 'mobile';

const PREVIEW_PRESETS = ['http://127.0.0.1:5173', 'http://127.0.0.1:3000', 'http://127.0.0.1:8000'];

function encodeBase64UrlUtf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function buildLocalPreviewUrl(projectRoot: string, relPath: string): string {
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const encodedRel = cleanRel
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `https://omni-workbench.local/desktop/preview/${encodeBase64UrlUtf8(projectRoot)}/${encodedRel}`;
}

export interface PreviewPaneProps {
  activeUrl: string;
  localDoc: { title: string; url: string } | null;
  isSplit?: boolean;
  isDragging?: boolean;
  onCloseSplit?: () => void;
  onNavigateUrl: (url: string) => void;
  onClearLocalDoc: () => void;
}

export const PreviewPane = memo(function PreviewPane({
  activeUrl,
  localDoc,
  isSplit = false,
  isDragging = false,
  onCloseSplit,
  onNavigateUrl,
  onClearLocalDoc,
}: PreviewPaneProps) {
  const [urlInput, setUrlInput] = useState(activeUrl || 'http://127.0.0.1:5173');
  const [viewport, setViewport] = useState<ViewportMode>('desktop');
  const [reloadKey, setReloadKey] = useState(0);
  const [iframeReady, setIframeReady] = useState(true);

  // Sync address bar input whenever activeUrl changes (e.g. switching projects in Keep-Alive mode)
  useEffect(() => {
    setUrlInput(activeUrl || 'http://127.0.0.1:5173');
  }, [activeUrl]);

  const effectiveSrc = localDoc ? localDoc.url : activeUrl;

  useEffect(() => {
    if (!effectiveSrc) return;
    setIframeReady(false);
    const t = window.setTimeout(() => setIframeReady(true), 450);
    return () => window.clearTimeout(t);
  }, [effectiveSrc, reloadKey]);

  const submitUrl = (raw?: string) => {
    const target = (raw ?? urlInput).trim();
    if (!target) return;
    onClearLocalDoc();
    setUrlInput(target);
    onNavigateUrl(target);
    setReloadKey((k) => k + 1);
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default shadow-card">
      {/* Compact Browser Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-separator-border bg-background-secondary-default/40 px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <InputBase
            value={localDoc ? `本地文件 · ${localDoc.title}` : urlInput}
            onChange={(e) => {
              if (localDoc) onClearLocalDoc();
              setUrlInput(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitUrl();
            }}
            placeholder="http://127.0.0.1:5173"
            className="h-7.5 min-w-[140px] flex-1 py-0 font-mono text-[12px]"
          />
          <Button variant="primary" size="xs" onClick={() => submitUrl()}>
            打开
          </Button>
          <Button
            variant="ghost"
            size="xs"
            iconOnly
            leadingIcon={RiRefreshLine}
            aria-label="刷新预览"
            title="刷新页面"
            onClick={() => setReloadKey((k) => k + 1)}
          />
          {!localDoc && activeUrl && (
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiExternalLinkLine}
              aria-label="在系统浏览器打开"
              title="在系统默认浏览器中打开"
              onClick={() => void openExternalUrl(activeUrl)}
            />
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* Quick Localhost Presets */}
          <div className="hidden items-center gap-1 lg:flex">
            {PREVIEW_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => submitUrl(preset)}
                className={cx(
                  'rounded-md border px-2 py-0.5 font-mono text-[10.5px] transition',
                  !localDoc && activeUrl === preset
                    ? 'border-text-primary/30 bg-background-primary-default font-semibold text-text-primary'
                    : 'border-separator-border bg-background-primary-default/60 text-text-secondary hover:text-text-primary'
                )}
              >
                {preset.replace('http://127.0.0.1:', ':')}
              </button>
            ))}
          </div>

          {/* Device Viewport Switcher */}
          <div className="flex items-center gap-0.5 rounded-lg border border-separator-border bg-background-primary-default/80 p-0.5">
            {(
              [
                { id: 'desktop', label: '桌面 (100%)', icon: RiComputerLine },
                { id: 'tablet', label: '平板 (768px)', icon: RiTabletLine },
                { id: 'mobile', label: '手机 (390px)', icon: RiSmartphoneLine },
              ] as const
            ).map((vp) => {
              const Icon = vp.icon;
              const active = viewport === vp.id;
              return (
                <button
                  key={vp.id}
                  type="button"
                  title={vp.label}
                  aria-label={vp.label}
                  onClick={() => setViewport(vp.id)}
                  className={cx(
                    'flex size-6 items-center justify-center rounded-md transition',
                    active ? 'nav-item-active text-text-primary' : 'text-text-secondary hover:text-text-primary'
                  )}
                >
                  <Icon className="size-3.5" />
                </button>
              );
            })}
          </div>

          {isSplit && onCloseSplit && (
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiCloseLine}
              aria-label="关闭分屏预览"
              title="关闭右侧分屏预览 (Ctrl+\)"
              onClick={onCloseSplit}
            />
          )}
        </div>
      </div>

      {/* Responsive Stage Canvas */}
      <div
        className={cx(
          'flex min-h-0 flex-1 items-stretch justify-center overflow-auto bg-background-secondary-default/40',
          viewport !== 'desktop' && 'p-4'
        )}
      >
        {effectiveSrc ? (
          <div
            className={cx(
              'h-full overflow-hidden bg-background-primary-default',
              viewport === 'desktop'
                ? 'w-full'
                : viewport === 'tablet'
                  ? 'w-[768px] max-w-full rounded-2xl border border-separator-border shadow-lg'
                  : 'w-[390px] max-w-full rounded-[28px] border border-separator-border shadow-lg'
            )}
          >
            <iframe
              key={reloadKey}
              title={localDoc?.title || '本地服务预览'}
              src={effectiveSrc}
              onLoad={() => setIframeReady(true)}
              className={cx(
                'h-full w-full border-0 bg-transparent transition-opacity duration-150',
                iframeReady ? 'opacity-100' : 'opacity-0',
                isDragging && 'pointer-events-none'
              )}
            />
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2.5 px-6 text-center text-[13px] text-text-secondary">
            <RiGlobalLine className="size-9 opacity-30" />
            <div className="font-medium text-text-primary">独立浏览器预览（切换视图自动保活）</div>
            <p className="max-w-sm text-[12px] leading-relaxed">
              点击上方 <code className="font-mono">:5173</code> / <code className="font-mono">:3000</code> 连接本地开发服务，或在地址栏输入任意本机端口地址。
            </p>
          </div>
        )}
      </div>
    </div>
  );
});
