/**
 * Raccords du moteur offerts à l'interface : une seule règle pour le Uw d'une fenêtre après un changement, et le
 * contrat champ par champ des cartes du chauffage et des menuiseries (clé absente = non touché, null = vidé,
 * valeur = saisie). Données inventées.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Lang, Project, WindowType } from '../../src/core/types';
import { applyDoubtAnswer, buildAutoProject, collectDoubts, createEmptyProject, refreshedUw, windowTypeHypothesis } from '../../src/engine';
import type { Doubt } from '../../src/engine';
import { applyWindowValues } from '../../src/ui/shell/components/cards/edits';
import { documentFromTruth, readPlancheTruth, writeTextsOnPlan, type PlancheName, type Truth } from './auto-planche';

function projectWith(types: WindowType[]): Project {
  const p = createEmptyProject('fr');
  return { ...p, model: { ...p.model, windowTypes: types } };
}

const usageType = (id: string): WindowType => windowTypeHypothesis(id, `Type ${id}`, 1.2, 1.4, 'fr');

describe('Uw après un changement : une seule règle (lu ou saisi gardé, pré-calcul refait ou vidé)', () => {
  it('un Uw LU sur la planche reste quand l’utilisateur change le Ug', () => {
    const w: WindowType = { ...usageType('a'), uw: { value: 0.8, from: 'plan', confidence: 0.6, source: 'Triple vitrage Uw 0,80' } };
    const next = applyWindowValues(projectWith([w]), { ug: 0.6 }, {});
    expect(next.model.windowTypes[0]!.uw).toEqual(w.uw);
    expect(next.model.windowTypes[0]!.ug).toEqual({ value: 0.6, from: 'user' });
  });

  it('un Uw SAISI tel quel reste quand l’utilisateur change le Uf', () => {
    const w: WindowType = { ...usageType('b'), uw: { value: 0.9, from: 'user' } };
    const next = applyWindowValues(projectWith([w]), { uf: 1.2 }, {});
    expect(next.model.windowTypes[0]!.uw).toEqual({ value: 0.9, from: 'user' });
  });

  it('un Uw pré-calculé est refait ; il devient vide quand le pré-calcul n’est plus possible', () => {
    const w = usageType('c');
    expect(w.uw?.precalculated).toBe(true);
    const changed = applyWindowValues(projectWith([w]), { ug: 0.7 }, {}).model.windowTypes[0]!;
    expect(changed.uw!.value).toBeGreaterThan(w.uw!.value);
    expect(changed.uw!.precalculated).toBe(true);
    expect(applyWindowValues(projectWith([w]), { uf: null }, {}).model.windowTypes[0]!.uw).toBeNull();
  });

  it('un Uw absent est calculé dès que c’est possible', () => {
    const w: WindowType = { ...usageType('d'), uw: null };
    expect(refreshedUw(w, w)?.value).toBeCloseTo(usageType('d').uw!.value, 6);
  });
});

/** Carte d'une hypothèse de construction neuve (forme minimale de ce que rend le moteur). */
function card(id: 'heating' | 'windows', proposal: string): Doubt {
  return { id, sheet: id === 'heating' ? 'heating' : 'windows', impact: 'high', grouped: true, datum: id, question: id, proposal: { value: proposal, label: proposal }, options: [], details: [], effect: null, effectShare: null, confidence: 0, signals: [], assumed: true } as unknown as Doubt;
}

function newBuildHeating(): Project {
  const p = createEmptyProject('fr');
  const mark = { confidence: 0, source: 'hypothèse', assumption: 'new-build' as const };
  return {
    ...p,
    answers: {
      ...p.answers,
      occasion: 'new',
      heatGenerator: 'heat-pump-air',
      heatEmission: 'floor-heating',
      emissionTemps: '35/28',
      hotWater: 'with-heating',
      hotWaterStorageInside: true,
      proposed: { heatGenerator: mark, heatEmission: mark, emissionTemps: mark, hotWater: mark, hotWaterStorageInside: mark },
    },
  };
}

describe('carte du chauffage, champ par champ', () => {
  it('seule l’émission donnée : elle devient « vous », le reste reste une hypothèse', () => {
    const next = applyDoubtAnswer(newBuildHeating(), card('heating', 'heat-pump-air'), 'heat-pump-air', 'fr', { heating: { heatEmission: 'radiators' } });
    expect(next.answers.heatEmission).toBe('radiators');
    expect(next.answers.proposed?.['heatEmission']).toBeUndefined();
    for (const k of ['hotWater', 'hotWaterStorageInside']) expect(next.answers.proposed?.[k]?.assumption).toBe('new-build');
    // Le régime 35/28 supposé est celui d'un plancher chauffant : avec des radiateurs, il est à saisir.
    expect(next.answers.emissionTemps ?? null).toBeNull();
  });

  it('l’eau chaude vidée reste vide, même quand le moteur repasse (hypothèse ou proposition d’usage)', () => {
    const next = applyDoubtAnswer(newBuildHeating(), card('heating', 'heat-pump-air'), 'heat-pump-air', 'fr', { heating: { hotWater: null } });
    expect(next.answers.hotWater).toBeNull();
    expect(next.answers.clearedByUser).toContain('hotWater');
    expect(next.answers.proposed?.['hotWater']).toBeUndefined();
  });

  it('un autre générateur : l’émission supposée pour la pompe à chaleur est retirée, l’eau chaude reste supposée', () => {
    const next = applyDoubtAnswer(newBuildHeating(), card('heating', 'heat-pump-air'), 'gas-condensing', 'fr', { heating: {} });
    expect(next.answers.heatGenerator).toBe('gas-condensing');
    expect(next.answers.heatEmission).toBeNull();
    expect(next.answers.emissionTemps).toBeNull();
    expect(next.answers.proposed?.['hotWater']?.assumption).toBe('new-build');
  });

  it('sans contexte : comportement d’avant (la carte confirme ce qui accompagne la pompe à chaleur)', () => {
    const next = applyDoubtAnswer(newBuildHeating(), card('heating', 'heat-pump-air'), 'heat-pump-air', 'fr');
    expect(next.answers.proposed?.['hotWater']).toBeUndefined();
  });
});

