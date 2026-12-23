/**
 * ONLINE WITHOUT A SERVER — the introduction (`src/net/p2pSignal.ts`). The connection itself needs a
 * browser; what can go wrong here is a message the public service refuses, one a stranger wrote, and
 * a text that lost a piece on its way through a chat.
 */
import { readFileSync } from 'node:fs';
import { fromBroker, HandSignals, inviteToText, P2P_RTC, textToInvite, toBroker, type Invite } from '../../src/net/p2pSignal';
import type { Check } from './harness';

export async function onlineChecks(check: Check): Promise<void> {
  const ice = { k: 'ice' as const, candidate: { candidate: 'candidate:1 1 udp 2 203.0.113.9 5000 typ srflx', sdpMid: '0', sdpMLineIndex: 0 } };
  const offer = { k: 'offer' as const, sdp: `v=0\r\n${'a=x:1\r\n'.repeat(40)}` };
  const answer = { k: 'answer' as const, sdp: 'v=0\r\n' };
  const back = [offer, answer, ice].map((f) => fromBroker({ ...toBroker('b', f, 'dc_1'), src: 'a' }));
  check('ONLINE: an offer, an answer and an address survive the public service', JSON.stringify(back) === JSON.stringify([offer, answer, ice].map((frame) => ({ peer: 'a', frame }))));
  // the shape PeerJS forwards; it hangs up on an ANSWER without `sdp` and `connectionId` (measured)
  const sent = toBroker('b', answer, 'dc_1') as { type: string; payload: Record<string, unknown> };
  check('ONLINE: an answer has the fields the service insists on', sent.type === 'ANSWER' && sent.payload.type === 'data' && sent.payload.connectionId === 'dc_1' && typeof sent.payload.sdp === 'object');
  check('ONLINE: a stranger’s message is ignored, not read', [null, 1, 'x', {}, { type: 'OFFER' }, { type: 'OFFER', src: 'a' }, { type: 'OFFER', src: 'a', payload: { sdp: 'v=0' } }, { type: 'CANDIDATE', src: 'a', payload: { candidate: 5 } }, { type: 'JUNK', src: 'a', payload: { sdp: { sdp: 'x' } } }].every((m) => fromBroker(m) === null));

  const inv: Invite = { k: 'offer', code: 'MR6KP8', game: 'biobuzz', frames: [offer, ice] };
  const text = await inviteToText(inv);
  const same = async (t: string): Promise<boolean> => JSON.stringify(await textToInvite(t, 'offer')) === JSON.stringify(inv);
  check('ONLINE: the message is one unbroken word a chat leaves alone', /^FTCGAME-PEDIDO\.[\w-]+$/.test(text) && text.length < 700, `${text.length}`);
  check('ONLINE: it is read back, also with words around it or wrapped by an email', (await same(text)) && (await same(`oi! entra aí:\n${text}`)) && (await same(text.replace(/(.{60})/g, '$1\n'))));
  const bad = await Promise.all([text.slice(0, -20), text.replace('PEDIDO', 'RESPOSTA'), 'oi', '', 'FTCGAME-PEDIDO.AAAA'].map((t) => textToInvite(t, 'offer')));
  check('ONLINE: a cut, wrong or empty message is refused', bad.every((b) => b === null) && (await textToInvite(text, 'answer')) === null);

  const bus = new HandSignals('p');
  const heard: string[] = [];
  bus.onSignal((peer, d) => heard.push(peer + d));
  bus.signal('p', JSON.stringify(offer));
  setTimeout(() => bus.signal('p', JSON.stringify(ice)), 50);
  const all = await bus.gathered();
  bus.receive([answer]);
  check('ONLINE: a message waits for the addresses before it is handed out', all.length === 2 && heard.join() === `p${JSON.stringify(answer)}`);

  const lan = readFileSync('src/net/lanPeer.ts', 'utf8');
  check('ONLINE: only a match across networks looks for a public address', /bus\.rtc \?\? rtcConfig/.test(lan) && JSON.stringify(P2P_RTC).includes('stun:') && !JSON.stringify(P2P_RTC).includes('turn:'));
  const app = readFileSync('src/ui/App.tsx', 'utf8');
  check('ONLINE: a match in somebody’s browser is never offered as "Rejoin match"', /s\.room && s\.clientId && !s\.tabHosted/.test(app) && /class DataChannelTransport implements Transport \{\s+readonly tabHosted = true/.test(lan) && /class LoopbackTransport implements Transport \{\s+readonly tabHosted = true/.test(readFileSync('src/lan/hostRuntime.ts', 'utf8')));
  check('ONLINE: a room in somebody’s browser offers AI drivers without asking a server', /if \(transport\.tabHosted\) setServerBots\(true\)/.test(readFileSync('src/ui/Lobby.tsx', 'utf8')) && /void roomServerCaps\(\)/.test(readFileSync('src/ui/Lobby.tsx', 'utf8')));
  const hub = readFileSync('src/ui/OnlineHub.tsx', 'utf8');
  check('ONLINE: the page says who is in the middle and that players see each other’s address', /PeerJS/.test(hub) && /pode ver o seu endereço de internet/.test(hub));
}
