/**
 * Étiquettes après le second contrôle indépendant : une valeur lue est « lu » dans le guide aussi ; Vn suit An quand
 * une surface est comptée par l'utilisateur ; la ligne Ventilation dit toutes ses bases même question ouverte ; le
 * texte « Questions tranchées » compte une valeur vidée et une porte saisie. Planches synthétiques, données inventées.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Lang, PlanDocument, Project } from '../../../src/core/types';
import { applyDoubtAnswer, buildAutoProject, collectAssumptionCards, collectDoubts, createEmptyProject, deriveSheets } from '../../../src/engine';
import { newBuildReview, newBuildReviewText } from '../../../src/engine/newbuild';
import { buildDossier, buildGuide } from '../../../src/export';
import { anProvenance, vnProvenance } from '../../../src/export/summary';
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

describe('la planche nie l’hypothèse elle-même : question posée, rien de prérempli', () => {
  const ask = (name: PlancheName, text: string, lang: Lang, id: 'windows' | 'heating' | 'ventilation') => {
    const { doc, p } = make(name, [text], lang);
    const q = collectDoubts(doc.reading, p, doc.sheets, lang).find((d) => d.id === id);
    return { p, q };
  };

  it.each([
    [A1, 'fr', 'Pas de triple vitrage', 'Je ne suppose donc pas un triple vitrage.'],
    [A2, 'de', 'Keine Dreifachverglasung', 'Deshalb gehe ich nicht von einer Dreifachverglasung aus.'],
  ] as const)('%s %s « %s » : vitrage à saisir', (name, lang, text, end) => {
    const { p, q } = ask(name, text, lang, 'windows');
    expect(q, text).toBeDefined();
    expect(q!.contradiction).toContain(text);
    expect(contradictionText(q!, lang).endsWith(end)).toBe(true);
    expect(p.answers.windowGeneration ?? null).toBeNull();
  });

  it.each([
    [A1, 'fr', 'Pas de PAC', 'Je ne suppose donc pas une pompe à chaleur air/eau.'],
    [A2, 'de', 'Keine Wärmepumpe', 'Deshalb gehe ich nicht von einer Luft/Wasser-Wärmepumpe aus.'],
  ] as const)('%s %s « %s » : aucun générateur retenu ni proposé', (name, lang, text, end) => {
    const { p, q } = ask(name, text, lang, 'heating');
    expect(q, text).toBeDefined();
    expect(q!.proposal).toBeNull();
    expect(contradictionText(q!, lang).endsWith(end)).toBe(true);
    expect(p.answers.heatGenerator ?? null).toBeNull();
    expect(p.answers.proposed?.['heatGenerator']).toBeUndefined();
  });

  it.each([
    [A1, 'fr', 'Pas de plancher chauffant', 'Je ne suppose donc pas un plancher chauffant 35/28.', /écarte le plancher chauffant/],
    [A2, 'de', 'Keine Fußbodenheizung', 'Deshalb gehe ich nicht von einer Fußbodenheizung 35/28 aus.', /schließt die Fußbodenheizung aus/],
  ] as const)('%s %s « %s » : ni émission ni régime ; la pompe à chaleur reste supposée', (name, lang, text, end, question) => {
    const { p, q } = ask(name, text, lang, 'heating');
    expect(q, text).toBeDefined();
    expect(contradictionText(q!, lang).endsWith(end)).toBe(true);
    expect(q!.question).toMatch(question);
    expect(q!.question).not.toMatch(/radiateurs|Heizkörper/);
    expect(p.answers.heatGenerator).toBe('heat-pump-air');
    expect(p.answers.heatEmission ?? null).toBeNull();
    expect(p.answers.emissionTemps ?? null).toBeNull();
  });

  it('« Pas de plancher chauffant » puis la pompe à chaleur confirmée : le plancher chauffant n’est pas proposé de nouveau', () => {
    const { doc, p } = make(A1, ['Pas de plancher chauffant'], 'fr');
    const q = collectDoubts(doc.reading, p, doc.sheets, 'fr').find((d) => d.id === 'heating')!;
    for (const heating of [undefined, {}]) {
      const next = applyDoubtAnswer(p, q, 'heat-pump-air', 'fr', { reading: doc.reading, sheets: doc.sheets, ...(heating ? { heating } : {}) });
      expect(next.answers.heatGenerator).toBe('heat-pump-air');
      expect(next.answers.heatEmission ?? null).toBeNull();
      expect(next.answers.emissionTemps ?? null).toBeNull();
    }
    // L'utilisateur choisit lui-même des radiateurs : sa réponse.
    const chosen = applyDoubtAnswer(p, q, 'heat-pump-air', 'fr', { reading: doc.reading, sheets: doc.sheets, heating: { heatEmission: 'radiators' } });
    expect(chosen.answers.heatEmission).toBe('radiators');
  });

  it('question rouverte après la réponse (sans sa contradiction) : toujours pas de plancher chauffant ; la note du dossier dit pourquoi', () => {
    const { doc, p } = make(A1, ['Pas de plancher chauffant'], 'fr');
    const q = collectDoubts(doc.reading, p, doc.sheets, 'fr').find((d) => d.id === 'heating')!;
    const once = applyDoubtAnswer(p, q, 'heat-pump-air', 'fr', { reading: doc.reading, sheets: doc.sheets });
    const { contradiction: _c, contradicted: _d, ...reopened } = q;
    const twice = applyDoubtAnswer(once, reopened, 'heat-pump-air', 'fr', { reading: doc.reading, sheets: doc.sheets, heating: {} });
    expect(twice.answers.heatEmission ?? null).toBeNull();
    expect(twice.answers.emissionTemps ?? null).toBeNull();
    const heating = buildDossier(twice, doc.sheets, 'fr', { reading: doc.reading! }).sections.find((s) => s.key === 'heating')!;
    const emission = heating.fields.find((f) => f.key === 'emission')!;
    expect(emission.value.text).toBe('');
    expect(emission.value.doubt).toMatch(/la planche écarte le plancher chauffant/);
    // Sans négation sur la planche, la note reste celle du générateur sans proposition.
    const other = make(A1, ['Chaudière gaz à condensation'], 'fr');
    const q2 = collectDoubts(other.doc.reading, other.p, other.doc.sheets, 'fr').find((d) => d.id === 'heating')!;
    const gas = applyDoubtAnswer(other.p, q2, 'gas-condensing', 'fr', { reading: other.doc.reading, sheets: other.doc.sheets });
    const e2 = buildDossier(gas, other.doc.sheets, 'fr', { reading: other.doc.reading! }).sections.find((s) => s.key === 'heating')!.fields.find((f) => f.key === 'emission')!;
    expect(e2.value.doubt).toMatch(/aucune valeur proposée pour ce générateur/);
  });

  it.each([
    [A1, 'fr', 'Sans VMC'],
    [A1, 'fr', 'VMC double flux sans récupération de chaleur'],
    [A2, 'de', 'Keine KWL'],
    [A2, 'de', 'Zu- und Abluftanlage ohne WRG'],
  ] as const)('%s %s « %s » : ni système, ni appareil, ni débit', (name, lang, text) => {
    const { p, q } = ask(name, text, lang, 'ventilation');
    expect(q, text).toBeDefined();
    expect(q!.proposal).toBeNull();
    expect(q!.contradiction).toContain(text);
    for (const k of ['ventilation', 'ventilationUnit', 'ventilationFlow', 'heatRecovery', 'fanPower'] as const) expect(p.answers[k] ?? null, k).toBeNull();
    expect(p.answers.proposed?.['ventilation']).toBeUndefined();
  });

  it('« KWL ohne WRG » : une extraction, lue, avec la question', () => {
    const { p, q } = ask(A2, 'KWL ohne WRG', 'de', 'ventilation');
    expect(q).toBeDefined();
    expect(p.answers.ventilation).toBe('exhaust');
  });
});

describe('une option ou une négation ne vaut que pour ce qu’elle qualifie', () => {
  it.each([
    [A2, 'de', 'Gas-Brennwerttherme, PV optional', 'gas-condensing'],
    [A2, 'de', 'Gas-Brennwertkessel, Heizstab optional', 'gas-condensing'],
    [A2, 'de', 'Sole/Wasser-Wärmepumpe (ggf. mit Kühlung)', 'heat-pump-ground'],
    [A2, 'de', 'Ohne Gas: Sole/Wasser-Wärmepumpe', 'heat-pump-ground'],
    [A2, 'de', 'Statt Gaskessel: Sole/Wasser-Wärmepumpe', 'heat-pump-ground'],
    [A2, 'de', 'Ausbau DG: Gas-Brennwerttherme', 'gas-condensing'],
    [A2, 'de', 'Gasbrennwertkessel optional mit Solar', 'gas-condensing'],
  ] as const)('%s %s « %s » : le générateur écrit reste lu (%s), la question est posée', (name, lang, text, generator) => {
    const { doc, p } = make(name, [text], lang);
    expect(p.answers.heatGenerator).toBe(generator);
    expect(p.answers.proposed?.['heatGenerator']?.assumption).toBeUndefined();
    expect(collectDoubts(doc.reading, p, doc.sheets, lang).some((d) => d.id === 'heating')).toBe(true);
  });
});
