import { useEffect, useRef, useState } from 'react';
import type { GameSettings, SoloPlan } from '../game';
import { parseProgram } from '../games/biobuzz/auto/program';
import { matchLineOf, type MatchLine } from '../career/headless';
import { careerNames, careerSettings, simulateCareerMatch } from '../career/play';
import {
  answerOffer,
  buyUpgrade,
  CAREER_NAME_MAX,
  eligible,
  careerSpec,
  enterEvent,
  EVENTS,
  leaveEvent,
  matchName,
  membersOf,
  newCareer,
  newSeason,
  nextUpgrade,
  pickPartner,
  PLAYER,
  playerMatch,
  playerPicks,
  PREP,
  prepare,
  ranking,
  rankPoints,
  recordMatch,
  UPGRADES,
  type Career,
  type CareerEvent,
  type PrepAction,
  type Team,
} from '../career/model';
import { autoDriverFor, withProgramStart } from './autoPlan';
import { loadAutos } from './autoStore';
import { loadCareer, saveCareer } from './careerStore';

/**
 * CAREER MODE — the screens around the matches. The season is `src/career/model.ts`; the matches
 * are dsim's own, played (`onPlay`) or stepped headless (`simulateCareerMatch`) from one line-up.
 */

const money = (n: number): string => `$ ${n.toLocaleString('pt-BR')}`;
const dec = (n: number, d = 1): string => n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const teamText = (t: Team): string => `${t.number} ${t.name}`;

