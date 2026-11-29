/**
 * Lignes de l'écran « lu » et phrases des cartes : la phrase d'une contradiction ne nie que ce que la planche
 * contredit ; la ligne « Vitrage et cadre » dit « vous » après un cadre saisi ou un Uf vidé (règle unique des bases) ;
 * une absence supposée (photovoltaïque) n'a pas de lien vers la planche. Planches synthétiques, données inventées.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Lang, PlanDocument, Project } from '../../../src/core/types';
import { applyDoubtAnswer, buildAutoProject, collectAssumptionCards, collectDoubts, createEmptyProject, deriveSheets } from '../../../src/engine';
import { contradictionText, overviewFields } from '../../../src/ui/shell/auto';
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
const heating = (doc: PlanDocument, p: Project, lang: Lang) => collectDoubts(doc.reading, p, doc.sheets, lang).find((d) => d.id === 'heating')!;

describe('phrase de contradiction du chauffage', () => {
  it.each([
    [A1, 'fr', 'Ballon ECS électrique 200 L', 'Je ne suppose donc pas l’eau chaude par la pompe à chaleur.', /pompe à chaleur air\/eau avec ballon/],
    [A2, 'de', 'Elektro-Boiler', 'Deshalb gehe ich nicht von Warmwasser über die Wärmepumpe aus.', /Luft\/Wasser-Wärmepumpe mit Speicher/],
    [A1, 'fr', 'Radiateurs', 'Je ne suppose donc pas un plancher chauffant 35/28.', /pompe à chaleur air\/eau avec ballon/],
    [A2, 'de', 'Heizkörper', 'Deshalb gehe ich nicht von einer Fußbodenheizung 35/28 aus.', /Luft\/Wasser-Wärmepumpe mit Speicher/],
  ] as const)('%s %s « %s » : seule la partie contredite est niée', (name, lang, text, end, never) => {
    const { doc, p } = make(name, [text], lang);
    const sentence = contradictionText(heating(doc, p, lang), lang);
    expect(sentence.endsWith(end)).toBe(true);
    expect(sentence).not.toMatch(never);
  });

  it.each([
    [A2, 'fr', 'Gasheizung', 'Je ne suppose donc pas une pompe à chaleur air/eau.', /ballon dans le volume chauffé/],
    [A2, 'de', 'Gasheizung', 'Deshalb gehe ich nicht von einer Luft/Wasser-Wärmepumpe aus.', /Speicher im beheizten Volumen/],
  ] as const)('%s %s « %s » : un autre générateur nie le générateur supposé, pas le ballon que l’outil peut encore proposer', (name, lang, text, end, never) => {
    const { doc, p } = make(name, [text], lang);
    const sentence = contradictionText(heating(doc, p, lang), lang);
    expect(sentence.endsWith(end)).toBe(true);
    expect(sentence).not.toMatch(never);
  });
});

describe('ligne « Vitrage et cadre » : la règle unique des bases', () => {
  const glazingRow = (doc: PlanDocument, p: Project, lang: Lang) => {
    const cards = collectAssumptionCards(doc.reading, p, doc.sheets, lang, { confirmed: true });
    return overviewFields({ project: p, derived: deriveSheets(p, lang), reading: doc.reading, sheets: doc.sheets, open: [], lang, assumed: cards }).find((f) => f.id === 'glazing')!;
  };
  const answer = (doc: PlanDocument, p: Project, lang: Lang, windows: object) =>
    applyDoubtAnswer(p, collectAssumptionCards(doc.reading, p, doc.sheets, lang, { confirmed: true }).find((c) => c.id === 'windows')!, 'triple-new', lang, { reading: doc.reading, sheets: doc.sheets, windows });

  it.each([
    ['cadre seul', { frame: 0.09 }],
    ['Uf vidé seul', { uf: null }],
    ['g seul', { g: 0.45 }],
  ] as const)('%s : « vous » à côté des hypothèses', (_label, windows) => {
    const { doc, p } = make(A1, [], 'fr');
    const before = glazingRow(doc, p, 'fr');
    expect([before.trust, ...(before.also ?? [])]).not.toContain('user');
    const row = glazingRow(doc, answer(doc, p, 'fr', windows), 'fr');
    expect([row.trust, ...(row.also ?? [])]).toContain('user');
    expect([row.trust, ...(row.also ?? [])]).toContain('assumption');
  });
});

describe('absence supposée : pas de lien vers la planche', () => {
  it('photovoltaïque supposé absent faute d’en voir : la ligne n’a pas d’ancre', () => {
    const { doc, p } = make(A1, [], 'fr');
    expect(p.answers.photovoltaic).toBe(false);
    const row = overviewFields({ project: p, derived: deriveSheets(p, 'fr'), reading: doc.reading, sheets: doc.sheets, open: [], lang: 'fr' }).find((f) => f.id === 'renewables');
    expect(row).toBeDefined();
    expect(row!.anchor).toBeNull();
  });
});
