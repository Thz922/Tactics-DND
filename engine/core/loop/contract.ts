import type { FogView } from '../../../shared/fog.ts';
import type { RngState } from '../../../shared/rng.ts';
import type { ProbeRuntime } from '../../../shared/probe.ts';
import type { EffectRuntimeContext } from '../effects/contract.ts';
import type { ProbeRegistry, ProbeSkipInfo } from '../probes/contract.ts';

/**
 * 规则集无关的战斗循环契约。
 *
 * 通用层（engine/core/loop）只认这里的结构：谁先手、回合怎么推进、
 * 何时挂起等待 Prompt、事件如何排队。2024 的具体规则全部在
 * engine/rulesets/dnd2024 中实现；这里不得出现任何 5E 词汇。
 */

export type BattlePhase = 'initiative' | 'turn' | 'ended';
export type BattleOutcome = 'victory' | 'defeat' | 'retreat';

export interface PromptLike {
  id: string;
}

/** 挂起帧：Prompt 是给玩家看的部分，resume 是规则集恢复结算所需的纯数据。 */
export interface PendingFrame<D = unknown, P extends PromptLike = PromptLike> {
  id: string;
  kind: string;
  prompt: P;
  resume: D;
}

/** 通用层要求的状态最小形状；具体规则集的状态必须 extends 它。 */
export interface BattleState<P extends PromptLike = PromptLike, D = unknown> {
  schemaVersion: number;
  ruleset: string;
  seed: number;
  rng: RngState;
  phase: BattlePhase;
  outcome: BattleOutcome | null;
  round: number;
  order: string[];
  activeIndex: number;
  promptSeq: number;
  probeSeq: number;
  probes: ProbeRuntime[];
  pending: PendingFrame<D, P>[];
}

export type PromptDraft<P extends PromptLike> = Omit<P, 'id'>;

export interface Suspension<D, P extends PromptLike> {
  kind: string;
  prompt: PromptDraft<P>;
  resume: D;
}

export type RulesOutcome<S, E, P extends PromptLike, D> =
  | { accepted: false; reason: string }
  | {
      accepted: true;
      state: S;
      events: E[];
      /** 出现时通用层分配 prompt id、压栈，并等待 Respond。 */
      suspend?: Suspension<D, P>;
    };

export interface PromptResponse {
  promptId: string;
  optionId: string;
}

export type LifecycleEvent =
  | { kind: 'EncounterStarted' }
  | { kind: 'RoundStarted'; round: number }
  | { kind: 'RoundEnded'; round: number }
  | { kind: 'TurnStarted'; unitId: string; round: number }
  | { kind: 'TurnEnded'; unitId: string }
  | { kind: 'EncounterEnded'; outcome: BattleOutcome };

export interface AdvanceResult<S, E> {
  state: S;
  events: E[];
}

/**
 * 规则集必须实现的最小接口。所有方法都是纯函数：
 * 不读文件、不读时钟、不用 Math.random；随机只经 state.rng。
 */
export interface Ruleset<
  S extends BattleState<P, D>,
  C,
  E,
  L,
  P extends PromptLike = PromptLike,
  D = unknown,
> {
  readonly id: string;

  /** 投先攻并给出权威顺序；通用层负责把 order 写回状态与后续事件顺序。 */
  rollInitiative(state: S): { state: S; order: string[]; events: E[] };

  /** 该单位是否还能在自己的回合行动；通用层借此跳过死亡/失能者。 */
  isEligible(state: S, unitId: string): boolean;

  /** 回合开始钩子（重置经济等）；在 TurnStarted 事件之前执行。 */
  onTurnStart(state: S, unitId: string, round: number): AdvanceResult<S, E>;

  /** 回合结束钩子；在 TurnEnded 事件之前执行。 */
  onTurnEnd(state: S, unitId: string, round: number): AdvanceResult<S, E>;

  /** 返回非 null 表示遭遇已结束；通用层写入 phase/outcome 并封锁后续命令。 */
  checkOutcome(state: S): BattleOutcome | null;

  handleCommand(state: S, command: C): RulesOutcome<S, E, P, D>;

  /** 回答栈顶 Prompt。传入的 state 已弹出栈顶帧；通用层负责写入新栈。 */
  respond(state: S, frame: PendingFrame<D, P>, response: PromptResponse): RulesOutcome<S, E, P, D>;

  /** 合法动作投影；通用层不解释它。 */
  legal(state: S): L;

  /** 可选提交后钩子：在结算/自动推进/结局判定之后、哈希之前调用一次（如更新迷雾记忆）。 */
  afterCommit?(previousState: S, state: S, events: E[]): S;

  /** 规则/显示投影（如 DerivedSheet），不进入状态哈希。 */
  sheets(state: S): unknown;

  /** 可选观察者迷雾视图投影；由认证/组合根附加到协议载荷。 */
  fogView?(state: S): FogView;

  /** 可选迷雾事件投影：隐藏信息裁剪后的观察者事件流（完整事件由结果另行保留）。 */
  fogEvents?(previousState: S, state: S, events: E[]): E[];

  /** 通用生命周期事件由规则集转成自己的事件联合。 */
  lifecycleEvent(event: LifecycleEvent): E;

  /** 该规则集内置的 Probe 定义（query/computed/accumulator）。 */
  readonly probes: ProbeRegistry<S, E>;

  /** 将 ProbeBus 的运行期跳过信息转为规则集事件；可选。 */
  probeSkippedEvent?(info: ProbeSkipInfo): E;

  /**
   * 事件后置钩子：Probe/Effect 将来挂在这里。
   * 只允许把状态改写与追加事件；不得挂起（需要 Prompt 的效果由命令处理器挂起）。
   */
  onEvent?(
    state: S,
    event: E,
    depth: number,
    runtime?: EffectRuntimeContext,
  ): AdvanceResult<S, E>;
}

export type BattleResult<S, E, P extends PromptLike> =
  | {
      accepted: true;
      state: S;
      events: E[];
      pendingPrompt: P | null;
      hash: string;
    }
  | {
      accepted: false;
      state: S;
      reason: string;
      hash: string;
    };
