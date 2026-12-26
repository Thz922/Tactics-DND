import { z } from 'zod';

export const ModifierSchema = z.object({
  id: z.string().min(1),
  target: z.enum([
    'ac',
    'attack',
    'damage',
    'save',
    'check',
    'speed',
    'maxHp',
    'initiative',
    'spellSaveDc',
  ]),
  value: z.number().int(),
  op: z.enum(['add', 'set', 'min', 'max', 'multiply']),
  bonusType: z.enum([
    'untyped',
    'armor',
    'shield',
    'natural',
    'deflection',
    'circumstance',
    'morale',
  ]),
  appliesTo: z.string().nullable(),
});
export type Modifier = z.infer<typeof ModifierSchema>;
