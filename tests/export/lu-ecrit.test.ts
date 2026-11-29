/**
 * « lu » seulement pour ce que la planche écrit : une valeur DÉDUITE (air/eau d'une « PAC » sans type, eau chaude
 * « par le générateur » d'un ballon) est une hypothèse ; une hypothèse de construction neuve que la planche écrit
 * telle quelle (« Triple vitrage », « PAC air/eau », « double flux ») est lue. Planches synthétiques.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Lang, Project } from '../../src/core/types';
import { applyDoubtAnswer, buildAutoProject, collectDoubts, createEmptyProject } from '../../src/engine';
import { answerProvenance, buildDossier } from '../../src/export';
import { occasionDoubt } from '../../src/ui/shell/auto';
import { documentFromTruth, readPlancheTruth, writeTextsOnPlan, type Truth } from '../engine/auto-planche';

let truth: Truth;
beforeAll(async () => {
  truth = await readPlancheTruth('planche_A1_archicad');
});

function build(texts: string[], lang: Lang, existing = false) {
  const doc = writeTextsOnPlan(documentFromTruth(structuredClone(truth)), texts.map((text) => ({ text })), lang);
  let p: Project = buildAutoProject(doc, createEmptyProject(lang), lang).project;
  if (existing) p = applyDoubtAnswer(p, occasionDoubt(lang, collectDoubts(doc.reading, p, doc.sheets, lang)), 'existing', lang, { reading: doc.reading, sheets: doc.sheets });
  const basis = (sheet: string, key: string) => buildDossier(p, doc.sheets, lang, { reading: doc.reading! }).sections.find((s) => s.key === sheet)!.fields.find((f) => f.key === key)!.value.basis;
  return { p, basis };
}

describe('valeur déduite : une hypothèse, jamais « lu »', () => {
  it.each(['fr', 'de'] as Lang[])('%s, bâtiment existant : « PAC » et « Boiler » écrits → air/eau et eau chaude par le générateur supposés', (lang) => {
    const { p, basis } = build([], lang, true);
    expect(p.answers.heatGenerator).toBe('heat-pump-air');
    expect(answerProvenance(p.answers, 'heatGenerator').from).toBe('default');
    expect(p.answers.hotWater).toBe('with-heating');
    expect(answerProvenance(p.answers, 'hotWater').from).toBe('default');
    expect(basis('heating', 'generator')).toBe('usage');
    expect(basis('hotWater', 'hotWater')).toBe('usage');
  });

  it('un chauffe-eau électrique écrit reste lu', () => {
    const { p } = build(['Chauffe-eau électrique'], 'fr', true);
    expect(p.answers.hotWater).toBe('separate-electric');
    expect(answerProvenance(p.answers, 'hotWater').from).toBe('plan');
  });
});

describe('hypothèse de construction neuve écrite telle quelle sur la planche : lue', () => {
  it.each([
    ['Menuiseries : triple vitrage', 'windowGeneration', null, null],
    ['PAC air/eau', 'heatGenerator', 'heating', 'generator'],
    ['VMC double flux', 'ventilation', 'ventilation', 'kind'],
  ] as const)('« %s » : %s lu', (text, key, sheet, field) => {
    const { p, basis } = build([text], 'fr');
    expect(answerProvenance(p.answers, key).from).toBe('plan');
    expect(p.answers.proposed?.[key]?.source ?? '').toMatch(/^Lu sur la planche/);
    if (sheet && field) expect(basis(sheet, field)).toBe('read');
  });

  it('sans mention, les mêmes valeurs restent des hypothèses', () => {
    const { p } = build([], 'fr');
    for (const k of ['windowGeneration', 'heatGenerator', 'ventilation']) expect(answerProvenance(p.answers, k).from, k).toBe('default');
  });
});

describe('absence déduite (aucun panneau écrit)', () => {
  it.each(['fr', 'de'] as Lang[])('%s : hypothèse, et sa source ne prétend pas s’appuyer sur des équipements écrits', (lang) => {
    const { p } = build([], lang);
    expect(p.answers.photovoltaic).toBe(false);
    expect(answerProvenance(p.answers, 'photovoltaic').from).toBe('default');
    expect(p.answers.proposed?.photovoltaic?.source ?? '').not.toMatch(/équipements écrits|genannten Anlagen/);
  });
});
