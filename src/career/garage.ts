import type { DrivetrainType, RobotSpec } from '../types';
import { DRIVETRAIN_LIMITS } from '../config';
import { driveParams, pushForce } from '../sim/drivetrain';
import { BB_HOOD_DEFAULT_DEG, BB_STORAGE_MAX, bbMassLimits } from '../games/biobuzz/config';
import { bbCoerceSpec } from '../games/biobuzz/robotConfig';
import { BB_STARTER_BOTS } from '../games/biobuzz/presets';

/**
 * THE WORKSHOP OF A CAREER. Parts are CHOICES, not a ladder: each one is better at something and
 * worse at something else, a bought part stays in the workshop, and swapping is free between events.
 *
 * THE TRADE-OFFS ARE THE SIMULATOR'S. A part only sets fields of dsim's own `RobotSpec`; what it
 * costs in speed, push or turning is what `src/sim/drivetrain.ts` and the BIOBUZZ mechanisms make of
 * it, and the numbers on screen (`robotStats`) are read back from there. Nothing here may give a
 * robot a bonus the builder could not.
 */

export type PartSlot = 'motor' | 'drive' | 'frame' | 'ballast' | 'launcher' | 'intake' | 'lift';
/** the part fitted in each slot, by id */
export type Garage = Record<PartSlot, string>;

export interface Part {
  id: string;
  name: string;
  cost: number;
  pro: string;
  con: string;
}

export interface SlotDef {
  key: PartSlot;
  label: string;
  /** the first is the one the kit robot comes with */
  parts: readonly Part[];
}

export const SLOTS: readonly SlotDef[] = [
  {
    key: 'motor',
    label: 'Motores',
    parts: [
      { id: '286', name: '286 rpm', cost: 0, pro: 'Arranca e empurra mais forte', con: 'Velocidade final baixa' },
      { id: '360', name: '360 rpm', cost: 400, pro: 'Equilíbrio entre força e velocidade', con: 'Não se destaca em nada' },
      { id: '440', name: '440 rpm', cost: 600, pro: 'Atravessa o campo depressa', con: 'Perde arranque e empurrão' },
      { id: '520', name: '520 rpm', cost: 800, pro: 'A maior velocidade final (com swerve, até 500)', con: 'Arranque lento, e é fácil de empurrar' },
    ],
  },
  {
    key: 'drive',
    label: 'Tração',
    parts: [
      { id: 'tank', name: 'Tanque', cost: 0, pro: 'Rápida em linha reta e a que mais empurra', con: 'Não anda de lado' },
      { id: 'xdrive', name: 'X-drive', cost: 400, pro: 'Barata, e anda igual para todos os lados', con: 'Lenta, e qualquer um a empurra' },
      { id: 'mecanum', name: 'Mecanum', cost: 800, pro: 'Leve, anda de lado e responde na hora', con: 'Empurra pouco' },
      { id: 'butterfly', name: 'Butterfly', cost: 1500, pro: 'Troca entre mecanum e tanque na partida', con: 'Pesada, e um pouco pior que cada uma delas' },
      { id: 'swerve', name: 'Swerve', cost: 1700, pro: 'Anda para todos os lados e ainda empurra bem', con: 'Pesada, e as rodas demoram a virar' },
    ],
  },
  {
    key: 'frame',
    label: 'Chassi',
    parts: [
      { id: 'kit', name: 'Do kit, 15 por 16', cost: 0, pro: 'Medidas equilibradas', con: 'Não se destaca em nada' },
      { id: 'small', name: 'Compacto, 13 por 13', cost: 500, pro: 'Gira rápido e passa em espaços menores', con: 'Boca do coletor estreita' },
      { id: 'wide', name: 'Largo, 15 por 18', cost: 500, pro: 'Boca do coletor larga', con: 'Gira mais devagar e esbarra mais' },
    ],
  },
  {
    key: 'ballast',
    label: 'Lastro',
    parts: [
      { id: 'none', name: 'Sem lastro', cost: 0, pro: 'O arranque mais rápido', con: 'Mais fácil de empurrar' },
      { id: 'some', name: 'Lastro médio', cost: 150, pro: 'Segura melhor a posição', con: 'Arranca mais devagar' },
      { id: 'full', name: 'Lastro pesado', cost: 300, pro: 'Muito difícil de empurrar', con: 'Demora a pegar velocidade' },
    ],
  },
  {
    key: 'launcher',
    label: 'Lançador',
    parts: [
      { id: 'dumper', name: 'Fixo na frente', cost: 0, pro: 'Leve, e lança POLLEN e NECTAR', con: 'O robô inteiro precisa virar para a HIVE' },
      { id: 'turret', name: 'Torre', cost: 1000, pro: 'Mira sozinha enquanto você dirige, e é mais leve que a dupla', con: 'Não carrega NECTAR' },
      { id: 'twinturret', name: 'Torre dupla', cost: 2200, pro: 'Mira sozinha com POLLEN e NECTAR', con: 'A mais pesada e a mais cara' },
    ],
  },
  {
    key: 'intake',
    label: 'Coletor',
    parts: [
      { id: 'front', name: 'Rolo na frente', cost: 0, pro: 'Leve e simples', con: 'Só coleta de frente, e não alcança a FLOWER' },
      { id: 'both', name: 'Rolos na frente e atrás', cost: 600, pro: 'Coleta andando para os dois lados', con: 'Robô mais comprido e pesado, sem alcançar a FLOWER' },
      { id: 'side', name: 'Rolos laterais', cost: 700, pro: 'Tira POLLEN da FLOWER sem abrir nada', con: 'Só pela ponta do coletor: exige mira ao encostar' },
      { id: 'ramp', name: 'Rampa', cost: 900, pro: 'Tira POLLEN da FLOWER com a boca inteira', con: 'Precisa abrir antes, e aberta fica para fora do robô' },
    ],
  },
  {
    key: 'lift',
    label: 'Box Tube',
    parts: [
      { id: 'none', name: 'Sem Box Tube', cost: 0, pro: 'Robô mais leve e curto', con: 'Não coloca elementos na FLOWER' },
      { id: 'back', name: 'Atrás', cost: 900, pro: 'Coloca na FLOWER sem atrapalhar o coletor', con: 'Você precisa dar ré até ela' },
      { id: 'left', name: 'Na esquerda', cost: 900, pro: 'Coloca na FLOWER passando ao lado dela', con: 'Difícil de alinhar sem andar de lado, e limita a largura do chassi' },
    ],
  },
];

