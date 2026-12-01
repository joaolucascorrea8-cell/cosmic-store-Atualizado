# Auditoria do Supabase da Cosmic Store

Base do PR: `b8f8884`, após o PR #4. Coleta em 30/11/2026 no horário de Brasília. Em produção foram usados Advisors, catálogos de metadados, estatísticas cumulativas e planos estimados. Valores de pedidos, identidades de clientes, arquivos e mensagens não foram coletados. Os planos com execução e os testes de escrita usaram bases locais com dados fictícios.

## Carga observada

`pg_stat_statements` acumula desde 18/09/2026 UTC. As métricas por tabela e banco têm outra janela, com reset de `pg_stat_database` em 25/08 UTC. Ambas incluem meses anteriores ao PR #4 e períodos de tráfego diferentes. As medidas são tempo de execução SQL e contagens, sem equivalência direta com CPU da Vercel ou faturamento do Supabase.

| Consulta normalizada em produção | Chamadas | Tempo total | Média |
| --- | ---: | ---: | ---: |
| Realtime lendo WAL com `realtime.list_changes` | 4.548.675 | 25.859,1 s | 5,68 ms |
| Notificações com id, título, corpo, link e data | 133.588 | 39,29 s | 0,29 ms |
| Contagem de pedidos por status da central de alertas | 25.194 | 8,26 s | 0,33 ms |
| Contagem de tickets por status | 25.193 | 6,70 s | 0,27 ms |
| Versões em `store_live_updates`, uma forma de consulta | 8.060 | 15,54 s | 1,93 ms |
| Página de produtos, uma forma de consulta | 6.313 | 10,80 s | 1,71 ms |
| Resumo administrativo | 205 | 7,71 s | 37,59 ms |
| Expiração de pedidos | 55 | 10,21 s | 185,66 ms |
| Criação de pedido com cupom | 53 | 5,12 s | 96,6 ms |
| Confirmação manual de pagamento | 12 | 1,10 s | 92,0 ms |

Agrupando formatos PostgREST pela primeira relação de origem, produtos somaram 34.039 chamadas e 94,9 s, jogos 35.799 e 7,4 s, categorias 25.703 e 8,5 s, perfis 8.246 e 1,6 s. Esse agrupamento pode incluir subconsultas. O tempo do leitor de WAL inclui o serviço de replicação. A publicação continha nove tabelas, entre elas notifications, orders, support_tickets e store_live_updates. O histórico não separa assinantes, páginas ou períodos ativos, nem quantifica a economia de manter um canal aberto durante a navegação. Contagens administrativas, RPCs financeiras, marcação de mensagens e notificações atendem finalidades diferentes.

## Índices, varreduras e capacidade

| Relação | Linhas vivas estimadas | Varreduras sequenciais | Varreduras por índice |
| --- | ---: | ---: | ---: |
| games | 8 | 136.634 | 16.349 |
| profiles | 61 | 15.969 | 16.698 |
| store_live_updates | 4 | 13.697 | 5.971 |
| categories | 21 | 7.957 | 234.219 |
| notifications | 883 | 672 | 136.325 |
| order_items | 89 | 1.551 | 2 |

O plano estimado para os quatro jogos visíveis usa leitura sequencial seguida de ordenação. Para notificações não lidas, por usuário e data, o plano já escolhe `notifications_unread_idx`, com 115.311 usos registrados do índice. A consulta por pedido em `order_items` faz leitura sequencial, custo estimado 0..7,30. É a FK prioritária para reavaliar quando crescer o número de itens por histórico. O catálogo já tem índices compostos de categoria, jogo e ordem. Pedidos e tickets têm índices de usuário e status.

Foram examinadas 38 FKs sem índice de apoio. Entre elas há referências a atores de auditoria, criadores e revisores, produtos históricos, registros de modalidades encerradas e itens por pedido. Nenhum novo índice integra a migration. As tabelas pequenas e os planos observados não demonstraram benefício que justifique aumentar escrita, WAL e armazenamento. Os 10 índices sem varredura registrada foram mantidos, inclusive os parciais de e-mail e limpeza de anexos e os de ordenação e filtros pouco acionados. As FKs e restrições únicas permanecem intactas.

O banco ocupava 22.326.419 bytes. `catalog_events` era a maior relação entre public, auth e storage, com cerca de 2,0 MiB incluindo índices. Havia 25 processos em `pg_stat_activity`, incluindo processos internos, e limite de 60 conexões. Outra amostra mostrou 15 conexões de cliente ociosas e uma ativa. Havia zero sessões aguardando lock, zero deadlocks acumulados e dois slots lógicos ativos, com até 56 bytes de WAL retidos na amostra. Leituras pontuais não medem picos do pool, IOPS, CPU do Postgres ou egress.

O contador de arquivos temporários acumulou 233.856.212.134 bytes desde agosto. Na janela de statements, uma consulta de introspecção de funções fez 326.606 blocos de escrita temporária em 287 chamadas. As janelas são diferentes. Não é possível atribuir todo o volume a essa consulta ou inferir pressão de disco atual. Os objetos do Storage, pelos metadados, incluíam 263 imagens de produtos (451.514.388 bytes), 53 comprovantes (32.614.980 bytes), 44 anexos de chat, 30 de avaliações e 5 avatares. Os três buckets de anexos e comprovantes são privados.

## Mudanças candidatas

