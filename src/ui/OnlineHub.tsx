import { useEffect, useRef, useState } from 'react';
import type { GameSettings } from '../game';
import { seasonFor } from '../seasons';
import { normalizeRoomCode, ROOM_CODE_LENGTH } from '../net/roomCode';
import type { LanHost } from '../lan/hostRuntime';
import { keepHostedRoom, takeHostedRoom } from '../lan/hostKeeper';
import type { PendingLanRoom } from '../lan/pending';
import { answerByHand, askByHand, CANNOT_REACH, hostP2p, joinP2p } from '../lan/p2p';
import { copyText } from './copyText';

/**
 * PLAYING ACROSS THE INTERNET WITHOUT A GAME SERVER.
 *
 * Whoever creates the room runs the match in their own tab and the others connect straight to it
 * (`lan/p2p.ts`). There are no accounts and nobody checks the score: it is for people who trust
 * each other.
 */

const NAME_MAX = 20;

export function OnlineHub({
  settings,
  displayName,
  invited,
  guard,
  onEnter,
}: {
  settings: GameSettings;
  displayName?: string | null;
  /** a code from a link somebody sent */
  invited: string;
  /** runs `go` unless something stops this player from starting a game */
  guard: (go: () => void) => void;
  onEnter: (room: PendingLanRoom, name: string) => void;
}) {
  const [name, setName] = useState(displayName || settings.spec.teamName || '');
  const who = name.trim();
  const [host, setHost] = useState<LanHost | null>(null);
  const [guests, setGuests] = useState(0);
  const [slow, setSlow] = useState(false);
  const [code, setCode] = useState(() => normalizeRoomCode(invited));
  const [busy, setBusy] = useState<'' | 'host' | 'join'>('');
  const [hostErr, setHostErr] = useState('');
  const [joinErr, setJoinErr] = useState('');
  const [copied, setCopied] = useState('');
  /** the room this screen owns, for the unmount: state is stale there, and it may be handed on */
  const own = useRef<LanHost | null>(null);
  const alive = useRef(true);

  const events = {
    onGuests: (n: number) => setGuests(n),
    onHealth: (h: { behind: number }) => setSlow(h.behind > 1000),
    onStopped: (why: string) => {
      own.current = null;
      setHost(null);
      setGuests(0);
      setHostErr(why);
    },
  };
  const adopt = (h: LanHost): void => {
    own.current = h;
    setHost(h);
    setGuests(h.guests);
  };

  useEffect(() => {
    alive.current = true;
    const kept = takeHostedRoom(true);
    if (kept) {
      kept.setEvents(events);
      adopt(kept);
    }
    return () => {
      alive.current = false;
      // leaving this screen keeps the room: players may be on their way in
      if (own.current) keepHostedRoom(own.current);
      own.current = null;
    };
  }, []);

  const create = (byCode: boolean): void =>
    guard(() => {
      setBusy('host');
      setHostErr('');
      hostP2p(settings.game, events, byCode)
        .then((h) => {
          if (alive.current) adopt(h);
          else h.stop();
        })
        .catch((e: Error) => setHostErr(e.message))
        .finally(() => setBusy(''));
    });

  const stop = (): void => {
    host?.stop();
    setHostErr('');
  };

  const join = (): void =>
    guard(() => {
      setBusy('join');
      setJoinErr('');
      joinP2p(code)
        .then((transport) => {
          if (alive.current) onEnter({ transport, code, hosting: false }, who);
          else transport.close();
        })
        .catch((e: Error) => setJoinErr(e.message))
        .finally(() => setBusy(''));
    });

  const copy = (text: string): void => copyText(text, (ok) => setCopied(ok ? text : ''));
  const link = host ? `${window.location.origin}/${host.game}/online?sala=${host.code}` : '';
  const copyBtn = (text: string, label: string) => (
    <button className="ds-btn ghost small" onClick={() => copy(text)}>
      {copied === text ? 'Copiado' : label}
    </button>
  );

  return (
    <>
      <h1 className="ds-h1">Online entre amigos (P2P)</h1>
      <p className="ds-sub">Cada um na sua casa, sem servidor e sem conta. A partida roda no navegador de quem cria a sala.</p>

      <section className="ds-panel">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Quem é você</h2>
        </div>
        <div className="ds-panel-body">
          <label className="ds-field">
            <span className="cap">Seu nome</span>
            <input className="ds-input" value={name} maxLength={NAME_MAX} placeholder="Como os outros vão ver você" onChange={(e) => setName(e.target.value)} />
          </label>
        </div>
      </section>

      <section className="ds-panel">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Criar uma sala</h2>
          {host && (
            <button className="ds-btn ghost small" onClick={stop}>
              Fechar a sala
            </button>
          )}
        </div>
        <div className="ds-panel-body stack">
          {!host && (
            <>
              <p className="ds-hint">Uma sala de {seasonFor(settings.game).name} para até 4 pessoas. Deixe esta aba aberta: se ela fechar, a partida acaba para todos.</p>
              <div className="ds-field-row">
                <button className="ds-btn primary" disabled={busy !== '' || !who} onClick={() => create(true)}>
                  {busy === 'host' ? 'Criando…' : 'Criar sala'}
                </button>
                {!who && <span className="ds-hint">Escreva seu nome primeiro.</span>}
              </div>
            </>
          )}
          {host && (
            <>
              <div className="ds-lan-next">
                <span>
                  Código da sala
                  <br />
                  <b className="ds-online-code">{host.code}</b>
                </span>
                <span className="ds-field-row">
                  {copyBtn(host.code, 'Copiar código')}
                  {copyBtn(link, 'Copiar link')}
                  <button className="ds-btn primary" disabled={!who} onClick={() => guard(() => onEnter({ transport: host.transport, code: host.code, hosting: true }, who))}>
                    Entrar na sala
                  </button>
                </span>
              </div>
              <p className="ds-hint" role="status">
                {guests === 0 ? 'Ninguém entrou ainda. Mande o código ou o link.' : guests === 1 ? '1 pessoa conectada.' : `${guests} pessoas conectadas.`}
                {slow && ' Este computador está lento para rodar a partida: feche outras abas.'}
              </p>
              <AnswerByHand host={host} copyBtn={copyBtn} />
            </>
          )}
          {hostErr && (
            <p className="ds-hint err" role="alert">
              {hostErr}
            </p>
          )}
          {!host && hostErr && (
            <div className="ds-field-row">
              <button className="ds-btn small" disabled={busy !== '' || !who} onClick={() => create(false)}>
                Criar sala só por mensagem
              </button>
            </div>
          )}
        </div>
      </section>

      {!host && (
        <section className="ds-panel">
          <div className="ds-panel-h">
            <h2 className="ds-panel-title">Entrar em uma sala</h2>
          </div>
          <div className="ds-panel-body stack">
            <form
              className="ds-field-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (code.length === ROOM_CODE_LENGTH && who && !busy) join();
              }}
            >
              <label className="ds-field">
                <span className="cap">Código da sala</span>
                <input className="ds-input" value={code} autoComplete="off" spellCheck={false} onChange={(e) => setCode(normalizeRoomCode(e.target.value))} />
              </label>
              <button className="ds-btn primary" disabled={busy !== '' || !who || code.length !== ROOM_CODE_LENGTH}>
                {busy === 'join' ? 'Conectando…' : 'Entrar'}
              </button>
            </form>
            {joinErr && (
              <p className="ds-hint err" role="alert">
                {joinErr}
              </p>
            )}
            <AskByHand who={who} guard={guard} copyBtn={copyBtn} onEnter={onEnter} />
          </div>
        </section>
      )}

      <p className="ds-hint">
        O código usa o serviço público PeerJS só para apresentar os navegadores, e servidores do Google e da Cloudflare para cada um descobrir o próprio endereço. Quem joga com você pode ver o seu endereço de internet.
      </p>
    </>
  );
}

