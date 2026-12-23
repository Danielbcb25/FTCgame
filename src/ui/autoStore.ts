import { AUTO_PROGRAMS_KEY } from '../storageKeys';
import { coerceProgram, type AutoProgram } from '../games/biobuzz/auto/program';

/** THE PROGRAMMED AUTOS ON THIS DEVICE, and which one Solo practice runs. */
export interface AutoStore {
  programs: AutoProgram[];
  /** the program Solo practice runs in AUTO, or null for a hand-driven practice */
  practiceId: string | null;
}

export const MAX_PROGRAMS = 12;

/** what a new player finds: one of each idea, both real programs that score. Every one is written
 * as positions, so it works from the start it carries and shows how to write the next one */
const SAMPLES: AutoProgram[] = [
  {
    id: 'exemplo-ciclo',
    name: 'Dois tiros e estaciona',
    startIndex: 0,
    startPose: null,
    code: [
      '# atira o que já está no robô: a HIVE vira',
      'atirar()',
      '# passa pela fila de POLLEN da LOADING ZONE',
      'dirigir(48, 10)',
      'dirigir(48, -35, 0)',
      'coletor(ligado)',
      'dirigir(60, -35, 0)',
      '# agora a célula de cima é a do outro lado',
      'dirigir(48, -35)',
      'coletor(desligado)',
      'dirigir(30, -36, 120)',
      'atirar()',
      'dirigir(55, -35)',
    ].join('\n'),
  },
  {
    id: 'exemplo-seguro',
    name: 'Sai e estaciona',
    startIndex: 0,
    startPose: null,
    code: ['# 8 pontos garantidos: LEAVE e PARK', 'velocidade(60)', 'dirigir(44, 30)', 'dirigir(44, -20)', 'dirigir(55, -35)'].join('\n'),
  },
];

/** what “Novo programa” offers. Each one with a goal scores it as written, from the start it carries */
export const AUTO_TEMPLATES: Omit<AutoProgram, 'id'>[] = [
  { name: 'Em branco', startIndex: 0, startPose: null, code: '' },
  ...SAMPLES.map(({ name, code, startIndex, startPose }) => ({ name, code, startIndex, startPose })),
  {
    name: 'Atira e sai do caminho',
    startIndex: null,
    startPose: { x: 11, y: 62, headingDeg: 270 },
    code: ['# para um parceiro que precisa do meio do campo', 'atirar()', 'dirigir(40, 25)', 'esperar(3)', 'dirigir(55, -35)'].join('\n'),
  },
  {
    name: 'Começa perto do público',
    startIndex: null,
    startPose: { x: 46, y: -62, headingDeg: 90 },
    code: ['# a célula deste lado começa abaixada: atira na do fundo', 'dirigir(46, 10)', 'dirigir(30, 36, -120)', 'atirar()', 'dirigir(48, 5)', 'dirigir(55, -35)'].join('\n'),
  },
  {
    name: 'Espera o parceiro',
    startIndex: null,
    startPose: { x: 62, y: 5, headingDeg: 180 },
    code: ['# deixa o parceiro atirar primeiro', 'esperar(6)', 'dirigir(30, 36, -120)', 'atirar()', 'dirigir(48, 5)', 'dirigir(55, -35)'].join('\n'),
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
