/**
 * Finitions du moteur : endroit de la question des matériaux, réponses « local non chauffé » et « chauffage ».
 * Planche SYNTHÉTIQUE A1 (données inventées).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { BBox, Lang, PlanDocument, Project } from '../../src/core/types';
import { applyDoubtAnswer, buildAutoProject, createEmptyProject, deriveSheets, DOOR_ANNEX_ID, doubtDecision, type Doubt } from '../../src/engine';
import { collectDoubts } from '../../src/engine/doubts';
import { documentFromTruth, readPlancheTruth, type Truth } from './auto-planche';
import { plancheA1, type PlancheCase } from './planche-case';
import { readTruth } from './planche-helpers';

let truth: Record<string, unknown>;
let a1: Truth;
const make = (): PlancheCase => plancheA1(truth, {});

beforeAll(async () => {
  truth = await readTruth('planche_A1_archicad');
  a1 = await readPlancheTruth('planche_A1_archicad');
});

const box = (x: number): BBox => ({ minX: x, minY: 100, maxX: x + 50, maxY: 140 });

describe('question des matériaux : endroit', () => {
  it('pointe la première paroi douteuse, pas le premier bloc lu (la toiture), et chaque ligne porte son bloc', () => {
    const c = make();
    const comps = c.reading.compositions;
    const roof = comps.find((x) => x.element === 'roof')!;
    const wall = comps.find((x) => x.element === 'external-wall')!;
    // La toiture vient en premier et n'a aucune couche douteuse ; le mur a un « béton » à préciser.
    roof.occurrences = [{ viewId: null, header: 'Composition toiture', page: 1, box: box(10) }];
    wall.occurrences = [{ viewId: null, header: 'Composition mur', page: 1, box: box(500) }];
    for (const l of roof.layers) l.doubt = null;
    wall.layers = wall.layers.map((l, i) => (i === 0 ? { ...l, material: 'beton', doubt: '« Béton » : blocs de béton ou béton armé coulé ?' } : l));
    c.reading.compositions = [roof, wall, ...comps.filter((x) => x !== roof && x !== wall)];
    const d = collectDoubts(c.reading, c.project, c.sheets, 'fr').find((x) => x.id === 'materials')!;
    expect(d.where?.box).toEqual(box(500));
    expect(d.detailWhere).toBeDefined();
    expect(d.detailWhere).toHaveLength(d.details.length);
    const i = d.details.findIndex((l) => l.includes('Béton'));
    expect(i).toBeGreaterThanOrEqual(0);
    expect(d.detailWhere![i]?.box).toEqual(box(500));
    // Une ligne sans bloc connu (élément sans composition) n'a pas d'endroit inventé.
    for (const [k, line] of d.details.entries()) if (line.includes('aucune composition lue')) expect(d.detailWhere![k]).toBeNull();
  });
});

/** Garage dont le nom est lu, sans le trait d'isolant : la question « local non chauffé » est posée. */
function garageCase(lang: Lang = 'fr'): { doc: PlanDocument; project: Project; doubt: Doubt } {
  const doc = documentFromTruth(a1, {});
  for (const s of doc.sheets) for (const e of s.detected.heatedEdges ?? []) if (e.boundary === 'unheated') e.sources = ['room-name'];
  const project = buildAutoProject(doc, createEmptyProject(lang), lang).project;
  const doubt = collectDoubts(doc.reading, project, doc.sheets, lang).find((d) => d.id === 'unheated-zone');
  if (!doubt) throw new Error('question unheated-zone absente');
  return { doc, project, doubt };
}

describe('réponse « local non chauffé »', () => {
  it('« non chauffé » : la décision est celle de l’utilisateur', () => {
    const c = garageCase();
    expect(doubtDecision(c.project, 'unheated-zone')).toBeNull();
    expect(doubtDecision(applyDoubtAnswer(c.project, c.doubt, 'unheated', 'fr'), 'unheated-zone')).toBe('user');
    expect(doubtDecision(applyDoubtAnswer(c.project, c.doubt, 'unknown', 'fr'), 'unheated-zone')).toBe('unknown');
  });

  it('« chauffé » : la porte du garage remise dans l’enveloppe n’est pas la « porte d’entrée »', () => {
    for (const lang of ['fr', 'de'] as const) {
      const c = garageCase(lang);
      const next = applyDoubtAnswer(c.project, c.doubt, 'heated', lang);
      const doors = deriveSheets(next, lang).envelope.filter((r) => r.kind === 'door');
      const garage = doors.find((r) => r.length === 2.4);
      expect(garage).toBeDefined();
      expect(garage!.constructionId).toBe(DOOR_ANNEX_ID);
      expect(garage!.elementName).not.toMatch(/entrée|Eingang/);
      expect(garage!.label).not.toMatch(/entrée|Eingang/);
      expect(garage!.elementName).toMatch(lang === 'fr' ? /^Porte extérieure/ : /^Außentür/);
      // La porte d'entrée, elle, garde son nom.
      expect(doors.some((r) => r.constructionId !== DOOR_ANNEX_ID && /entrée|Eingang/.test(r.elementName))).toBe(true);
      // Sa valeur U reste une hypothèse étiquetée (aucune valeur inventée présentée comme lue).
      expect(next.model.constructions.find((x) => x.id === DOOR_ANNEX_ID)?.u?.from).toBe('default');
    }
  });
});
