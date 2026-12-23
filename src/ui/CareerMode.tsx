import { useState } from 'react';
import type { GameSettings, SoloPlan } from '../game';
import {
  answerOffer,
  CAREER_NAME_MAX,
  DIFFICULTIES,
  enterEvent,
  EVENTS,
  fitPart,
  leaveEvent,
  newCareer,
  newSeason,
  pickPartner,
  PLAYER,
  playerMatch,
  prepare,
  recordMatch,
  type Career,
  type CareerEvent,
  type Difficulty,
} from '../career/model';
import { lanActive } from '../net/env';
import { savedGroup } from '../lan/group';
import { AdvanceTable, AutoPicker, Awards, Bracket, DifficultyPicker, EventPay, MatchCard, money, MyMatches, Ranking, SelectionPanel, Shop } from './careerParts';
import { loadCareer, saveCareer } from './careerStore';
import { INVITED_GROUP } from './invite';
import { LeagueCareer } from './LeagueCareer';
import type { LanJoin } from './LanHub';

/**
 * CAREER MODE — the screens around the matches. The season is `src/career/model.ts`; the matches
 * are dsim's own, played (`onPlay`) or stepped headless (`simulateCareerMatch`) from one line-up.
 */

/** alone, or with friends: two careers that do not share anything */
export function CareerMode({ onJoin, displayName, ...p }: SoloProps & { onJoin: (j: LanJoin) => void; displayName?: string | null }) {
  const [friends, setFriends] = useState(() => lanActive() || INVITED_GROUP !== '' || savedGroup()?.closed === false);
  return (
    <>
      <div className="ds-segs ds-career-kind" role="group" aria-label="Tipo de carreira">
        {[false, true].map((f) => (
          <button key={String(f)} type="button" className={`ds-seg${friends === f ? ' on' : ''}`} aria-pressed={friends === f} onClick={() => setFriends(f)}>
            {f ? 'Com amigos' : 'Sozinho'}
          </button>
        ))}
      </div>
      {friends ? <LeagueCareer {...p} onJoin={onJoin} displayName={displayName} /> : <SoloCareer {...p} />}
    </>
  );
}

interface SoloProps {
  settings: GameSettings;
  onPlay: (run: { settings: GameSettings; plan: SoloPlan }) => void;
  onAutonomous: () => void;
}

function SoloCareer({ settings, onPlay, onAutonomous }: SoloProps) {
  const [career, setCareer] = useState<Career | null>(loadCareer);
  const [saveFailed, setSaveFailed] = useState(false);
  const [ending, setEnding] = useState(false);
  const commit = (c: Career | null): void => {
    setCareer(c);
    setSaveFailed(!saveCareer(c));
  };

  if (!career) return <NewTeam onStart={(name, number, difficulty) => commit(newCareer(name, number, Date.now() | 0, difficulty))} />;

  const e = career.event;
  const m = playerMatch(career);
  const where = e ? EVENTS[e.def].name : career.next !== null ? 'Oficina' : 'encerrada';
  return (
    <>
      <h1 className="ds-h1">
        {career.team.number} {career.team.name}
      </h1>
      <p className="ds-sub">
        Temporada {career.season}, {where}. Dificuldade: {DIFFICULTIES[career.difficulty].label}. Caixa: {money(career.money)}. Histórico: {career.record.w} V, {career.record.l} D, {career.record.t} E.
      </p>
      {saveFailed && (
        <p className="ds-form-err" role="alert">
          Não foi possível salvar a carreira neste navegador. Libere espaço ou saia da janela anônima.
        </p>
      )}

      {!e && career.next !== null && <Workshop career={career} commit={commit} onAutonomous={onAutonomous} />}
      {!e && career.next === null && <SeasonOver career={career} commit={commit} />}
      {e && m && (
        <MatchCard
          e={e}
          m={m}
          robot={career}
          autoId={career.autoId}
          seed={career.rng}
          settings={settings}
          onPlay={onPlay}
          onLine={(line, played) => {
            if (!played) return commit(recordMatch(career, line));
            // against the save, not this closure: the screen is unmounted while the match runs
            const now = loadCareer() ?? career;
            const pm = playerMatch(now);
            if (pm && pm.kind === m.kind && pm.index === m.index && pm.replayOf === m.replayOf) saveCareer(recordMatch(now, line));
          }}
        />
      )}
      {e && e.phase === 'selection' && <SelectionPanel e={e} onPick={(t) => commit(pickPartner(career, t))} onAnswer={(yes) => commit(answerOffer(career, yes))} />}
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

function NewTeam({ onStart }: { onStart: (name: string, number: number, difficulty: Difficulty) => void }) {
  const [name, setName] = useState('');
  const [num, setNum] = useState('');
  const [difficulty, setDifficulty] = useState<Difficulty>('normal');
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
          if (name.trim() && numOk) onStart(name, n, difficulty);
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
          <DifficultyPicker value={difficulty} onPick={setDifficulty} />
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
          <EventPay def={career.next!} difficulty={career.difficulty} />
          <div className="ds-field-row">
            <AutoPicker autoId={career.autoId} onPick={(autoId) => commit({ ...career, autoId })} onAutonomous={onAutonomous} />
            <button className="ds-btn primary" onClick={() => commit(enterEvent(career))}>
              Entrar no evento
            </button>
          </div>
        </div>
      </section>

      <Shop team={career} onPrep={(a) => commit(prepare(career, a))} onFit={(slot, part) => commit(fitPart(career, slot, part))} />
    </>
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
        <Awards e={e} />
        <div className="ds-field-row">
          <span className="grow" />
          <button className="ds-btn primary" onClick={() => commit(leaveEvent(career))}>
            Continuar
          </button>
        </div>
      </div>
      <AdvanceTable e={e} />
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

