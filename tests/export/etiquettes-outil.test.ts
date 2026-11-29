/**
 * Étiquettes honnêtes dans le dossier, le CSV, le rapport et le guide : une réponse « je ne sais pas » ou une valeur
 * d'usage posée avec une réponse (« Valeur d'usage proposée avec le générateur ») est une HYPOTHÈSE DE L'OUTIL,
 * jamais « Proposé par la lecture » ; une vraie lecture garde son étiquette. Appareil de la gamme saisi sous une
 * autre forme : la même réponse que le moteur. Réponse vidée : jamais remise dans un export. Planches synthétiques.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Lang, PlanDocument, Project } from '../../src/core/types';
import { applyDoubtAnswer, buildAutoProject, collectDoubts, createEmptyProject, deriveSheets, DOUBT_UNKNOWN, ventilationUnitByName } from '../../src/engine';
import { answerProvenance, buildDossier, buildGuide, parseProject, reportHtml, serializeProject, sheetsToCsv } from '../../src/export';
import { flowOutOfRange, unitNamedIn } from '../../src/export/ventilation-text';
import { documentFromTruth, readPlancheTruth, writeTextsOnPlan, type PlancheName, type Truth } from '../engine/auto-planche';

const truths = new Map<PlancheName, Truth>();
beforeAll(async () => {
  for (const name of ['planche_A1_archicad', 'planche_A2_de_titres_dessus'] as const) truths.set(name, await readPlancheTruth(name));
});
const A1 = 'planche_A1_archicad' as const;
const A2 = 'planche_A2_de_titres_dessus' as const;

const READ_LABEL = /Proposé par la lecture|Aus dem Plan vorgeschlagen/;
/** Une hypothèse de l'outil présentée comme une lecture (« Proposé par la lecture … (Valeur d'usage …) »). */
const TOOL_AS_READ = /(?:Proposé par la lecture|Aus dem Plan vorgeschlagen)[^\n;]*(?:Valeur d’usage proposée|Hypothèse de l’outil|Üblicher Wert|Annahme des Werkzeugs)/;
const TOOL_LABEL: Record<Lang, RegExp> = { fr: /^Hypothèse de l’outil/, de: /^Annahme des Werkzeugs/ };

function setup(name: PlancheName, lang: Lang, texts: string[]): { doc: PlanDocument; p: Project } {
  const doc = writeTextsOnPlan(documentFromTruth(truths.get(name)!), texts.map((text) => ({ text })), lang);
  return { doc, p: buildAutoProject(doc, createEmptyProject(lang), lang).project };
}
const answerHeating = (doc: PlanDocument, p: Project, lang: Lang, value: string): Project => {
  const q = collectDoubts(doc.reading, p, doc.sheets, lang).find((d) => d.id === 'heating')!;
  return applyDoubtAnswer(p, q, value, lang, { reading: doc.reading, sheets: doc.sheets });
};
const assumptionSource = (doc: PlanDocument, p: Project, lang: Lang, key: string): string | undefined =>
  buildDossier(p, doc.sheets, lang, { reading: doc.reading }).assumptions.find((a) => a.key === `proposed:${key}`)?.source;

describe('masse thermique tirée des compositions, après « je ne sais pas » : une proposition de la lecture', () => {
  it.each([
    [A1, 'fr' as const],
    [A2, 'de' as const],
  ])('%s : « proposé par la lecture », base lue, jamais « hypothèse de l’outil », même après réouverture', (name, lang) => {
    const { doc, p } = setup(name, lang, []);
    // La masse thermique est proposée avec la réponse aux ponts thermiques, d'après les compositions lues.
    const q = collectDoubts(doc.reading, p, doc.sheets, lang).find((d) => d.id === 'thermal-bridges')!;
    expect(q).toBeDefined();
    const r = parseProject(serializeProject(applyDoubtAnswer(p, q, DOUBT_UNKNOWN, lang, { reading: doc.reading, sheets: doc.sheets })));
    const how = r.answers.proposed?.thermalMass;
    expect(how, 'les compositions des planches d’essai sont lourdes').toBeDefined();
    expect(how!.confidence).toBe(0);
    expect(answerProvenance(r.answers, 'thermalMass').from).toBe('plan');
    const source = assumptionSource(doc, r, lang, 'thermalMass');
    expect(source).toMatch(READ_LABEL);
    expect(source).not.toMatch(TOOL_LABEL[lang]);
  });
});

