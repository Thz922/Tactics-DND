import type { ReactNode } from 'react';

import { PixelButton } from './Pixel.tsx';

export interface TopbarAction {
  id: string;
  label: ReactNode;
  title: string;
  active?: boolean;
  testId?: string;
  onClick: () => void;
}

/**
 * 顶栏右上角可扩展按钮槽位：新增按钮只需向 actions 数组追加描述，
 * 后续操作说明、回放、设置等入口复用同一容器。
 */
export function TopbarActions({ actions }: { actions: TopbarAction[] }) {
  return (
    <div className="topbar-actions" data-testid="topbar-actions">
      {actions.map((action) => (
        <PixelButton
          key={action.id}
          variant="ghost"
          active={action.active}
          className={`topbar-action topbar-action-${action.id}`}
          title={action.title}
          aria-label={action.title}
          aria-pressed={action.active}
          data-testid={action.testId ?? `topbar-action-${action.id}`}
          onClick={action.onClick}
        >
          {action.label}
        </PixelButton>
      ))}
    </div>
  );
}
