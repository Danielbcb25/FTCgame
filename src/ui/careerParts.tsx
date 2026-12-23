import { useEffect, useRef, useState } from 'react';
import type { GameSettings, SoloPlan } from '../game';
import { parseProgram } from '../games/biobuzz/auto/program';
import { matchLineOf, type MatchLine } from '../career/headless';
import { careerNames, careerSettings, simulateCareerMatch } from '../career/play';
import {
  careerSpec,
  eligible,
  EVENTS,
  isHuman,
  matchName,
  membersOf,
  nextUpgrade,
  PLAYER,
  playerPicks,
  PREP,
  ranking,
  rankPoints,
  UPGRADES,
  type Career,
  type CareerEvent,
  type Garage,
  type PlayerMatch,
  type PrepAction,
  type Team,
} from '../career/model';
import { autoDriverFor, withProgramStart } from './autoPlan';
import { loadAutos } from './autoStore';

/**
 * THE PIECES OF AN EVENT ON SCREEN, shared by the solo career (`CareerMode.tsx`) and the one played
 * with friends (`LeagueCareer.tsx`). `who` is the team at this screen.
 */

export const money = (n: number): string => `$ ${n.toLocaleString('pt-BR')}`;
export const dec = (n: number, d = 1): string => n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
export const teamText = (t: Team): string => `${t.number} ${t.name}`;

export function AutoPicker({ autoId, onPick, onAutonomous }: { autoId: string | null; onPick: (id: string | null) => void; onAutonomous: () => void }) {
  const [programs] = useState(() => loadAutos().programs);
  const chosen = programs.find((p) => p.id === autoId) ?? null;
  const broken = !!chosen && parseProgram(chosen.code).errors.length > 0;
  return (
    <>
      <label className="ds-field grow">
        <span className="cap">Programa do AUTO</span>
        <select className="ds-select" value={chosen?.id ?? ''} onChange={(ev) => onPick(ev.target.value || null)}>
          <option value="">Nenhum (você dirige no AUTO)</option>
          {programs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name || 'Sem nome'}
            </option>
          ))}
        </select>
      </label>
      <button className="ds-btn ghost" onClick={onAutonomous}>
        Programar autônomo
      </button>
      {broken && <p className="ds-hint err">Este programa tem erros e não vai rodar. Corrija-o em Programar autônomo.</p>}
    </>
  );
}

