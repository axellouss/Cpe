/**
 * Le navigateur donne les MÊMES valeurs que la chaîne testée : sur les quatre planches synthétiques lues par le vrai
 * lecteur PDF, le projet obtenu par l'interface (dépôt → espace de noms des feuilles → moteur) et celui de la chaîne
 * directe (lecteur → moteur) donnent le même relevé. Avant correction, l'espace de noms renommait les feuilles sans
 * renommer les planchers au-dessus d'un local non chauffé lus par le lecteur : la mesure était perdue.
 * Données inventées (tests/fixtures/pdf/planche).
 */
import { describe, expect, it, vi } from 'vitest';
import type { SheetReading } from '../../../src/core/reading';
import type { LuxeebSheets, PlanDocument, Project } from '../../../src/core/types';
import { buildAutoProject, createEmptyProject, deriveSheets } from '../../../src/engine';
import { namespaceDocument, renameSheetRefs, sheetKey } from '../../../src/ui/shell/documents';
import { selectProject, selectReading } from '../../../src/ui/shell/store';
import { readFixture } from '../../readers/pdf/helpers';
import { testStore } from './helpers';

const readers = vi.hoisted(() => ({ documents: new Map<string, unknown>() }));

vi.mock('../../../src/readers', () => ({
  UnsupportedFormatError: class extends Error {},
  readPlanFile: async (f: { name: string }) => {
    const found = readers.documents.get(f.name);
    if (!found) throw new Error('lecture impossible');
    return structuredClone(found);
  },
}));

const PLANCHES = ['planche_A1_archicad', 'planche_A2_de_titres_dessus', 'planche_2pages', 'planche_sans_titres'] as const;

/** Ce qui se saisit dans LuxEeB-Tool, sans les identifiants de feuille (qui diffèrent par construction). */
function surveyed(s: LuxeebSheets) {
  const r2 = (v: number): number => Math.round(v * 100) / 100;
  return {
    totals: { an: r2(s.totals.an), ve: r2(s.totals.ve), envelope: r2(s.totals.envelopeArea), windows: r2(s.totals.windowArea) },
    envelope: s.envelope.map((e) => ({ label: e.label, kind: e.kind, boundary: e.boundary, orientation: e.orientation, count: e.count, length: r2(e.length), width: r2(e.width), gross: r2(e.grossArea), net: r2(e.netArea), deduct: e.deduct, from: e.from })),
    zones: s.zones.map((z) => ({ label: z.label, area: r2(z.area), height: r2(z.clearHeight), from: z.from })),
  };
}

async function viaInterface(doc: PlanDocument): Promise<{ project: Project; reading: SheetReading | undefined }> {
  readers.documents.set(doc.fileName, doc);
  const t = testStore();
  await t.store.getState().ingestFiles([{ name: doc.fileName, arrayBuffer: async () => new ArrayBuffer(4) }]);
  const out = { project: selectProject(t.store.getState()), reading: selectReading(t.store.getState()).reading };
  t.store.getState().dispose();
  return out;
}

describe('espace de noms des feuilles', () => {
  it('renomme TOUS les renvois à une feuille de la lecture, à toute profondeur, et rien d’autre', () => {
    const reading = {
      views: [{ id: 'v1', sheetId: 'p1-a' }, { id: 'v2', sheetId: null }],
      floorOverUnheated: [{ sheetId: 'p1-b', belowSheetId: 'p1-a', areaM2: 18 }],
      floorOverOutside: [{ sheetId: 'p1-b', belowSheetId: null, areaM2: 1 }],
      demain: { sheetIds: ['p1-a', 'p1-b'], nom: 'p1-a' },
      log: ['p1-a'],
    };
    const out = renameSheetRefs(reading, (id) => `f.pdf#${id}`);
    expect(out.views[0]!.sheetId).toBe('f.pdf#p1-a');
    expect(out.views[1]!.sheetId).toBeNull();
    expect(out.floorOverUnheated[0]).toMatchObject({ sheetId: 'f.pdf#p1-b', belowSheetId: 'f.pdf#p1-a', areaM2: 18 });
    expect(out.floorOverOutside[0]!.belowSheetId).toBeNull();
    expect(out.demain.sheetIds).toEqual(['f.pdf#p1-a', 'f.pdf#p1-b']);
    // Ce qui n'est pas un renvoi de feuille reste tel quel.
    expect(out.demain.nom).toBe('p1-a');
    expect(out.log).toEqual(['p1-a']);
    expect(reading.views[0]!.sheetId).toBe('p1-a');
  });

  it.each(PLANCHES)('%s : chaque renvoi de la lecture désigne une feuille du document renommé', async (name) => {
    const { doc } = await readFixture(`planche/${name}.pdf`);
    const spaced = namespaceDocument(doc);
    const ids = new Set(spaced.sheets.map((s) => s.id));
    const refs: string[] = [];
    renameSheetRefs(spaced.reading, (id) => {
      refs.push(id);
      return id;
    });
    for (const id of refs) expect(ids.has(id), id).toBe(true);
    // Idempotent : un document déjà renommé ne change plus.
    expect(namespaceDocument(spaced)).toEqual(spaced);
    for (const f of spaced.reading?.floorOverUnheated ?? []) expect(f.sheetId.startsWith(sheetKey(doc.fileName, ''))).toBe(true);
  });

  it.each(PLANCHES)('%s : le projet de l’interface donne le même relevé que la chaîne directe', async (name) => {
    const { doc } = await readFixture(`planche/${name}.pdf`);
    const direct = buildAutoProject(structuredClone(doc), createEmptyProject('fr'), 'fr');
    const ui = await viaInterface(doc);
    if (!direct.sufficient) {
      // Planche insuffisante : l'interface bascule vers le parcours guidé, sans projet automatique.
      expect(ui.project.model.storeys).toHaveLength(0);
      return;
    }
    const a = surveyed(deriveSheets(direct.project, 'fr'));
    const b = surveyed(deriveSheets(ui.project, 'fr'));
    expect(b).toEqual(a);
    // Les planchers au-dessus d'un local non chauffé lus par le lecteur restent rattachés à leur étage.
    const over = ui.reading?.floorOverUnheated ?? [];
    for (const f of over) expect(ui.project.model.storeys.some((s) => s.sheetId === f.sheetId), f.sheetId).toBe(true);
  });
});
