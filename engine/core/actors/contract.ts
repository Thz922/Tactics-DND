import type { CharacterDefinition, UnitDefinition } from '../../../shared/actor.ts';
import type { ItemDefinition } from '../../../shared/item.ts';

export interface ItemRegistry {
  get(id: string): ItemDefinition | undefined;
  ids(): readonly string[];
}

export interface UnitRegistry {
  get(id: string): UnitDefinition | undefined;
  ids(): readonly string[];
}

export interface CharacterRegistry {
  get(id: string): CharacterDefinition | undefined;
  ids(): readonly string[];
}

export interface ActorContent {
  items: ItemRegistry;
  units: UnitRegistry;
  characters: CharacterRegistry;
}
