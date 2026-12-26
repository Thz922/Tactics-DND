import type { AimMethod, AimParameters, ResolvedAimParameters } from '../../../../shared/aim.ts';
import type { CompiledMap } from '../../../core/map/contract.ts';

/** 攻击轨迹/碰撞可调参数集中位置。 */
export const AIM_CONFIG = {
  thrownArcHeightRatio: 0.4,
  pathStyle: 'line' as const,
  pathCurveTension: 0.5,
  pathSampleStepFtRatio: 0.25,
  collisionSamplesPerCell: 32,
  collisionBisectionSteps: 28,
  collisionEpsilon: 1e-7,
  maxTrajectorySamples: 4096,
};

export function resolveAimParameters(
  map: CompiledMap,
  _method: AimMethod,
  parameters?: AimParameters | null,
): ResolvedAimParameters {
  const tileFt = Math.max(1, map.tileFt);
  return {
    arcHeightRatio:
      parameters?.arcHeightRatio ?? AIM_CONFIG.thrownArcHeightRatio,
    path: {
      style: parameters?.path?.style ?? AIM_CONFIG.pathStyle,
      curveTension:
        parameters?.path?.curveTension ?? AIM_CONFIG.pathCurveTension,
      sampleStepFt:
        parameters?.path?.sampleStepFt ??
        Math.max(0.5, tileFt * AIM_CONFIG.pathSampleStepFtRatio),
    },
  };
}
