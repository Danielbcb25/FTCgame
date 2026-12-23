import { useState } from 'react';
import { joinGroup, leaveGroup, openGroup, savedGroup } from '../lan/group';
import { lanActive } from '../net/env';
import { normalizeRoomCode, ROOM_CODE_LENGTH } from '../net/roomCode';
import { copyText } from './copyText';
import { useGroup } from './deskClient';
import { INVITED_GROUP } from './invite';

/** open, join or leave the P2P group that holds this screen's tournament or career. Nothing on a LAN server */
export function GroupPanel({ path, what }: { path: 'torneio' | 'carreira'; what: string }) {
  const g = useGroup();
  const [code, setCode] = useState(() => {
    const s = savedGroup();
    return normalizeRoomCode(INVITED_GROUP) || (s && !s.host ? s.code : '');
  });
  const [copied, setCopied] = useState('');
  if (lanActive()) return null;
  const copy = (text: string, label: string) => (
    <button className="ds-btn ghost small" onClick={() => copyText(text, (ok) => setCopied(ok ? text : ''))}>
      {copied === text ? 'Copiado' : label}
    </button>
  );
  const busy = g.status === 'ligando';
  const old = savedGroup();
  return (
    <section className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Grupo pela internet (P2P)</h2>
        {g.role !== 'none' && (
          <button className="ds-btn ghost small" onClick={leaveGroup}>
            {busy ? 'Cancelar' : g.role === 'host' ? 'Fechar o grupo' : 'Sair do grupo'}
          </button>
        )}
      </div>
      <div className="ds-panel-body stack">
        {g.role === 'none' && (
          <>
            <p className="ds-hint">
              Sem servidor e sem conta, cada um na sua rede. {what} no navegador de quem cria o grupo, que precisa ficar com a página aberta.
            </p>
            <form
              className="ds-field-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (code.length === ROOM_CODE_LENGTH) void joinGroup(code);
              }}
            >
              <button type="button" className="ds-btn primary" onClick={() => void openGroup()}>
                {old?.host ? `Reabrir o grupo ${old.code}` : 'Criar grupo'}
              </button>
              <label className="ds-field">
                <span className="cap">Código do grupo</span>
                <input className="ds-input" value={code} autoComplete="off" spellCheck={false} onChange={(e) => setCode(normalizeRoomCode(e.target.value))} />
              </label>
              <button className="ds-btn" disabled={code.length !== ROOM_CODE_LENGTH}>
                Entrar no grupo
              </button>
            </form>
            <p className="ds-hint">O código usa o serviço público PeerJS só para apresentar os navegadores, e quem está no grupo pode ver o seu endereço de internet.</p>
          </>
        )}
        {g.role !== 'none' && (
          <>
            <div className="ds-lan-next">
              <span>
                Código do grupo
                <br />
                <b className="ds-online-code">{g.code}</b>
              </span>
              {g.role === 'host' && g.status === 'aberto' && (
                <span className="ds-field-row">
                  {copy(g.code, 'Copiar código')}
                  {copy(`${window.location.origin}/biobuzz/${path}?grupo=${g.code}`, 'Copiar link')}
                </span>
              )}
            </div>
            <p className="ds-hint" role="status">
              {busy && (g.role === 'host' ? 'Abrindo o grupo…' : 'Conectando…')}
              {g.status === 'caiu' && 'Sem contato com quem abriu o grupo. Tentando de novo; seus resultados ficam guardados.'}
              {g.status === 'aberto' &&
                (g.role === 'guest'
                  ? 'Você está no grupo.'
                  : `${g.guests === 0 ? 'Ninguém conectado ainda. Mande o código ou o link.' : g.guests === 1 ? '1 pessoa conectada.' : `${g.guests} pessoas conectadas.`} Deixe esta aba aberta: tudo fica salvo neste navegador.`)}
            </p>
          </>
        )}
        {g.error && (
          <p className="ds-hint err" role="alert">
            {g.error}
          </p>
        )}
      </div>
    </section>
  );
}
