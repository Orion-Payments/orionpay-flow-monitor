# Prompt: OrionPay Flow Monitor (dashboard de funcionamento dos serviços)

> Cole tudo abaixo da linha num agente de IA (Claude Code, Codex, Gemini) dentro de uma pasta vazia, por exemplo `C:\Users\chico\Github\projects\oriopay-projects\frontend\orionpay-flow-monitor`.
> Levantado em 04/12/2026 a partir das configurações reais dos repositórios. As senhas são as do ambiente **local** de desenvolvimento.

---

## Objetivo

Construa o **OrionPay Flow Monitor**, um dashboard que mostra, em tempo real, se cada peça da plataforma de adquirência OrionPay está funcionando e o que está passando por ela.

O visual segue um **diagrama de arquitetura vivo**: os serviços aparecem como cartões ligados por setas, em três faixas horizontais (fases). Cada cartão mostra:
- status (verde, amarelo, vermelho ou cinza);
- 2 ou 3 números do momento.

As setas animam quando há tráfego entre os nós.

O dashboard é **somente leitura**. Ele nunca escreve em banco, nunca publica em fila e nunca chama endpoint que mova dinheiro.

## Stack

- **Backend:** Node.js 20+, TypeScript, Fastify.
  - Postgres com `pg` (Pool);
  - RabbitMQ pela **Management HTTP API**, com `fetch` (não use AMQP);
  - Redis com `ioredis`;
  - sondas TCP com `net.Socket`.
- **Frontend:** Next.js 14+ (App Router), TypeScript, Tailwind e **React Flow** (`@xyflow/react`) para o diagrama, com ícones `lucide-react`.
- **Tempo real:** Server-Sent Events (`GET /api/stream`). O backend coleta tudo num laço único a cada 3 s e empurra um *snapshot* para todos os clientes. Os clientes não disparam consultas próprias ao banco.
- **Monorepo:** `apps/api` (backend) e `apps/web` (frontend), com npm workspaces. Use um único `.env` na raiz.

## O diagrama (layout fixo)

Fundo claro pontilhado (dot grid). Cada faixa tem um rótulo em pílula no canto superior esquerdo e as faixas são separadas por linha tracejada. Cada cartão tem cantos arredondados, ícone no topo, título em negrito, subtítulo cinza e cor própria de borda e fundo.

### Fase 1: Autorização (síncrona)

`SoftPOS → Merchant Service → Switch Adq (C++) → Gateway Visa → VisaNet`

O **SoftHSM** fica acima do Switch, ligado a ele por uma seta dupla.

### Fase 2: Mensageria (assíncrona)

`DB & Outbox → Outbox Relay → RabbitMQ → Settlement Listener`

- O Merchant Service desce para DB & Outbox.
- Uma seta tracejada volta do Settlement Listener para DB & Outbox.

### Fase 3: Liquidação (cold path)

`Spring Batch → Payout & Ledger` e, à direita, **Interchange Visa (TC50)**.

- A seta Spring Batch → Payout & Ledger tem o rótulo "Crédito / Débito (Double-Entry)".
- Uma seta tracejada desce de DB & Outbox para Spring Batch, com o rótulo "Leitura Paginada / Partition Pruning".
- A seta "Envio TC50 (Base II)" sai do cartão **Interchange Visa** e sobe até a VisaNet. Na imagem de referência ela sai do Spring Batch, mas no sistema real quem gera o arquivo é o `orionpay-interchange-visa`.
- Uma seta tracejada vai do Switch até o Interchange Visa, com o rótulo "Aprovadas (00) até o corte 22h". É de lá que o job lê as vendas.

### Badges e setas

- O Spring Batch, o Payout & Ledger e o Interchange Visa têm um badge de relógio (agendados).
- O Settlement Listener tem um badge de engrenagem (consumidor).
- Uma seta fica **animada** (traço correndo) quando o fluxo entre os dois nós aumentou no último ciclo.
- Uma seta fica **vermelha** quando o nó de destino está DOWN.

## O que cada cartão representa de verdade

Atenção: alguns nomes do diagrama **não são processos separados**. A tabela abaixo é a fonte da verdade.

