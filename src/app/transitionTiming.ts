/** 屏幕级过场时长（毫秒）；状态机定时器与 CSS 动画共用同一组数值。 */
export interface TransitionTimings {
  /** 准备卡片淡出。 */
  cardFade: number;
  /** 幕布从中线向两侧打开。 */
  curtainOpen: number;
  /** 战斗结束后、幕布合上前的停顿。 */
  resultSettle: number;
  /** 幕布从两侧合拢到中线。 */
  curtainClose: number;
  /** 切到结算页后、开始揭示前的短暂停留。 */
  resultCovered: number;
  /** 结算页揭示时幕布淡出。 */
  curtainFadeOut: number;
  /** 结算页内容淡入。 */
  resultContentFade: number;
}

const NORMAL_TIMINGS: TransitionTimings = {
  cardFade: 180,
  curtainOpen: 560,
  resultSettle: 420,
  curtainClose: 520,
  resultCovered: 100,
  curtainFadeOut: 260,
  resultContentFade: 460,
};

const REDUCED_TIMINGS: TransitionTimings = {
  cardFade: 60,
  curtainOpen: 160,
  resultSettle: 120,
  curtainClose: 160,
  resultCovered: 40,
  curtainFadeOut: 80,
  resultContentFade: 120,
};

export function transitionTimings(reducedMotion: boolean): TransitionTimings {
  return reducedMotion ? REDUCED_TIMINGS : NORMAL_TIMINGS;
}
