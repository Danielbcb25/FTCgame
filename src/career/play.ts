import type { GameSettings } from '../game';
import type { StartPose } from '../types';
import { practiceSetups } from '../settings';
import { DEFAULT_ASSISTS } from '../sim/spawn';
import type { AutoStep } from '../games/biobuzz/auto/program';
import { createHeadlessMatch, type HeadlessMatch } from './headless';
import { careerSpec } from './garage';
import { tierOf, type Career, type PlayerMatch, type Team } from './model';

/**
 * A CAREER MATCH AS A DSIM SOLO PRACTICE: the player's robot, an AI partner and two AI opponents,
 * in the seats Solo practice already has. The match a player drives and the one they ask to have
 * simulated are built from this one object.
 */
export function careerSettings(base: GameSettings, c: Pick<Career, 'team' | 'garage'>, m: PlayerMatch, startIndex: number, startPose: StartPose | null = null): GameSettings {
  const seat = (t: Team) => ({ kind: 'ai' as const, tier: tierOf(t.rating), team: t.number });
  return {
    ...base,
    game: 'biobuzz',
    mode: 'match',
    alliance: m.alliance,
    spec: careerSpec(c),
    startIndex,
    startPose,
    practiceSeats: { ...base.practiceSeats, biobuzz: [seat(m.partner), seat(m.opponents[0]), seat(m.opponents[1])] },
  };
}

/** robot id → the team in that seat (0 is the player, whose spec already carries the name) */
export function careerNames(m: PlayerMatch): Record<number, { name: string; number: number }> {
  const [a, b] = m.opponents;
  return { 1: m.partner, 2: a, 3: b };
}

export function simulateCareerMatch(s: GameSettings, auto: readonly AutoStep[] | null, seed: number): HeadlessMatch {
  const { setups, botTiers } = practiceSetups(s, 'biobuzz', seed);
  return createHeadlessMatch(
    [
      {
        setup: { id: 0, alliance: s.alliance, spec: s.spec, assists: { ...DEFAULT_ASSISTS }, startIndex: s.startIndex, startPose: s.startPose ?? undefined },
        tier: 'medium',
        auto: auto ?? undefined,
      },
      ...setups.map((setup) => ({ setup, tier: botTiers.get(setup.id) ?? 'medium' })),
    ],
    seed,
    '2d',
  );
}