describe('carte des menuiseries, champ par champ', () => {
  const p = (): Project => {
    const base = projectWith([usageType('a'), usageType('b')]);
    return { ...base, answers: { ...base.answers, occasion: 'new', windowGeneration: 'triple', proposed: { windowGeneration: { confidence: 0, source: 'hypothèse', assumption: 'new-build' } } } };
  };

  it('valider sans rien toucher : aucune valeur ne passe en « vous », le triple vitrage supposé compris', () => {
    const next = applyDoubtAnswer(p(), card('windows', 'triple-new'), 'confirm', 'fr', { windows: {} });
    for (const w of next.model.windowTypes) {
      expect(w.ug?.from).toBe('default');
      expect(w.g?.from).toBe('default');
      expect(w.geometry!.fensterTyp.from).toBe('default');
    }
    // Le triple vitrage n'a pas été touché : il reste une hypothèse de construction neuve.
    expect(next.answers.proposed?.['windowGeneration']?.assumption).toBe('new-build');
  });

  it('une valeur LUE puis validée reste lue (jamais « vous ») ; son Uw lu n’est pas remplacé', () => {
    const read = { value: 0.8, from: 'plan' as const, confidence: 0.6, source: 'Uw 0,80' };
    const base = p();
    const withRead: Project = { ...base, model: { ...base.model, windowTypes: base.model.windowTypes.map((w) => ({ ...w, uw: read })) } };
    const next = applyDoubtAnswer(withRead, card('windows', 'triple-new'), 'confirm', 'fr', { windows: { ug: 0.6 } });
    for (const w of next.model.windowTypes) {
      expect(w.uw).toEqual(read);
      expect(w.ug).toEqual({ value: 0.6, from: 'user' });
    }
  });
});

// ───────────────────────────── M8 : de bout en bout, sur une planche neuve ─────────────────────────────

describe('qualificatif attaché au nom le plus proche, sur une planche neuve (lecture, hypothèses, questions)', () => {
  const truths = new Map<PlancheName, Truth>();
  beforeAll(async () => {
    for (const name of ['planche_A1_archicad', 'planche_A2_de_titres_dessus'] as const) truths.set(name, await readPlancheTruth(name));
  });
  const built = (name: PlancheName, text: string, lang: Lang) => {
    const doc = writeTextsOnPlan(documentFromTruth(truths.get(name)!), [{ text }], lang);
    const p = buildAutoProject(doc, createEmptyProject(lang), lang).project;
    return { p, heating: collectDoubts(doc.reading, p, doc.sheets, lang).find((d) => d.id === 'heating') };
  };

  it.each([
    ['planche_A2_de_titres_dessus', 'PAC air/eau avec chaudière à démonter', 'fr'],
    ['planche_A2_de_titres_dessus', 'Luft/Wasser-Wärmepumpe mit Kessel entfernen', 'de'],
  ] as const)('%s + « %s » : la PAC reste lue, la chaudière est écartée — aucune question de chauffage', (name, text, lang) => {
    const { p, heating } = built(name, text, lang);
    expect(heating).toBeUndefined();
    expect(p.answers.heatGenerator).toBe('heat-pump-air');
  });

  it.each([
    ['planche_A2_de_titres_dessus', 'Chaudière gaz conduit existant', 'fr'],
    ['planche_A2_de_titres_dessus', 'Gasheizung vorhandener Gasanschluss', 'de'],
    ['planche_A2_de_titres_dessus', 'Chaudière gaz existante conservée', 'fr'],
    ['planche_A2_de_titres_dessus', 'bestehender Gaskessel bleibt', 'de'],
  ] as const)('%s + « %s » : la chaudière contredit la PAC supposée — la question est posée', (name, text, lang) => {
    const { p, heating } = built(name, text, lang);
    expect(heating).toBeDefined();
    expect(heating!.proposal?.value).toBe('gas-condensing');
    expect(p.answers.proposed?.['heatGenerator']?.assumption).toBeUndefined();
  });

  it('« Chaudière gaz existante » seule, projet neuf : celle du bâtiment existant, la PAC reste supposée', () => {
    const { p, heating } = built('planche_A2_de_titres_dessus', 'Chaudière gaz existante', 'fr');
    expect(heating).toBeUndefined();
    expect(p.answers.proposed?.['heatGenerator']?.assumption).toBe('new-build');
  });

  it('« VMC Q450 » écrit : l’appareil de la gamme nommé est retenu, lu (pas supposé)', () => {
    const { p } = built('planche_A2_de_titres_dessus', 'VMC Q450', 'fr');
    expect(p.answers.ventilationUnit).toBe('Zehnder ComfoAir Q450');
    expect(p.answers.proposed?.['ventilationUnit']?.assumption).toBeUndefined();
  });
});