type CopyBtn = (text: string, label: string) => JSX.Element;

/** (host) bring in somebody the code did not work for */
function AnswerByHand({ host, copyBtn }: { host: LanHost; copyBtn: CopyBtn }) {
  const [ask, setAsk] = useState('');
  const [reply, setReply] = useState('');
  const [state, setState] = useState<'' | 'busy' | 'bad'>('');
  const make = async (): Promise<void> => {
    setState('busy');
    const r = await answerByHand(host, ask).catch(() => null);
    setReply(r ?? '');
    setState(r ? '' : 'bad');
  };
  return (
    <details className="ds-online-hand">
      <summary>O código não funcionou para alguém?</summary>
      <div className="ds-lan-form">
        <label className="ds-field">
          <span className="cap">Cole o pedido que a pessoa mandou</span>
          <textarea className="ds-input" rows={3} value={ask} onChange={(e) => setAsk(e.target.value)} />
        </label>
        <div className="ds-field-row">
          <button className="ds-btn" disabled={!ask.trim() || state === 'busy'} onClick={() => void make()}>
            {state === 'busy' ? 'Preparando…' : 'Gerar resposta'}
          </button>
          {reply && copyBtn(reply, 'Copiar resposta')}
        </div>
        {reply && <p className="ds-hint">Mande a resposta para a mesma pessoa. Cada pedido serve uma vez.</p>}
        {state === 'bad' && (
          <p className="ds-hint err" role="alert">
            Esse texto não é um pedido completo. Peça para a pessoa copiar de novo.
          </p>
        )}
      </div>
    </details>
  );
}