| Cartão | O que é na prática | Onde roda |
|---|---|---|
| SoftPOS | App Android `orionpay-merchant-softpos`. Não há servidor para sondar. | celular/emulador |
| Merchant Service | `orionpay-merchant-service` (Java/Spring), API REST do lojista | Windows, `localhost:8085` |
| Switch Adq (C++) | `orionpay-switch-adq`, servidor **gRPC** | WSL, `${WSL_HOST}:50051` |
| SoftHSM | **Dois processos no mesmo cartão:** (1) `orionpay_softhsm` (C++, repositório `C:\Users\chico\Github\projects\oriopay-projects\backend\orionpay_softhsm`, binário `cmake-build-debug/orionpay_softhsm`), daemon de sockets na porta **8000**, usado pelo switch e pelo simulador VisaNet (`security/hsm.h`) para MAC e PIN; exige `ORIONPAY_LMK` no ambiente e guarda chaves no banco `orionpay-hsm` (Postgres do Windows; a conexão vem de `ORIONPAY_HSM_DB` ou de `PGHOST`/`PGUSER`/`PGPASSWORD`); (2) `hsm_simulator.py` do switch (tradução de PIN do `hsm_worker`) na porta **15001**. Mostre as duas portas como linhas separadas dentro do cartão. | WSL, `${WSL_HOST}:8000` e `${WSL_HOST}:15001` |
| Gateway Visa | **Não é processo próprio**: é o `visanet_client` dentro do switch, que fala ISO 8583 com a VisaNet | dentro do switch |
| VisaNet | Simulador `gateway-visa` (C++), ISO 8583 sobre TCP | WSL, `${WSL_HOST}:8889` |
| DB & Outbox | Postgres `orion_payments`, tabela `core.outbox` | `localhost:5432` |
| Outbox Relay | `@Scheduled(fixedDelay=500)` **dentro do merchant-service** (não é Debezium). Lê `core.outbox` PENDING e publica no RabbitMQ. | dentro do merchant-service |
| RabbitMQ | Broker; exchange fanout `payment.v1.transaction-authorized` → fila `settlement.process-queue` (DLQ `settlement.process-queue.dlq`) | `localhost:5672`, gestão `localhost:15672` |
| Settlement Listener | `SettlementService` com `@RabbitListener` na `settlement.process-queue`, **dentro do merchant-service**. Gera a agenda em `ops.settlement_entry`. | dentro do merchant-service |
| Spring Batch | `orionpay.merchant.settlement`, job **`settlementJob`**, agendado a cada minuto (`SETTLEMENT_CRON`), que liquida parcela por parcela. Execuções em `core.batch_job_*`. Não tem endpoint HTTP. | Windows, porta `8088` |
| Payout & Ledger | Projeto `orionpay-merchant-payout`, jobs **`payoutOrchestratorJob`** (cron a cada minuto) e **`payoutReprocessingJob`** (a cada 10 min). Execuções também em `core.batch_job_*`. Tabelas `accounting.ledger_entry`, `accounting.payout` e `ops.payout_instruction`. Porta reservada **8090** (`SERVER_PORT`), mas hoje o processo **não sobe servidor web**, porque não tem `spring-boot-starter-web`. Não sonde por porta: o status vem das execuções do job. | Windows |
| Interchange Visa (TC50) | `orionpay-interchange-visa` (multi-módulo; o app é `orionpay-incoming-visa`), profile `local` na porta **8097**. São dois sentidos: **saída Base II**, em que o job `visaOutgoingClearingJob` lê `switch.transactions` com `response_code='00'` dentro da janela de corte (22:00) e grava `outbox/visa_clearing_AAAAMMDD.txt`; e **entrada TC50/VSS**, em que o Camel lê `data/inbox/*.txt`, o job `visaSettlementJob` processa e o resultado vai para `visa_interchange.visa_file_control`. Execuções em `visa_interchange.batch_job_*`. O job que realmente gera o arquivo ao subir é o **`visaClearingJob`**, registrado em `public.batch_*` (o `visaOutgoingClearingJob`, em `visa_interchange.batch_*`, não executou pelo cron no teste de 04/12). Leia as **duas** fontes. | Windows, `localhost:8097` |

