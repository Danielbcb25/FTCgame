# Lista de erros

Erros achados ao testar esta versão (23/12/2026), com a situação de cada um. “Original” é um
problema que já existia no dsim (commit `e049032c`); “novo” nasceu nesta versão.

| # | Origem | Erro | Como apareceu | Situação |
|---|---|---|---|---|
| 1 | Original | No Solo practice de BIOBUZZ, quem começa em BOTTOM · SIDE WALL (ou numa posição própria desse lado) nasce encostado no parceiro: distância 0 entre os dois robôs. | Teste `CAREER: nobody starts inside anybody` | Corrigido em `src/settings.ts`: o parceiro vai para o outro lado |
| 2 | Original | G402 cobrava um MAJOR por batida. O manual diz “MAJOR FOUL per MATCH”, no máximo 1 por equipe por partida (Tabelas 10-4 e 10-6). | Comparação com o manual (TU14) | Corrigido em `penalties.ts`; replays antigos seguem a regra antiga |
| 3 | Original | G407 STRATEGIC cobrava um MAJOR a cada ocorrência, com o mesmo limite de 1 por partida no manual. | Comparação com o manual | Corrigido em `penalties.ts` |
| 4 | Original | G402, exemplo A: pegar elementos do lado adversário durante o AUTO não gerava falta. | Comparação com o manual | Corrigido em `elements.ts` e `penalties.ts` |
| 5 | Original | Faltava o aviso sonoro de 1:00 (“Chime”, Tabela 9-1, Team Update 04). | Comparação com o manual | Corrigido em `game.ts` e `audio.ts`; som sintetizado, porque o oficial não foi publicado |
| 6 | Novo | O bloco “Coletor” era criado como “desligado”, que já é o estado inicial: não fazia nada. | Teste do G402 com programa | Corrigido em `AutoEditor.tsx` |
| 7 | Novo | Um salvamento de carreira danificado (evento sem equipes ou sem seleção) era aceito e quebraria a tela. | Teste `CAREER: ...nor one whose event lost a part` | Corrigido em `career/model.ts` |
| 8 | Novo | Mudar os controles de toque durante uma partida da carreira gravaria o robô da carreira nas configurações do jogador. | Revisão do código | Corrigido em `App.tsx` |
| 9 | Novo | Um robô que terminava o programa estacionado e era empurrado pelo parceiro não voltava: PARK 0 no fim do AUTO. | Partida de teste 3D com parceiro (semente 12) | Corrigido em `auto/runner.ts`; teste `AUTOPROG: a parked robot that is pushed out parks again` |
| 10 | Novo | Sair de uma partida da carreira pelo Voltar do navegador ou por WATCH REPLAY deixava a partida guardada, e o próximo Solo practice a abria. | Revisão do código; o caminho do Voltar foi conferido no navegador | Corrigido em `App.tsx` |
| 11 | Novo | `auto/runner.ts` quebrava se fosse o primeiro módulo importado (importação circular entre `sim.ts` e `ai/`). O aplicativo não era afetado. | Script de teste | Corrigido em `auto/runner.ts` |
| 12 | Novo | O teste de arremesso esperava 6 s mesmo quando o robô não alcança a HIVE dali. | Teste no navegador | Corrigido em `auto/sandbox.ts`: responde em 2,5 s |
| 13 | Novo | O endereço de LAN sugerido em primeiro lugar podia ser o de uma placa virtual (VirtualBox, VMware, Hyper-V), que os outros computadores não alcançam. O `npm run lan` do dsim já tinha o problema. | Servidor LAN real | Corrigido em `server/tournament.ts` e `scripts/lan.mjs` |
| 14 | Novo | O placar da partida não chegaria ao torneio: o servidor guarda o código da sala em minúsculas e a chave em maiúsculas. | Partida de torneio real entre dois navegadores | Corrigido em `server/tournament.ts` |
| 15 | Novo | Depois de arrastar um bloco, ficava selecionado o que tomou o lugar dele. | Teste no navegador | Corrigido em `AutoSteps.tsx` |
| 16 | Novo | O executor de testes de BIOBUZZ não esperava testes assíncronos: rodava 3 de 9 e dizia que estava tudo certo. | Contagem de checagens do ONLINE | Corrigido em `scripts/smoke-biobuzz/index.ts` |
| 17 | Vinha do DSIM | Quem saía no meio de uma partida hospedada numa aba via “Rejoin match”, que ficava preso em “Reconnecting…”. | Partida P2P real | Corrigido em `src/ui/App.tsx`: a oferta só aparece quando existe servidor |
| 18 | Vinha do DSIM | Em uma sala com robôs da IA a revanche nunca acontecia: ela esperava também o voto dos robôs (“0/4” com duas pessoas). | Partida de carreira real entre dois navegadores | Corrigido em `server/room.ts`; teste `rematch: an AI driver has no vote` |
| 19 | Vinha do DSIM | Salas P2P e de um servidor LAN não ofereciam robôs da IA: a tela perguntava só ao servidor da nuvem, que esta versão não tem. | Partida de carreira real, em P2P e em LAN | Corrigido em `Lobby.tsx` e `net/api.ts` |
| 20 | Novo | O link copiado do grupo abria a tela inicial, e o código do link se perdia antes de a tela carregar. | Teste no navegador | Corrigido em `App.tsx` e `ui/invite.ts` |
| 21 | Novo | Quem hospedou uma partida e saiu dela não conseguia abrir de novo a sala para jogar a repetição. | Revisão do código; conferido no navegador | Corrigido em `lan/group.ts` |
| 22 | Novo | O AUTO programado não era fiel ao programa: desviava, chegava mais perto para atirar, só soltava o tiro que entraria e ligava o coletor sozinho. | Pedido de quem usa | Corrigido: `auto/runner.ts` e `auto/moves.ts` no lugar da direção da IA. O item 9 deixou de valer: um robô empurrado depois do último passo fica onde parou |
| 23 | Novo | Depois de começar na parede lateral, terminar no ponto LOADING ZONE encostava o robô na mesma parede, e o LEAVE não contava. | Medição dos modelos com cada robô | Corrigido em `auto/places.ts`: o ponto fica 6 polegadas para dentro |
| 24 | Novo | A carreira pagava pouco: o evento regional pagava o mesmo que a primeira seletiva, e a oficina só tinha um caminho de melhorias. | Pedido de quem usa | Corrigido em `career/model.ts` (prêmio por evento e dificuldade) e `career/garage.ts` (peças com prós e contras) |
| 25 | Novo | Escolher a dificuldade já criava a carreira, sempre no Normal: o botão da opção enviava o formulário. | Teste no navegador | Corrigido em `OptRow.tsx`; teste em `career.ts` |
| 26 | Novo | A mesma equipe da IA aparecia com um robô diferente a cada partida: ele era sorteado pela partida e pela vaga. | Relato de quem usa | Corrigido: o número da equipe escolhe o robô, sozinho e com amigos; testes em `career.ts` e `net3d.ts` |

## Limites conhecidos

Não são erros a corrigir, mas a partida não reproduz isto do manual:

- No online P2P, duas redes que escondem os jogadores (comum em 4G e em escolas) não se conectam, porque
  não há servidor para repassar os dados. Se quem criou a sala fecha a aba, a partida acaba.
- No torneio e na carreira em grupo P2P, quem abriu o grupo precisa estar com a página aberta para os
  outros verem e registrarem resultados. O placar vem dos navegadores dos jogadores, sem conferência.
- Cartões amarelo e vermelho, que dependem do árbitro.
- G411 (reter elementos). Contar só a quantidade puniria quem pontua no GARDEN dentro da regra.
- G403 a G406, que tratam de construção e de conduta fora do que o simulador representa.
- Nas partidas da carreira entre outras equipes, o placar é sorteado de partidas entre robôs de IA já
  jogadas no dsim (`src/career/matchTable.ts`), porque simular todas levaria tempo demais.
