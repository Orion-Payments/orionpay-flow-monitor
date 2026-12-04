import { describe, expect, it } from 'vitest';
import { confirmDown } from '../src/downConfirmation.js';
import type { Snapshot } from '../src/types.js';

// Ao reiniciar a API (04/12, 14:16), a 1ª coleta saiu antes das conexões ficarem prontas e pintou tudo de vermelho.
// Regra: só é DOWN depois de 2 coletas seguidas com falha; na 1ª, UNKNOWN ("confirmando").
function snap(statuses: Record<string, 'UP' | 'DOWN'>): Snapshot {
  const nodes = Object.entries(statuses).map(([id, status]) => ({
    id, label: id, subtitle: '', phase: 1 as const, status, detail: status === 'DOWN' ? 'TCP timeout' : undefined,
    metrics: [], checkedAt: '2026-12-04T17:00:00Z',
  }));
  return {
    nodes,
    edges: [{ id: 'e-a-b', source: 'a', target: 'b', animated: false, isDown: statuses.b === 'DOWN' }],
    supportNodes: [{ id: 'redis', label: 'Redis', subtitle: '', status: statuses.redis ?? 'UP', checkedAt: '' }],
    collectedAt: '2026-12-04T17:00:00Z',
  } as unknown as Snapshot;
}

describe('confirmDown', () => {
  it('1ª falha vira UNKNOWN (confirmando) e a seta não fica vermelha', () => {
    const { snapshot } = confirmDown(snap({ a: 'UP', b: 'DOWN', redis: 'DOWN' }), new Map());
    const b = snapshot.nodes.find((n) => n.id === 'b')!;
    expect(b.status).toBe('UNKNOWN');
    expect(b.detail).toContain('confirmando');
    expect(b.detail).toContain('TCP timeout');
    expect(snapshot.edges[0].isDown).toBe(false);
    expect(snapshot.supportNodes.find((n) => n.id === 'redis')!.status).toBe('UNKNOWN');
  });

  it('2ª falha seguida confirma DOWN e a seta fica vermelha', () => {
    const first = confirmDown(snap({ a: 'UP', b: 'DOWN' }), new Map());
    const second = confirmDown(snap({ a: 'UP', b: 'DOWN' }), first.streaks);
    expect(second.snapshot.nodes.find((n) => n.id === 'b')!.status).toBe('DOWN');
    expect(second.snapshot.edges[0].isDown).toBe(true);
  });

  it('voltar a UP zera a contagem', () => {
    const first = confirmDown(snap({ a: 'UP', b: 'DOWN' }), new Map());
    const up = confirmDown(snap({ a: 'UP', b: 'UP' }), first.streaks);
    const again = confirmDown(snap({ a: 'UP', b: 'DOWN' }), up.streaks);
    expect(again.snapshot.nodes.find((n) => n.id === 'b')!.status).toBe('UNKNOWN');
  });
});
