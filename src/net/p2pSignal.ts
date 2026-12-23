import { normalizeRoomCode } from './roomCode';
import type { LanSignalBus } from './lanPeer';

/**
 * INTRODUCING TWO BROWSERS ON DIFFERENT NETWORKS, WITH NO GAME SERVER.
 *
 * The match itself is the tab-hosted room of `src/lan/`: the host's tab runs it and everybody
 * else is connected to that tab. What two browsers cannot do alone is find each other, so there
 * are two ways to be introduced here:
 *
 *  • BY CODE (`P2pSignals`): PeerJS's free public service forwards one offer, one answer and a few
 *    addresses. It is not ours, it holds no room, and it is out of the way once the peers connect.
 *  • BY HAND (`inviteToText` / `textToInvite`): the same offer and answer as two texts the players
 *    send each other in any chat. Nothing of ours or anybody's is in the middle.
 *
 * ⚠️ PeerJS CHECKS THE SHAPE of what it forwards and hangs up on anything else (measured
 * 2026-12-23), so frames are translated to its own OFFER / ANSWER / CANDIDATE and back.
 *
 * ⚠️ NO TURN. Without a relay, a pair whose routers both hide them (many mobile networks) cannot
 * connect. That is a limit of having no server, and the screen says so.
 */

/** public address finders. They learn an address and nothing about the game */
export const P2P_RTC: RTCConfiguration = {
  iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }],
};

const BROKER = 'wss://0.peerjs.com/peerjs?key=peerjs&version=1.5.4';
const HEARTBEAT_MS = 5000;
const OPEN_TIMEOUT_MS = 10_000;
const RETRY_MS = 3000;
/** ours among every other app on the public service. The version keeps an old tab out of a new room */
const HOST_ID = (code: string): string => `ftcgame-1-${code}`;

/** somebody else holds this code right now */
export class CodeTaken extends Error {
  constructor() {
    super('Este código já está em uso. Crie a sala de novo.');
  }
}

/** what `LanHost` needs from whoever introduces its guests */
export interface HostSignals extends LanSignalBus {
  host(code: string): Promise<{ code: string; hostId: string }>;
  stopHosting(): void;
  onPeer(cb: (peer: string) => void): () => void;
  close(): void;
}

type Frame = { k: 'offer' | 'answer'; sdp: string } | { k: 'ice'; candidate: RTCIceCandidateInit };

/** one of our frames as the message PeerJS will forward */
export function toBroker(dst: string, frame: Frame, connectionId: string): object {
  const base = { type: 'data', connectionId };
  if (frame.k === 'ice') return { type: 'CANDIDATE', dst, payload: { ...base, candidate: frame.candidate } };
  const payload = { ...base, sdp: { type: frame.k, sdp: frame.sdp }, browser: 'chrome' };
  return frame.k === 'answer'
    ? { type: 'ANSWER', dst, payload }
    : { type: 'OFFER', dst, payload: { ...payload, label: connectionId, reliable: true, serialization: 'json' } };
}

/** and back. Null for anything that is not a well-formed introduction: strangers can write here */
export function fromBroker(m: unknown): { peer: string; frame: Frame } | null {
  const r = m as { type?: unknown; src?: unknown; payload?: { sdp?: { sdp?: unknown }; candidate?: { candidate?: unknown } } } | null;
  if (typeof r?.src !== 'string') return null;
  if (r.type === 'CANDIDATE') {
    const c = r.payload?.candidate;
    return typeof c?.candidate === 'string' ? { peer: r.src, frame: { k: 'ice', candidate: c as RTCIceCandidateInit } } : null;
  }
  const sdp = r.payload?.sdp?.sdp;
  if ((r.type !== 'OFFER' && r.type !== 'ANSWER') || typeof sdp !== 'string') return null;
  return { peer: r.src, frame: { k: r.type === 'OFFER' ? 'offer' : 'answer', sdp } };
}

const randomId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

export class P2pSignals implements HostSignals {
  readonly rtc = P2P_RTC;
  private ws: WebSocket | null = null;
  private beat: ReturnType<typeof setInterval> | undefined;
  private readonly token = randomId();
  private readonly connectionId = `dc_${randomId()}`;
  private hostingId = '';
  private disposed = false;
  private readonly signalCbs = new Set<(peer: string, data: string) => void>();
  private readonly goneCbs = new Set<(peer: string) => void>();
  private readonly peerCbs = new Set<(peer: string) => void>();
  private readonly introduced = new Set<string>();

