import type { RobotSpec } from '../../../types';
import { bbFlowerReachOf, BB_HOOD_DEFAULT_DEG } from '../config';
import { bbCarriesNectar, bbIntakeKindOf, bbIsTurreted, bbLauncherOf, bbLiftOf } from '../mechs';
import type { AutoStep } from './program';

/**
 * WHAT THIS ROBOT CAN BE TOLD TO DO. A step for a mechanism exists only on a robot that has it:
 * the editor does not offer it, and the runner logs it as `ausente` and goes on. The same questions
 * the touch buttons ask (`../mobile.ts`).
 */
export function robotCan(spec: RobotSpec, s: AutoStep): boolean {
  const launcher = bbLauncherOf(spec, BB_HOOD_DEFAULT_DEG);
  switch (s.k) {
    case 'flower':
      return bbFlowerReachOf(bbIntakeKindOf(spec), true) !== null;
    case 'ramp':
      return bbIntakeKindOf(spec) === 'ramp';
    case 'place':
      return bbLiftOf(spec) !== null && (!s.nectar || bbCarriesNectar(launcher));
    case 'pass':
      return bbIsTurreted(launcher);
    case 'wheels':
      return spec.drivetrain === 'butterfly';
    case 'human':
      // the human player is not hardware, but a robot that cannot hold a NECTAR has no use for one
      return bbCarriesNectar(launcher);
    default:
      return true;
  }
}
