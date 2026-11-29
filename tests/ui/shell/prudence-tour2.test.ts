/**
 * Règle de prudence, précisions du tour 2 (P4 bis, P6 bis, P10) vues de la carte et des sources : une phrase ne nie
 * que ce que la planche contredit réellement, et un texte de source ne dit jamais plus que la planche. Lignes
 * inventées, posées sur les planches synthétiques.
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

const ventilation = (doc: PlanDocument, p: Project, lang: Lang) => collectDoubts(doc.reading, p, doc.sheets, lang).find((d) => d.id === 'ventilation')!;

describe('carte de ventilation contredite : seule la partie contredite est niée', () => {
  it.each([
    [A1, 'fr', 'VMC double flux 300 m³/h', 'Je ne suppose donc pas le débit du dimensionnement.'],
    [A1, 'fr', 'VMC double flux 1 200 m³/h', 'Je ne suppose donc pas le débit du dimensionnement.'],
    [A1, 'de', 'VMC double flux 300 m³/h', 'Deshalb gehe ich nicht von dem Volumenstrom der Auslegung aus.'],
    [A2, 'de', 'KWL mit WRG 300 m³/h', 'Deshalb gehe ich nicht von dem Volumenstrom der Auslegung aus.'],
  ] as const)('%s %s « %s » : le débit seul, la double flux lue n’est pas niée', (name, lang, text, end) => {
    const { doc, p } = make(name, [text], lang);
    const sentence = contradictionText(ventilation(doc, p, lang), lang);
    expect(sentence.endsWith(end)).toBe(true);
    expect(sentence).not.toMatch(/ventilation double flux\.|Lüftung mit Wärmerückgewinnung aus/);
    // La double flux est écrite : lue.
    expect(p.answers.ventilation).toBe('balanced-hr');
    expect(p.answers.proposed?.['ventilation']?.read).toBe(true);
  });

  it.each([
    [A1, 'fr', 'VMC simple flux', 'Je ne suppose donc pas une ventilation double flux.'],
    [A2, 'de', 'Abluftanlage', 'Deshalb gehe ich nicht von einer Lüftung mit Wärmerückgewinnung aus.'],
  ] as const)('%s %s « %s » : la simple flux nie la double flux', (name, lang, text, end) => {
    const { doc, p } = make(name, [text], lang);
    expect(contradictionText(ventilation(doc, p, lang), lang).endsWith(end)).toBe(true);
  });

  it('« VMC simple flux 120 m³/h » : la question est posée pour le système, le débit écrit est lu', () => {
    const { doc, p } = make(A1, ['VMC simple flux 120 m³/h'], 'fr');
    expect(ventilation(doc, p, 'fr')).toBeDefined();
    expect(p.answers.ventilation).toBe('exhaust');
    expect(p.answers.ventilationFlow).toBe(120);
    expect(p.answers.proposed?.['ventilationFlow']?.source).toMatch(/« VMC simple flux 120 m³\/h »/);
  });
});

describe('écran « lu », ligne Chauffage : l’émission saisie ou écrite y est dite', () => {
  const heatingRow = (doc: PlanDocument, p: Project, lang: Lang) => {
    const cards = collectAssumptionCards(doc.reading, p, doc.sheets, lang, { confirmed: true });
    return overviewFields({ project: p, derived: deriveSheets(p, lang), reading: doc.reading, sheets: doc.sheets, open: [], lang, assumed: cards }).find((f) => f.id === 'heating')!;
  };

  it.each([
    ['fr', 'Radiateurs'],
    ['de', 'Heizkörper'],
  ] as const)('%s : émission seule saisie (radiateurs) → montrée, « vous » à côté de l’hypothèse', (lang, label) => {
    const { doc, p } = make(A1, [], lang);
    const card = collectAssumptionCards(doc.reading, p, doc.sheets, lang, { confirmed: true }).find((c) => c.id === 'heating')!;
    const h = applyDoubtAnswer(p, card, 'heat-pump-air', lang, { reading: doc.reading, sheets: doc.sheets, heating: { heatEmission: 'radiators' } });
    const row = heatingRow(doc, h, lang);
    expect(row.value).toContain(label);
    expect([row.trust, ...(row.also ?? [])]).toContain('user');
    expect([row.trust, ...(row.also ?? [])]).toContain('assumption');
  });

  it('« Plancher chauffant » écrit : l’émission est lue (pas une hypothèse), le régime 35/28 reste supposé', () => {
    const { doc, p } = make(A1, ['Plancher chauffant'], 'fr');
    expect(p.answers.heatEmission).toBe('floor-heating');
    expect(p.answers.proposed?.['heatEmission']?.read).toBe(true);
    expect(p.answers.proposed?.['heatEmission']?.source).toMatch(/^Lu sur la planche : « Plancher chauffant »/);
    expect(p.answers.proposed?.['emissionTemps']?.read).toBeUndefined();
    const row = heatingRow(doc, p, 'fr');
    expect(row.value).toContain('Chauffage au sol');
    expect([row.trust, ...(row.also ?? [])]).toContain('read');
  });

  it('rien d’écrit sur l’émission : la ligne ne montre que le générateur, en hypothèse', () => {
    const { doc, p } = make(A1, [], 'fr');
    const row = heatingRow(doc, p, 'fr');
    expect(row.value).not.toMatch(/Chauffage au sol|Radiateurs/);
    expect(row.trust).toBe('assumption');
  });
});

describe('source d’une hypothèse confirmée en partie (P10) : jamais plus que la planche', () => {
  it.each([
    ['fr', 'VMC', /^Hypothèse de construction neuve : la planche écrit « VMC ».*, sans dire le système de ventilation$/],
    ['de', 'VMC', /^Annahme für einen Neubau: Der Plan nennt „VMC“.*, ohne das Lüftungssystem anzugeben$/],
  ] as const)('%s « %s » seul : le système reste supposé, et la source le dit', (lang, text, source) => {
    const { doc, p } = make(A1, [text], lang);
    const proposed = p.answers.proposed!['ventilation']!;
    expect(proposed.source).toMatch(source);
    expect(proposed.read).toBeUndefined();
    expect(proposed.source).not.toMatch(/confirmée|bestätigt/);
    // La carte dit la même chose.
    const card = collectAssumptionCards(doc.reading, p, doc.sheets, lang).find((c) => c.id === 'ventilation')!;
    expect(card.details.join(' ')).not.toMatch(/Confirmé par la planche|Vom Plan bestätigt/);
    expect(card.details.join(' ')).toMatch(lang === 'fr' ? /sans dire le système de ventilation/ : /ohne das Lüftungssystem anzugeben/);
  });

  it('« PAC » seule (A1) : la source dit que le type n’est pas écrit', () => {
    const { p } = make(A1, [], 'de');
    expect(p.answers.proposed!['heatGenerator']!.source).toMatch(/Der Plan nennt „PAC“.*, ohne die Art der Wärmepumpe anzugeben/);
  });

  it('« Triple vitrage » écrit : lu, la source le dit', () => {
    const { doc, p } = make(A1, ['Triple vitrage'], 'fr');
    expect(p.answers.proposed!['windowGeneration']!.source).toMatch(/^Lu sur la planche : « Triple vitrage »/);
    const card = collectAssumptionCards(doc.reading, p, doc.sheets, 'fr').find((c) => c.id === 'windows')!;
    expect(card.details.join(' ')).toMatch(/Confirmé par la planche : « Triple vitrage »/);
  });
});
