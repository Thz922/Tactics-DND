import type { ButtonHTMLAttributes, ReactNode } from 'react';

import { PixelScrollArea } from './PixelScrollArea.tsx';

export function PixelPanel({
  title,
  actions,
  children,
  className = '',
  testId,
  scrollable = true,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  testId?: string;
  /** 默认正文独立滚动；父级已是滚动区域时传 false 以免出现嵌套滚动条。 */
  scrollable?: boolean;
}) {
  return (
    <section className={`pixel-panel ${className}`} data-testid={testId}>
      {title !== undefined || actions !== undefined ? (
        <header className="pixel-panel-head">
          {title !== undefined ? <h2 className="pixel-panel-title">{title}</h2> : <span />}
          {actions ? <div className="pixel-panel-actions">{actions}</div> : null}
        </header>
      ) : null}
      {scrollable ? (
        <PixelScrollArea className="pixel-panel-body" axis="vertical">
          {children}
        </PixelScrollArea>
      ) : (
        <div className="pixel-panel-body pixel-panel-body-plain">{children}</div>
      )}
    </section>
  );
}

export function PixelButton({
  variant = 'ghost',
  active = false,
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'ghost' | 'danger' | 'nav';
  active?: boolean;
}) {
  return (
    <button
      type="button"
      className={`pixel-btn pixel-btn-${variant}${active ? ' is-active' : ''} ${className}`}
      {...props}
    />
  );
}

export interface PixelTab {
  id: string;
  label: string;
  hint?: string;
}

export function PixelTabs({
  tabs,
  value,
  onChange,
}: {
  tabs: PixelTab[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="pixel-tabs" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tab.id === value}
          className={`pixel-tab${tab.id === value ? ' is-active' : ''}`}
          title={tab.hint}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function PixelModal({
  title,
  children,
  footer,
  testId,
  onBackdropClick,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  testId?: string;
  onBackdropClick?: () => void;
}) {
  return (
    <div
      className="pixel-modal-backdrop"
      data-testid={testId}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onBackdropClick?.();
        }
      }}
    >
      <div className="pixel-modal" role="dialog" aria-modal="true" aria-label={title}>
        <header className="pixel-modal-head">
          <span className="pixel-crest-dot" />
          <h2>{title}</h2>
          <span className="pixel-crest-dot" />
        </header>
        <PixelScrollArea className="pixel-modal-body" axis="vertical">
          {children}
        </PixelScrollArea>
        {footer ? <footer className="pixel-modal-footer">{footer}</footer> : null}
      </div>
    </div>
  );
}

/** 16×16 像素纹章（中世纪盾/剑/金边）。 */
export function PixelCrest({ size = 64 }: { size?: number }) {
  return (
    <svg
      className="pixel-crest"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      <rect x="5" y="1" width="6" height="1" fill="#c9a23a" />
      <rect x="3" y="2" width="10" height="1" fill="#c9a23a" />
      <rect x="2" y="3" width="12" height="7" fill="#7a2e2e" />
      <rect x="3" y="10" width="10" height="2" fill="#7a2e2e" />
      <rect x="5" y="12" width="6" height="1" fill="#5a1f1f" />
      <rect x="7" y="13" width="2" height="1" fill="#5a1f1f" />
      <rect x="2" y="3" width="1" height="7" fill="#c9a23a" />
      <rect x="13" y="3" width="1" height="7" fill="#c9a23a" />
      <rect x="3" y="2" width="1" height="1" fill="#c9a23a" />
      <rect x="12" y="2" width="1" height="1" fill="#c9a23a" />
      <rect x="7" y="4" width="2" height="5" fill="#e8d5a8" />
      <rect x="6" y="5" width="4" height="1" fill="#e8d5a8" />
      <rect x="7" y="3" width="2" height="1" fill="#f0d98a" />
      <rect x="7" y="9" width="2" height="1" fill="#c9a23a" />
    </svg>
  );
}
