/** 主流程屏幕注册表；新增回放播放器/战役进度等界面时扩展 ScreenId 与元数据即可。 */
export type ScreenId = 'menu' | 'battle' | 'result';

export interface ScreenMeta {
  id: ScreenId;
  label: string;
  description: string;
  /** 预留：后续界面可声明是否为模态/全屏。 */
  modal?: boolean;
}

export const SCREENS: Record<ScreenId, ScreenMeta> = {
  menu: { id: 'menu', label: '主界面', description: '战役选择、联机入口、规则说明与设置' },
  battle: { id: 'battle', label: '战斗界面', description: '网格地图、先攻、单位/格属性与操作' },
  result: { id: 'result', label: '结算界面', description: '胜负、统计与回放导出' },
};
