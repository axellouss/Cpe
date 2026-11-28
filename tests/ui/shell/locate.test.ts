// @vitest-environment jsdom
/**
 * « Voir sur la planche » : la baie d'un type de fenêtre retrouvée sur sa façade malgré une convention de hauteur
 * différente du plan ; sinon la façade allumée comme vue seulement, en second ; et l'endroit allumé amené à l'écran
 * SOUS la barre collante du haut. Données inventées.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SheetReading } from '../../../src/core/reading';
import type { PlanSheet, Project } from '../../../src/core/types';
import { windowAnchor } from '../../../src/ui/shell/auto';
import { bringThumb } from '../../../src/ui/shell/components/OverviewScreen';

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY });

/** Maison de 10 × 8 m dessinée en centimètres, une fenêtre de 1,00 × 1,20 m au nord, sa façade nord dessinée. */
function fixture(bays: { widthM: number; heightM: number; kind?: 'window' | 'door' }[]) {
  const id = 'window-N-100-120';
  const project = {
    model: {
      facadeViews: [{ orientation: 'N', viewId: 'v-el' }],
      windowTypes: [{ id, geometry: { width: 1, height: 1.2 } }],
      storeys: [
        {
          sheetId: 's1',
          outline: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 800 }, { x: 0, y: 800 }],
          metresPerUnit: { value: 0.01, from: 'plan' },
          openings: [{ id: 'o1', kind: 'window', windowTypeId: id, edgeIndex: 0, position: 0.5, width: 1, height: 1.2, count: 1, from: 'plan' }],
        },
      ],
    },
  } as unknown as Project;
  const sheets = [{ id: 's1', name: 'Rez', page: 1, bbox: box(0, 0, 1000, 800), detected: { rooms: [], openings: [], notes: [] } }] as unknown as PlanSheet[];
  const reading = {
    views: [
      { id: 'v-plan', page: 1, kind: 'floor-plan', sheetId: 's1', box: box(-10, -10, 1010, 810), buildingBox: null },
      { id: 'v-el', page: 1, kind: 'elevation', sheetId: null, box: box(1200, 0, 2300, 700), buildingBox: box(1250, 50, 2250, 650) },
    ],
    elevations: [{ viewId: 'v-el', bays: bays.map((b, i) => ({ box: box(1300 + i * 200, 200, 1400 + i * 200, 320), widthM: b.widthM, heightM: b.heightM, kind: b.kind ?? 'window', parts: 1 })) }],
  } as unknown as SheetReading;
  return { project, sheets, reading, id };
}

describe('endroit d’un type de fenêtre', () => {
  it('retrouve la baie sur la façade même si la hauteur vue en façade diffère de la cote du plan', () => {
    const f = fixture([{ widthM: 2.2, heightM: 1.2 }, { widthM: 1.01, heightM: 1.35 }]);
    const a = windowAnchor(f.project, f.id, f.reading, f.sheets)!;
    expect(a.viewId).toBe('v-plan');
    expect(a.also).toHaveLength(1);
    expect(a.also![0]!.viewId).toBe('v-el');
    expect(a.also![0]!.box.minX).toBe(1500);
    expect(a.also![0]!.viewOnly).toBeUndefined();
  });

  it('baie non retrouvée : la baie sur le plan d’abord, la façade allumée comme vue seulement', () => {
    const f = fixture([{ widthM: 2.2, heightM: 1.2 }, { widthM: 1, heightM: 2.1, kind: 'door' }]);
    const a = windowAnchor(f.project, f.id, f.reading, f.sheets)!;
    expect(a.viewId).toBe('v-plan');
    expect(a.viewOnly).toBeUndefined();
    expect(a.also![0]!.viewOnly).toBe(true);
  });
});

describe('endroit amené à l’écran', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    document.documentElement.style.removeProperty('--topbar-h');
    vi.restoreAllMocks();
  });

  function spotAt(top: number, height: number): void {
    document.body.innerHTML = '<figure data-testid="sheet-thumb"><svg><rect data-testid="thumb-spot"></rect></svg></figure>';
    const spot = document.querySelector('[data-testid="thumb-spot"]')!;
    spot.getBoundingClientRect = () => ({ top, bottom: top + height, height, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
  }

  it('l’endroit caché sous la barre collante descend juste sous elle', () => {
    document.documentElement.style.setProperty('--topbar-h', '97px');
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true });
    spotAt(47, 60);
    const scroll = vi.fn();
    window.scrollBy = scroll as unknown as typeof window.scrollBy;
    bringThumb();
    expect(scroll).toHaveBeenCalledTimes(1);
    const delta = (scroll.mock.calls[0]![0] as ScrollToOptions).top!;
    // Après défilement, le haut de l'endroit est sous la barre (97 px) et son bas dans la fenêtre.
    expect(47 - delta).toBeGreaterThanOrEqual(97);
    expect(47 - delta + 60).toBeLessThanOrEqual(844);
  });

  it('l’endroit déjà visible sous la barre ne fait pas défiler', () => {
    document.documentElement.style.setProperty('--topbar-h', '97px');
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true });
    spotAt(300, 60);
    const scroll = vi.fn();
    window.scrollBy = scroll as unknown as typeof window.scrollBy;
    bringThumb();
    expect(scroll).not.toHaveBeenCalled();
  });
});