### Serviços de apoio (faixa de rodapé, fora do diagrama principal)

Cartões pequenos, só com status:

| Serviço | Porta / sonda | Observação |
|---|---|---|
| `orionpay-merchant-reconciliation` | TCP `localhost:8086` | consome a fila `liquidation.queue`; job `settlementReconcilerJob` em `core.batch_job_*` |
| `orionpay-telemetry-hub` | TCP `localhost:8081` | consome a fila `telemetry.hub.queue`. **A 8081 local também é usada pelo container `evolution-api`**: confirme pela fila (`consumers >= 1`) em vez de confiar só na porta |
| `orionpay-analytics-batch` | TCP `localhost:8099` | banco `orion_analytics` (fora do escopo das consultas) |
| `visanet-admin-backend` | TCP `localhost:8883` | administração do simulador |
| Redis | `PING` | idempotência do merchant-service |
| `orionpay-merchant-manager` | HTTP `localhost:3000` | frontend do lojista. **Conflita com a porta do próprio dashboard**: suba o web do dashboard na **3001** |

## Informações de conexão (`.env.example`)

```dotenv
# --- Rede ---
# O IP do WSL MUDA a cada reboot. Descubra com: wsl.exe -d Ubuntu hostname -I
WSL_HOST=172.17.78.17

# --- Postgres (Windows) ---
# Banco principal: core, ops, accounting, audit (merchant), switch (switch), visa_interchange (TC50), batch_* (Spring Batch)
PG_MAIN_URL=postgres://dashboard_ro:TROQUE_AQUI@localhost:5432/orion_payments
# Banco do simulador VisaNet: schema visa
PG_VISANET_URL=postgres://dashboard_ro:TROQUE_AQUI@localhost:5432/visanet-db

# --- RabbitMQ (Management API) ---
RABBIT_MGMT_URL=http://localhost:15672
RABBIT_USER=admin
RABBIT_PASS=admin
RABBIT_VHOST=%2F

# --- Redis (idempotência do merchant-service) ---
REDIS_URL=redis://localhost:6379

# --- Sondas TCP / HTTP ---
MERCHANT_URL=http://localhost:8085
SETTLEMENT_HOST=localhost
SETTLEMENT_PORT=8088
SWITCH_GRPC_PORT=50051
SOFTHSM_PORT=8000
HSM_PIN_PORT=15001
VISANET_PORT=8889
INTERCHANGE_PORT=8097
RECONCILIATION_PORT=8086
TELEMETRY_HUB_PORT=8081
ANALYTICS_BATCH_PORT=8099
VISANET_ADMIN_PORT=8883
PAYOUT_PORT=8090   # reservada; o payout ainda não expõe HTTP
MERCHANT_MANAGER_URL=http://localhost:3000

# --- Arquivos do Interchange Visa (somente leitura: listar nome, tamanho e data, nunca abrir o conteúdo) ---
INTERCHANGE_OUTBOX_DIR=C:\Users\chico\Github\projects\oriopay-projects\backend\orionpay-interchange-visa\outbox
INTERCHANGE_INBOX_DIR=C:\Users\chico\Github\projects\oriopay-projects\backend\orionpay-interchange-visa\data\inbox

# --- Dashboard ---
API_PORT=4000
API_BIND=127.0.0.1
WEB_PORT=3001
POLL_INTERVAL_MS=3000
NEXT_PUBLIC_API_URL=http://localhost:4000
```

### Usuário de banco somente leitura

Crie esse usuário antes; o dashboard **não** usa o usuário `postgres`. Rode como `postgres` nos dois bancos:

```sql
-- orion_payments
CREATE ROLE dashboard_ro LOGIN PASSWORD 'TROQUE_AQUI';
GRANT CONNECT ON DATABASE orion_payments TO dashboard_ro;
GRANT USAGE ON SCHEMA core, ops, accounting, switch, visa_interchange TO dashboard_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA core, ops, accounting, switch, visa_interchange TO dashboard_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA switch GRANT SELECT ON TABLES TO dashboard_ro; -- partições diárias novas
ALTER ROLE dashboard_ro SET default_transaction_read_only = on;
ALTER ROLE dashboard_ro SET statement_timeout = '2s';

-- visanet-db
GRANT CONNECT ON DATABASE "visanet-db" TO dashboard_ro;
GRANT USAGE ON SCHEMA visa TO dashboard_ro;
GRANT SELECT ON visa.visanet_network_log TO dashboard_ro;
```

