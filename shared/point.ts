import { z } from 'zod';

/** 连续三维瞄准坐标：x/y 以格为单位（整数=格中心，±0.5=格边），z 为连续层号坐标（整数对齐层号）。 */
export const AimPointSchema = z
  .object({
    x: z.number().finite(),
    y: z.number().finite(),
    z: z.number().finite().default(1),
  })
  .strict();
export type AimPoint = z.infer<typeof AimPointSchema>;
