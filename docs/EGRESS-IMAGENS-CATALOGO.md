# Cached Egress e imagens do catálogo

## Diagnóstico em produção

O valor de 11,712 GB vem do painel informado pelo responsável pela loja. Consultei duas janelas de 24 horas nos logs do gateway e o inventário de `storage.objects` em modo somente leitura. Somei o `Content-Length` de GET com status 200 ou 206, por caminho e estado `cf_cache_status`. Esses totais amostrais não substituem a medição de cobrança do ciclo. Respostas sem campo de tamanho e tráfego fora do gateway ficam fora da soma.

| Janela em horário de Brasília | Catálogo HIT | Catálogo MISS | REST com tamanho registrado |
| --- | ---: | ---: | ---: |
| 29 nov. 16h a 30 nov. 16h | 27.581.534 B em 19 respostas | 10.643.752 B em 10 respostas | 411 B |
| 30 nov. 16h a 1 dez. 16h | 444.452.178 B em 279 respostas | 230.430.456 B em 130 respostas | 10.253 B |

O caminho predominante foi `/storage/v1/object/public/product-images/`. Na segunda janela, os cinco maiores arquivos por bytes em HIT foram Venom (12,26 MB), Skins de Frutas (11,27 MB), Grand Piece Online (10,55 MB), Frutas Permanentes (10,34 MB) e Frutas Físicas (10,32 MB). O arquivo de Grand Piece Online apareceu em 18 respostas HIT. A consulta também encontrou chamadas dos fluxos de avaliações e chat, sem bytes de GET 200/206 atribuíveis a esses grupos nesse recorte. Não apareceu transferência de comprovantes nesse recorte. As 2.609 chamadas REST da segunda janela incluem respostas sem tamanho declarado e métodos fora dessa soma.