- O chat flutuante compartilha uma leitura em andamento e consolida sinais recebidos durante a leitura. Os inserts continuam acionando alertas ao vivo, e alterações de leitura reconciliam os contadores. Enquanto o canal está inscrito, a conferência periódica passa de 3,5 para 30 segundos. Durante falha ou desconexão, volta a 3,5 segundos. A navegação interna mantém o canal da conta e verifica a conversa atual. Mudança de conta remonta o componente. O SELECT traz somente id, título e link, mantendo a ordenação por data e o limite de 100.
- Os três contadores do painel dispensam polling quando a aba está oculta e atualizam quando ela volta a ficar visível. Os eventos da central continuam ativos. O layout administrativo usa a mesma consulta de identidade e cargo do cabeçalho/chat dentro do render React, com falha fechada.
- Em `/produtos`, a paginação usual continua em SQL, 24 produtos por página. Busca com acentos e ordem de nomes pt-BR mantêm o caminho completo para preservar os resultados. Nesse caminho o total filtrado já é calculado localmente, então o PostgREST deixa de calcular também um total exato descartado. Categorias já faziam essa distinção. Preços, disponibilidade e pedidos continuam sem cache público novo. As versões do catálogo continuam sendo conferidas a cada 30 segundos.
- A migration utiliza uma lista explícita de 29 políticas. Mantém o predicado instalado de cada ambiente e transforma apenas comparações diretas com `auth.uid()` em subconsultas escalares. Não troca comandos, papéis, restrições, condições correlacionadas ou privilégios de tabela e coluna. Na tabela admins, remove a permissiva legada somente quando a forma instalada corresponde à cópia equivalente revisada. Preserva a política restritiva. O DDL é transacional e limita a espera por locks a 2 s.
- A política de escrita de mensagens de pedido lida na produção difere da reconstrução pelas migrations quanto à condição de chat fechado. Ambas verificam participação. O candidato preserva a definição local de cada uma. A decisão de alinhar a regra operacional merece revisão separada.

## RPCs e Advisors de segurança

`report_game_server` e `set_product_preference` são chamadas por componentes da loja. As duas são SECURITY DEFINER, têm search_path vazio, EXECUTE para authenticated e sem EXECUTE para anon. Ambas derivam o proprietário de auth.uid() e exigem sessão. A primeira valida servidor ativo para novos relatos, motivo e tamanho, deduplica relatos abertos e limita a cinco por usuário por dia sob lock transacional. A segunda valida produto e jogo ativos para habilitação, valida disponibilidade para reposição e atualiza a chave usuário/produto do solicitante. Os testes com dois clientes distintos mantiveram as identidades separadas. ACLs e contratos das duas funções foram preservados.

As 53 tabelas do schema public têm RLS habilitada; não havia views nem materialized views nesse schema. O Advisor também indicou 16 tabelas com RLS habilitada e sem política, incluindo filas internas e conciliação. A ausência de política mantém negação por padrão para os papéis sujeitos à RLS. Não se abriu acesso. A proteção de senhas vazadas está desabilitada segundo o Advisor; a configuração de Auth foi preservada. O Advisor de saúde não trouxe alertas na coleta inicial.

## Evidência comparativa e limites

| Medida isolada | Base | Candidato |
| --- | ---: | ---: |
| Leituras periódicas em 120 s, canal saudável e sem eventos, relógio controlado | 34 | 4 |
| Leituras periódicas em 7 s sem assinatura | 2 | 2 |
| Plano de leitura sob RLS, 10.000 notificações fictícias | Sem InitPlan da identidade | InitPlan executado uma vez |
| Tempo de execução na amostra do plano | 1,039 ms | 1,039 ms |

Esses intervalos excluem a sincronização inicial, foco, mudanças de rota e eventos. O teste não demonstra ganho de latência SQL na amostra, nem estima a redução do custo mensal. Os avisos e estatísticas da produção só poderão mudar depois de eventual implantação autorizada. Para comparar uma futura janela, usar diferenças de chamadas e tempo acumulado nas mesmas formas de SQL, normalizar por sessões ativas e pedidos, e conferir o funcionamento dos alertas durante desconexão. Não é necessário zerar os contadores.

## Validação do candidato

- `npm run check` aprovou lint, TypeScript e 178 testes. Os executores de integração compilaram a aplicação em modo de produção com serviços locais.
- `npm run test:postgres` passou em 14 cenários em PostgreSQL 17 efêmero. O teste de upgrade compara todas as políticas públicas antes e depois, isolando a mudança permitida em 29 predicados e a cópia legada de admins. Executa leituras como anon, clientes A/B e owner, atualização de notificações e as duas RPCs. Verifica pedidos, itens, suporte, notificações, visibilidade administrativa, concorrência de estoque e pagamentos.
- `npm run test:purchase` passou em 24 cenários com fornecedor e Pix fictícios. Abrange login, carrinhos por conta, compras consecutivas em 390 e 1440 px, comprovantes, cancelamento, reembolso, Game Pass e reconciliação. Um teste em Chromium recebe o aviso em um WebSocket local após navegar de pedidos para carrinho e comprova que houve uma assinatura do canal privado e nenhuma saída durante a navegação.
- `npm run test:admin` passou nos 13 cenários de catálogo administrativo. `npm run test:performance -- --label=after --checks-only` validou paginação, acentos, preços, estoque, HTML privado e o cabeçalho de contagem enviado ao PostgREST nos modos de consulta.
