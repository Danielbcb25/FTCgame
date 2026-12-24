import { useState } from 'react';
import type { GameSettings, RoomPlan } from '../game';
import type { GameId } from '../games/types';
import { LINKS, seasonFor } from '../seasons';
import { generateRoomCode } from '../net/roomCode';
import type { TournamentRequest, TournamentRoom, TournamentView } from '../tournament/api';
import { matchTitle, nextFor, playable, ready, sideOf, standings, T_MAX_PLAYERS, T_MIN, T_NAME_MAX, T_ROUNDS_MAX, T_SCORE_MAX, type TFormat, type TMatch, type Tournament, type TSide } from '../tournament/model';
import { matchRoom } from '../lan/group';
import type { PendingLanRoom } from '../lan/pending';
import { handIn, type Source } from './deskClient';
import { GroupPanel } from './GroupPanel';
import { useTournament } from './tournamentStore';
import { copyText } from './copyText';

/**
 * MATCHES AND TOURNAMENTS ON ONE NETWORK.
 *
 * Connected to a LAN server this lists its open rooms, so a match starts with a click and not by
 * reading six letters across a table, and runs a tournament whose scores come from the rooms.
 * In a P2P group the tournament is in the tab of whoever opened it, each match is a room between
 * the players' own browsers, and their browsers say how it finished. With neither it still keeps a
 * tournament, on this device, and says how to start a server.
 */

export interface LanJoin {
  room: string;
  game: GameId;
  name: string;
  /** the side the bracket says; absent in a free match */
  alliance?: TSide;
  /** (P2P) the room, already reached */
  pending?: PendingLanRoom;
  plan?: RoomPlan;
  /** a career match: what to play it on, and who the AI drives */
  seat?: { settings: GameSettings; bots: { alliance: TSide; tier: string; name: string; team?: number }[] };
  /** the screen this match belongs to; absent is the tournament's */
  back?: 'season';
}

const FORMATS: { id: TFormat; name: string; hint: string }[] = [
  { id: 'liga', name: 'Todos contra todos', hint: '1 contra 1. Ganha quem somar mais vitórias.' },
  { id: 'mata', name: 'Mata-mata', hint: '1 contra 1. Quem perde sai; empate é jogado de novo.' },
  { id: 'ftc', name: 'Alianças (FTC)', hint: '2 contra 2 com parceiros sorteados a cada partida, e uma final entre os quatro melhores.' },
];

const HOST_STEPS = [
  { what: 'Baixe o código', cmd: `git clone ${LINKS.fork}` },
  { what: 'Entre na pasta', cmd: 'cd FTCgame' },
  { what: 'Instale uma vez', cmd: 'npm ci' },
  { what: 'Abra o servidor', cmd: 'npm run lan' },
] as const;

const PHASE: Record<string, string> = { pre: 'Começando', auto: 'AUTO', transition: 'Transição', teleop: 'TELEOP', post: 'Encerrada' };
const roomState = (r: TournamentRoom): string => (r.live ? (PHASE[r.live.phase] ?? 'Em jogo') : r.state === 'full' ? 'Completa' : r.state === 'strategy' ? 'Começando' : r.state === 'match' ? 'Encerrada' : 'Esperando jogadores');

