import { useState } from 'react';
import type { GameSettings, SoloPlan } from '../game';
import { matchLineOf } from '../career/headless';
import { careerSettings } from '../career/play';
import { CAREER_NAME_MAX, DIFFICULTIES, playerPicks, tierOf, type CareerEvent, type Difficulty, type Team } from '../career/model';
import type { LeagueRequest, LeagueView } from '../league/desk';
import { LEAGUE_EVENTS, LEAGUE_MAX, LEAGUE_MIN, leagueEventName, leagueSpec, pendingMatches, seasonTable, soloView, type League, type LeagueMatch, type LeagueTeam } from '../league/model';
import { matchRoom } from '../lan/group';
import { autoDriverFor, withProgramStart } from './autoPlan';
import { loadAutos } from './autoStore';
import { AdvanceTable, AutoPicker, Awards, Bracket, DifficultyPicker, EventPay, MatchCard, money, MyMatches, Ranking, SelectionPanel, Shop, Side, teamText } from './careerParts';
import { careerAuto, handIn, setCareerAuto, useDesk } from './deskClient';
import { GroupPanel } from './GroupPanel';
import type { LanJoin } from './LanHub';

/**
 * THE CAREER WITH FRIENDS on screen. The rules are `league/model.ts`; whoever holds it is a LAN
 * server or the P2P group. A match with one person in it is played here like a solo one. A match
 * with more is a room, whose AI drivers take the seats nobody is playing.
 */

const isView = (v: object): v is LeagueView => (v as LeagueView).career === true;
const newRun = (): string => Math.random().toString(36).slice(2, 12);

interface Props {
  settings: GameSettings;
  displayName?: string | null;
  onPlay: (run: { settings: GameSettings; plan: SoloPlan }) => void;
  onAutonomous: () => void;
  onJoin: (j: LanJoin) => void;
}
type Send = (r: LeagueRequest) => Promise<boolean>;

export function LeagueCareer(p: Props) {
  const D = useDesk<LeagueView, LeagueRequest>('carreira', isView);
  const l = D.view?.l ?? null;
  const boss = D.view?.organiser ?? false;
  const seat = l ? l.teams.findIndex((t) => t.id === D.view!.me) : -1;
  const mine = l?.teams[seat];
  return (
    <>
      <h1 className="ds-h1">{l ? l.name : 'Carreira com amigos'}</h1>
      <p className="ds-sub">
        {l
          ? `Temporada ${l.season}, dificuldade ${DIFFICULTIES[l.difficulty].label.toLowerCase()}, ${l.phase === 'fim' ? 'encerrada' : `evento ${l.stage + 1} de ${LEAGUE_EVENTS.length}: ${leagueEventName(l)}`}.${mine ? ` ${mine.number} ${mine.name}, caixa ${money(mine.money)}.` : ''}`
          : `De ${LEAGUE_MIN} a ${LEAGUE_MAX} equipes nos mesmos eventos, como parceiras ou rivais. Vale mais ponto de avanço no fim da temporada.`}
      </p>
      <GroupPanel path="carreira" what="A carreira fica" />
      {D.offline && D.src === 'lan' && (
        <p className="ds-hint err" role="alert">
          O servidor da LAN não está respondendo. Confira o computador que o abriu; esta página volta sozinha.
        </p>
      )}
      {!D.src && <p className="ds-hint">Na mesma rede e sem internet, abra o servidor da LAN (veja Partidas e torneios) e esta tela usa a carreira que fica nele.</p>}
      {D.src && !D.view && !D.offline && <div className="ds-loading">Procurando a carreira…</div>}
      {D.view && !l && <Create send={D.send} busy={D.busy} />}
      {l && <Season {...p} l={l} seat={seat} mine={mine} boss={boss} src={D.src!} busy={D.busy} send={D.send} />}
      {D.error && (
        <p className="ds-hint err" role="alert">
          {D.error}
        </p>
      )}
    </>
  );
}

function Create({ send, busy }: { send: Send; busy: boolean }) {
  const [name, setName] = useState('Carreira da turma');
  const [difficulty, setDifficulty] = useState<Difficulty>('normal');
  return (
    <form
      className="ds-panel"
      onSubmit={(e) => {
        e.preventDefault();
        void send({ k: 'create', name, difficulty });
      }}
    >
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Nova carreira</h2>
      </div>
      <div className="ds-panel-body stack">
        <label className="ds-field">
          <span className="cap">Nome da carreira</span>
          <input className="ds-input" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
        </label>
        <DifficultyPicker value={difficulty} onPick={setDifficulty} />
        <p className="ds-hint">A dificuldade vale para todas as equipes desta carreira.</p>
        <div className="ds-field-row">
          <span className="grow" />
          <button className="ds-btn primary" disabled={busy || !name.trim()}>
            Criar carreira
          </button>
        </div>
      </div>
    </form>
  );
}