O `ALTER DEFAULT PRIVILEGES` só vale para tabelas criadas pelo mesmo role que o executa. Como o switch cria as partições diárias, rode esse comando conectado como o usuário do switch (`postgres` em ambiente local).

## Como medir a saúde de cada nó

**Nenhum serviço Java tem Spring Boot Actuator instalado.** O `application.yml` configura `management.*`, mas a dependência não está no `pom.xml`, então `/actuator/health` **não existe**. Os serviços C++ também não expõem health. Use a combinação abaixo e **não invente endpoints**.

| Nó | UP quando | Números no cartão |
|---|---|---|
| Merchant Service | `GET ${MERCHANT_URL}/api/auth/login` responde **qualquer** HTTP (401/405 contam como vivo); timeout ou recusa = DOWN | vendas/min, % aprovação nos últimos 15 min |
| Switch | TCP connect em `${WSL_HOST}:50051` | transações/min e última transação (`switch.transactions`) |
| SoftHSM | TCP connect em `${WSL_HOST}:8000` **e** em `${WSL_HOST}:15001`. Só a 15001 fora = DEGRADED (sem tradução de PIN); a 8000 fora = DEGRADED (sem MAC/PIN no simulador); as duas fora = DOWN. **Conecte e feche sem enviar nenhum byte**: o daemon aceita o comando `SHUTDOWN` sem autenticação | status de cada porta |
| Gateway Visa | Derivado: Switch UP **e** VisaNet UP | códigos de resposta dos últimos 15 min (top 4) |
| VisaNet | TCP connect em `${WSL_HOST}:8889` | mensagens/min (`visa.visanet_network_log`) |
| DB & Outbox | `SELECT 1` em até 2 s | PENDING, FAILED e idade do PENDING mais antigo |
| Outbox Relay | DB UP e Merchant UP. **DEGRADED** se houver PENDING com mais de 30 s; **DOWN** se FAILED > 0 nas últimas 24 h ou PENDING > 5 min | PROCESSED/min |
| RabbitMQ | `GET /api/overview` 200 | mensagens prontas/não confirmadas na fila e na DLQ |
| Settlement Listener | Fila `settlement.process-queue` com `consumers >= 1`. **DEGRADED** se DLQ > 0 ou fila crescendo | consumidores, msgs/s de entrega |
| Spring Batch | TCP em `localhost:8088` e última execução de `settlementJob` há menos de 5 min. Status FAILED = vermelho | última execução, status, duração, parcelas pagas hoje |
| Payout & Ledger | Última execução de `payoutOrchestratorJob` há menos de 5 min (não há porta). FAILED = vermelho; `ops.payout_instruction` com status de erro = DEGRADED | lançamentos/hora, payouts por status |
| Interchange Visa | TCP em `localhost:8097` e último `visaOutgoingClearingJob` sem FAILED. DEGRADED se passou do corte (22:00) e não existe o arquivo `visa_clearing_<hoje>.txt` em `INTERCHANGE_OUTBOX_DIR` | último arquivo gerado (nome, tamanho, hora), arquivos em `inbox` aguardando, último `visa_file_control.status_name` |
| SoftPOS | Sem sonda. **Cinza** se nenhuma venda em 15 min; verde se houve venda | terminais com venda nos últimos 15 min |
| Redis (rodapé) | `PING` = `PONG` | chaves `idempotency*` (use `SCAN`, nunca `KEYS`) |

Toda sonda tem timeout de 1,5 s e roda em paralelo (`Promise.allSettled`). Uma sonda que falha nunca derruba o laço.

## Consultas (Postgres)

Use apenas estas colunas. Elas foram conferidas no banco local em 04/12/2026.