export function LanHub({
  settings,
  displayName,
  onJoin,
  onWatch,
  onConnect,
}: {
  settings: GameSettings;
  displayName?: string | null;
  onJoin: (j: LanJoin) => void;
  onWatch: (room: string) => void;
  /** the LAN screen, to connect by address; absent where this build hides it */
  onConnect?: () => void;
}) {
  const T = useTournament();
  const { view, src } = T;
  const lan = src === 'lan';
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState('');
  const name = T.name || displayName || '';

  /** a bracket match in a P2P group: reach its room first, and hand the score in after */
  const joinInGroup = async (j: LanJoin): Promise<void> => {
    if (!src) return;
    setOpening(true);
    setFailed('');
    try {
      onJoin({
        ...j,
        pending: await matchRoom(j.room, j.game),
        plan: { onResult: ({ result, run, drivers }) => handIn(src, 'torneio', { k: 'report', room: j.room, run, score: result.score, drivers }) },
      });
    } catch (e) {
      setFailed((e as Error).message);
    }
    setOpening(false);
  };

  return (
    <>
      <h1 className="ds-h1">Partidas e torneios</h1>
      <p className="ds-sub">
        {lan
          ? 'Um computador abre o servidor e os outros jogam pelo navegador, na mesma rede e sem internet.'
          : 'Pela internet em um grupo P2P, na mesma rede com um servidor da LAN, ou só para anotar os placares neste aparelho.'}
      </p>
      <GroupPanel path="torneio" what="O torneio fica" />

      {T.offline && lan && (
        <p className="ds-hint err" role="alert">
          O servidor da LAN não está respondendo. Confira o computador que o abriu; esta página volta sozinha.
        </p>
      )}
      {lan && view && <Matches view={view} settings={settings} name={name} setName={T.setName} onJoin={onJoin} onWatch={onWatch} />}
      {view && (
        <TournamentPanel
          view={view}
          src={src}
          name={name}
          setName={T.setName}
          busy={T.busy || opening}
          error={T.error ?? (failed || null)}
          game={settings.game}
          send={T.send}
          onJoin={lan ? onJoin : (j) => void joinInGroup(j)}
          onWatch={onWatch}
        />
      )}
      {!view && !T.offline && <div className="ds-loading">Procurando o torneio…</div>}
      {!src && <HowTo onConnect={onConnect} />}
    </>
  );
}

