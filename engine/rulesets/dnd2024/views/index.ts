import type {
  AbilityKey,
  CharacterCore,
  CreatureState,
  SpeedMode,
  UnitState,
  WorldObjectCore,
} from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import {
  abilityModValue,
  armorClass,
  attackBonus as deriveAttackBonus,
  initiativeBonus as deriveInitiativeBonus,
  maxHp,
  proficiencyBonusNumber,
  saveBonus as deriveSaveBonus,
  skillBonus as deriveSkillBonus,
  spellSaveDC as deriveSpellSaveDC,
  speedFor,
  totalLevel,
  weaponAction,
} from '../derive/index.ts';

/**
 * 无状态只读视图：GameObject → Entity → Character，物件为旁支。
 * 视图不进 GameState、不进哈希、不序列化；每次从新状态重建。
 */
export class GameObjectView<S extends UnitState = UnitState> {
  constructor(readonly state: S) {}

  get id(): string {
    return this.state.id;
  }

  get name(): string {
    return this.state.name;
  }

  get tier(): S['tier'] {
    return this.state.tier;
  }

  get status(): S['status'] {
    return this.state.status;
  }

  get faction(): string {
    return this.state.faction;
  }

  get hp(): number {
    return this.state.hp;
  }

  get maxHp(): number {
    return maxHp(this.state).final;
  }

  get ac(): number {
    return armorClass(this.state).final;
  }
}

export class CreatureView<S extends CreatureState = CreatureState> extends GameObjectView<S> {
  get abilityMods(): Record<AbilityKey, number> {
    return {
      str: abilityModValue(this.state, 'str'),
      dex: abilityModValue(this.state, 'dex'),
      con: abilityModValue(this.state, 'con'),
      int: abilityModValue(this.state, 'int'),
      wis: abilityModValue(this.state, 'wis'),
      cha: abilityModValue(this.state, 'cha'),
    };
  }

  get proficiencyBonus(): number {
    return proficiencyBonusNumber(this.state);
  }

  speedFt(mode: SpeedMode = 'walk'): number {
    return speedFor(this.state, mode).final;
  }

  attackBonus(actionId?: string): number {
    const action =
      actionId === undefined
        ? weaponAction(this.state)
        : (this.state.actions.find((candidate) => candidate.id === actionId) ?? null);
    return action ? deriveAttackBonus(this.state, action).final : 0;
  }

  saveBonus(key: AbilityKey): number {
    return deriveSaveBonus(this.state, key).final;
  }

  skillBonus(skill: string): number {
    return deriveSkillBonus(this.state, skill).final;
  }

  get initiativeBonus(): number {
    return deriveInitiativeBonus(this.state).final;
  }

  get spellSaveDC(): number | null {
    return deriveSpellSaveDC(this.state)?.final ?? null;
  }
}

export class CharacterView extends CreatureView<CharacterCore> {
  get totalLevel(): number {
    return totalLevel(this.state);
  }

  get classLevels(): CharacterCore['classes'] {
    return this.state.classes;
  }
}

export class WorldObjectView extends GameObjectView<WorldObjectCore> {
  get isOpen(): boolean {
    return this.state.objectState.open === true;
  }

  get isLocked(): boolean {
    return this.state.objectState.locked === true;
  }
}

/** 运行时多态入口：按 tier 返回对应视图。 */
export function viewOf(state: UnitState): GameObjectView {
  if (isCreature(state)) {
    return state.tier === 'character'
      ? new CharacterView(state)
      : new CreatureView(state);
  }
  return new WorldObjectView(state);
}
