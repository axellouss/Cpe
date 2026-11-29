/**
 * Raccords des hypothèses de construction neuve entre le moteur et l'interface (planches synthétiques, données
 * inventées) :
 *  - une hypothèse tranchée par l'utilisateur garde sa carte sur demande (`{ confirmed: true }`), marquée confirmée,
 *    avec les valeurs actuelles, aussi après un aller-retour par le fichier de projet ; elle ne compte pas parmi les
 *    hypothèses du dossier ;
 *  - « neuf » tranché par une réponse, avec la lecture passée : l'analyse des contradictions s'applique ;
 *  - une seule convention pour `answers.ventilationUnit` (nom affiché ; identifiant accepté à la lecture) ;
 *  - la phrase de contradiction suit la langue demandée.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Lang, PlanDocument, Project } from '../../src/core/types';
import {
  applyDoubtAnswer,
  buildAutoProject,
  collectAssumptionCards,
  collectDoubts,
  createEmptyProject,
  deriveSheets,
  designAirFlow,
  DOUBT_CONFIRM,
  followNewBuildAssumptions,
  pickVentilationUnit,
  ventilationUnitByName,
  type Doubt,
} from '../../src/engine';
import { buildDossier, countAssumptions, parseProject, serializeProject } from '../../src/export';
import { documentFromTruth, readPlancheTruth, writeOnPlan, type PlancheName, type Truth } from './auto-planche';

const truths = new Map<PlancheName, Truth>();
beforeAll(async () => {
  for (const name of ['planche_A1_archicad', 'planche_A2_de_titres_dessus', 'planche_sans_titres'] as const) truths.set(name, await readPlancheTruth(name));
});

const docOf = (name: PlancheName, patch?: (doc: PlanDocument) => void): PlanDocument => {
  const doc = documentFromTruth(truths.get(name)!);
  patch?.(doc);
  return doc;
};
const build = (doc: PlanDocument, lang: Lang): Project => buildAutoProject(doc, createEmptyProject(lang), lang).project;
const asked = (doc: PlanDocument, p: Project, lang: Lang): Doubt[] => collectDoubts(doc.reading, p, doc.sheets, lang);
const cards = (doc: PlanDocument, p: Project, lang: Lang, confirmed = false): Doubt[] => collectAssumptionCards(doc.reading, p, doc.sheets, lang, confirmed ? { confirmed: true } : {});
const card = (doc: PlanDocument, p: Project, id: string, confirmed = false): Doubt => {
  const d = cards(doc, p, 'fr', confirmed).find((x) => x.id === id);
  if (!d) throw new Error(`carte introuvable : ${id}`);
  return d;
};

describe('hypothèse tranchée : sa carte reste disponible, marquée confirmée', () => {
  it('confirmer la ventilation : plus de carte par défaut, une carte « confirmée » sur demande, avec les valeurs', () => {
    const doc = docOf('planche_A1_archicad');
    const p = build(doc, 'fr');
    const before = countAssumptions(buildDossier(p, doc.sheets, 'fr', { reading: doc.reading! }));
    const done = applyDoubtAnswer(p, card(doc, p, 'ventilation'), 'balanced-hr', 'fr');
    expect(done.answers.resolvedDoubts?.ventilation).toBe('user');
    // Par défaut (contrat d'origine) : la carte n'est plus rendue.
    expect(cards(doc, done, 'fr').map((d) => d.id)).not.toContain('ventilation');
    // Sur demande : rendue, confirmée, jamais une question.
    const c = card(doc, done, 'ventilation', true);
    expect(c.confirmed).toBe(true);
    // Plus une hypothèse (« appliquée sans question ») : jamais `assumed` à la fois.
    expect(c.assumed ?? false).toBe(false);
    expect(done.answers.settledAssumptions).toEqual(['ventilation']);
    expect(c.contradiction ?? null).toBeNull();
    // La question dit ce qui est vrai : ici toutes les valeurs ont été confirmées depuis la carte.
    expect(c.question).toBe('Ventilation — toutes les valeurs confirmées par vous. À modifier ?');
    expect(c.proposal?.value).toBe('balanced-hr');
    expect(c.details.join(' ')).toContain(done.answers.ventilationUnit!);
    expect(asked(doc, done, 'fr').map((d) => d.id)).not.toContain('ventilation');
    // Les autres hypothèses gardent leur carte ordinaire.
    expect(cards(doc, done, 'fr', true).filter((d) => !d.confirmed).map((d) => d.id).sort()).toEqual(['heating', 'windows']);
    // Le compte du dossier baisse : les valeurs confirmées ne sont plus des hypothèses.
    expect(countAssumptions(buildDossier(done, doc.sheets, 'fr', { reading: doc.reading! }))).toBeLessThan(before);
  });

  it('une carte confirmée se modifie encore (autre générateur) et reste confirmée', () => {
    const doc = docOf('planche_A1_archicad');
    const p = build(doc, 'fr');
    const once = applyDoubtAnswer(p, card(doc, p, 'heating'), 'heat-pump-air', 'fr');
    const c = card(doc, once, 'heating', true);
    expect(c.confirmed).toBe(true);
    const twice = applyDoubtAnswer(once, c, 'gas-condensing', 'fr');
    expect(twice.answers.heatGenerator).toBe('gas-condensing');
    expect(twice.answers.proposed?.heatGenerator).toBeUndefined();
    const again = card(doc, twice, 'heating', true);
    expect(again.confirmed).toBe(true);
    expect(again.proposal?.value).toBe('gas-condensing');
  });

  it('après un aller-retour par le fichier de projet, la carte confirmée revient (sans la planche aussi)', () => {
    const doc = docOf('planche_A1_archicad');
    const p = build(doc, 'fr');
    const done = applyDoubtAnswer(p, card(doc, p, 'windows'), DOUBT_CONFIRM, 'fr');
    const reopened = parseProject(serializeProject(done));
    expect(reopened.answers.settledAssumptions).toEqual(['windows']);
    const w = card(doc, reopened, 'windows', true);
    expect(w.confirmed).toBe(true);
    // Rien d'étranger à ce qui a été tranché (les hauteurs de baies sont une autre question).
    expect(w.details).toEqual(['Tranché par vous ; vous pouvez encore le modifier.']);
    const blind = collectAssumptionCards(undefined, reopened, [], 'fr', { confirmed: true });
    expect(blind.find((d) => d.id === 'windows')?.confirmed).toBe(true);
  });

  it('question posée parce que la planche contredit l’hypothèse, puis répondue : jamais une carte confirmée', () => {
    // « VMC simple flux » écrit sur la planche : la ventilation est une QUESTION (valeur lue), pas une hypothèse.
    const doc = docOf('planche_A1_archicad', (d) => writeOnPlan(d, { topic: 'ventilation', value: 'exhaust', raw: 'VMC simple flux' }));
    const p = build(doc, 'fr');
    const vent = asked(doc, p, 'fr').find((d) => d.id === 'ventilation')!;
    expect(vent.contradiction).toMatch(/VMC simple flux/);
    expect(vent.assumed ?? false).toBe(false);
    for (const value of [DOUBT_CONFIRM, 'exhaust', 'balanced-hr']) {
      const done = applyDoubtAnswer(p, vent, value, 'fr');
      expect(done.answers.resolvedDoubts?.ventilation).toBe('user');
      expect(done.answers.settledAssumptions ?? []).not.toContain('ventilation');
      // Ni carte d'hypothèse, ni carte confirmée : une réponse ordinaire.
      expect(cards(doc, done, 'fr', true).map((d) => d.id).sort()).toEqual(['heating', 'windows']);
      // Après un aller-retour par le fichier de projet aussi, planche ou non.
      const reopened = parseProject(serializeProject(done));
      expect(cards(doc, reopened, 'fr', true).map((d) => d.id).sort()).toEqual(['heating', 'windows']);
      expect(collectAssumptionCards(undefined, reopened, [], 'fr', { confirmed: true }).map((d) => d.id)).not.toContain('ventilation');
    }
  });

  it('« je ne sais pas » sur une question contredite : aucune carte « confirmée par vous »', () => {
    const doc = docOf('planche_A1_archicad', (d) => writeOnPlan(d, { topic: 'hot-water', value: 'electric', raw: 'Chauffe-eau électrique' }));
    const p = build(doc, 'fr');
    const heating = asked(doc, p, 'fr').find((d) => d.id === 'heating')!;
    expect(heating.contradiction).toMatch(/Chauffe-eau électrique/);
    const done = applyDoubtAnswer(p, heating, 'unknown', 'fr');
    expect(done.answers.resolvedDoubts?.heating).toBe('unknown');
    expect(cards(doc, done, 'fr', true).map((d) => d.id)).not.toContain('heating');
  });

  it('« je ne sais pas » sur une carte d’hypothèse : rien n’est confirmé', () => {
    const doc = docOf('planche_A1_archicad');
    const p = build(doc, 'fr');
    const done = applyDoubtAnswer(p, card(doc, p, 'heating'), 'unknown', 'fr');
    expect(done.answers.settledAssumptions ?? []).not.toContain('heating');
    expect(cards(doc, done, 'fr', true).find((d) => d.id === 'heating')?.confirmed ?? false).toBe(false);
  });

  it('une carte confirmée puis la même donnée tranchée autrement que par sa carte : elle n’est plus confirmée', () => {
    const doc = docOf('planche_A1_archicad');
    const p = build(doc, 'fr');
    const once = applyDoubtAnswer(p, card(doc, p, 'ventilation'), 'balanced-hr', 'fr');
    expect(once.answers.settledAssumptions).toEqual(['ventilation']);
    const plain = { ...card(doc, once, 'ventilation', true), confirmed: false };
    const twice = applyDoubtAnswer(once, plain, 'exhaust', 'fr');
    // Liste vide, mais présente : son absence désigne un fichier d'avant ce champ.
    expect(twice.answers.settledAssumptions).toEqual([]);
  });

  it('bâtiment existant : aucune carte, confirmée ou non', () => {
    const doc = docOf('planche_A1_archicad', (d) => {
      d.reading!.titleBlock!.occasion = { value: 'existing', confidence: 0.9, evidence: [{ source: 'title-block' }] };
    });
    const p = build(doc, 'fr');
    const ask = asked(doc, p, 'fr');
    const vent = ask.find((d) => d.id === 'ventilation')!;
    const done = applyDoubtAnswer(p, vent, 'exhaust', 'fr');
    expect(cards(doc, done, 'fr', true)).toEqual([]);
  });
});

describe('« neuf » tranché par une réponse : la planche est analysée', () => {
  const contradicted = (): PlanDocument => docOf('planche_sans_titres', (d) => writeOnPlan(d, { topic: 'hot-water', value: 'electric', raw: 'Chauffe-eau électrique' }));

  it('avec la lecture passée, la contradiction écrite garde la question et n’est pas remplacée par l’hypothèse', () => {
    const doc = contradicted();
    const p = build(doc, 'fr');
    const occasion = asked(doc, p, 'fr').find((d) => d.id === 'occasion')!;
    expect(occasion).toBeDefined();
    const withPlan = applyDoubtAnswer(p, occasion, 'new', 'fr', { reading: doc.reading, sheets: doc.sheets });
    // Ce que dit la planche est proposé ; l'hypothèse (eau chaude par la pompe à chaleur) n'est pas posée.
    expect(withPlan.answers.hotWater).toBe('separate-electric');
    expect(withPlan.answers.proposed?.hotWater?.assumption).toBeUndefined();
    const heating = asked(doc, withPlan, 'fr').find((d) => d.id === 'heating');
    expect(heating?.contradiction).toMatch(/Chauffe-eau électrique/);
    // Les autres hypothèses s'appliquent.
    expect(withPlan.answers.windowGeneration).toBe('triple');
    expect(withPlan.answers.ventilationUnit).toBeTruthy();
    // Sans la lecture (ancien comportement), l'hypothèse aurait été posée malgré la planche.
    const blind = applyDoubtAnswer(p, occasion, 'new', 'fr');
    expect(blind.answers.hotWater).toBe('with-heating');
  });

  it('« existant » avec la lecture passée : aucune hypothèse', () => {
    const doc = contradicted();
    const p = build(doc, 'fr');
    const occasion = asked(doc, p, 'fr').find((d) => d.id === 'occasion')!;
    const existing = applyDoubtAnswer(p, occasion, 'existing', 'fr', { reading: doc.reading, sheets: doc.sheets });
    expect(existing.answers.windowGeneration ?? null).toBeNull();
    expect(cards(doc, existing, 'fr', true)).toEqual([]);
  });
});

describe('appareil de ventilation : une seule convention', () => {
  it('le moteur enregistre le nom affiché ; le nom, l’identifiant ou une casse différente désignent le même appareil', () => {
    const doc = docOf('planche_A1_archicad');
    const p = build(doc, 'fr');
    const unit = pickVentilationUnit(designAirFlow(deriveSheets(p, 'fr').totals.an))!;
    expect(p.answers.ventilationUnit).toBe(`${unit.maker} ${unit.model}`);
    expect(ventilationUnitByName(p.answers.ventilationUnit)).toBe(unit);
    expect(ventilationUnitByName(unit.id)).toBe(unit);
    expect(ventilationUnitByName(`  ${unit.maker.toUpperCase()}   ${unit.model} `)).toBe(unit);
    expect(ventilationUnitByName('Centrale Exemple 200')).toBeNull();
    expect(ventilationUnitByName('')).toBeNull();
  });

  it('un projet qui porte l’identifiant suit encore An : le débit change, l’appareil reste reconnu', () => {
    const doc = docOf('planche_A1_archicad');
    const p = build(doc, 'fr');
    const unit = ventilationUnitByName(p.answers.ventilationUnit)!;
    const byId: Project = { ...p, answers: { ...p.answers, ventilationUnit: unit.id, ventilationFlow: 1 } };
    const followed = followNewBuildAssumptions(byId, 'fr');
    expect(followed.answers.ventilationFlow).toBe(p.answers.ventilationFlow);
    expect(ventilationUnitByName(followed.answers.ventilationUnit)).toBe(unit);
  });
});

describe('phrase de contradiction', () => {
  it('dans la langue demandée', () => {
    const doc = docOf('planche_A1_archicad', (d) => writeOnPlan(d, { topic: 'glazing', value: 'double', raw: 'Double vitrage' }));
    const p = build(doc, 'fr');
    const fr = asked(doc, p, 'fr').find((d) => d.id === 'windows')!;
    const de = asked(doc, p, 'de').find((d) => d.id === 'windows')!;
    expect(fr.contradiction).toMatch(/^La planche écrit « Double vitrage »/);
    expect(de.contradiction).toMatch(/^Der Plan nennt „Double vitrage“/);
  });
});