No catálogo, 394 GETs de 199 arquivos usaram agente `node`/Undici e responderam por 652,06 MB de conteúdo registrado, somando HIT e MISS. Agentes com rótulos de crawler somaram 14 GETs e 20,03 MB. Esses identificadores são declarados pelo cliente e não distinguem visitantes humanos de automação que acessa a Vercel. O código da rota confirma que cada variante fria legada busca o original inteiro. Um teste pontual da mesma URL de Venom na loja observou `x-vercel-cache: MISS` e depois `HIT`, com `max-age=3600` no navegador. A leitura de um original do CDN do Supabase conta como Cached Egress mesmo quando o visitante recebe uma versão menor produzida pela Vercel. [Egress do Supabase](https://supabase.com/docs/guides/platform/manage-your-usage/egress) · [CDN da Vercel](https://vercel.com/docs/caching/cdn-cache)

O inventário contém **263 arquivos e 451.514.388 bytes (430,6 MiB)**. São 262 PNGs e um JPEG. Encontrei 245 arquivos distintos associados a imagens atuais de 215 produtos, 21 categorias, oito jogos e um servidor nas colunas auditadas. Os outros 18 permanecem preservados. Podem aparecer em links históricos, carrinhos, campanhas ou referências fora dessas colunas.

## Upload e entrega

Uploads autorizados de catálogo geram WebP qualidade 92, alfa com qualidade 100, orientação normalizada e lado maior de até 1.200 pixels. Uma miniatura de até 480 pixels é gerada quando traz benefício. Imagens pequenas não são ampliadas e o arquivo principal não cresce com a conversão. A opção de preservar a imagem ampliada guarda os bytes originais e usa codificação sem perdas para a miniatura, quando viável. A interface de campanhas mantém o caminho de upload existente.

O componente usa as mesmas proporções e regras de layout. Para as novas URLs versionadas, a API lê a variante correspondente e entrega seus bytes sem reprocessar com Sharp. Vercel e navegador podem reutilizar a resposta por até um ano, sujeito à retenção efetiva dos caches. Em falha da miniatura, o componente tenta a imagem principal. URLs antigas continuam funcionando pelo fluxo atual, inclusive em carrinhos já gravados. A rota aceita somente nomes de arquivos públicos de catálogo. As regras de retenção do PR #6 seguem aplicáveis apenas aos fluxos que ele definiu.

## Migração proposta para aprovação futura

1. Publicar a aplicação compatível. Selecionar um piloto de cinco objetos pelos bytes HIT, revisar referências atuais e guardar uma lista de valores anteriores por registro.
2. Preparar o piloto localmente com originais exportados do bucket público. Conferir o manifesto, comparar em tamanho real sobre fundo claro e escuro e repetir com as exceções necessárias. Para artes com texto muito fino, aumentar o zoom na comparação.
3. Quando autorizado, subir arquivos novos com `upsert: false`, MIME correto e cache de um ano. Subir a miniatura antes da principal. Conferir o tamanho, o conteúdo decodificado e as duas URLs da aplicação antes de alterar qualquer referência.
4. Atualizar apenas `image_url` dos registros revisados, condicionando a mudança ao valor anterior. Validar a publicação e a invalidação normal do catálogo. Conferir cards, produto, categorias, favoritos, carrinho e pedidos. Se houver diferença de qualidade ou indisponibilidade, restaurar a URL anterior registrada no manifesto de publicação.
5. Comparar janelas de tráfego equivalentes com HIT/MISS por caminho e versão, volume de visitas e invocações da rota. Prosseguir por lotes de 10 a 20 após o piloto. O armazenamento pode subir temporariamente com as cópias de validação. Os originais e referências históricas permanecem disponíveis, sem limpeza automática.

A preparação roda só no disco local e exige um diretório de saída novo. Opcionalmente, passe um arquivo com um nome original por linha para preservar detalhes sem perdas adicionais. O arquivo `manifest.json` informa os nomes gerados, tamanhos e falhas por objeto.

```sh
node --import tsx scripts/prepare-catalog-images.ts ./originais ./lote-preparado ./excecoes.txt
node --import tsx qa/measure-catalog-image-egress.cjs ./originais ./lote-preparado
```

## Medições controladas

O inventário cobre os 263 arquivos. Para limitar o tráfego adicional de uma conta acima da cota, baixei 15 imagens públicas que cobrem cinco líderes de bytes HIT, diversos tamanhos e os dois formatos. Essa amostra permite medir a conversão feita, sem estimar uma taxa garantida para os 263 arquivos.

| Variante da amostra | Tamanho total |
| --- | ---: |
| Originais | 23.360.187 B |
| Imagens principais | 3.097.198 B |
| Miniaturas adicionais | 863.308 B |
| Principais e miniaturas juntas | 3.960.506 B |

As variantes prontas ficaram **83,0% menores** na amostra. O número compara arquivos locais. A economia no armazenamento de produção só existiria se os originais fossem removidos em uma decisão posterior. A economia real de Cached Egress depende de quais arquivos passam a ser usados, do volume de acessos e da reutilização nos caches.

### Transferência e tempo

Chromium carregou as 15 imagens em cada cenário, usando os mesmos tamanhos responsivos da loja e cache frio. A tabela mostra a mediana de três rodadas alternadas, em rede simulada de 8 Mbit/s e latência de 30 ms. O tempo vai do início da primeira solicitação ao fim da última imagem. O layout de detalhe reúne as 15 imagens na mesma página de teste para comparar a mesma carga. Esses tempos não representam o LCP de uma página da loja.

| Cenário | Bytes da origem antes → depois | Bytes transferidos ao navegador antes → depois | Tempo antes → depois |
| --- | ---: | ---: | ---: |
| Cards mobile, 390 px, DPR 2 | 23.360.187 → 883.356 | 5.007.014 → 887.856 | 5.591 → 955 ms |
| Cards desktop, 1.440 px, DPR 1 | 23.360.187 → 883.356 | 2.128.526 → 887.856 | 2.528 → 992 ms |
| Detalhes mobile | 23.360.187 → 3.097.198 | 7.629.552 → 3.101.698 | 8.566 → 3.184 ms |
| Detalhes desktop | 23.360.187 → 3.097.198 | 6.513.682 → 3.101.698 | 7.306 → 3.158 ms |

A comparação lado a lado da amostra sobre fundo escuro manteve legíveis os textos e os detalhes típicos em tamanho de card. A medição do alfa, após redimensionar o original para o tamanho da saída, encontrou erro máximo zero nas imagens comparadas. O PSNR de RGB composto com fundo escuro variou de 31,29 a 48,79 dB nas versões principais e de 28,12 a 47,50 dB nas miniaturas. Compressão e redução de dimensão podem ficar perceptíveis com zoom, sobretudo em texto pequeno e fundos com padrões. Por isso o lote exige revisão visual de cada arquivo e oferece a opção sem perdas. O benchmark lê os arquivos já prontos e verifica que as 15 respostas carregam. Ele não mede CPU faturada, taxa de acerto global ou comportamento de todos os 263 arquivos.
