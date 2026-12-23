/**
 * HOSTING AND JOINING ACROSS THE INTERNET, player to player. The room, the seats and the
 * transport are the LAN ones (`hostRuntime.ts`, `lanPeer.ts`); only the introduction differs
 * (`net/p2pSignal.ts`).
 */
import type { GameId } from '../games/types';
import { connectToLanHost, DataChannelTransport } from '../net/lanPeer';
import { HandSignals, inviteToText, type HostSignals, P2pSignals, textToInvite } from '../net/p2pSignal';
import { generateRoomCode } from '../net/roomCode';
import type { Transport } from '../net/transport';
import { LanHost, type LanHostEvents } from './hostRuntime';

/** long enough for a person to copy a text, send it, and get one back */
const BY_HAND_TIMEOUT_MS = 10 * 60_000;

/** a bus that introduces nobody: the room's guests all come in through `answerByHand` */
const nobody = (): HostSignals => {
  const none = (): (() => void) => () => undefined;
  return {
    host: async (code) => ({ code, hostId: '' }),
    stopHosting: () => undefined,
    signal: () => undefined,
    onSignal: none,
    onPeerGone: none,
    onPeer: none,
    close: () => undefined,
  };
};

/** `byCode` false opens a room that only `answerByHand` can bring players into */
export async function hostP2p(game: GameId, events: LanHostEvents, byCode = true, code = generateRoomCode()): Promise<LanHost> {
  const host = new LanHost(events, byCode ? () => new P2pSignals() : nobody);
  try {
    await host.start(code, { kind: 'versus', game });
    return host;
  } catch (e) {
    host.stop();
    throw e;
  }
}

export const CANNOT_REACH =
  'As duas redes não deixaram os navegadores se conectarem. Isso é comum em internet de celular e em redes de escola: tente outra rede ou troque quem cria a sala.';

export async function joinP2p(code: string): Promise<Transport> {
  const signals = new P2pSignals();
  try {
    const hostId = await signals.join(code);
    let gone = false;
    signals.onPeerGone((p) => {
      if (p === hostId) gone = true;
    });
    const link = await connectToLanHost(signals, hostId, { timeoutMs: 20_000 }).catch(() => {
      throw new Error(gone ? 'Ninguém está com uma sala aberta nesse código. Confira o código e se a aba de quem criou continua aberta.' : CANNOT_REACH);
    });
    return new DataChannelTransport(link);
  } finally {
    signals.close();
  }
}

/** (guest) the text to send the host, and what to do with the text that comes back */
export async function askByHand(): Promise<{ text: string; accept: (reply: string) => Promise<boolean>; link: Promise<Transport>; code: () => string }> {
  const bus = new HandSignals('host');
  const link = connectToLanHost(bus, 'host', { timeoutMs: BY_HAND_TIMEOUT_MS }).then((l) => new DataChannelTransport(l));
  let code = '';
  // the code is the host's to say; the guest's text only needs to look like one
  const text = await inviteToText({ k: 'offer', code: generateRoomCode(), game: '', frames: await bus.gathered() });
  return {
    text,
    accept: async (reply) => {
      const i = await textToInvite(reply, 'answer');
      if (!i) return false;
      code = i.code;
      bus.receive(i.frames);
      return true;
    },
    link,
    code: () => code,
  };
}

/** (host) read a guest's text and return the one to send back. Null when it is not readable */
export async function answerByHand(host: LanHost, text: string): Promise<string | null> {
  const i = await textToInvite(text, 'offer');
  if (!i) return null;
  const bus = new HandSignals(`mao-${generateRoomCode()}`);
  host.admitVia(bus, bus.peer, BY_HAND_TIMEOUT_MS);
  bus.receive(i.frames);
  return inviteToText({ k: 'answer', code: host.code, game: host.game, frames: await bus.gathered() });
}