/** (guest) come in with two messages in any chat and no introduction service */
function AskByHand({ who, guard, copyBtn, onEnter }: { who: string; guard: (go: () => void) => void; copyBtn: CopyBtn; onEnter: (room: PendingLanRoom, name: string) => void }) {
  const [ask, setAsk] = useState<Awaited<ReturnType<typeof askByHand>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState('');
  const [err, setErr] = useState('');
  const alive = useRef(true);
  const name = useRef(who);
  name.current = who;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const start = (): void =>
    guard(() => {
      setBusy(true);
      setErr('');
      askByHand()
        .then((a) => {
          setAsk(a);
          a.link.then(
            (transport) => (alive.current ? onEnter({ transport, code: a.code(), hosting: false }, name.current) : transport.close()),
            () => {
              setAsk(null);
              setReply('');
              setBusy(false);
              setErr(CANNOT_REACH);
            },
          );
        })
        .catch(() => setErr('Este navegador não conseguiu preparar o pedido. Atualize o navegador e tente de novo.'))
        .finally(() => setBusy(false));
    });
  const accept = async (): Promise<void> => {
    setErr('');
    if (await ask!.accept(reply)) setBusy(true);
    else setErr('Esse texto não é uma resposta completa. Peça para a pessoa copiar de novo.');
  };

  return (
    <details className="ds-online-hand">
      <summary>O código não funcionou? Entre por mensagem</summary>
      <div className="ds-lan-form">
        {!ask && (
          <div className="ds-field-row">
            <button className="ds-btn" disabled={busy || !who} onClick={start}>
              {busy ? 'Preparando…' : 'Gerar pedido'}
            </button>
          </div>
        )}
        {ask && (
          <>
            <div className="ds-field-row">
              <span className="ds-hint">1. Mande o pedido para quem criou a sala.</span>
              {copyBtn(ask.text, 'Copiar pedido')}
            </div>
            <label className="ds-field">
              <span className="cap">2. Cole a resposta que voltou</span>
              <textarea className="ds-input" rows={3} value={reply} onChange={(e) => setReply(e.target.value)} />
            </label>
            <div className="ds-field-row">
              <button className="ds-btn primary" disabled={!reply.trim() || busy} onClick={() => void accept()}>
                {busy ? 'Conectando…' : 'Entrar'}
              </button>
            </div>
          </>
        )}
        {err && (
          <p className="ds-hint err" role="alert">
            {err}
          </p>
        )}
      </div>
    </details>
  );
}
