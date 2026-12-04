/**
 * Opções de sessão para todo Pool do Postgres.
 *
 * core.*, visa.* e os batch_* guardam horário de São Paulo em colunas SEM fuso (LocalDateTime do Java).
 * As consultas comparam essas colunas com now(), o que só dá certo se a sessão estiver em São Paulo.
 * Fixar aqui evita depender do fuso padrão do servidor (em UTC, toda janela "últimos 15 min" ficaria vazia).
 */
export const PG_SESSION_OPTIONS = '-c TimeZone=America/Sao_Paulo';