const ID = (key: PartSlot, id: string): string => `${key}:${id}`;
export const partOf = (key: PartSlot, id: string): Part | undefined => SLOTS.find((s) => s.key === key)?.parts.find((p) => p.id === id);

export interface Workshop {
  money: number;
  garage: Garage;
  /** bought parts, as `slot:id`. The kit's own are never listed */
  owned: string[];
}

export const newGarage = (): Garage => Object.fromEntries(SLOTS.map((s) => [s.key, s.parts[0].id])) as Garage;
export const owns = (w: Pick<Workshop, 'owned'>, key: PartSlot, id: string): boolean => partOf(key, id)?.cost === 0 || w.owned.includes(ID(key, id));

/** fit a part, paying for it the first time. A sentence is why not; `w` is changed only on success */
export function fit(w: Workshop, key: PartSlot, id: string): string | null {
  const p = partOf(key, id);
  if (!p) return 'Essa peça não existe.';
  if (!owns(w, key, id)) {
    if (p.cost > w.money) return 'Falta dinheiro para essa peça.';
    w.money -= p.cost;
    w.owned.push(ID(key, id));
  }
  w.garage[key] = id;
  return null;
}

/** what the parts fitted now cost, the kit's being free */
export const fittedCost = (g: Garage): number => SLOTS.reduce((n, s) => n + (partOf(s.key, g[s.key])?.cost ?? 0), 0);

const FRAME: Record<string, [length: number, width: number]> = { kit: [15, 16], small: [13, 13], wide: [15, 18] };
/** how far from the lightest this robot can be to the heaviest its drivetrain takes */
const BALLAST: Record<string, number> = { none: 0, some: 0.3, full: 0.7 };