function HowTo({ onConnect }: { onConnect?: () => void }) {
  const [copied, setCopied] = useState('');
  return (
    <section className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Abrir um servidor da LAN</h2>
        {onConnect && (
          <button className="ds-btn ghost small" onClick={onConnect}>
            Já tenho um endereço
          </button>
        )}
      </div>
      <div className="ds-panel-body stack">
        <p className="ds-hint">
          Faça isto em um computador só, com Node.js 22 ou mais novo. Ele mostra um endereço como http://192.168.0.10:8787, e todos (ele também) jogam por esse endereço.
        </p>
        <ol className="ds-lan-steps">
          {HOST_STEPS.map((s) => (
            <li key={s.cmd}>
              <span>{s.what}</span>
              <code>{s.cmd}</code>
              <button
                className="ds-btn ghost small"
                aria-label={`Copiar: ${s.cmd}`}
                onClick={() => copyText(s.cmd, (done) => setCopied(done ? s.cmd : ''))}
              >
                {copied === s.cmd ? 'Copiado' : 'Copiar'}
              </button>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function NameField({ name, setName }: { name: string; setName: (n: string) => void }) {
  return (
    <label className="ds-field">
      <span className="cap">Seu nome</span>
      <input className="ds-input" value={name} maxLength={T_NAME_MAX} placeholder="Como os outros vão ver você" onChange={(e) => setName(e.target.value)} />
    </label>
  );
}

function Matches({ view, settings, name, setName, onJoin, onWatch }: { view: TournamentView; settings: GameSettings; name: string; setName: (n: string) => void; onJoin: (j: LanJoin) => void; onWatch: (room: string) => void }) {
  const [copied, setCopied] = useState(false);
  const booked = new Set(view.t?.matches.map((m) => m.room));
  const rooms = view.rooms.filter((r) => !booked.has(r.code));
  const who = name.trim();
  return (
    <section className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Partidas</h2>
        <button className="ds-btn primary small" disabled={!who} onClick={() => onJoin({ room: generateRoomCode(), game: settings.game, name: who })}>
          Criar partida
        </button>
      </div>
      <div className="ds-panel-body stack">
        <div className="ds-fields">
          <NameField name={name} setName={setName} />
          {view.urls.length > 0 && (
            <div className="ds-field">
              <span className="cap">Endereço para os outros</span>
              <span className="ds-field-row">
                <code>{view.urls[0]}</code>
                <button className="ds-btn ghost small" onClick={() => copyText(view.urls[0], setCopied)}>
                  {copied ? 'Copiado' : 'Copiar'}
                </button>
              </span>
              {view.urls.length > 1 && <span className="ds-hint">Se não abrir, tente {view.urls.slice(1, 3).join(' ou ')}.</span>}
            </div>
          )}
        </div>
        {rooms.length === 0 ? (
          <div className="ds-empty">
            <p className="big">Nenhuma partida aberta</p>
            <p>Crie uma e ela aparece aqui para todos da rede.</p>
          </div>
        ) : (
          <div className="ds-table-scroll">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>Sala</th>
                  <th>Jogo</th>
                  <th>Situação</th>
                  <th className="num">Lugares</th>
                  <th className="r">Entrar</th>
                </tr>
              </thead>
              <tbody>
                {rooms.map((r) => (
                  <tr key={r.code}>
                    <td>
                      <code>{r.code}</code>
                    </td>
                    <td>{seasonFor(r.game).name}</td>
                    <td>
                      {roomState(r)}
                      {r.live && `, ${r.live.score.red} a ${r.live.score.blue}`}
                    </td>
                    <td className="num">
                      {r.players}/{r.capacity}
                    </td>
                    <td className="r">
                      {r.joinable ? (
                        <button className="ds-btn small" disabled={!who} onClick={() => onJoin({ room: r.code, game: r.game, name: who })}>
                          Jogar
                        </button>
                      ) : r.live ? (
                        <button className="ds-btn ghost small" onClick={() => onWatch(r.code)}>
                          Assistir
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

interface PanelProps {
  view: TournamentView | null;
  src: Source;
  name: string;
  setName: (n: string) => void;
  busy: boolean;
  error: string | null;
  game: GameId;
  send: (r: TournamentRequest) => Promise<boolean>;
  onJoin: (j: LanJoin) => void;
  onWatch: (room: string) => void;
}

function TournamentPanel(p: PanelProps) {
  const t = p.view?.t ?? null;
  const [closing, setClosing] = useState(false);
  const boss = p.view?.organiser ?? false;
  return (
    <section className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">{t ? t.name : 'Torneio'}</h2>
        {t && boss && (
          <span className="ds-field-row">
            {closing ? (
              <>
                <button className="ds-btn ghost small" onClick={() => setClosing(false)}>
                  Manter
                </button>
                <button
                  className="ds-btn danger small"
                  onClick={() => {
                    setClosing(false);
                    void p.send({ k: 'close' });
                  }}
                >
                  Apagar o torneio
                </button>
              </>
            ) : (
              <button className="ds-btn ghost small" onClick={() => setClosing(true)}>
                Encerrar…
              </button>
            )}
          </span>
        )}
      </div>
      <div className="ds-panel-body stack">
        {!t && <Create {...p} />}
        {t && (
          <p className="ds-hint">
            {FORMATS.find((f) => f.id === t.format)!.name}, {t.players.length} {t.players.length === 1 ? 'jogador' : 'jogadores'}
            {t.format === 'ftc' ? `, ${t.rounds} ${t.rounds === 1 ? 'partida' : 'partidas'} para cada um` : ''}.{!p.src && ' Este torneio fica neste aparelho: anote os placares aqui.'}
          </p>
        )}
        {t?.phase === 'inscricao' && <SignUp {...p} t={t} boss={boss} />}
        {t && t.phase !== 'inscricao' && <Running {...p} t={t} boss={boss} />}
        {p.error && (
          <p className="ds-hint err" role="alert">
            {p.error}
          </p>
        )}
      </div>
    </section>
  );
}

function Create({ send, busy, game }: PanelProps) {
  const [title, setTitle] = useState('Torneio da equipe');
  const [format, setFormat] = useState<TFormat>('liga');
  const [rounds, setRounds] = useState(3);
  return (
    <form
      className="ds-lan-form"
      onSubmit={(e) => {
        e.preventDefault();
        void send({ k: 'create', name: title, format, rounds, game });
      }}
    >
      <div className="ds-fields">
        <label className="ds-field">
          <span className="cap">Nome do torneio</span>
          <input className="ds-input" value={title} maxLength={T_NAME_MAX} onChange={(e) => setTitle(e.target.value)} />
        </label>
        {format === 'ftc' && (
          <label className="ds-field">
            <span className="cap">Partidas por jogador</span>
            <select className="ds-select" value={rounds} onChange={(e) => setRounds(Number(e.target.value))}>
              {Array.from({ length: T_ROUNDS_MAX }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="ds-segs" role="group" aria-label="Formato">
        {FORMATS.map((f) => (
          <button key={f.id} type="button" className={`ds-seg${format === f.id ? ' on' : ''}`} aria-pressed={format === f.id} onClick={() => setFormat(f.id)}>
            {f.name}
          </button>
        ))}
      </div>
      <p className="ds-hint">
        {FORMATS.find((f) => f.id === format)!.hint} De {T_MIN[format]} a {T_MAX_PLAYERS} jogadores.
      </p>
      <div className="ds-field-row">
        <button className="ds-btn primary" disabled={busy}>
          Criar torneio
        </button>
      </div>
    </form>
  );
}

function SignUp({ t, boss, view, src, name, setName, send, busy }: PanelProps & { t: Tournament; boss: boolean }) {
  const [guest, setGuest] = useState('');
  const me = view?.me ?? null;
  const missing = T_MIN[t.format] - t.players.length;
  return (
    <>
      {src && me === null && (
        <div className="ds-field-row">
          {src !== 'lan' && <NameField name={name} setName={setName} />}
          <button className="ds-btn primary" disabled={busy || !name.trim()} onClick={() => void send({ k: 'enter', name })}>
            {name.trim() ? `Entrar como ${name.trim()}` : 'Entrar no torneio'}
          </button>
          {!name.trim() && src === 'lan' && <span className="ds-hint">Escreva seu nome no quadro de partidas, acima.</span>}
        </div>
      )}
      <ul className="ds-lan-players">
        {t.players.map((p) => (
          <li key={p.id}>
            <span>
              {p.name} {p.id === me && <span className="ds-badge accent">Você</span>}
            </span>
            {(boss || p.id === me) && (
              <button className="ds-btn ghost small" aria-label={`Remover ${p.name}`} disabled={busy} onClick={() => void send({ k: 'leave', player: p.id })}>
                {p.id === me ? 'Sair' : 'Remover'}
              </button>
            )}
          </li>
        ))}
      </ul>
      {boss && (
        <form
          className="ds-field-row"
          onSubmit={(e) => {
            e.preventDefault();
            void send({ k: 'enter', name: guest, guest: true }).then((ok) => ok && setGuest(''));
          }}
        >
          <label className="ds-field">
            <span className="cap">Inscrever alguém</span>
            <input className="ds-input" value={guest} maxLength={T_NAME_MAX} onChange={(e) => setGuest(e.target.value)} />
          </label>
          <button className="ds-btn" disabled={busy || !guest.trim()}>
            Inscrever
          </button>
        </form>
      )}
      <div className="ds-field-row">
        <span className="grow ds-hint" role="status">
          {missing > 0 ? (missing === 1 ? 'Falta 1 jogador para começar.' : `Faltam ${missing} jogadores para começar.`) : boss ? 'Ao começar, as partidas são sorteadas e as inscrições fecham.' : 'Esperando o organizador começar.'}
        </span>
        {boss && (
          <button className="ds-btn primary" disabled={busy || missing > 0} onClick={() => void send({ k: 'start' })}>
            Começar o torneio
          </button>
        )}
      </div>
    </>
  );
}

function Running(p: PanelProps & { t: Tournament; boss: boolean }) {
  const { t, view, src } = p;
  const who = (id: number): string => t.players.find((q) => q.id === id)?.name ?? '?';
  const team = (ids: number[]): string => (ids.length ? ids.map(who).join(' e ') : 'a definir');
  const me = view?.me ?? null;
  const next = me === null || t.phase === 'fim' ? null : nextFor(t, me);
  const side = next && me !== null ? sideOf(next, me) : null;
  const table = standings(t);
  const roomFor = (m: TMatch): TournamentRoom | undefined => view?.rooms.find((r) => r.code === m.room);
  return (
    <>
      {t.phase === 'fim' && (
        <div className="ds-empty">
          <p className="big">{t.champions.length > 1 ? `Campeões: ${team(t.champions)}` : `Campeão: ${team(t.champions)}`}</p>
        </div>
      )}
      {next && side && (
        <div className="ds-lan-next">
          <span>
            <b>Sua próxima partida: {matchTitle(t, next)}</b>
            <br />
            {team(next.red)} (vermelha) contra {team(next.blue)} (azul)
            {next.ties > 0 && '. Empatou: joguem de novo.'}
          </span>
          <button className="ds-btn primary" disabled={p.busy} onClick={() => p.onJoin({ room: next.room, game: t.game, name: who(me!), alliance: side })}>
            Entrar na partida
          </button>
        </div>
      )}
      {me !== null && !next && t.phase !== 'fim' && <p className="ds-hint">Você não tem partida marcada agora.</p>}
      <div className="ds-table-scroll">
        <table className="ds-table">
          <thead>
            <tr>
              <th>Partida</th>
              <th>Vermelha</th>
              <th>Azul</th>
              <th className="r">Placar</th>
            </tr>
          </thead>
          <tbody>
            {t.matches.map((m) => (
              <MatchRow key={m.id} m={m} title={matchTitle(t, m)} red={team(m.red)} blue={team(m.blue)} room={src === 'lan' ? roomFor(m) : undefined} {...p} />
            ))}
          </tbody>
        </table>
      </div>
      {t.format !== 'mata' && (
        <div className="ds-table-scroll">
          <table className="ds-table">
            <thead>
              <tr>
                <th className="num">Lugar</th>
                <th>Jogador</th>
                <th className="num">V-E-D</th>
                <th className="num" title="Vitória vale 2 e empate vale 1, em média por partida">
                  Média
                </th>
                <th className="num" title="Pontos da aliança, em média por partida">
                  Pontos
                </th>
              </tr>
            </thead>
            <tbody>
              {table.map((r, i) => (
                <tr key={r.player}>
                  <td className="num">{i + 1}</td>
                  <td>
                    {who(r.player)} {r.player === me && <span className="ds-badge accent">Você</span>}
                  </td>
                  <td className="num">
                    {r.wins}-{r.ties}-{r.losses}
                  </td>
                  <td className="num">{r.avg.toFixed(2)}</td>
                  <td className="num">{r.points.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function MatchRow({ m, title, red, blue, room, boss, busy, send, onWatch }: PanelProps & { boss: boolean; m: TMatch; title: string; red: string; blue: string; room?: TournamentRoom }) {
  const [edit, setEdit] = useState<{ red: string; blue: string } | null>(null);
  const val = (s: string): number | null => (/^\d{1,4}$/.test(s.trim()) && Number(s) <= T_SCORE_MAX ? Number(s) : null);
  const r = edit && val(edit.red);
  const b = edit && val(edit.blue);
  const live = room?.live && room.live.phase !== 'post' ? room.live : null;
  return (
    <tr>
      <td>{title}</td>
      <td>{red}</td>
      <td>{blue}</td>
      <td className="r">
        {edit ? (
          <form
            className="ds-lan-score"
            onSubmit={(e) => {
              e.preventDefault();
              if (r === null || b === null) return;
              void send({ k: 'score', match: m.id, red: r, blue: b }).then((ok) => ok && setEdit(null));
            }}
          >
            <input className="ds-input ds-auto-num" inputMode="numeric" autoFocus aria-label={`Pontos da vermelha, ${title}`} value={edit.red} onChange={(e) => setEdit({ ...edit, red: e.target.value })} />
            <span>a</span>
            <input className="ds-input ds-auto-num" inputMode="numeric" aria-label={`Pontos da azul, ${title}`} value={edit.blue} onChange={(e) => setEdit({ ...edit, blue: e.target.value })} />
            <button className="ds-btn primary small" disabled={busy || r === null || b === null}>
              Salvar
            </button>
            <button className="ds-btn ghost small" type="button" onClick={() => setEdit(null)}>
              Cancelar
            </button>
          </form>
        ) : (
          <span className="ds-lan-score">
            {m.score ? (
              <b>
                {m.score.red} a {m.score.blue}
              </b>
            ) : live ? (
              <span>
                {live.score.red} a {live.score.blue}, {PHASE[live.phase] ?? 'em jogo'}
              </span>
            ) : playable(m) ? (
              <span className="ds-hint">{room && room.players > 0 ? `${room.players} na sala` : m.ties > 0 ? 'empate, jogar de novo' : 'por jogar'}</span>
            ) : null}
            {live && (
              <button className="ds-btn ghost small" onClick={() => onWatch(m.room)}>
                Assistir
              </button>
            )}
            {boss && ready(m) && (
              <button className="ds-btn ghost small" aria-label={`${m.score ? 'Corrigir' : 'Anotar'} o placar: ${title}`} onClick={() => setEdit({ red: m.score ? String(m.score.red) : '', blue: m.score ? String(m.score.blue) : '' })}>
                {m.score ? 'Corrigir' : 'Anotar'}
              </button>
            )}
            {boss && m.score && (
              <button className="ds-btn ghost small" aria-label={`Apagar o placar: ${title}`} disabled={busy} onClick={() => void send({ k: 'undo', match: m.id })}>
                Apagar
              </button>
            )}
          </span>
        )}
      </td>
    </tr>
  );
}
