import { AUTO_PROGRAMS_KEY } from '../storageKeys';
import { coerceProgram, type AutoProgram } from '../games/biobuzz/auto/program';

/** THE PROGRAMMED AUTOS ON THIS DEVICE, and which one Solo practice runs. */
export interface AutoStore {
  programs: AutoProgram[];
  /** the program Solo practice runs in AUTO, or null for a hand-driven practice */
  practiceId: string | null;
}

export const MAX_PROGRAMS = 12;

/** what a new player finds: one of each idea, both real programs that score */
const SAMPLES: AutoProgram[] = [
  {
    id: 'exemplo-ciclo',
    name: 'Ciclo e estaciona',
    startIndex: 0,
    code: [
      '# atira o que já está no robô, depois coleta e atira',
      'estacionar_faltando(5)',
      'atirar()',
      'repetir(4)',
      '  coletar(4)',
      '  atirar()',
      'fim',
    ].join('\n'),
  },
  {
    id: 'exemplo-seguro',
    name: 'Sai e estaciona',
    startIndex: 0,
    code: ['# 8 pontos garantidos: LEAVE e PARK', 'velocidade(60)', 'dirigir(44, 30)', 'estacionar()'].join('\n'),
  },
];

const fresh = (): AutoStore => ({ programs: SAMPLES.map((p) => ({ ...p })), practiceId: null });

export function loadAutos(): AutoStore {
  try {
    const raw = localStorage.getItem(AUTO_PROGRAMS_KEY);
    if (!raw) return fresh();
    const v = JSON.parse(raw) as { programs?: unknown; practiceId?: unknown };
    const programs = (Array.isArray(v.programs) ? v.programs : [])
      .map(coerceProgram)
      .filter((p): p is AutoProgram => p !== null)
      .filter((p, i, all) => all.findIndex((q) => q.id === p.id) === i)
      .slice(0, MAX_PROGRAMS);
    return { programs, practiceId: programs.some((p) => p.id === v.practiceId) ? (v.practiceId as string) : null };
  } catch {
    return fresh();
  }
}

/** false when the browser refused to keep it, so the screen can say so */
export function saveAutos(s: AutoStore): boolean {
  try {
    localStorage.setItem(AUTO_PROGRAMS_KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}

export const newProgramId = (): string => `p${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
