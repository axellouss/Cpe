/**
 * Étiquettes honnêtes après une réponse : une hypothèse tranchée dit ce que l'utilisateur a saisi et ce qui reste
 * supposé (jamais « confirmé par vous » quand des hypothèses restent) ; le régime 35/28 ne survit pas à des radiateurs
 * choisis ; la carte ne nie que ce que la planche contredit ; un seul libellé par générateur ; la surface d'une zone
 * a sa propre base. Planches synthétiques, données inventées.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Lang, PlanDocument, Project } from '../../src/core/types';
import { applyDoubtAnswer, buildAutoProject, collectAssumptionCards, collectDoubts, createEmptyProject, deriveSheets } from '../../src/engine';
import { buildDossier, reportHtml, sheetsToCsv } from '../../src/export';
import { t } from '../../src/i18n';
import '../../src/ui/shell/messages';
import { documentFromTruth, readPlancheTruth, writeTextsOnPlan, type PlancheName, type Truth } from './auto-planche';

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
const ctx = (doc: PlanDocument) => ({ reading: doc.reading, sheets: doc.sheets });
const cardOf = (doc: PlanDocument, p: Project, lang: Lang, id: string) => collectAssumptionCards(doc.reading, p, doc.sheets, lang, { confirmed: true }).find((c) => c.id === id)!;
const statusOf = (doc: PlanDocument, p: Project, lang: Lang, id: string) => buildDossier(p, doc.sheets, lang, { reading: doc.reading! }).answeredDoubts?.find((d) => d.id === id)?.status;

describe('hypothèse tranchée : ce qui est vrai, pas « confirmé par vous »', () => {
  const WORDS = {
    fr: { some: 'Revu par vous : 1 valeur saisie, les autres restent des hypothèses', kept: 'Hypothèses gardées telles quelles', user: /Confirmé par vous/ },
    de: { some: 'Von Ihnen geprüft: 1 Wert eingegeben, die übrigen bleiben Annahmen', kept: 'Annahmen unverändert übernommen', user: /Von Ihnen bestätigt/ },
  } as const;

  it.each(['fr', 'de'] as Lang[])('%s : émission seule modifiée → 1 valeur saisie, les autres supposées (dossier, CSV, rapport, carte)', (lang) => {
    const { doc, p } = make(A1, [], lang);
    const h = applyDoubtAnswer(p, cardOf(doc, p, lang, 'heating'), 'heat-pump-air', lang, { ...ctx(doc), heating: { heatEmission: 'radiators' } });
    expect(statusOf(doc, h, lang, 'heating')).toBe(WORDS[lang].some);
    const sheets = deriveSheets(h, lang);
    const csv = sheetsToCsv(sheets, h, lang);
    expect(csv).toContain(WORDS[lang].some);
    expect(csv).not.toMatch(WORDS[lang].user);
    const report = reportHtml(sheets, h, lang);
    expect(report).toContain(WORDS[lang].some);
    expect(report).not.toMatch(WORDS[lang].user);
    expect(cardOf(doc, h, lang, 'heating').question.toLowerCase()).toContain(WORDS[lang].some.toLowerCase());
    // Saisie : l'émission ; supposés : générateur, eau chaude, ballon (le régime 35/28 ne vaut plus pour des radiateurs).
    expect(cardOf(doc, h, lang, 'heating').review).toEqual({ entered: 1, assumed: 3 });
  });

  it.each(['fr', 'de'] as Lang[])('%s : ventilation validée sans rien toucher → hypothèses gardées telles quelles', (lang) => {
    const { doc, p } = make(A1, [], lang);
    const v = applyDoubtAnswer(p, cardOf(doc, p, lang, 'ventilation'), 'balanced-hr', lang, { ...ctx(doc), ventilation: {} });
    expect(statusOf(doc, v, lang, 'ventilation')).toBe(WORDS[lang].kept);
    expect(sheetsToCsv(deriveSheets(v, lang), v, lang)).toContain(WORDS[lang].kept);
  });
});

describe('radiateurs choisis : le régime 35/28 d’un plancher chauffant ne vaut plus', () => {
  it('radiateurs → régime à saisir ; retour au plancher chauffant sans saisie → 35/28 revient (hypothèse)', () => {
    const { doc, p } = make(A1, [], 'fr');
    const rad = applyDoubtAnswer(p, cardOf(doc, p, 'fr', 'heating'), 'heat-pump-air', 'fr', { ...ctx(doc), heating: { heatEmission: 'radiators' } });
    expect(rad.answers.heatEmission).toBe('radiators');
    expect(rad.answers.emissionTemps ?? null).toBeNull();
    const temps = buildDossier(rad, doc.sheets, 'fr', { reading: doc.reading! }).sections.find((s) => s.key === 'heating')!.fields.find((f) => f.key === 'temps')!;
    expect(temps.value.text).not.toBe('35/28');
    const back = applyDoubtAnswer(rad, cardOf(doc, rad, 'fr', 'heating'), 'heat-pump-air', 'fr', { ...ctx(doc), heating: { heatEmission: 'floor-heating' } });
    expect(back.answers.emissionTemps).toBe('35/28');
    expect(back.answers.proposed?.['emissionTemps']).toBeDefined();
  });

  it.each([
    ['fr', /^À choisir dans LuxEeB-Tool : aucun régime proposé pour cette émission \(Radiateurs\)$/],
    ['de', /^Im LuxEeB-Tool wählen: für diese Wärmeübergabe \(Heizkörper\) keine Temperaturen vorgeschlagen$/],
  ] as const)('%s : radiateurs choisis, la ligne Températures dit que c’est l’émission qui n’a pas de régime', (lang, text) => {
    const { doc, p } = make(A1, [], lang);
    const rad = applyDoubtAnswer(p, cardOf(doc, p, lang, 'heating'), 'heat-pump-air', lang, { ...ctx(doc), heating: { heatEmission: 'radiators' } });
    const temps = buildDossier(rad, doc.sheets, lang, { reading: doc.reading! }).sections.find((s) => s.key === 'heating')!.fields.find((f) => f.key === 'temps')!;
    expect(temps.value.text).toBe('');
    expect(temps.value.doubt).toMatch(text);
    expect(temps.value.doubt).not.toMatch(/générateur|Wärmeerzeuger/);
  });

  it('un régime saisi avec les radiateurs est gardé', () => {
    const { doc, p } = make(A1, [], 'fr');
    const rad = applyDoubtAnswer(p, cardOf(doc, p, 'fr', 'heating'), 'heat-pump-air', 'fr', { ...ctx(doc), heating: { heatEmission: 'radiators', emissionTemps: '55/45' } });
    expect(rad.answers.emissionTemps).toBe('55/45');
    expect(rad.answers.proposed?.['emissionTemps']).toBeUndefined();
  });
});

describe('contradiction du chauffage : ce que la planche contredit réellement', () => {
  it.each([
    [A1, 'fr', 'Ballon ECS électrique 200 L', ['hot-water']],
    [A2, 'de', 'Elektro-Boiler', ['hot-water']],
    [A1, 'fr', 'Radiateurs', ['emission']],
    [A2, 'de', 'Gasheizung', ['generator']],
  ] as const)('%s « %s » → %j', (name, lang, text, parts) => {
    const { doc, p } = make(name, [text], lang);
    const d = collectDoubts(doc.reading, p, doc.sheets, lang).find((x) => x.id === 'heating')!;
    expect(d.contradiction).toBeTruthy();
    expect(d.contradicted).toEqual(parts);
  });
});

describe('un seul libellé par générateur, partout', () => {
  const GENERATORS = ['gas-condensing', 'gas-low-temp', 'oil-condensing', 'oil-low-temp', 'old-boiler', 'heat-pump-air', 'heat-pump-ground', 'pellets', 'wood-logs', 'district-heating', 'electric-direct'];
  it.each(['fr', 'de'] as Lang[])('%s : écran, carte, question et dossier disent la même chose', (lang) => {
    for (const g of GENERATORS) {
      const dossier = t(lang, `export.enum.generator.${g}`);
      expect(t(lang, `shell.q.generator.${g}`), g).toBe(dossier);
      expect(t(lang, `doubt.option.${g}`), g).toBe(dossier);
      expect(t(lang, `doubt.generator.${g}`).toLowerCase(), g).toBe(dossier.toLowerCase());
    }
  });
});

describe('zones du dossier : la base de la surface est celle que somme An', () => {
  it('escalier compté par vous : surface de zone « vous », comme An', () => {
    const { doc, p } = make(A1, [], 'fr');
    const d = collectDoubts(doc.reading, p, doc.sheets, 'fr').find((x) => x.id === 'an-unlabelled')!;
    const inc = applyDoubtAnswer(p, d, 'include', 'fr', ctx(doc));
    const dossier = buildDossier(inc, doc.sheets, 'fr', { reading: doc.reading! });
    const zones = dossier.sections.find((s) => s.key === 'zones')!.tables.find((x) => x.key === 'zones')!;
    const touched = inc.model.storeys.filter((st) => st.rooms.some((r) => r.unlabelled && r.area.from === 'user')).map((st) => `zone:${st.id}`);
    expect(touched.length).toBeGreaterThan(0);
    for (const row of zones.rows.filter((r) => touched.includes(r.id))) expect(row.cells[3]!.basis, row.id).toBe('user');
  });
});