/** what a team does between events: preparation and parts */
export function Shop({ team, onPrep, onBuy }: { team: Pick<Career, 'prep' | 'judge' | 'money' | 'garage'>; onPrep: (a: PrepAction) => void; onBuy: (k: keyof Garage) => void }) {
  return (
    <>
      <section className="ds-panel">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Preparação</h2>
          <span className="ds-chip">Ações: {team.prep}</span>
        </div>
        <div className="ds-panel-body stack">
          <div className="ds-field-row">
            {(Object.keys(PREP) as PrepAction[]).map((a) => (
              <button key={a} className="ds-btn" disabled={team.prep === 0} onClick={() => onPrep(a)}>
                {PREP[a].label} ({[PREP[a].money ? `+${money(PREP[a].money)}` : '', PREP[a].judge ? `+${PREP[a].judge} com os juízes` : ''].filter(Boolean).join(', ')})
              </button>
            ))}
          </div>
          <p className="ds-hint">Avaliação dos juízes: {team.judge} de 100. Ela pesa nos prêmios Inspire e Think.</p>
        </div>
      </section>

      <section className="ds-panel">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Oficina</h2>
          <span className="ds-chip">{money(team.money)}</span>
        </div>
        <div className="ds-table-scroll">
          <table className="ds-table">
            <thead>
              <tr>
                <th>Peça</th>
                <th>Atual</th>
                <th className="r">Melhoria</th>
              </tr>
            </thead>
            <tbody>
              {UPGRADES.map((u) => {
                const up = nextUpgrade(team, u.key);
                return (
                  <tr key={u.key}>
                    <td>{u.label}</td>
                    <td>{u.levels[team.garage[u.key]].name}</td>
                    <td className="r">
                      {up ? (
                        <button className="ds-btn small" disabled={up.cost > team.money} onClick={() => onBuy(u.key)}>
                          {up.name}: {money(up.cost)}
                        </button>
                      ) : (
                        'Completo'
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

/** one match with a single person in it: played here, or stepped headless on request */
export function MatchCard({
  e,
  m,
  who = PLAYER,
  robot,
  autoId,
  seed,
  settings,
  onLine,
  onPlay,
}: {
  e: CareerEvent;
  m: PlayerMatch;
  who?: number;
  robot: { team: { name: string; number: number }; garage: Garage };
  autoId: string | null;
  seed: number;
  settings: GameSettings;
  /** `played` is true when the screen was away for a real match, so its state is stale */
  onLine: (line: MatchLine, played: boolean) => void;
  onPlay: (run: { settings: GameSettings; plan: SoloPlan }) => void;
}) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runId = useRef(0);
  useEffect(() => () => void runId.current++, []);
  const program = loadAutos().programs.find((p) => p.id === autoId) ?? null;
  const autoDriver = autoDriverFor(program) ?? undefined;
  // the player's own anchor, unless the program brings its start; seated for the career robot
  const own = { startIndex: settings.startIndex, startPose: null, spec: careerSpec(robot) };
  const start = autoDriver && program ? withProgramStart(own, program) : own;
  const s = careerSettings(settings, robot, m, start.startIndex, start.startPose);

  const play = (): void =>
    onPlay({
      settings: s,
      plan: {
        autoDriver,
        names: careerNames(m),
        onResult: (world, auto) => onLine(matchLineOf(world, auto), true),
      },
    });

  const simulate = async (): Promise<void> => {
    const mine = ++runId.current;
    setError(null);
    setProgress(0);
    try {
      const roll = (seed ^ Math.imul(m.index + 1, 0x9e3779b1) ^ m.replayOf) >>> 0;
      const steps = autoDriver && program ? parseProgram(program.code).steps : null;
      const match = simulateCareerMatch(s, steps, roll);
      for (;;) {
        await new Promise((r) => setTimeout(r, 0));
        if (runId.current !== mine) return;
        const until = performance.now() + 40;
        let done = false;
        while (!done && performance.now() < until) done = match.advance(4);
        setProgress(match.progress);
        if (done) break;
      }
      setProgress(null);
      onLine(match.result(), false);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('career match simulation failed', err);
      if (runId.current !== mine) return;
      setProgress(null);
      setError('Não foi possível simular a partida. Tente jogar esta.');
    }
  };
  const cancel = (): void => {
    runId.current++;
    setProgress(null);
  };

  const mine = <Side who={who} label={m.alliance === 'red' ? 'Vermelha' : 'Azul'} color={m.alliance} teams={[e.teams[who], m.partner]} />;
  const theirs = <Side who={who} label={m.alliance === 'red' ? 'Azul' : 'Vermelha'} color={m.alliance === 'red' ? 'blue' : 'red'} teams={m.opponents} />;
  return (
    <section className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Próxima partida: {m.label}</h2>
        {m.replayOf > 0 && <span className="ds-chip">Repetição por empate</span>}
      </div>
      <div className="ds-panel-body stack">
        <div className="ds-career-sides">
          {mine}
          {theirs}
        </div>
        <p className="ds-hint">
          {autoDriver ? `AUTO: ${program!.name}.` : 'AUTO sem programa: você dirige.'} Sair ou reiniciar antes do fim não registra resultado.
        </p>
        <div className="ds-field-row">
          <span className="grow ds-hint" role="status">
            {error ?? (progress !== null ? `Simulando a partida… ${Math.round(progress * 100)}%` : '')}
          </span>
          {progress !== null ? (
            <button className="ds-btn" onClick={cancel}>
              Cancelar
            </button>
          ) : (
            <>
              <button className="ds-btn ghost" onClick={() => void simulate()}>
                Simular
              </button>
              <button className="ds-btn primary" onClick={play}>
                Jogar
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

export function Side({ label, color, teams, who = PLAYER, people = 1 }: { who?: number; people?: number; label: string; color: 'red' | 'blue'; teams: readonly Team[] }) {
  return (
    <div className="ds-career-side">
      <span className={`ds-chip ${color}`}>{label}</span>
      {teams.map((t, i) => (
        <span key={i}>
          {teamText(t)}
          {t.id === who ? ' (você)' : t.id < people ? '' : `, nível ${t.rating}`}
        </span>
      ))}
    </div>
  );
}

export function SelectionPanel({ e, who = PLAYER, onPick, onAnswer }: { e: CareerEvent; who?: number; onPick: (team: number) => void; onAnswer: (accept: boolean) => void }) {
  const s = e.selection!;
  const picking = playerPicks(e, who);
  const rows = eligible(e);
  return (
    <section className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Seleção de alianças</h2>
      </div>
      <div className="ds-panel-body stack">
        {s.leads.map((lead, i) => (
          <p key={i}>
            Aliança {i + 1}: {teamText(e.teams[lead])}
            {s.picks[i] != null ? ` e ${teamText(e.teams[s.picks[i]!])}` : ''}
          </p>
        ))}
        {s.offer !== null && (s.to ?? PLAYER) === who && (
          <div className="ds-field-row">
            <span className="grow">
              {teamText(e.teams[s.leads[s.offer]])} convida você para a aliança {s.offer + 1}. Quem recusa não pode ser convidado de novo.
            </span>
            <button className="ds-btn ghost" onClick={() => onAnswer(false)}>
              Recusar
            </button>
            <button className="ds-btn primary" onClick={() => onAnswer(true)}>
              Aceitar
            </button>
          </div>
        )}
      </div>
      {picking && (
        <div className="ds-table-scroll">
          <table className="ds-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Equipe</th>
                <th className="r">Média</th>
                <th className="r">Nível</th>
                <th className="r">Convite</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.team}>
                  <td className="rk">{r.rank}</td>
                  <td>{teamText(e.teams[r.team])}</td>
                  <td className="num">{dec(r.pts)}</td>
                  <td className="num">{isHuman(e, r.team) ? '' : e.teams[r.team].rating}</td>
                  <td className="r">
                    <button className="ds-btn small" onClick={() => onPick(r.team)}>
                      Convidar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function Ranking({ e, who = PLAYER }: { e: CareerEvent; who?: number }) {
  return (
    <section className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Classificação</h2>
      </div>
      <div className="ds-table-scroll">
        <table className="ds-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Equipe</th>
              <th className="r">RP médio</th>
              <th className="r">Pontos</th>
              <th className="r">TIPS</th>
              <th className="r">AUTO</th>
              <th className="r">V-D-E</th>
            </tr>
          </thead>
          <tbody>
            {ranking(e).map((r) => (
              <tr key={r.team} className={r.team === who ? 'you' : undefined}>
                <td className="rk">{r.rank}</td>
                <td>
                  {teamText(e.teams[r.team])} {r.team !== who && isHuman(e, r.team) && <span className="ds-badge">Pessoa</span>}
                </td>
                <td className="num">{dec(r.rs, 2)}</td>
                <td className="num">{dec(r.pts)}</td>
                <td className="num">{dec(r.tips)}</td>
                <td className="num">{dec(r.auto)}</td>
                <td className="num">
                  {r.w}-{r.l}-{r.t}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const scoreText = (l: MatchLine): string => `${l.red.total} a ${l.blue.total}`;

export function MyMatches({ e, who = PLAYER }: { e: CareerEvent; who?: number }) {
  const mine = e.quals.map((m, i) => ({ m, i })).filter(({ m }) => m.red.includes(who) || m.blue.includes(who));
  return (
    <section className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Suas classificatórias</h2>
      </div>
      <div className="ds-table-scroll">
        <table className="ds-table">
          <thead>
            <tr>
              <th>Partida</th>
              <th>Vermelha</th>
              <th>Azul</th>
              <th className="r">Placar</th>
              <th className="r">RP</th>
            </tr>
          </thead>
          <tbody>
            {mine.map(({ m, i }) => {
              const a = m.red.includes(who) ? 'red' : 'blue';
              return (
                <tr key={i}>
                  <td className="num">{i + 1}</td>
                  <td>{m.red.map((t) => e.teams[t].number).join(' e ')}</td>
                  <td>{m.blue.map((t) => e.teams[t].number).join(' e ')}</td>
                  <td className="num">{m.line ? scoreText(m.line) : 'A jogar'}</td>
                  <td className="num">{m.line ? rankPoints(m.line, a) : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Bracket({ e, who = PLAYER }: { e: CareerEvent; who?: number }) {
  const name = (seed: number | null): string => (seed === null ? 'A definir' : `${seed + 1}: ${membersOf(e, seed).map((t) => e.teams[t].number).join(' e ')}`);
  return (
    <section className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Eliminatória dupla</h2>
      </div>
      <div className="ds-table-scroll">
        <table className="ds-table">
          <thead>
            <tr>
              <th>Partida</th>
              <th>Vermelha</th>
              <th>Azul</th>
              <th className="r">Placar</th>
              <th>Vencedora</th>
            </tr>
          </thead>
          <tbody>
            {e.bracket.map((m, i) => (
              <tr key={i} className={[m.redA, m.blueA].some((s) => s !== null && membersOf(e, s).includes(who)) ? 'you' : undefined}>
                <td>{matchName(e, i)}</td>
                <td>{name(m.redA)}</td>
                <td>{name(m.blueA)}</td>
                <td className="num">{m.line ? scoreText(m.line) : ''}</td>
                <td>{m.winner !== null ? `Aliança ${m.winner + 1}` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Awards({ e }: { e: CareerEvent }) {
  return (
    <>
      {e.awards.map((a, i) => (
        <p key={i} className="ds-hint">
          {a.award} Award, {a.place}º lugar: {teamText(e.teams[a.team])}
        </p>
      ))}
    </>
  );
}

export function AdvanceTable({ e, who = PLAYER, spots = EVENTS[e.def].spots > 0 }: { e: CareerEvent; who?: number; /** does a place here decide who goes on? */ spots?: boolean }) {
  return (
    <div className="ds-table-scroll">
      <table className="ds-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Equipe</th>
            <th className="r">Classif.</th>
            <th className="r">Aliança</th>
            <th className="r">Playoff</th>
            <th className="r">Prêmios</th>
            <th className="r">Total</th>
            {spots && <th>Avança</th>}
          </tr>
        </thead>
        <tbody>
          {e.advance.map((r, i) => (
            <tr key={r.team} className={r.team === who ? 'you' : undefined}>
              <td className="rk">{i + 1}</td>
              <td>{teamText(e.teams[r.team])}</td>
              <td className="num">{r.qual}</td>
              <td className="num">{r.alliance}</td>
              <td className="num">{r.playoff}</td>
              <td className="num">{r.awards}</td>
              <td className="sc">{r.total}</td>
              {spots && <td>{r.advanced ? 'Sim' : ''}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