export function CareerMode({
  settings,
  onPlay,
  onAutonomous,
}: {
  settings: GameSettings;
  onPlay: (run: { settings: GameSettings; plan: SoloPlan }) => void;
  onAutonomous: () => void;
}) {
  const [career, setCareer] = useState<Career | null>(loadCareer);
  const [saveFailed, setSaveFailed] = useState(false);
  const [ending, setEnding] = useState(false);
  const commit = (c: Career | null): void => {
    setCareer(c);
    setSaveFailed(!saveCareer(c));
  };

  if (!career) return <NewTeam onStart={(name, number) => commit(newCareer(name, number, Date.now() | 0))} />;

  const e = career.event;
  const where = e ? EVENTS[e.def].name : career.next !== null ? 'Oficina' : 'encerrada';
  return (
    <>
      <h1 className="ds-h1">
        {career.team.number} {career.team.name}
      </h1>
      <p className="ds-sub">
        Temporada {career.season}, {where}. Caixa: {money(career.money)}. Histórico: {career.record.w} V, {career.record.l} D, {career.record.t} E.
      </p>
      {saveFailed && (
        <p className="ds-form-err" role="alert">
          Não foi possível salvar a carreira neste navegador. Libere espaço ou saia da janela anônima.
        </p>
      )}

      {!e && career.next !== null && <Workshop career={career} commit={commit} onAutonomous={onAutonomous} />}
      {!e && career.next === null && <SeasonOver career={career} commit={commit} />}
      {e && e.phase !== 'done' && <NextMatch career={career} settings={settings} commit={commit} onPlay={onPlay} />}
      {e && e.phase === 'selection' && <SelectionPanel career={career} e={e} commit={commit} />}
      {e && e.phase === 'done' && <EventOver career={career} e={e} commit={commit} />}
      {e && e.selection && e.bracket.length > 0 && <Bracket e={e} />}
      {e && <Ranking e={e} />}
      {e && <MyMatches e={e} />}

      {career.trophies.length > 0 && (
        <section className="ds-panel">
          <div className="ds-panel-h">
            <h2 className="ds-panel-title">Troféus</h2>
          </div>
          <ul className="ds-panel-body stack ds-auto-help">
            {career.trophies.map((t, i) => (
              <li key={i}>
                {t.what}, {t.event}, temporada {t.season}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="ds-field-row ds-career-foot">
        {ending ? (
          <>
            <span className="grow">Encerrar apaga a equipe, a oficina e os troféus deste aparelho.</span>
            <button className="ds-btn ghost small" onClick={() => setEnding(false)}>
              Manter a carreira
            </button>
            <button
              className="ds-btn danger small"
              onClick={() => {
                setEnding(false);
                commit(null);
              }}
            >
              Encerrar e apagar
            </button>
          </>
        ) : (
          <button className="ds-btn ghost small" onClick={() => setEnding(true)}>
            Encerrar carreira…
          </button>
        )}
      </div>
    </>
  );
}

function NewTeam({ onStart }: { onStart: (name: string, number: number) => void }) {
  const [name, setName] = useState('');
  const [num, setNum] = useState('');
  const n = Number(num);
  const numOk = /^\d{1,5}$/.test(num) && n > 0;
  return (
    <>
      <h1 className="ds-h1">Modo carreira</h1>
      <p className="ds-sub">Leve uma equipe da primeira seletiva ao FIRST Championship.</p>
      <form
        className="ds-panel"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (name.trim() && numOk) onStart(name, n);
        }}
      >
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Sua equipe</h2>
        </div>
        <div className="ds-panel-body stack">
          <div className="ds-fields">
            <label className="ds-field">
              <span className="cap">Nome</span>
              <input className="ds-input" value={name} maxLength={CAREER_NAME_MAX} onChange={(ev) => setName(ev.target.value)} />
            </label>
            <label className="ds-field">
              <span className="cap">Número (1 a 99999)</span>
              <input className="ds-input" value={num} inputMode="numeric" maxLength={5} onChange={(ev) => setNum(ev.target.value)} />
            </label>
          </div>
          <div className="ds-field-row">
            <span className="grow" />
            <button className="ds-btn primary" type="submit" disabled={!name.trim() || !numOk}>
              Começar carreira
            </button>
          </div>
        </div>
      </form>
    </>
  );
}

function Workshop({ career, commit, onAutonomous }: { career: Career; commit: (c: Career) => void; onAutonomous: () => void }) {
  const def = EVENTS[career.next!];
  const [programs] = useState(() => loadAutos().programs);
  const chosen = programs.find((p) => p.id === career.autoId) ?? null;
  const broken = !!chosen && parseProgram(chosen.code).errors.length > 0;
  return (
    <>
      <section className="ds-panel">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Próximo evento: {def.name}</h2>
        </div>
        <div className="ds-panel-body stack">
          <p>
            {def.teams} equipes, {def.rounds} partidas classificatórias para cada uma.{' '}
            {def.spots > 0 ? `As ${def.spots} com mais pontos de avanço seguem na temporada.` : 'É o último evento da temporada.'}
          </p>
          <div className="ds-field-row">
            <label className="ds-field grow">
              <span className="cap">Programa do AUTO</span>
              <select className="ds-select" value={chosen?.id ?? ''} onChange={(ev) => commit({ ...career, autoId: ev.target.value || null })}>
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
            <button className="ds-btn primary" onClick={() => commit(enterEvent(career))}>
              Entrar no evento
            </button>
          </div>
          {broken && <p className="ds-hint err">Este programa tem erros e não vai rodar. Corrija-o em Programar autônomo.</p>}
        </div>
      </section>

      <section className="ds-panel">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Preparação</h2>
          <span className="ds-chip">Ações: {career.prep}</span>
        </div>
        <div className="ds-panel-body stack">
          <div className="ds-field-row">
            {(Object.keys(PREP) as PrepAction[]).map((a) => (
              <button key={a} className="ds-btn" disabled={career.prep === 0} onClick={() => commit(prepare(career, a))}>
                {PREP[a].label} ({[PREP[a].money ? `+${money(PREP[a].money)}` : '', PREP[a].judge ? `+${PREP[a].judge} com os juízes` : ''].filter(Boolean).join(', ')})
              </button>
            ))}
          </div>
          <p className="ds-hint">Avaliação dos juízes: {career.judge} de 100. Ela pesa nos prêmios Inspire e Think.</p>
        </div>
      </section>

      <section className="ds-panel">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Oficina</h2>
          <span className="ds-chip">{money(career.money)}</span>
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
                const up = nextUpgrade(career, u.key);
                return (
                  <tr key={u.key}>
                    <td>{u.label}</td>
                    <td>{u.levels[career.garage[u.key]].name}</td>
                    <td className="r">
                      {up ? (
                        <button className="ds-btn small" disabled={up.cost > career.money} onClick={() => commit(buyUpgrade(career, u.key))}>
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

function NextMatch({
  career,
  settings,
  commit,
  onPlay,
}: {
  career: Career;
  settings: GameSettings;
  commit: (c: Career) => void;
  onPlay: (run: { settings: GameSettings; plan: SoloPlan }) => void;
}) {
  const m = playerMatch(career);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runId = useRef(0);
  useEffect(() => () => void runId.current++, []);
  if (!m) return null;

  const program = loadAutos().programs.find((p) => p.id === career.autoId) ?? null;
  const autoDriver = autoDriverFor(program) ?? undefined;
  // the player's own anchor, unless the program brings its start; seated for the career robot
  const own = { startIndex: settings.startIndex, startPose: null, spec: careerSpec(career) };
  const start = autoDriver && program ? withProgramStart(own, program) : own;
  const s = careerSettings(settings, career, m, start.startIndex, start.startPose);

  const play = (): void =>
    onPlay({
      settings: s,
      plan: {
        autoDriver,
        names: careerNames(m),
        // against the save, not this closure: the screen is unmounted while the match runs
        onResult: (world, auto) => {
          const now = loadCareer() ?? career;
          const pm = playerMatch(now);
          if (pm && pm.kind === m.kind && pm.index === m.index && pm.replayOf === m.replayOf) saveCareer(recordMatch(now, matchLineOf(world, auto)));
        },
      },
    });

  const simulate = async (): Promise<void> => {
    const mine = ++runId.current;
    setError(null);
    setProgress(0);
    try {
      const seed = (career.rng ^ Math.imul(m.index + 1, 0x9e3779b1) ^ m.replayOf) >>> 0;
      const steps = autoDriver && program ? parseProgram(program.code).steps : null;
      const match = simulateCareerMatch(s, steps, seed);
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
      commit(recordMatch(career, match.result()));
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

  const mine = <Side label={m.alliance === 'red' ? 'Vermelha' : 'Azul'} color={m.alliance} teams={[career.event!.teams[PLAYER], m.partner]} />;
  const theirs = <Side label={m.alliance === 'red' ? 'Azul' : 'Vermelha'} color={m.alliance === 'red' ? 'blue' : 'red'} teams={m.opponents} />;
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

function Side({ label, color, teams }: { label: string; color: 'red' | 'blue'; teams: readonly Team[] }) {
  return (
    <div className="ds-career-side">
      <span className={`ds-chip ${color}`}>{label}</span>
      {teams.map((t, i) => (
        <span key={i}>
          {teamText(t)}
          {t.id === PLAYER ? ' (você)' : `, nível ${t.rating}`}
        </span>
      ))}
    </div>
  );
}

function SelectionPanel({ career, e, commit }: { career: Career; e: CareerEvent; commit: (c: Career) => void }) {
  const s = e.selection!;
  const picking = playerPicks(e);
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
        {s.offer !== null && (
          <div className="ds-field-row">
            <span className="grow">
              {teamText(e.teams[s.leads[s.offer]])} convida você para a aliança {s.offer + 1}. Quem recusa não pode ser convidado de novo.
            </span>
            <button className="ds-btn ghost" onClick={() => commit(answerOffer(career, false))}>
              Recusar
            </button>
            <button className="ds-btn primary" onClick={() => commit(answerOffer(career, true))}>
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
                  <td className="num">{e.teams[r.team].rating}</td>
                  <td className="r">
                    <button className="ds-btn small" onClick={() => commit(pickPartner(career, r.team))}>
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

function Ranking({ e }: { e: CareerEvent }) {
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
              <tr key={r.team} className={r.team === PLAYER ? 'you' : undefined}>
                <td className="rk">{r.rank}</td>
                <td>{teamText(e.teams[r.team])}</td>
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

function MyMatches({ e }: { e: CareerEvent }) {
  const mine = e.quals.map((m, i) => ({ m, i })).filter(({ m }) => m.red.includes(PLAYER) || m.blue.includes(PLAYER));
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
              const a = m.red.includes(PLAYER) ? 'red' : 'blue';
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

function Bracket({ e }: { e: CareerEvent }) {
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
              <tr key={i} className={[m.redA, m.blueA].some((s) => s !== null && membersOf(e, s).includes(PLAYER)) ? 'you' : undefined}>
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

function EventOver({ career, e, commit }: { career: Career; e: CareerEvent; commit: (c: Career) => void }) {
  const def = EVENTS[e.def];
  const at = e.advance.findIndex((r) => r.team === PLAYER);
  const me = e.advance[at];
  const second = e.def === 0 && !me.advanced;
  const verdict =
    def.spots === 0
      ? `A temporada terminou no ${def.name}, em ${at + 1}º lugar em pontos.`
      : me.advanced
        ? 'Sua equipe avançou.'
        : second
          ? 'Sua equipe não avançou, mas ainda tem a Seletiva 2.'
          : 'Sua equipe não avançou. A temporada termina aqui.';
  return (
    <section className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Resultado do evento</h2>
        <span className="ds-chip">+{money(e.earned)}</span>
      </div>
      <div className="ds-panel-body stack">
        <p>{verdict}</p>
        {e.awards.map((a, i) => (
          <p key={i} className="ds-hint">
            {a.award} Award, {a.place}º lugar: {teamText(e.teams[a.team])}
          </p>
        ))}
        <div className="ds-field-row">
          <span className="grow" />
          <button className="ds-btn primary" onClick={() => commit(leaveEvent(career))}>
            Continuar
          </button>
        </div>
      </div>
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
              {def.spots > 0 && <th>Avança</th>}
            </tr>
          </thead>
          <tbody>
            {e.advance.map((r, i) => (
              <tr key={r.team} className={r.team === PLAYER ? 'you' : undefined}>
                <td className="rk">{i + 1}</td>
                <td>{teamText(e.teams[r.team])}</td>
                <td className="num">{r.qual}</td>
                <td className="num">{r.alliance}</td>
                <td className="num">{r.playoff}</td>
                <td className="num">{r.awards}</td>
                <td className="sc">{r.total}</td>
                {def.spots > 0 && <td>{r.advanced ? 'Sim' : ''}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function SeasonOver({ career, commit }: { career: Career; commit: (c: Career) => void }) {
  return (
    <section className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Temporada {career.season} encerrada</h2>
      </div>
      <div className="ds-panel-body stack">
        <p>O robô e o dinheiro ficam com a equipe. Os adversários voltam mais fortes.</p>
        <div className="ds-field-row">
          <span className="grow" />
          <button className="ds-btn primary" onClick={() => commit(newSeason(career))}>
            Começar temporada {career.season + 1}
          </button>
        </div>
      </div>
    </section>
  );
}