  private open(id: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const no = (why: string | Error): void => {
        clearTimeout(timer);
        reject(typeof why === 'string' ? new Error(why) : why);
      };
      const offline = 'O serviço que apresenta os jogadores não respondeu. Tente de novo ou entre por mensagem.';
      const ws = new WebSocket(`${BROKER}&id=${id}&token=${this.token}`);
      const timer = setTimeout(() => {
        ws.close();
        no(offline);
      }, OPEN_TIMEOUT_MS);
      this.ws = ws;
      ws.addEventListener('message', (e) => {
        let m: { type?: string; src?: string };
        try {
          m = JSON.parse(String(e.data)) as typeof m;
        } catch {
          return;
        }
        if (m.type === 'OPEN') {
          clearTimeout(timer);
          clearInterval(this.beat);
          this.beat = setInterval(() => ws.readyState === 1 && ws.send('{"type":"HEARTBEAT"}'), HEARTBEAT_MS);
          resolve();
        } else if (m.type === 'ID-TAKEN') no(new CodeTaken());
        else if (m.type === 'EXPIRE' || m.type === 'LEAVE') {
          if (typeof m.src === 'string') for (const cb of [...this.goneCbs]) cb(m.src);
        } else this.deliver(m);
      });
      ws.addEventListener('error', () => no(offline));
      ws.addEventListener('close', () => {
        no(offline);
        if (this.ws !== ws) return;
        this.ws = null;
        clearInterval(this.beat);
        // a host whose line dropped keeps its players; it only has to be findable again
        if (this.hostingId && !this.disposed) setTimeout(() => this.rehost(), RETRY_MS);
      });
    });
  }

  private rehost(): void {
    // a failed try closes its socket, which schedules the next one
    if (this.hostingId && !this.disposed && !this.ws) void this.open(this.hostingId).catch(() => undefined);
  }

  private deliver(m: unknown): void {
    const got = fromBroker(m);
    if (!got) return;
    // the offer IS the guest asking to be introduced; its listener has to exist before it is read
    if (this.hostingId && got.frame.k === 'offer' && !this.introduced.has(got.peer)) {
      this.introduced.add(got.peer);
      for (const cb of [...this.peerCbs]) cb(got.peer);
    }
    const data = JSON.stringify(got.frame);
    for (const cb of [...this.signalCbs]) cb(got.peer, data);
  }

  async host(code: string): Promise<{ code: string; hostId: string }> {
    const id = HOST_ID(code);
    await this.open(id);
    this.hostingId = id;
    return { code, hostId: id };
  }

  /** ready to be introduced to `code`'s host. Whether there IS one is learnt from the first offer */
  async join(code: string): Promise<string> {
    await this.open(`ftcgame-g-${randomId()}`);
    return HOST_ID(code);
  }

  signal(peer: string, data: string): void {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(toBroker(peer, JSON.parse(data) as Frame, this.connectionId)));
  }
  onSignal(cb: (peer: string, data: string) => void): () => void {
    this.signalCbs.add(cb);
    return () => this.signalCbs.delete(cb);
  }
  onPeerGone(cb: (peer: string) => void): () => void {
    this.goneCbs.add(cb);
    return () => this.goneCbs.delete(cb);
  }
  onPeer(cb: (peer: string) => void): () => void {
    this.peerCbs.add(cb);
    return () => this.peerCbs.delete(cb);
  }
  stopHosting(): void {
    this.hostingId = '';
  }
  close(): void {
    this.disposed = true;
    clearInterval(this.beat);
    this.ws?.close();
    this.ws = null;
  }
}

// ── by hand ───────────────────────────────────────────────────────────────

/** what one side sends the other: its description with every address already in it */
export interface Invite {
  /** `offer` asks to come in (the guest), `answer` lets them (the host) */
  k: 'offer' | 'answer';
  code: string;
  game: string;
  frames: Frame[];
}

const TEXT_MAX = 20_000;

async function squeeze(bytes: Uint8Array, how: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(how as ReadableWritablePair<Uint8Array, Uint8Array>)).arrayBuffer());
}

/** short enough to paste into a chat, with nothing in it a chat would reformat */
export async function inviteToText(i: Invite): Promise<string> {
  const packed = await squeeze(new TextEncoder().encode(JSON.stringify(i)), new CompressionStream('deflate-raw'));
  const b64 = btoa(String.fromCharCode(...packed)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `FTCGAME-${i.k === 'offer' ? 'PEDIDO' : 'RESPOSTA'}.${b64}`;
}

/** null when the text is not one of these, was cut short, or is the other kind */
export async function textToInvite(text: string, want: Invite['k']): Promise<Invite | null> {
  const m = /FTCGAME-(PEDIDO|RESPOSTA)\.([\w\s-]+)/.exec(text.slice(0, TEXT_MAX));
  if (!m || (m[1] === 'PEDIDO') !== (want === 'offer')) return null;
  try {
    const raw = atob(m[2].replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = await squeeze(Uint8Array.from(raw, (c) => c.charCodeAt(0)), new DecompressionStream('deflate-raw'));
    const i = JSON.parse(new TextDecoder().decode(bytes)) as Invite;
    const code = normalizeRoomCode(String(i.code ?? ''));
    if (i.k !== want || !code || !Array.isArray(i.frames) || i.frames.length > 60) return null;
    const ok = i.frames.every((f) => (f?.k === 'ice' ? typeof f.candidate?.candidate === 'string' : f?.k === want && typeof f.sdp === 'string'));
    return ok ? { k: want, code, game: String(i.game ?? ''), frames: i.frames } : null;
  } catch {
    return null;
  }
}

/**
 * A bus between exactly two people, where the messages travel by hand. What this side wants to say
 * is gathered until its addresses are in, and handed out as one list.
 */
export class HandSignals implements LanSignalBus {
  readonly rtc = P2P_RTC;
  private readonly out: Frame[] = [];
  private readonly cbs = new Set<(peer: string, data: string) => void>();
  private readonly waiting: (() => void)[] = [];

  constructor(readonly peer: string) {}

  signal(_peer: string, data: string): void {
    this.out.push(JSON.parse(data) as Frame);
    for (const f of this.waiting.splice(0)) f();
  }
  onSignal(cb: (peer: string, data: string) => void): () => void {
    this.cbs.add(cb);
    return () => this.cbs.delete(cb);
  }
  onPeerGone(): () => void {
    return () => undefined;
  }
  receive(frames: readonly Frame[]): void {
    for (const f of frames) for (const cb of [...this.cbs]) cb(this.peer, JSON.stringify(f));
  }
  /** everything to send, once a public address is in or a moment passed with nothing new */
  async gathered(): Promise<Frame[]> {
    const until = Date.now() + 6000;
    while (Date.now() < until) {
      const quiet = await new Promise<boolean>((r) => {
        const t = setTimeout(() => r(true), 1500);
        this.waiting.push(() => {
          clearTimeout(t);
          r(false);
        });
      });
      if (quiet && this.out.length > 1) break;
    }
    return [...this.out];
  }
}