```sql
-- Merchant: vendas por status (15 min). core.transaction: status APPROVED/DECLINED, refusal_reason, nsu, authorization_code, created_at (timestamp SEM fuso)
SELECT status, count(*) FROM core.transaction WHERE created_at > now() - interval '15 minutes' GROUP BY status;

-- Switch: códigos de resposta (15 min). switch.transactions é particionada por dia UTC; filtrar por created_at faz partition pruning.
SELECT response_code, count(*) FROM switch.transactions WHERE created_at > now() - interval '15 minutes' GROUP BY response_code;
SELECT max(created_at) FROM switch.transactions WHERE created_at > now() - interval '1 day';

-- Outbox
SELECT status, count(*), min(created_at) FILTER (WHERE status = 'PENDING') AS oldest_pending FROM core.outbox GROUP BY status;

-- Agenda (Settlement Listener / Batch)
SELECT status, count(*), sum(net_amount) FROM ops.settlement_entry GROUP BY status;

-- Spring Batch: settlement, payout e reconciliation usam currentSchema=core, então os três ficam em core.batch_*.
-- Separe por job_name: settlementJob (Spring Batch), payoutOrchestratorJob/payoutReprocessingJob (Payout), settlementReconcilerJob (rodapé)
SELECT DISTINCT ON (i.job_name) i.job_name, e.status, e.exit_code, e.start_time, e.end_time
FROM core.batch_job_execution e JOIN core.batch_job_instance i USING (job_instance_id)
WHERE i.job_name IN ('settlementJob','payoutOrchestratorJob','payoutReprocessingJob','settlementReconcilerJob')
ORDER BY i.job_name, e.job_execution_id DESC;

-- Interchange Visa: jobs em visa_interchange.batch_* (ignore public.batch_*, que é legado)
SELECT DISTINCT ON (i.job_name) i.job_name, e.status, e.exit_code, e.start_time, e.end_time
FROM visa_interchange.batch_job_execution e JOIN visa_interchange.batch_job_instance i USING (job_instance_id)
ORDER BY i.job_name, e.job_execution_id DESC;
-- Arquivos TC50 recebidos
SELECT file_name, status_name, total_record_count, total_amount, transmission_date
FROM visa_interchange.visa_file_control ORDER BY id DESC LIMIT 10;
-- Volume que entra no próximo Base II (aprovadas desde o último corte das 22:00 de São Paulo)
SELECT count(*), sum(amount) FROM switch.transactions
WHERE response_code = '00'
  AND created_at >= (date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo' - interval '22 hours') + interval '22 hours') AT TIME ZONE 'America/Sao_Paulo';

-- Ledger e payout
SELECT type, count(*), sum(amount) FROM accounting.ledger_entry WHERE created_at > now() - interval '1 hour' GROUP BY type;
SELECT status, count(*) FROM accounting.payout GROUP BY status;

-- VisaNet (banco visanet-db)
SELECT response_code, count(*) FROM visa.visanet_network_log WHERE request_timestamp > now() - interval '15 minutes' GROUP BY response_code;
```

Os fusos são diferentes:
- `core.*` e `visa.*` usam `timestamp without time zone`;
- `switch.transactions` usa `timestamptz`.

Normalize tudo para ISO UTC no backend e mostre no horário de São Paulo no frontend.

## Rastreio de uma venda (painel lateral)

Ao clicar no cartão Merchant Service, abra um painel lateral com as últimas 20 vendas. Ao clicar em uma venda, a **linha do tempo** dela acende os cartões por onde ela passou:

1. `core.transaction` (id, status, nsu, authorization_code, refusal_reason);
2. `switch.transactions` por `nsu_adquirer = core.transaction.nsu` **e** `terminal_id = core.transaction.terminal_serial_number`, numa janela de ±2 min. **Os ids são diferentes**: o switch gera um UUID próprio e o merchant não o guarda (`external_reference` fica vazio). Atenção: no switch, a coluna `nsu_bandeira` guarda o **código de autorização (DE 38)**, não o RRN;
3. `visa.visanet_network_log` por `stan = nsu` **e** `terminal_id = left(terminal_serial_number, 8)` (o DE 41 tem 8 posições), numa janela de ±2 min. O STAN tem 6 dígitos e reinicia, por isso o NSU sozinho não basta;
4. `core.outbox` por `aggregate_id`;
5. `ops.settlement_entry` por `transaction_id` (parcelas);
6. `accounting.ledger_entry` por `reference_key LIKE '%:' || <id da parcela>`.