/** the robot a garage builds: the StarterBot with its parts swapped, through dsim's own coercer */
export function careerSpec(c: { team: { name: string; number: number }; garage: Garage }): RobotSpec {
  const g = c.garage;
  const drivetrain = g.drive as DrivetrainType;
  const kind = g.launcher as 'dumper' | 'turret' | 'twinturret';
  const mount = kind === 'dumper' ? 'front' : kind === 'turret' ? 'center' : 'right';
  const [length, width] = FRAME[g.frame];
  const rpm = Math.min(Number(g.motor), DRIVETRAIN_LIMITS[drivetrain].maxRpm);
  const spec: RobotSpec = {
    ...BB_STARTER_BOTS[0],
    name: c.team.name,
    teamName: c.team.name,
    teamNumber: c.team.number,
    drivetrain,
    driveRpm: rpm,
    length,
    width,
    ballStorage: BB_STORAGE_MAX,
    scoreMode: kind,
    shooterMount: mount,
    intakeMount: g.intake === 'both' ? 'frontback' : 'front',
    bbMech: {
      launcher: kind === 'twinturret' ? { kind, mount: 'right', mount2: 'left', hoodDeg: BB_HOOD_DEFAULT_DEG } : { kind, mount, hoodDeg: BB_HOOD_DEFAULT_DEG },
      lift: g.lift === 'none' ? null : { kind: 'vslide', mount: g.lift as 'back' | 'left' },
      intake: { kind: g.intake === 'side' ? 'siderollers' : g.intake === 'ramp' ? 'ramp' : 'sweeper' },
    },
  };
  const m = bbMassLimits(spec);
  return bbCoerceSpec({ ...spec, massLb: Math.round((m.min + (m.max - m.min) * BALLAST[g.ballast]) * 2) / 2 });
}

export type Stat = 'speed' | 'accel' | 'push' | 'turn' | 'mass';
export const STATS: readonly { key: Stat; label: string; unit: string; /** less of it is better */ less?: boolean }[] = [
  { key: 'speed', label: 'Velocidade', unit: 'pol/s' },
  { key: 'accel', label: 'Arranque', unit: 'pol/s²' },
  { key: 'push', label: 'Empurrão', unit: '%' },
  { key: 'turn', label: 'Giro', unit: '°/s' },
  { key: 'mass', label: 'Peso', unit: 'lb', less: true },
];

const PUSH_KIT = pushForce(BB_STARTER_BOTS[0]);
/** what the simulator makes of these parts. `push` is a percentage of the kit robot's */
export function robotStats(g: Garage): Record<Stat, number> {
  const spec = careerSpec({ team: { name: 'x', number: 1 }, garage: g });
  const d = driveParams(spec);
  return { speed: d.maxSpeed, accel: d.accel, push: (pushForce(spec) / PUSH_KIT) * 100, turn: (d.maxTurn * 180) / Math.PI, mass: spec.massLb };
}

// ── stored garages ──────────────────────────────────────────────────────────

/** the ladder a career saved before parts were choices climbed, by level */
const LADDER: Partial<Record<PartSlot, readonly string[]>> = {
  motor: ['286', '360', '440', '520'],
  drive: ['tank', 'mecanum', 'swerve'],
  launcher: ['dumper', 'turret', 'twinturret'],
  intake: ['front', 'both'],
  lift: ['none', 'back'],
};

/** a stored garage and its bought parts, or null when it is not whole. An old one keeps every part
 * it had climbed past, and the best of them fitted. */
export function coerceGarage(garage: unknown, owned: unknown): Pick<Workshop, 'garage' | 'owned'> | null {
  if (!garage || typeof garage !== 'object') return null;
  const g = garage as Record<string, unknown>;
  if (typeof g.motor === 'number') {
    const out = newGarage();
    const had: string[] = [];
    for (const s of SLOTS) {
      const steps = LADDER[s.key];
      if (!steps) continue;
      const level = g[s.key] as number;
      if (!Number.isInteger(level) || !steps[level]) return null;
      out[s.key] = steps[level];
      had.push(...steps.slice(1, level + 1).map((id) => ID(s.key, id)));
    }
    return { garage: out, owned: had };
  }
  if (!Array.isArray(owned) || !owned.every((x) => typeof x === 'string')) return null;
  const real = SLOTS.flatMap((s) => s.parts.map((p) => ID(s.key, p.id)));
  const mine = [...new Set(owned as string[])].filter((x) => real.includes(x));
  if (!SLOTS.every((s) => typeof g[s.key] === 'string' && partOf(s.key, g[s.key] as string) && owns({ owned: mine }, s.key, g[s.key] as string))) return null;
  return { garage: Object.fromEntries(SLOTS.map((s) => [s.key, g[s.key]])) as Garage, owned: mine };
}
