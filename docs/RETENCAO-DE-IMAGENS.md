# Retenção de imagens da Cosmic Store

## Inventário de produção em 1º de dezembro de 2026

A auditoria consultou metadados do Supabase Storage e vínculos no banco em modo somente leitura.

| Conjunto | Arquivos | Bytes |
|---|---:|---:|
| Anexos de avaliações | 30 | 2.549.924 |
| Chat de pedidos e suporte | 43 | 16.056.492 |
| Imagens de administradores em pedidos entregues com e-mail registrado (parte do chat) | 40 | 15.650.071 |
| Imagens do catálogo | 263 | 451.514.388 |
| Comprovantes Pix | 53 | 32.614.980 |

Os 30 arquivos de avaliações estão vinculados a avaliações válidas, sem caminhos repetidos, arquivos órfãos ou referências quebradas. Todos são preservados. O formulário, a importação do Discord e as políticas de escrita do bucket bloqueiam novos anexos. A nota, o comentário e a autoria continuam disponíveis.

Os 40 anexos de chat acima ocupam 14,93 MiB. O histórico de envios registra o pedido, mas não qual arquivo foi incluído no e-mail. Esses anexos ficam preservados. Os dois arquivos de suporte também não estavam elegíveis pelo prazo vigente na data da auditoria. A economia imediata identificada é de **0 bytes**.

## Entrega, expiração e reenvio

Quando o SMTP aceita o e-mail com o anexo, a aplicação registra a mensagem e o caminho exato da imagem na mesma transação que confirma o envio. Um arquivo é elegível quando o pedido segue entregue, o envio segue confirmado e decorreram 3 ou 24 horas desde o mais recente entre entrega e confirmação de envio. Falha, envio em andamento ou resultado incerto mantêm o arquivo disponível. Pedidos históricos sem confirmação por arquivo ficam fora da limpeza. O suporte fechado segue com a retenção já existente de 60 dias por padrão.

O chat do cliente e da administração mostra “Anexo expirado.” e conserva a legenda, a mensagem e o histórico do pedido. O e-mail já enviado inclui uma cópia da imagem como anexo. A confirmação do provedor indica aceitação do envio. O fluxo atual trata e-mails confirmados como já enviados, inclusive após a expiração. Uma nova tentativa continua disponível para falhas conforme o fluxo atual. Depois da expiração, o sistema não consegue reconstruir a imagem original para um envio adicional.

O carrinho guarda URLs do catálogo e não grava cópias no Storage. O arquivo do catálogo continua armazenado quando um administrador troca ou desvincula sua imagem. Os comprovantes Pix e os arquivos históricos de avaliações ficam fora do bucket de limpeza.

## Agendamento e simulação

A rotina usa o cron diário já configurado na Vercel, às 08h15 UTC (05h15 em Brasília). Configure `DELIVERY_ATTACHMENT_RETENTION_HOURS` com `3` (padrão) ou `24`. Em operação diária regular, o horário de execução pode acrescentar até aproximadamente 24 horas ao prazo mínimo. Pausas, falhas e lotes acumulados podem alongar esse intervalo. `CHAT_ATTACHMENT_RETENTION_DAYS` segue configurando a retenção do suporte fechado.

Cada execução reserva até 50 caminhos válidos com exclusividade e usa a API oficial do Supabase Storage no bucket `chat-attachments`. O banco finaliza o estado da mensagem após confirmar a ausência do objeto. Se o Storage remover o arquivo e a gravação final falhar, uma execução posterior reconcilia a mensagem sem pedir novamente a remoção do arquivo ausente. A reserva expira após 30 minutos. A execução registra contagens no log da aplicação e problemas no registro operacional da loja.

Após a publicação autorizada da migration e da versão que implementa a simulação, consulte o próximo lote com `dryRun=1`. A versão anterior ignora esse parâmetro e executa a manutenção normal. Use apenas um ambiente com a versão nova confirmada. A resposta exige `CRON_SECRET`, contém caminhos privados e não pode ser armazenada em cache.

```sh
curl -fsS -H "Authorization: Bearer $CRON_SECRET" \
  'https://SEU-AMBIENTE/api/maintenance/chat-attachments?dryRun=1'
```

A implantação futura requer aplicar a migration antes da aplicação, para disponibilizar as funções que registram o envio e reservam o lote. A publicação e a exclusão de arquivos de produção exigem autorização separada.

## Estimativa de armazenamento e Cached Egress

A média dos 40 anexos históricos foi de 391.252 bytes por arquivo. Para cada 100 novos anexos distintos e confirmados com tamanho semelhante, a limpeza liberaria cerca de **37,3 MiB** após a expiração. Impedir mais 100 anexos de avaliações do tamanho médio histórico evitaria gravar aproximadamente **8,1 MiB**. São estimativas por volume de arquivos. O inventário não informa o ritmo futuro de entregas nem de avaliações.

Cached Egress mede os bytes efetivamente transferidos por respostas atendidas pelo cache do CDN do Supabase. A remoção reduz os bytes armazenados e a possibilidade de futuras visualizações pelo chat depois da expiração. Ela não reduz o tráfego já contabilizado. A abertura de um arquivo MIME já anexado ao e-mail independe do Storage. Uma cópia guardada em cache ou baixada no dispositivo pode continuar acessível pelo tempo de retenção daquele cache. Estimar economia de Cached Egress exige medir visualizações e bytes efetivamente servidos pelo CDN, com um período comparável de tráfego. [Egress no Supabase](https://supabase.com/docs/guides/platform/manage-your-usage/egress) · [Invalidação de cache](https://supabase.com/docs/guides/storage/cdn/purge-cdn-cache)
