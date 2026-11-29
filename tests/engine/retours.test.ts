/**
 * Allers et retours : une valeur vidée par l'utilisateur ne revient pas quand on retire puis remet le même appareil ;
 * neuf → existant → neuf après une saisie dans une carte, les hypothèses des champs non touchés reviennent et la
 * saisie reste. Planche synthétique, données inventées.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Lang, Project } from '../../src/core/types';
import { applyDoubtAnswer, buildAutoProject, collectAssumptionCards, collectDoubts, createEmptyProject, isNewBuildAssumed } from '../../src/engine';
import { buildDossier, countAssumptions } from '../../src/export';
import { occasionDoubt } from '../../src/ui/shell/auto';
import { documentFromTruth, readPlancheTruth, type Truth } from './auto-planche';

let truth: Truth;
beforeAll(async () => {
  truth = await readPlancheTruth('planche_A1_archicad');
});

function setup(lang: Lang) {
  const doc = documentFromTruth(structuredClone(truth));
  const p = buildAutoProject(doc, createEmptyProject(lang), lang).project;
  const ctx = { reading: doc.reading, sheets: doc.sheets };
  const card = (pp: Project, id: string) => collectAssumptionCards(doc.reading, pp, doc.sheets, lang, { confirmed: true }).find((c) => c.id === id)!;
  const occ = (pp: Project, v: 'new' | 'existing') => applyDoubtAnswer(pp, occasionDoubt(lang, collectDoubts(doc.reading, pp, doc.sheets, lang)), v, lang, ctx);
  const count = (pp: Project) => countAssumptions(buildDossier(pp, doc.sheets, lang, { reading: doc.reading! }));
  return { doc, p, ctx, card, occ, count };
}

describe('rendement vidé, appareil retiré puis remis', () => {
  it.each(['fr', 'de'] as Lang[])('%s : le même Q350 remis, le rendement reste vide', (lang) => {
    const { p, ctx, card } = setup(lang);
    const vent = (pp: Project, fields: object) => applyDoubtAnswer(pp, card(pp, 'ventilation'), 'balanced-hr', lang, { ...ctx, ventilation: fields });
    const cleared = vent(p, { heatRecovery: null });
    const noUnit = vent(cleared, { ventilationUnit: null });
    const again = vent(noUnit, { ventilationUnit: 'Zehnder ComfoAir Q350' });
    expect(again.answers.ventilationUnit).toBe('Zehnder ComfoAir Q350');
    expect(again.answers.heatRecovery ?? null).toBeNull();
    // La puissance, jamais vidée, reprend la valeur du certificat (hypothèse).
    expect(again.answers.fanPower).toBe(0.24);
  });

  it('un AUTRE appareil de la gamme choisi directement à la place : les valeurs de son certificat reviennent', () => {
    const { p, ctx, card } = setup('fr');
    const vent = (pp: Project, fields: object) => applyDoubtAnswer(pp, card(pp, 'ventilation'), 'balanced-hr', 'fr', { ...ctx, ventilation: fields });
    const next = vent(vent(p, { heatRecovery: null }), { ventilationUnit: 'Zehnder ComfoAir Q450' });
    expect(next.answers.heatRecovery).toBe(0.88);
  });
});

describe('neuf → existant → neuf après une saisie dans une carte', () => {
  it.each(['fr', 'de'] as Lang[])('%s : saisies gardées, hypothèses non touchées revenues', (lang) => {
    const { p, ctx, card, occ, count } = setup(lang);
    const p1 = applyDoubtAnswer(p, card(p, 'ventilation'), 'balanced-hr', lang, { ...ctx, ventilation: { ventilationFlow: 150 } });
    const p2 = applyDoubtAnswer(p1, card(p1, 'heating'), 'heat-pump-air', lang, { ...ctx, heating: { heatEmission: 'radiators' } });
    const back = occ(occ(p2, 'existing'), 'new');
    const a = back.answers;
    // Saisies gardées, « vous ».
    expect(a.ventilationFlow).toBe(150);
    expect(a.proposed?.['ventilationFlow']).toBeUndefined();
    expect(a.heatEmission).toBe('radiators');
    expect(a.proposed?.['heatEmission']).toBeUndefined();
    // Champs non touchés : leurs hypothèses reviennent.
    expect(a.ventilation).toBe('balanced-hr');
    expect(a.ventilationUnit).toBe('Zehnder ComfoAir Q350');
    for (const k of ['ventilationUnit', 'heatRecovery', 'fanPower', 'airtightness', 'hotWaterStorageInside', 'heatGenerator'] as const) {
      expect(isNewBuildAssumed(a, k), k).toBe(true);
    }
    // Radiateurs saisis : le régime 35/28 d'un plancher chauffant ne revient pas (à saisir).
    expect(a.emissionTemps ?? null).toBeNull();
    expect(a.hotWaterStorageInside).toBe(true);
    // Le même compte d'hypothèses qu'avant l'aller-retour ; les cartes restent modifiables.
    expect(count(back)).toBe(count(p2));
    expect(collectAssumptionCards(undefined, back, [], lang, { confirmed: true }).map((c) => c.id).sort()).toEqual(['heating', 'ventilation', 'windows']);
  });

  it('un autre générateur choisi par l’utilisateur n’est jamais remplacé par la pompe à chaleur au retour au neuf', () => {
    const { p, ctx, card, occ } = setup('fr');
    const gas = applyDoubtAnswer(p, card(p, 'heating'), 'gas-condensing', 'fr', { ...ctx, heating: {} });
    const back = occ(occ(gas, 'existing'), 'new');
    expect(back.answers.heatGenerator).toBe('gas-condensing');
    expect(back.answers.heatEmission ?? null).toBeNull();
  });
});
