# OrionPay Flow Monitor

Dashboard **somente leitura** em tempo real que exibe o estado de saúde e o fluxo transacional da plataforma de adquirência **OrionPay** em um diagrama de arquitetura vivo (3 fases + serviços de apoio).

- **Backend (`apps/api`):** Node.js 20+, TypeScript, Fastify, `pg`, `ioredis`, sondas TCP (`net.Socket`) e HTTP (`fetch`), com stream SSE (`GET /api/stream`) a cada 3 s.
- **Frontend (`apps/web`):** Next.js (App Router), TypeScript, Tailwind CSS e React Flow (`@xyflow/react`) rodando na porta **3001** (para não conflitar com o `orionpay-merchant-manager` na 3000).

---

## 1. Pré-requisitos e Configuração

### 1.1 Criar o usuário somente leitura (`dashboard_ro`) no PostgreSQL

O dashboard **nunca** usa o usuário `postgres` e nunca escreve no banco. Conecte-se como `postgres` e execute nos dois bancos:

```sql
-- Banco: orion_payments
CREATE ROLE dashboard_ro LOGIN PASSWORD 'TROQUE_AQUI';
GRANT CONNECT ON DATABASE orion_payments TO dashboard_ro;
GRANT USAGE ON SCHEMA core, ops, accounting, switch, visa_interchange TO dashboard_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA core, ops, accounting, switch, visa_interchange TO dashboard_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA switch GRANT SELECT ON TABLES TO dashboard_ro; -- partições diárias novas
ALTER ROLE dashboard_ro SET default_transaction_read_only = on;
ALTER ROLE dashboard_ro SET statement_timeout = '2s';

-- Banco: visanet-db
GRANT CONNECT ON DATABASE "visanet-db" TO dashboard_ro;
GRANT USAGE ON SCHEMA visa TO dashboard_ro;
GRANT SELECT ON visa.visanet_network_log TO dashboard_ro;
```

> **Importante:** O `ALTER DEFAULT PRIVILEGES` só vale para tabelas criadas pelo mesmo role que o executa. Como o switch cria as partições diárias, rode esse comando conectado como o usuário do switch (`postgres` em ambiente local).

### 1.2 Descobrir o `WSL_HOST`

Os serviços C++ (`orionpay-switch-adq`, `orionpay_softhsm`, `hsm_simulator.py` e `gateway-visa`) rodam no WSL, cujo IP muda a cada reboot do Windows. Descubra o IP atual com:

```powershell
wsl.exe -d Ubuntu hostname -I
```

Atualize `WSL_HOST` e as senhas `TROQUE_AQUI` no arquivo `.env` na raiz do repositório (a partir de `.env.example`).

---

## 2. Como rodar

Na raiz do projeto:

```bash
npm install
npm run dev
```

Isso sobe:
- **API:** `http://127.0.0.1:4000`
- **Web:** `http://localhost:3001`

### Testes e Build

```bash
# Testes unitários (regras de status) e de integração (Testcontainers Postgres + sondas)
npm test

# Build de produção (API + Web)
npm run build
```

---

## 3. O que cada cartão representa de verdade

| Cartão | O que é na prática | Onde roda |
|---|---|---|
| **SoftPOS** | App Android `orionpay-merchant-softpos`. Não há servidor para sondar. | celular/emulador |
| **Merchant Service** | `orionpay-merchant-service` (Java/Spring), API REST do lojista | Windows, `localhost:8085` |
| **Switch Adq (C++)** | `orionpay-switch-adq`, servidor **gRPC** | WSL, `${WSL_HOST}:50051` |
| **SoftHSM** | **Dois processos no mesmo cartão:** (1) `orionpay_softhsm` (C++), daemon de sockets na porta **8000** (sonda apenas abre e fecha TCP sem enviar bytes); (2) `hsm_simulator.py` do switch (tradução de PIN) na porta **15001**. | WSL, `${WSL_HOST}:8000` e `${WSL_HOST}:15001` |
| **Gateway Visa** | **Não é processo próprio:** é o `visanet_client` dentro do switch (ISO 8583 com a VisaNet) | dentro do switch |
| **VisaNet** | Simulador `gateway-visa` (C++), ISO 8583 sobre TCP | WSL, `${WSL_HOST}:8889` |
| **DB & Outbox** | Postgres `orion_payments`, tabela `core.outbox` | `localhost:5432` |
| **Outbox Relay** | `@Scheduled(fixedDelay=500)` **dentro do merchant-service** (não é Debezium). Lê `core.outbox` PENDING e publica no RabbitMQ. | dentro do merchant-service |
| **RabbitMQ** | Broker; exchange fanout `payment.v1.transaction-authorized` → fila `settlement.process-queue` (DLQ `settlement.process-queue.dlq`) | `localhost:5672`, gestão `localhost:15672` |
| **Settlement Listener** | `SettlementService` com `@RabbitListener` na `settlement.process-queue`, **dentro do merchant-service**. Gera a agenda em `ops.settlement_entry`. | dentro do merchant-service |
| **Spring Batch** | `orionpay.merchant.settlement`, job `settlementJob` em `core.batch_job_*` | Windows, porta `8088` |
| **Payout & Ledger** | Projeto `orionpay-merchant-payout`, jobs `payoutOrchestratorJob` e `payoutReprocessingJob` em `core.batch_job_*`. Sem sonda de porta. | Windows |
| **Interchange Visa (TC50)** | `orionpay-interchange-visa` (`orionpay-incoming-visa`), profile `local` na porta **8097**. Saída Base II (`visaOutgoingClearingJob`) e entrada TC50/VSS (`visaSettlementJob`). | Windows, `localhost:8097` |

### Serviços de apoio (rodapé)

- `orionpay-merchant-reconciliation` (`localhost:8086`, fila `liquidation.queue`)
- `orionpay-telemetry-hub` (`localhost:8081`, confirmado via `consumers >= 1` na `telemetry.hub.queue`)
- `orionpay-analytics-batch` (`localhost:8099`)
- `visanet-admin-backend` (`localhost:8883`)
- `Redis` (`PING`, contagem de chaves `idempotency*` via `SCAN`)
- `orionpay-merchant-manager` (HTTP `localhost:3000`)