interface SeasonProps extends Props {
  l: League;
  /** this device's place among the teams, or -1 */
  seat: number;
  mine?: LeagueTeam;
  boss: boolean;
  src: string;
  busy: boolean;
  send: Send;
}

function Season(p: SeasonProps) {
  const { l, seat, mine, boss, busy, send } = p;
  const e = l.event;
  const [autoId, setAuto] = useState(careerAuto);
  const pickAuto = (id: string | null): void => {
    setAuto(id);
    setCareerAuto(id);
  };
  const [ending, setEnding] = useState(false);
  const waiting = l.teams.filter((t) => !t.ready).length;
  return (
    <>
      {!mine && l.phase === 'oficina' && <Enter {...p} />}
      {!mine && l.phase !== 'oficina' && <p className="ds-hint">As inscrições abrem de novo quando este evento acabar.</p>}

      {l.phase === 'oficina' && (mine || boss) && (
        <section className="ds-panel">
          <div className="ds-panel-h">
            <h2 className="ds-panel-title">Próximo evento: {leagueEventName(l)}</h2>
          </div>
          <div className="ds-panel-body stack">
            <EventPay def={LEAGUE_EVENTS[l.stage]} difficulty={l.difficulty} />
            {mine && (
              <div className="ds-field-row">
                <AutoPicker autoId={autoId} onPick={pickAuto} onAutonomous={p.onAutonomous} />
                <button className={`ds-btn${mine.ready ? '' : ' primary'}`} disabled={busy} onClick={() => void send({ k: 'ready', on: !mine.ready })}>
                  {mine.ready ? 'Ainda não estou pronto' : 'Estou pronto'}
                </button>
              </div>
            )}
            <div className="ds-field-row">
              <span className="grow ds-hint" role="status">
                {l.teams.length < LEAGUE_MIN
                  ? `Faltam equipes: são pelo menos ${LEAGUE_MIN}.`
                  : waiting === 0
                    ? boss
                      ? 'Todos prontos.'
                      : 'Todos prontos. Esperando o organizador começar.'
                    : waiting === 1
                      ? 'Falta 1 equipe ficar pronta.'
                      : `Faltam ${waiting} equipes ficarem prontas.`}
              </span>
              {boss && (
                <button className="ds-btn primary" disabled={busy || l.teams.length < LEAGUE_MIN} onClick={() => void send({ k: 'start' })}>
                  {waiting > 0 && l.teams.length >= LEAGUE_MIN ? 'Começar mesmo assim' : 'Começar o evento'}
                </button>
              )}
            </div>
          </div>
        </section>
      )}
      {l.phase === 'oficina' && mine && (
        <Shop team={{ ...mine, difficulty: l.difficulty }} onPrep={(what) => void send({ k: 'prep', what })} onFit={(slot, part) => void send({ k: 'fit', slot, part })} />
      )}

      {e && mine && <MyNext {...p} e={e} mine={mine} autoId={autoId} />}
      {e?.phase === 'selection' && <SelectionPanel e={e} who={seat} onPick={(who) => void send({ k: 'pick', who })} onAnswer={(accept) => void send({ k: 'answer', accept })} />}
      {e && e.phase !== 'done' && <Waiting {...p} e={e} />}
      {e?.phase === 'done' && (
        <section className="ds-panel">
          <div className="ds-panel-h">
            <h2 className="ds-panel-title">Resultado do evento</h2>
            {boss ? (
              <button className="ds-btn primary small" disabled={busy} onClick={() => void send({ k: 'next' })}>
                {l.stage === LEAGUE_EVENTS.length - 1 ? 'Encerrar a temporada' : 'Ir para o próximo evento'}
              </button>
            ) : (
              <span className="ds-hint">Esperando o organizador seguir.</span>
            )}
          </div>
          <div className="ds-panel-body stack">
            <Awards e={e} />
          </div>
          <AdvanceTable e={e} who={seat} spots={false} />
        </section>
      )}
      {l.phase === 'fim' && (
        <section className="ds-panel">
          <div className="ds-panel-h">
            <h2 className="ds-panel-title">Fim da temporada {l.season}</h2>
          </div>
          <div className="ds-panel-body stack">
            <div className="ds-empty">
              <p className="big">Campeã: {l.teams.length > 0 ? `${seasonTable(l)[0].number} ${seasonTable(l)[0].name}` : 'ninguém'}</p>
              <p>Os robôs e o dinheiro ficam com as equipes. Os adversários voltam mais fortes.</p>
            </div>
            {boss && (
              <div className="ds-field-row">
                <button className="ds-btn primary" disabled={busy} onClick={() => void send({ k: 'next' })}>
                  Começar temporada {l.season + 1}
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      <Teams {...p} />
      {e && e.selection && e.bracket.length > 0 && <Bracket e={e} who={seat} />}
      {e && <Ranking e={e} who={seat} />}
      {e && mine && <MyMatches e={e} who={seat} />}

      {boss && (
        <div className="ds-field-row ds-career-foot">
          {ending ? (
            <>
              <span className="grow">Encerrar apaga as equipes, as oficinas e os troféus de todos.</span>
              <button className="ds-btn ghost small" onClick={() => setEnding(false)}>
                Manter a carreira
              </button>
              <button
                className="ds-btn danger small"
                onClick={() => {
                  setEnding(false);
                  void send({ k: 'close' });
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
      )}
    </>
  );
}

function Enter({ send, busy, displayName }: SeasonProps) {
  const [name, setName] = useState((displayName ?? '').slice(0, 20));
  const [num, setNum] = useState('');
  const numOk = /^\d{1,5}$/.test(num) && Number(num) > 0;
  return (
    <form
      className="ds-panel"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() && numOk) void send({ k: 'enter', name, number: Number(num) });
      }}
    >
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Sua equipe</h2>
      </div>
      <div className="ds-panel-body ds-field-row">
        <label className="ds-field">
          <span className="cap">Nome</span>
          <input className="ds-input" value={name} maxLength={Math.min(20, CAREER_NAME_MAX)} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="ds-field">
          <span className="cap">Número (1 a 99999)</span>
          <input className="ds-input" value={num} inputMode="numeric" maxLength={5} onChange={(e) => setNum(e.target.value)} />
        </label>
        <button className="ds-btn primary" disabled={busy || !name.trim() || !numOk}>
          Entrar na carreira
        </button>
      </div>
    </form>
  );
}

function Teams({ l, mine, boss, busy, send }: SeasonProps) {
  return (
    <section className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Equipes da carreira</h2>
        <span className="ds-chip">
          {l.teams.length} de {LEAGUE_MAX}
        </span>
      </div>
      <div className="ds-table-scroll">
        <table className="ds-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Equipe</th>
              <th className="r" title="Pontos de avanço somados nesta temporada">
                Pontos
              </th>
              <th className="r">V-D-E</th>
              <th className="r">Troféus</th>
              {l.phase === 'oficina' && <th className="r">Situação</th>}
            </tr>
          </thead>
          <tbody>
            {seasonTable(l).map((t, i) => (
              <tr key={t.id} className={t === mine ? 'you' : undefined}>
                <td className="rk">{i + 1}</td>
                <td>
                  {t.number} {t.name} {t === mine && <span className="ds-badge accent">Você</span>}
                </td>
                <td className="num">{t.points}</td>
                <td className="num">
                  {t.record.w}-{t.record.l}-{t.record.t}
                </td>
                <td className="num">{t.trophies.length}</td>
                {l.phase === 'oficina' && (
                  <td className="r">
                    {t.ready ? 'Pronta ' : 'Preparando '}
                    {(boss || t === mine) && (
                      <button className="ds-btn ghost small" aria-label={`Tirar ${t.name}`} disabled={busy} onClick={() => void send({ k: 'leave', team: t.id })}>
                        {t === mine ? 'Sair' : 'Tirar'}
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** the matches this player can play now: the first one alone, and every one with friends */
function MyNext({ l, e, seat, mine, src, settings, send, onPlay, onJoin, autoId }: SeasonProps & { e: CareerEvent; mine: LeagueTeam; autoId: string | null }) {
  const [opening, setOpening] = useState('');
  const [error, setError] = useState('');
  const ahead = pendingMatches(e).filter((m) => m.people.includes(seat));
  const shared = ahead.filter((m) => m.people.length > 1);
  const alone = ahead.find((m) => m.people.length === 1);

  const enter = async (m: LeagueMatch): Promise<void> => {
    const code = l.rooms[m.id];
    if (!code) return;
    const program = loadAutos().programs.find((x) => x.id === autoId) ?? null;
    const autoDriver = autoDriverFor(program) ?? undefined;
    const own = { startIndex: settings.startIndex, startPose: null, spec: leagueSpec(mine) };
    const start = autoDriver && program ? withProgramStart(own, program) : own;
    const view = soloView(e, m, seat);
    setError('');
    setOpening(m.id);
    try {
      const bots = (['red', 'blue'] as const).flatMap((alliance) =>
        m[alliance].filter((t) => !m.people.includes(t)).map((t) => ({ alliance, tier: tierOf(e.teams[t].rating), name: teamText(e.teams[t]), team: e.teams[t].number })),
      );
      onJoin({
        room: code,
        game: 'biobuzz',
        name: mine.name,
        back: 'season',
        pending: src === 'lan' ? undefined : await matchRoom(code, 'biobuzz'),
        seat: { settings: careerSettings(settings, { team: mine, garage: mine.garage }, view, start.startIndex, start.startPose), bots },
        plan: {
          autoDriver,
          onResult: ({ world, auto, result, run }) => {
            const line = matchLineOf(world, auto);
            line.red.total = result.score.red;
            line.blue.total = result.score.blue;
            handIn(src, 'carreira', { k: 'report', match: m.id, run, line });
          },
        },
      });
    } catch (err) {
      setError((err as Error).message);
      setOpening('');
    }
  };

  return (
    <>
      {shared.map((m) => {
        const side = (a: 'red' | 'blue'): Team[] => m[a].map((t) => e.teams[t]);
        return (
          <section key={m.id} className="ds-panel">
            <div className="ds-panel-h">
              <h2 className="ds-panel-title">Partida com amigos: {m.label}</h2>
              {m.ties > 0 && <span className="ds-chip">Repetição por empate</span>}
            </div>
            <div className="ds-panel-body stack">
              <div className="ds-career-sides">
                <Side who={seat} people={l.teams.length} label="Vermelha" color="red" teams={side('red')} />
                <Side who={seat} people={l.teams.length} label="Azul" color="blue" teams={side('blue')} />
              </div>
              <div className="ds-field-row">
                <span className="grow ds-hint">Combinem a hora: a sala começa com todos dentro, e a IA dirige as outras equipes.</span>
                <button className="ds-btn primary" disabled={opening !== ''} onClick={() => void enter(m)}>
                  {opening === m.id ? 'Abrindo a sala…' : 'Entrar na partida'}
                </button>
              </div>
            </div>
          </section>
        );
      })}
      {error && (
        <p className="ds-hint err" role="alert">
          {error}
        </p>
      )}
      {alone && (
        <MatchCard
          key={`${alone.id}-${alone.ties}`}
          e={e}
          m={soloView(e, alone, seat)}
          who={seat}
          robot={{ team: mine, garage: mine.garage }}
          autoId={autoId}
          seed={l.rng}
          settings={settings}
          onPlay={onPlay}
          onLine={(line, played) => {
            const body = { k: 'report', match: alone.id, run: newRun(), line } as const;
            // a simulated one shows at once; a played one is handed in while this screen is away
            if (played) handIn(src, 'carreira', body);
            else void send(body).then((ok) => ok || handIn(src, 'carreira', body));
          }}
        />
      )}
    </>
  );
}

/** what the event is waiting for, and the organiser's way past somebody who is not here */
function Waiting({ l, e, boss, seat, busy, send }: SeasonProps & { e: CareerEvent }) {
  const name = (i: number): string => l.teams[i]?.name ?? '?';
  const s = e.phase === 'selection' ? e.selection : null;
  const turn = !s ? -1 : s.offer !== null ? (s.to ?? -1) : l.teams.findIndex((_, i) => playerPicks(e, i));
  const others = pendingMatches(e).filter((m) => !(m.people.length === 1 && m.people[0] === seat));
  if (turn === seat && others.length === 0) return null;
  if (turn < 0 && others.length === 0) return null;
  return (
    <section className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">O evento espera por</h2>
      </div>
      <div className="ds-panel-body stack">
        {boss && <p className="ds-hint">Se alguém não puder jogar, sorteie o resultado: ele sai do nível das equipes.</p>}
        <ul className="ds-lan-players">
          {turn >= 0 && turn !== seat && (
            <li>
              <span>
                {name(turn)}: {s!.offer !== null ? 'responder um convite' : 'escolher o parceiro'}
              </span>
              {boss && (
                <button className="ds-btn ghost small" disabled={busy} onClick={() => void send({ k: 'decide' })}>
                  Decidir por essa equipe
                </button>
              )}
            </li>
          )}
          {others.map((m) => (
            <li key={m.id}>
              <span>
                {m.people.map(name).join(', ')}: {m.label}
              </span>
              {boss && (
                <button className="ds-btn ghost small" aria-label={`Sortear o resultado: ${m.label}`} disabled={busy} onClick={() => void send({ k: 'draw', match: m.id })}>
                  Sortear
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
