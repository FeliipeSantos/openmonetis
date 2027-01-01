# Envio para o openhumis

Recurso do fork. Depois de cada gravação bem-sucedida na API (site, celular ou Companion), o
OpenMonetis envia as finanças da conta escolhida para o openhumis, que aplica só o que mudou.

| Variável | Valor |
| --- | --- |
| `OPENHUMIS_WEBHOOK_URL` | `https://SEU-DOMINIO/api/v1/finance/openmonetis` |
| `OPENHUMIS_WEBHOOK_SECRET` | o mesmo valor de `OPENMONETIS_WEBHOOK_SECRET` no openhumis (32 caracteres ou mais) |
| `OPENHUMIS_WEBHOOK_EMAIL` | e-mail da conta do OpenMonetis a enviar; as outras contas nunca são enviadas |

Sem as três, nada é enviado.

- A resposta ao usuário não espera o envio, e uma falha nele não afeta o lançamento.
- Gravações seguidas viram um envio só. Se nada mudou nas finanças, nada é enviado.
- Falhas de rede ou do servidor são repetidas após 5 s, 30 s e 2 min. Como cada envio leva o estado
  inteiro, o próximo lançamento também recupera um envio perdido.
- O corpo é JSON compactado (gzip), assinado com HMAC-SHA256 nos cabeçalhos `x-openhumis-timestamp`
  e `x-openhumis-signature`.
- Observações vão com o lançamento. Os anexos vão logo depois, um por vez, para o mesmo endereço
  com `/attachments` no fim: o openhumis responde a cada envio quais ainda não tem.
- Falhas aparecem em `docker compose logs api`, com o prefixo `[openhumis]`.

## Do openhumis para cá

`POST /openhumis/changes` recebe o que foi lançado, alterado, pago ou excluído no openhumis. De fora,
o endereço é `https://SEU-DOMINIO/api-proxy/openhumis/changes`, e é o openhumis que o usa, na
variável `OPENMONETIS_CHANGES_URL`. Aqui não há variável nova: valem o segredo e o e-mail acima, e
sem eles a rota responde 404.

- A assinatura é a mesma do envio, e vale por 5 minutos.
- Cada mudança é gravada sozinha: a que for recusada não impede as outras. Repetir um envio não
  duplica nada.
- A resposta traz as recusadas, com o motivo, e as finanças como ficaram, para os dois lados
  terminarem iguais.
- Um mês alterado sozinho divide a recorrência em partes. Se ele for para outro mês, ou outra
  fatura, vira um lançamento avulso.
- `openhumis-dates.ts` precisa continuar igual a `derivedId`, `ruleDates` e `addMonths` do openhumis.
