/**
 * 规则层只 re-export 共享类型；真正的定义在 shared/state.ts，
 * 避免引擎与 UI 各维护一份。
 */
export type {
  AbilityKey,
  Abilities,
  ActionEconomy,
  ActionRef,
  CharacterCore,
  Command,
  CreatureState,
  DerivedSheet,
  EntityCore,
  GameEvent,
  GameState,
  Modifier,
  Position,
  UnitState,
  WeaponProfile,
  WorldObjectCore,
} from '../../shared/state.ts';
