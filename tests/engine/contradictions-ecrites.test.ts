/**
 * Ce que la planche écrit et qui contredit (ou non) la règle « construction neuve » : un débit n'est jamais un
 * appareil, un appareil nommé par son code suit une seule règle, une nouvelle chaudière reste lue quand l'ancienne
 * part, un chauffage électrique, une pompe à chaleur eau glycolée/eau ou des radiateurs posent la question.
 * Planches synthétiques, données inventées.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Lang } from '../../src/core/types';
import { buildAutoProject, collectAssumptionCards, collectDoubts, createEmptyProject, deriveSheets } from '../../src/engine';
import { ventilationUnitNamedIn } from '../../src/engine/ventilation';
import { writtenAirFlow } from '../../src/semantics/equipment';
import { buildDossier, reportHtml, sheetsToCsv } from '../../src/export';
import { documentFromTruth, readPlancheTruth, writeTextsOnPlan, type PlancheName, type Truth } from './auto-planche';

const A1: PlancheName = 'planche_A1_archicad';
const A2: PlancheName = 'planche_A2_de_titres_dessus';
const truths = new Map<PlancheName, Truth>();
beforeAll(async () => {
  for (const n of [A1, A2]) truths.set(n, await readPlancheTruth(n));
});

function build(name: PlancheName, texts: string[], lang: Lang) {
  const doc = writeTextsOnPlan(documentFromTruth(structuredClone(truths.get(name)!)), texts.map((text) => ({ text })), lang);
  const project = buildAutoProject(doc, createEmptyProject(lang), lang).project;
  const questions = collectDoubts(doc.reading, project, doc.sheets, lang).map((d) => d.id);
  const cards = collectAssumptionCards(doc.reading, project, doc.sheets, lang).map((d) => d.id);
  return { doc, project, questions, cards };
}

describe('un débit écrit n’est jamais un appareil', () => {
  it.each(['Q 450 m3/h', 'Q 350 m³/h', 'Q-450 m3 / h', 'q 600 cbm/h'])('« %s » ne nomme aucun appareil de la gamme', (text) => {
    expect(ventilationUnitNamedIn(text, { bareCode: false, codeWithWord: true })).toBeNull();
    expect(ventilationUnitNamedIn(`VMC ${text}`)).toBeNull();
  });

  it('le code d’un modèle reste reconnu sans unité de débit', () => {
    expect(ventilationUnitNamedIn('Zehnder Q 450')?.id).toBe('zehnder-comfoair-q450');
    expect(ventilationUnitNamedIn('VMC Q450', { bareCode: false, codeWithWord: true })?.id).toBe('zehnder-comfoair-q450');
  });

  it.each([
    ['VMC double flux, Q 450 m3/h', 450],
    ['Débit 150 m³/h', 150],
    ['Luftmenge 120 m³/h', 120],
    ['KWL 95 m3/h', 95],
  ])('débit lu : « %s » → %s m³/h', (text, value) => {
    expect(writtenAirFlow(text)).toBe(value);
  });

  it.each(['Pompe 3 m3/h', 'Surface 450 m²', 'Volume 504 m3'])('pas un débit d’air : « %s »', (text) => {
    expect(writtenAirFlow(text)).toBeNull();
  });

  it.each(['fr', 'de'] as Lang[])('« VMC double flux, Q 450 m3/h » (%s) : appareil supposé, débit lu, question posée', (lang) => {
    const { doc, project, questions } = build(A1, ['VMC double flux, Q 450 m3/h'], lang);
    const a = project.answers;
    // L'appareil n'est jamais « lu » : la planche ne nomme ni Zehnder ni ComfoAir.
    expect(a.proposed?.ventilationUnit?.assumption).toBe('new-build');
    expect(a.ventilationUnit).not.toBe('Zehnder ComfoAir Q450');
    expect(a.ventilationFlow).toBe(450);
    expect(a.proposed?.ventilationFlow?.assumption).toBeUndefined();
    expect(questions).toContain('ventilation');
    const sheets = deriveSheets(project, lang);
    const csv = sheetsToCsv(sheets, project, lang);
    const unitLine = csv.split('\n').find((l) => /^(?:Appareil de ventilation|Lüftungsgerät);/.test(l)) ?? '';
    expect(unitLine).not.toMatch(/lu sur le plan|im Plan gelesen/);
    expect(reportHtml(sheets, project, lang)).not.toMatch(/ComfoAir Q450 <span class="tag tag-plan"/);
    const vent = buildDossier(project, doc.sheets, lang, { reading: doc.reading! }).sections.find((s) => s.key === 'ventilation')!;
    expect(vent.fields.find((f) => f.key === 'unit')!.value.basis).not.toBe('read');
    expect(vent.fields.find((f) => f.key === 'flow')!.value.basis).toBe('read');
  });
});

describe('appareil nommé par son code avec un mot de ventilation : une seule règle', () => {
  it.each(['VMC Q450', 'Ventilation Q450', 'KWL Q450', 'Lüftungsgerät Q 450', 'VENTILATION Q-450'])('« %s » : le ComfoAir Q450, sans question', (text) => {
    const { project, questions } = build(A1, [text], 'fr');
    expect(project.answers.ventilationUnit).toBe('Zehnder ComfoAir Q450');
    expect(questions).not.toContain('ventilation');
  });

  it.each(['Ventilation Brink Q450', 'VMC Q450 ERV'])('« %s » : jamais pris pour le ComfoAir Q450', (text) => {
    const { project } = build(A1, [text], 'fr');
    expect(project.answers.ventilationUnit).not.toBe('Zehnder ComfoAir Q450');
  });
});

describe('ce qui part ne neutralise pas le nouvel équipement de la même ligne', () => {
  it.each([
    [A1, 'fr', 'Nouvelle chaudière gaz, ancienne à déposer'],
    [A1, 'fr', 'Nouvelle chaudière gaz ; ancienne à déposer'],
    [A1, 'fr', 'Chaudière gaz neuve (ancienne à déposer)'],
    [A2, 'de', 'Neuer Gaskessel, alter wird entfernt'],
  ] as const)('%s %s « %s » : chaudière gaz lue, question du chauffage', (name, lang, text) => {
    const { project, questions } = build(name, [text], lang);
    expect(questions).toContain('heating');
    expect(project.answers.proposed?.heatGenerator?.assumption).toBeUndefined();
  });

  it('« Chaudière fioul - démontage » : la chaudière part, rien n’est lu', () => {
    const { questions } = build(A1, ['Chaudière fioul - démontage'], 'fr');
    expect(questions).not.toContain('heating');
  });
});

describe('générateur ou émission écrits autres que l’hypothèse : la question est posée', () => {
  it.each([
    // A1 écrit aussi « PAC » : deux générateurs, aucun n'est retenu tant que la question n'est pas tranchée.
    [A1, 'fr', 'Chauffage électrique direct', null],
    [A1, 'fr', 'Radiateurs électriques', null],
    [A1, 'fr', 'Convecteurs electriques', null],
    [A2, 'de', 'Elektroheizung', 'electric-direct'],
    [A2, 'de', 'Infrarotheizung', 'electric-direct'],
    [A2, 'de', 'Nachtspeicherheizung', 'electric-direct'],
    [A1, 'fr', 'PAC eau glycolée/eau', 'heat-pump-ground'],
    [A1, 'fr', 'Pompe à chaleur eau glycolee/eau', 'heat-pump-ground'],
  ] as const)('%s %s « %s » : question, %s proposé', (name, lang, text, generator) => {
    const { project, questions } = build(name, [text], lang);
    expect(questions).toContain('heating');
    expect(project.answers.heatGenerator ?? null).toBe(generator);
    expect(project.answers.proposed?.heatGenerator?.assumption).toBeUndefined();
  });

  it('« Sèche-serviettes électrique » ne contredit rien', () => {
    const { questions, project } = build(A1, ['Sèche-serviettes électrique'], 'fr');
    expect(questions).not.toContain('heating');
    expect(project.answers.heatGenerator).toBe('heat-pump-air');
  });

  it.each([
    [A1, 'fr', 'Radiateurs', null],
    [A1, 'fr', 'Radiateurs basse température', null],
    [A2, 'de', 'Heizkörper', null],
    [A2, 'de', 'Heizkörper 55/45', '55/45'],
  ] as const)('%s %s « %s » : radiateurs lus, jamais un plancher chauffant 35/28 supposé', (name, lang, text, temps) => {
    const { project, questions } = build(name, [text], lang);
    const a = project.answers;
    expect(questions).toContain('heating');
    expect(a.heatEmission).toBe('radiators');
    expect(a.proposed?.heatEmission?.assumption).toBeUndefined();
    expect(a.emissionTemps ?? null).toBe(temps);
    // Le générateur garde son hypothèse.
    expect(a.heatGenerator).toBe('heat-pump-air');
    expect(a.proposed?.heatGenerator?.assumption).toBe('new-build');
  });

  it.each(['dbl vitrage', 'dbl. vitrage', 'Vitrage dbl'])('« %s » : la question des menuiseries est posée', (text) => {
    expect(build(A1, [text], 'fr').questions).toContain('windows');
  });
});