Se um elo não existe, mostre o passo cinza com o texto "não encontrado". **Não trate isso como erro**: venda negada, por exemplo, não gera outbox nem agenda.

## API do backend

| Rota | Retorno |
|---|---|
| `GET /api/health` | saúde do próprio dashboard |
| `GET /api/snapshot` | último snapshot completo (nós, arestas, métricas, `collectedAt`) |
| `GET /api/stream` | SSE: evento `snapshot` a cada ciclo e `ping` a cada 15 s |
| `GET /api/transactions?limit=20` | últimas vendas (dados mascarados) |
| `GET /api/transactions/:id/trace` | linha do tempo acima |

Formato do nó: `{ id, label, subtitle, phase: 1|2|3, status: 'UP'|'DEGRADED'|'DOWN'|'UNKNOWN', metrics: {label, value}[], detail?: string, checkedAt }`.

## Regras de segurança (obrigatórias)

- **Nunca** consulte, trafegue ou exiba PAN completo. Use só `pan_masked`, `card_bin` + `card_last_four`.
- Não selecione `core.transaction.card_holder_name`, `core.outbox.payload`, nem tabelas `core.auth_user`, `core.refresh_token` e `core.backoffice_users`.
- O backend escuta em `127.0.0.1` por padrão, com CORS só para a origem do frontend.
- Credenciais só no `.env` do backend. Nada de segredo em variável `NEXT_PUBLIC_*`.
- Usuário de banco `dashboard_ro`, somente leitura, com `statement_timeout`.
- Toda consulta tem filtro de tempo ou `LIMIT`. Nada de `SELECT *` sem limite em tabela de transação.
- O dashboard **não autentica** no merchant-service e não chama nenhum endpoint de negócio. A sonda do merchant é só para ver se a porta responde.
- **SoftHSM:** só abra e feche a conexão TCP, sem enviar bytes. O protocolo aceita `SHUTDOWN` sem autenticação. **Nunca** conecte no banco `orionpay-hsm`, porque ele guarda as chaves de trabalho.
- **Interchange Visa:** nunca chame `POST /jobs/launch/outgoing-clearing`, porque isso dispara o job. Nos diretórios `outbox` e `inbox`, liste só nome, tamanho e data. **Não leia o conteúdo**, porque o arquivo Base II contém dados de cartão.
- **Não leia** os arquivos `config.json` dos projetos C++ em tempo de execução: eles têm senha de banco e chave ZPK. Use só o `.env` do dashboard.

## Critérios de pronto

1. `npm run dev` na raiz sobe a API (4000) e o web (**3001**; a 3000 é do `orionpay-merchant-manager`).
2. Com todos os serviços **parados**, o diagrama mostra todos os cartões vermelhos ou cinza, e o dashboard não quebra nem enche o log.
3. Ao subir os serviços, cada cartão fica verde em até 2 ciclos.
4. Ao fazer uma venda pelo Postman (`POST /api/v1/transactions/authorize`), as setas da fase 1 animam. Em seguida:
   - a venda aparece no painel lateral;
   - o rastreio mostra os passos merchant, switch e visanet;
   - para venda aprovada, mostra também outbox e agenda.
5. Venda negada (ex.: código 61) aparece com `refusal_reason` e sem passos de outbox.
6. Ao parar o switch, o cartão do Switch e o do Gateway Visa ficam vermelhos, e a seta Merchant → Switch fica vermelha.
7. Com só o `hsm_simulator.py` rodando e o `orionpay_softhsm` parado, o cartão SoftHSM fica amarelo e indica qual porta está fora.
8. O cartão Interchange Visa mostra o último `visa_clearing_*.txt` do `outbox` e a última execução de `visaOutgoingClearingJob`.
9. Testes:
   - unitários nas regras de status (UP/DEGRADED/DOWN);
   - um teste de integração por coletor, com Testcontainers Postgres e dados fictícios.
10. O `README.md` explica:
   - como criar o `dashboard_ro`;
   - como descobrir o `WSL_HOST`;
   - a tabela "o que cada cartão é de verdade".
