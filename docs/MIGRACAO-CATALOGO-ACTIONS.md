# Migração de imagens do catálogo pelo GitHub Actions

Workflow: `.github/workflows/migrate-catalog-images.yml`. **Não roda em push, pull request, cron ou deploy**; somente por `workflow_dispatch` na `main`. A criação deste PR não executa migração.

## Pré-requisitos

1. Revisar e integrar o PR após testes. O PR #7 deve estar publicado, pois a rota `/api/catalog-image` precisa reconhecer `catalog-v1-...`.
2. O GitHub Actions lê o segredo de repositório `COSMIC_MIGRATION_STORAGE_KEY`. **Nunca cole o valor em código, logs, issues, comentários ou chat.** A credencial deve pertencer exclusivamente ao projeto Supabase `gweynaargwsvwzlbovik`. A conta deve ter permissão suficiente para ler o catálogo, enviar arquivos novos para `product-images` e atualizar somente as referências de catálogo selecionadas. O script rejeita configurações sem credencial, mas não comprova a identidade da chave antes do primeiro acesso.
3. Em **Settings → Environments**, criar `production-migration` e, quando o plano permitir, restringir a branch `main` e exigir aprovação manual dos revisores. Se essas proteções não estiverem disponíveis, não considerar o nome do ambiente uma barreira de segurança; a confirmação manual ainda será necessária. Evitar execuções simultâneas.
4. Em **Actions**, escolher **Cosmic Store - migrar imagens do catálogo (manual)** → **Run workflow** → branch `main`.

## Modos

- `plan`: inventaria somente referências de `products`, `categories`, `games`, `game_servers` e `combos` e lista arquivos candidatos. Não baixa, grava ou converte imagens. Use primeiro e verifique os caminhos exibidos.
- `pilot`: seleciona exatamente **cinco arquivos identificados na auditoria** (Venom, Skins de Frutas, Buddha, Portal e Frutas Fisicas). Exige digitar `MIGRAR-IMAGENS` no campo de confirmação.
- `next15`: após o piloto não restar nas referências antigas, seleciona as próximas até 15 imagens legadas com referência nas cinco tabelas acima, por nome de arquivo em ordem estável. Repetir manualmente, revisando o resultado de cada lote. Exige a mesma confirmação.

**Atenção:** os nomes de produtos podem se repetir em jogos distintos. O piloto utiliza nomes exatos de arquivos, não busca por título. As 18 imagens sem referência identificada NÃO são selecionadas. Campanhas, pagamentos, avaliações, comprovantes e anexos privados estão fora do escopo.

## Segurança e limites

- A ferramenta prepara os bytes com a mesma função `prepareCatalogImage` do PR #7 e ignora imagens que não economizem espaço no conjunto principal + miniatura.
- O upload usa nomes derivados do conteúdo e `upsert: false`, sem sobrescrever arquivos existentes; confere bytes do Storage e da rota pública antes de editar referências.
- As imagens originais **nunca são removidas**. O armazenamento pode crescer durante o período de reversão, embora o tráfego futuro das URLs migradas possa diminuir.
- Antes da primeira troca, revalida todas as URLs atuais. Cada linha usa condição compare-and-set (CAS) para evitar substituir edições concorrentes.
- **As atualizações entre tabelas não são uma transação SQL global.** Se alguma falhar, o script tenta desfazer as já feitas, sem sobrescrever edições posteriores. Confira os logs se houver falha; **não execute outro lote** até corrigir possível reversão incompleta.
- Um sucesso técnico de leitura e processamento **não substitui a revisão visual humana**, especialmente de textos pequenos, sombras e transparências. Se o piloto tiver diferenças visíveis, restaure as URLs anteriores antes de novos lotes.
- Se algum upload ocorrer mas a atualização de URL falhar, a versão nova é preservada para diagnóstico (pode ficar órfã), sem excluir nenhum original. Os logs indicam a interrupção.
- O egress existente no ciclo não será abatido retroativamente. Meça janelas equivalentes de tráfego antes/depois e acompanhe CPU da Vercel.

## Observação operacional

Os cinco arquivos do piloto foram conferidos pelos nomes exatos a partir do banco; são arquivos distintos. Não são escolhidas aleatoriamente imagens de outros jogos chamadas Venom, Buddha ou Portal. O manifesto preparado anteriormente no Codex Cloud não é exigido: a ação baixa e converte novamente os originais existentes no Storage.