describe('hypothèse de l’outil : jamais « proposé par la lecture »', () => {
  it.each([
    [A2, 'de' as const, 'Gasheizung', DOUBT_UNKNOWN, ['heatGenerator', 'hotWater', 'hotWaterStorageInside']],
    [A2, 'de' as const, 'Gasheizung', 'gas-condensing', ['hotWater', 'hotWaterStorageInside']],
    [A1, 'fr' as const, 'Chaudière gaz', 'gas-condensing', ['hotWaterStorageInside']],
    [A2, 'de' as const, 'Ölheizung', 'heat-pump-ground', ['heatEmission', 'emissionTemps']],
  ])('%s + « %s », réponse %s : %s étiquetés « hypothèse de l’outil »', (name, lang, text, answer, keys) => {
    const { doc, p } = setup(name, lang, [text]);
    const r = answerHeating(doc, p, lang, answer);
    for (const key of keys) {
      const source = assumptionSource(doc, r, lang, key);
      expect(source, key).toBeDefined();
      expect(source!, key).toMatch(TOOL_LABEL[lang]);
      expect(source!, key).not.toMatch(READ_LABEL);
    }
    // Le même texte, partout : CSV, rapport imprimable, guide de saisie.
    const sheets = deriveSheets(r, lang);
    expect(sheetsToCsv(sheets, r, lang)).not.toMatch(TOOL_AS_READ);
    expect(reportHtml(sheets, r, lang)).not.toMatch(TOOL_AS_READ);
    const notes = buildGuide(sheets, r, lang)
      .flatMap((s) => s.items)
      .map((i) => i.note ?? '')
      .join('\n');
    expect(notes).not.toMatch(TOOL_AS_READ);
    // Et la marque survit au fichier de projet.
    const back = parseProject(serializeProject(r));
    for (const key of keys) expect(assumptionSource(doc, back, lang, key)!, key).toMatch(TOOL_LABEL[lang]);
  });

  it('une valeur seulement supposée a la base « hypothèse », jamais « lu », dans sa feuille', () => {
    const { doc, p } = setup(A2, 'de', ['Gasheizung']);
    const r = answerHeating(doc, p, 'de', 'gas-condensing');
    const hotWater = buildDossier(r, doc.sheets, 'de', { reading: doc.reading })
      .sections.flatMap((s) => s.fields)
      .filter((f) => f.value.text !== '' && /storage|tank|hotWater|inside/i.test(f.key));
    expect(hotWater.length).toBeGreaterThan(0);
    for (const f of hotWater) expect(f.value.basis, f.key).not.toBe('read');
  });

  it('fichier ancien (proposition de confiance nulle, sans marque) : hypothèse de l’outil', () => {
    const { doc, p } = setup(A1, 'fr', []);
    const old: Project = { ...p, answers: { ...p.answers, thermalMass: 'heavy', proposed: { ...(p.answers.proposed ?? {}), thermalMass: { confidence: 0, source: 'Valeur d’usage, à confirmer' } } } };
    expect(assumptionSource(doc, old, 'fr', 'thermalMass')).toMatch(TOOL_LABEL.fr);
  });

  it('une vraie lecture peu sûre garde son étiquette de lecture', () => {
    const { doc, p } = setup(A1, 'fr', ['Chauffe-eau électrique']);
    // Chauffe-eau électrique ÉCRIT : lu, à 60 %.
    expect(assumptionSource(doc, p, 'fr', 'hotWater')).toMatch(/^Lu, mais peu sûr/);
  });

  it('une valeur DÉDUITE n’est pas une lecture : eau chaude « par le générateur » d’après un ballon écrit', () => {
    const { doc, p } = setup(A1, 'fr', ['Chaudière gaz']);
    // « Boiler » écrit, deux générateurs : comment l'eau est chauffée n'est écrit nulle part.
    expect(assumptionSource(doc, p, 'fr', 'hotWater')).toMatch(TOOL_LABEL.fr);
  });
});

describe('appareil de la gamme saisi sous une autre forme : les exports répondent comme le moteur', () => {
  const NAMES = ['Q350', 'Zehnder Q 350', 'comfoair q450', 'COMFOAIR Q-600', 'VMC double flux Zehnder ComfoAir Q350', 'Vallox MV 350', 'Brink Q350', 'Q3500', 'Zehnder ComfoAir Q350 et Q450'];
  it.each(NAMES)('« %s » : même appareil', (name) => {
    expect(unitNamedIn(name)?.id ?? null).toBe(ventilationUnitByName(name)?.id ?? null);
  });

  it.each([
    ['Q 350', 'de' as const],
    ['zehnder q350', 'fr' as const],
  ])('A2 (55 m³/h) + appareil « %s » : le débit hors de la plage est signalé dans le dossier', (unit, lang) => {
    const { doc, p } = setup(A2, lang, []);
    const q: Project = { ...p, answers: { ...p.answers, ventilationUnit: unit } };
    expect(flowOutOfRange(q.answers, lang)?.range).toBe('below');
    const field = buildDossier(q, doc.sheets, lang, { reading: doc.reading })
      .sections.find((s) => s.key === 'ventilation')!
      .fields.find((f) => f.key === 'unit')!;
    expect(field.value.text).toBe(unit);
    const out = buildDossier(q, doc.sheets, lang, { reading: doc.reading }).sections.find((s) => s.key === 'ventilation')!;
    expect(JSON.stringify(out)).toMatch(/70/);
  });
});

describe('réponse vidée par l’utilisateur : aucun export ne la remplit', () => {
  it.each([
    ['fr' as const, A1],
    ['de' as const, A2],
  ])('%s : appareil vidé (marque dans le fichier), débit encore supposé : ni Zehnder ni 90 % dans le dossier, le guide, le CSV', (lang, name) => {
    const { doc, p } = setup(name, lang, []);
    const a = { ...p.answers, ventilationUnit: null, heatRecovery: null, fanPower: null, clearedByUser: ['ventilationUnit'] };
    const proposed = { ...(a.proposed ?? {}) };
    for (const k of ['ventilationUnit', 'heatRecovery', 'fanPower']) delete proposed[k];
    const cleared = parseProject(serializeProject({ ...p, answers: { ...a, proposed } }));
    const sheets = deriveSheets(cleared, lang);
    const dossier = JSON.stringify(buildDossier(cleared, doc.sheets, lang, { reading: doc.reading }).sections.find((s) => s.key === 'ventilation'));
    expect(dossier).not.toMatch(/Zehnder/);
    expect(JSON.stringify(buildGuide(sheets, cleared, lang))).not.toMatch(/Zehnder/);
    expect(sheetsToCsv(sheets, cleared, lang)).not.toMatch(/Zehnder/);
  });
});
