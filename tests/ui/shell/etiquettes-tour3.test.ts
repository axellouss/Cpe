/**
 * Étiquettes après le second contrôle indépendant : une valeur lue est « lu » dans le guide aussi ; Vn suit An quand
 * une surface est comptée par l'utilisateur ; la ligne Ventilation dit toutes ses bases même question ouverte ; le
 * texte « Questions tranchées » compte une valeur vidée et une porte saisie. Planches synthétiques, données inventées.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Lang, PlanDocument, Project } from '../../../src/core/types';
import { applyDoubtAnswer, buildAutoProject, collectAssumptionCards, collectDoubts, createEmptyProject, deriveSheets } from '../../../src/engine';
import { newBuildReview, newBuildReviewText } from '../../../src/engine/newbuild';
import { buildGuide } from '../../../src/export';
import { anProvenance, vnProvenance } from '../../../src/export/summary';
import { overviewFields } from '../../../src/ui/shell/auto';
import '../../../src/ui/shell/messages';
import { documentFromTruth, readPlancheTruth, writeTextsOnPlan, type PlancheName, type Truth } from '../../engine/auto-planche';

const A1: PlancheName = 'planche_A1_archicad';
const A2: PlancheName = 'planche_A2_de_titres_dessus';
const truths = new Map<PlancheName, Truth>();
beforeAll(async () => {
  for (const n of [A1, A2]) truths.set(n, await readPlancheTruth(n));
});

function make(name: PlancheName, texts: string[], lang: Lang): { doc: PlanDocument; p: Project } {
  const doc = writeTextsOnPlan(documentFromTruth(structuredClone(truths.get(name)!)), texts.map((text) => ({ text })), lang);
  return { doc, p: buildAutoProject(doc, createEmptyProject(lang), lang).project };
}

describe('guide : une valeur écrite sur la planche est « lu », jamais « hypothèse · construction neuve »', () => {
  it.each([
    [A1, 'fr', ['Triple vitrage', 'VMC double flux', 'Plancher chauffant']],
    [A2, 'de', ['Dreifachverglasung', 'KWL mit WRG', 'Fußbodenheizung']],
  ] as const)('%s %s', (name, lang, texts) => {
    const { p } = make(name, [...texts], lang);
    const items = buildGuide(deriveSheets(p, lang), p, lang).flatMap((s) => s.items);
    for (const key of ['windows.generation', 'remaining.ventilation', 'remaining.emission']) {
      const it = items.find((i) => i.key === key);
      expect(it, key).toBeDefined();
      expect(it!.from, key).toBe('plan');
      expect(it!.assumption, key).toBeUndefined();
    }
    // Le générateur, lui, n'est pas écrit : il reste une hypothèse de construction neuve.
    expect(items.find((i) => i.key === 'remaining.heating')!.assumption).toBe('new-build');
  });
});

describe('Vn suit An', () => {
  it('une surface comptée par vous (escalier) : An et Vn sont « vous »', () => {
    const { doc, p } = make(A1, [], 'fr');
    const before = deriveSheets(p, 'fr');
    expect(vnProvenance(before, p)).toBe(anProvenance(before, p));
    expect(vnProvenance(before, p)).not.toBe('user');
    const q = collectDoubts(doc.reading, p, doc.sheets, 'fr').find((d) => d.id === 'an-unlabelled')!;
    const next = applyDoubtAnswer(p, q, 'include', 'fr');
    const sheets = deriveSheets(next, 'fr');
    expect(anProvenance(sheets, next)).toBe('user');
    expect(vnProvenance(sheets, next)).toBe('user');
    const check = buildGuide(sheets, next, 'fr').find((s) => s.key === 'check')!;
    expect(check.items.find((i) => i.key === 'check.vn')!.from).toBe('user');
  });
});

describe('ligne Ventilation : toutes ses bases, question ouverte comprise', () => {
  it('« VMC double flux 300 m³/h » : le système et le débit sont lus, l’appareil supposé → « lu + hypothèse »', () => {
    const { doc, p } = make(A1, ['VMC double flux 300 m³/h'], 'fr');
    const open = collectDoubts(doc.reading, p, doc.sheets, 'fr');
    expect(open.some((d) => d.id === 'ventilation')).toBe(true);
    const row = overviewFields({ project: p, derived: deriveSheets(p, 'fr'), reading: doc.reading, sheets: doc.sheets, open, lang: 'fr' }).find((f) => f.id === 'ventilation')!;
    expect(['read', 'crossChecked']).toContain(row.trust);
    expect(row.also ?? []).toContain('assumption');
  });

  it('rien d’écrit : la ligne reste une hypothèse seule', () => {
    const { doc, p } = make(A1, [], 'fr');
    const cards = collectAssumptionCards(doc.reading, p, doc.sheets, 'fr');
    const row = overviewFields({ project: p, derived: deriveSheets(p, 'fr'), reading: doc.reading, sheets: doc.sheets, open: [], lang: 'fr', assumed: cards }).find((f) => f.id === 'ventilation')!;
    expect(row.trust).toBe('assumption');
    expect(row.also ?? []).not.toContain('read');
  });
});

describe('« Questions tranchées » : ce que l’utilisateur a fait des menuiseries', () => {
  const windowsCard = (doc: PlanDocument, p: Project, lang: Lang) => collectAssumptionCards(doc.reading, p, doc.sheets, lang, { confirmed: true }).find((c) => c.id === 'windows')!;

  it('rien de saisi : « hypothèses gardées telles quelles »', () => {
    const { doc, p } = make(A1, [], 'fr');
    const next = applyDoubtAnswer(p, windowsCard(doc, p, 'fr'), 'triple-new', 'fr', { reading: doc.reading, sheets: doc.sheets, windows: {} });
    const review = newBuildReview(next, 'windows');
    expect(review.entered).toBe(0);
    expect(newBuildReviewText(review, 'fr')).toMatch(/gardées telles quelles/i);
  });

  it('Uf vidé seul : c’est une décision de l’utilisateur, plus « gardées telles quelles »', () => {
    const { doc, p } = make(A1, [], 'fr');
    const next = applyDoubtAnswer(p, windowsCard(doc, p, 'fr'), 'triple-new', 'fr', { reading: doc.reading, sheets: doc.sheets, windows: { uf: null } });
    const review = newBuildReview(next, 'windows');
    expect(review.entered).toBe(1);
    expect(review.assumed).toBeGreaterThan(0);
    expect(newBuildReviewText(review, 'fr')).not.toMatch(/gardées telles quelles/i);
  });

  it('le U d’une porte saisi seul compte « vous »', () => {
    const { doc, p } = make(A1, [], 'fr');
    const door = p.model.constructions.find((c) => c.category === 'door' && c.u);
    expect(door).toBeDefined();
    const next = applyDoubtAnswer(p, windowsCard(doc, p, 'fr'), 'triple-new', 'fr', { reading: doc.reading, sheets: doc.sheets, windows: { doors: { [door!.id]: 1.1 } } });
    expect(next.model.constructions.find((c) => c.id === door!.id)!.u).toMatchObject({ value: 1.1, from: 'user' });
    const review = newBuildReview(next, 'windows');
    expect(review.entered).toBe(1);
    expect(newBuildReviewText(review, 'fr')).not.toMatch(/gardées telles quelles/i);
  });
});
