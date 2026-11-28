import { describe, expect, it } from 'vitest';
import { VENTILATION_UNITS, flowRangeOf, pickVentilationUnit } from '../../src/engine';

describe('plage de débit certifiée d’un appareil de ventilation', () => {
  const q350 = VENTILATION_UNITS[0]!;

  it('situe un débit sous, dans ou au-dessus de la plage', () => {
    expect(flowRangeOf(q350, q350.minFlow - 1)).toBe('below');
    expect(flowRangeOf(q350, q350.minFlow)).toBe('within');
    expect(flowRangeOf(q350, q350.maxFlow)).toBe('within');
    expect(flowRangeOf(q350, q350.maxFlow + 1)).toBe('above');
  });

  it('ne dit rien d’un débit inconnu', () => {
    for (const flow of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, null, undefined]) expect(flowRangeOf(q350, flow)).toBeNull();
  });

  it('le plus petit appareil est proposé même sous sa plage : la proposition doit alors être signalée', () => {
    const small = pickVentilationUnit(q350.minFlow - 15);
    expect(small?.id).toBe(q350.id);
    expect(flowRangeOf(small!, q350.minFlow - 15)).toBe('below');
  });
});
