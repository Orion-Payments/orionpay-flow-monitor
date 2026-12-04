import type { Snapshot } from './types.js';

/** Coletas seguidas com falha necessárias para mostrar DOWN. */
export const DOWN_CONFIRMATION_CYCLES = 2;

/**
 * Um nó só aparece DOWN depois de DOWN_CONFIRMATION_CYCLES coletas seguidas com falha.
 * Antes disso aparece UNKNOWN ("confirmando"), e as setas que chegam nele não ficam vermelhas.
 *
 * Por quê: ao reiniciar a API, a 1ª coleta sai antes das conexões ficarem prontas e pintava o
 * diagrama inteiro de vermelho; um timeout isolado tinha o mesmo efeito.
 *
 * streaks: falhas seguidas por id de nó, vindas da coleta anterior (Map vazio na primeira).
 */
export function confirmDown(
  snapshot: Snapshot,
  streaks: ReadonlyMap<string, number>
): { snapshot: Snapshot; streaks: Map<string, number> } {
  const next = new Map<string, number>();

  const settle = <T extends { id: string; status: string; detail?: string }>(node: T): T => {
    if (node.status !== 'DOWN') {
      next.set(node.id, 0);
      return node;
    }
    const streak = (streaks.get(node.id) ?? 0) + 1;
    next.set(node.id, streak);
    if (streak >= DOWN_CONFIRMATION_CYCLES) return node;
    return {
      ...node,
      status: 'UNKNOWN',
      detail: `Falha em 1 coleta, confirmando${node.detail ? `: ${node.detail}` : ''}`,
    };
  };

  const nodes = snapshot.nodes.map(settle);
  const supportNodes = snapshot.supportNodes.map(settle);
  const statusById = new Map(nodes.map((n) => [n.id, n.status]));
  const edges = snapshot.edges.map((e) => ({ ...e, isDown: statusById.get(e.target) === 'DOWN' }));

  return { snapshot: { ...snapshot, nodes, supportNodes, edges }, streaks: next };
}
