/**
 * Hypothèses de construction neuve : vitrage contredit, et contrat de la carte de ventilation entre le moteur et
 * l'interface (réponse champ par champ : absent = non touché, null = vidé, valeur = saisie). Planches synthétiques,
 * données inventées.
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
  DOUBT_UNKNOWN,
  retypeExpertWindows,
  ventilationRangeWarning,
  type Doubt,
} from '../../src/engine';
import { buildDossier, parseProject, serializeProject } from '../../src/export';
import { documentFromTruth, readPlancheTruth, writeTextsOnPlan, type PlancheName, type Truth } from './auto-planche';

const truths = new Map<PlancheName, Truth>();
beforeAll(async () => {
  for (const name of ['planche_A1_archicad', 'planche_A2_de_titres_dessus'] as const) truths.set(name, await readPlancheTruth(name));
});

const A1 = 'planche_A1_archicad' as const;
const A2 = 'planche_A2_de_titres_dessus' as const;
const docWith = (name: PlancheName, texts: string[], lang: Lang): PlanDocument => writeTextsOnPlan(documentFromTruth(truths.get(name)!), texts.map((text) => ({ text })), lang);
const build = (doc: PlanDocument, lang: Lang): Project => buildAutoProject(doc, createEmptyProject(lang), lang).project;
const asked = (doc: PlanDocument, p: Project, lang: Lang, id: string): Doubt | undefined => collectDoubts(doc.reading, p, doc.sheets, lang).find((d) => d.id === id);
const cardOf = (doc: PlanDocument, p: Project, lang: Lang, id: string, confirmed = false): Doubt | undefined =>
  collectAssumptionCards(doc.reading, p, doc.sheets, lang, confirmed ? { confirmed: true } : {}).find((d) => d.id === id);
const assumed = (p: Project, key: string): boolean => p.answers.proposed?.[key]?.assumption === 'new-build';
const an = (p: Project): number => deriveSheets(p, 'fr').totals.an;
const users = (x: unknown): number => (JSON.stringify(x).match(/"from":"user"/g) ?? []).length;
/** Types de fenêtres « à la manière de l'expert » (avec leurs dimensions), ceux qui portent les valeurs d'usage. */
const sized = (p: Project) => p.model.windowTypes.filter((w) => w.geometry);

describe('vitrage contredit par la planche', () => {
  it('« Double vitrage » : plus de Ug, g, Ψg ni Uw du triple vitrage, ni dans le projet ni dans le dossier ; cadre et portes restent des hypothèses', () => {
    const doc = docWith(A1, ['Double vitrage'], 'fr');
    const p = build(doc, 'fr');
    expect(asked(doc, p, 'fr', 'windows')).toBeDefined();
    expect(sized(p).length).toBeGreaterThan(0);
    for (const w of sized(p)) {
      expect(w.ug ?? null).toBeNull();
      expect(w.g).toBeNull();
      expect(w.psiG ?? null).toBeNull();
      expect(w.uw).toBeNull();
      expect(w.uf).toMatchObject({ from: 'default' });
      expect(w.geometry?.frameWidth).toMatchObject({ from: 'default' });
    }
    for (const d of p.model.constructions.filter((c) => c.category === 'door')) expect(d.u).toMatchObject({ from: 'default' });
    const dossier = JSON.stringify(buildDossier(p, doc.sheets, 'fr', { reading: doc.reading! }).sections.find((s) => s.key === 'windows'));
    expect(dossier).not.toMatch(/triple vitrage neuf/);
  });

  it('valider la question sans rien saisir n’inscrit rien comme « vous »', () => {
    const doc = docWith(A1, ['Double vitrage'], 'fr');
    const p = build(doc, 'fr');
    const done = applyDoubtAnswer(p, asked(doc, p, 'fr', 'windows')!, DOUBT_CONFIRM, 'fr');
    expect(done.answers.resolvedDoubts?.windows).toBe('user');
    expect(users(done.model.windowTypes)).toBe(0);
    expect(users(done.model.constructions.filter((c) => c.category === 'door'))).toBe(0);
    for (const w of done.model.windowTypes) expect(w.ug ?? null).toBeNull();
  });

  it('un Ug chiffré écrit : c’est la valeur des fenêtres, étiquetée « lu »', () => {
    const doc = docWith(A2, ['Zweifachverglasung', 'Ug = 1,1 W/m²K'], 'de');
    const p = build(doc, 'de');
    expect(asked(doc, p, 'de', 'windows')).toBeDefined();
    expect(sized(p).length).toBeGreaterThan(0);
    for (const w of sized(p)) {
      expect(w.ug).toMatchObject({ value: 1.1, from: 'plan' });
      expect(w.g).toBeNull();
      expect(w.uw).toBeNull();
    }
  });

  it('types de fenêtres refaits ensuite (hauteurs, nord) : ils ne reprennent pas le triple vitrage', () => {
    const doc = docWith(A1, ['Double vitrage'], 'fr');
    const p = build(doc, 'fr');
    const north = applyDoubtAnswer(p, { id: 'north', options: [], proposal: null } as unknown as Doubt, '90', 'fr');
    const next = { ...north, model: retypeExpertWindows(north.model, 'fr') };
    expect(sized(next).length).toBeGreaterThan(0);
    for (const w of sized(next)) {
      expect(w.ug ?? null).toBeNull();
      expect(w.g).toBeNull();
    }
  });
});

describe('carte de ventilation : le contrat champ par champ', () => {
  const setup = () => {
    const doc = documentFromTruth(truths.get(A1)!);
    const p = build(doc, 'fr');
    const card = cardOf(doc, p, 'fr', 'ventilation')!;
    expect(card.assumed).toBe(true);
    return { doc, p, card };
  };
  const stair = (doc: PlanDocument, p: Project): Project => applyDoubtAnswer(p, asked(doc, p, 'fr', 'an-unlabelled')!, 'include', 'fr');

  it('autre appareil, rendement et puissance laissés vides : vides, à l’utilisateur, jamais ceux d’un appareil de la gamme (même après un changement de An)', () => {
    const { doc, p, card } = setup();
    const done = applyDoubtAnswer(p, card, 'balanced-hr', 'fr', { ventilation: { ventilationUnit: 'Vallox MV 350', heatRecovery: null, fanPower: null } });
    expect(done.answers).toMatchObject({ ventilationUnit: 'Vallox MV 350', heatRecovery: null, fanPower: null });
    for (const k of ['ventilationUnit', 'heatRecovery', 'fanPower']) expect(done.answers.proposed?.[k], k).toBeUndefined();
    const later = stair(doc, done);
    expect(later.answers).toMatchObject({ ventilationUnit: 'Vallox MV 350', heatRecovery: null, fanPower: null });
  });

  it('autre appareil saisi seulement (rendement et puissance non touchés) : ils ne reprennent pas les valeurs du certificat d’un autre appareil', () => {
    const { p, card } = setup();
    const done = applyDoubtAnswer(p, card, 'balanced-hr', 'fr', { ventilation: { ventilationUnit: 'Vallox MV 350' } });
    expect(done.answers.heatRecovery ?? null).toBeNull();
    expect(done.answers.fanPower ?? null).toBeNull();
  });

  it('réponse d’avant (sans détail des champs) : un autre appareil ne reçoit pas les valeurs du certificat comme « vous »', () => {
    const { p, card } = setup();
    // Ce que fait l'interface d'avant : la désignation saisie posée comme réponse de l'utilisateur, rendement vide.
    const edited: Project = { ...p, answers: { ...p.answers, ventilationUnit: 'Vallox MV 350', proposed: Object.fromEntries(Object.entries(p.answers.proposed ?? {}).filter(([k]) => k !== 'ventilationUnit')) } };
    const done = applyDoubtAnswer(edited, card, 'balanced-hr', 'fr');
    expect(done.answers.heatRecovery ?? null).toBeNull();
    expect(done.answers.fanPower ?? null).toBeNull();
  });

  it('un autre appareil de la gamme choisi seul : appareil « vous », valeurs de SON certificat supposées, débit qui suit encore An', () => {
    const { doc, p, card } = setup();
    const done = applyDoubtAnswer(p, card, 'balanced-hr', 'fr', { ventilation: { ventilationUnit: 'Zehnder ComfoAir Q450' } });
    expect(done.answers.ventilationUnit).toBe('Zehnder ComfoAir Q450');
    expect(done.answers.proposed?.['ventilationUnit']).toBeUndefined();
    expect(done.answers).toMatchObject({ heatRecovery: 0.88, fanPower: 0.21 });
    expect(assumed(done, 'heatRecovery')).toBe(true);
    expect(done.answers.proposed!['heatRecovery']!.source).toMatch(/Appareil choisi par vous : Zehnder ComfoAir Q450/);
    expect(assumed(done, 'ventilationFlow')).toBe(true);
    const later = stair(doc, done);
    expect(an(later)).toBeGreaterThan(an(done));
    expect(later.answers.ventilationFlow).toBe(designAirFlow(an(later)));
    expect(later.answers.ventilationUnit).toBe('Zehnder ComfoAir Q450');
    expect(later.answers.heatRecovery).toBe(0.88);
  });

  it('un débit saisi : « vous », il ne bouge plus', () => {
    const { doc, p, card } = setup();
    const done = applyDoubtAnswer(p, card, 'balanced-hr', 'fr', { ventilation: { ventilationFlow: 150 } });
    expect(done.answers.ventilationFlow).toBe(150);
    expect(done.answers.proposed?.['ventilationFlow']).toBeUndefined();
    expect(stair(doc, done).answers.ventilationFlow).toBe(150);
  });

  it('valider sans rien toucher : rien ne devient « vous », le système compris (le débit suit An)', () => {
    const { doc, p, card } = setup();
    const done = applyDoubtAnswer(p, card, 'balanced-hr', 'fr', { ventilation: {} });
    // Le système non touché garde sa base : hypothèse (seul ce que l'utilisateur change devient « vous »).
    expect(assumed(done, 'ventilation')).toBe(true);
    for (const k of ['ventilationUnit', 'ventilationFlow', 'heatRecovery', 'fanPower', 'airtightness']) expect(assumed(done, k), k).toBe(true);
    expect(cardOf(doc, done, 'fr', 'ventilation', true)?.confirmed).toBe(true);
    const later = stair(doc, done);
    expect(later.answers.ventilationFlow).toBe(designAirFlow(an(later)));
  });

  it('un appareil vidé : il reste vide, rien n’y revient', () => {
    const { doc, p, card } = setup();
    const done = applyDoubtAnswer(p, card, 'balanced-hr', 'fr', { ventilation: { ventilationUnit: null } });
    expect(done.answers.ventilationUnit ?? '').toBe('');
    expect(done.answers.heatRecovery ?? null).toBeNull();
    expect(stair(doc, done).answers.ventilationUnit ?? '').toBe('');
  });

  it('rendement vidé sur l’appareil supposé : il reste vide après un changement de An (l’appareil, lui, suit le débit)', () => {
    const { doc, p, card } = setup();
    const done = applyDoubtAnswer(p, card, 'balanced-hr', 'fr', { ventilation: { heatRecovery: null } });
    expect(done.answers.heatRecovery ?? null).toBeNull();
    const later = stair(doc, done);
    expect(an(later)).toBeGreaterThan(an(done));
    expect(later.answers.ventilationFlow).toBe(designAirFlow(an(later)));
    expect(later.answers.heatRecovery ?? null).toBeNull();
    expect(later.answers.proposed?.['heatRecovery']).toBeUndefined();
    expect(later.answers.fanPower).toBe(0.24);
  });

  it('le modèle seul (« ComfoAir Q450 », sans le fabricant) désigne l’appareil de la gamme : valeurs de son certificat supposées', () => {
    const { p, card } = setup();
    const done = applyDoubtAnswer(p, card, 'balanced-hr', 'fr', { ventilation: { ventilationUnit: 'ComfoAir Q450' } });
    expect(done.answers).toMatchObject({ ventilationUnit: 'ComfoAir Q450', heatRecovery: 0.88, fanPower: 0.21 });
    expect(assumed(done, 'heatRecovery')).toBe(true);
  });
});

describe('vitrage : « UG » de sous-sol sur un plan neuf', () => {
  it.each(['Fenster UG 1,20', 'LH UG: 2,45', 'UG = 2,45'])('A2 + « %s » : aucun Ug « lu » sur les fenêtres, le triple vitrage reste supposé', (text) => {
    const doc = docWith(A2, [text], 'de');
    const p = build(doc, 'de');
    expect(asked(doc, p, 'de', 'windows')).toBeUndefined();
    expect(p.answers.windowGeneration).toBe('triple');
    expect(JSON.stringify(p.model.windowTypes)).not.toMatch(/"from":"plan"/);
  });

  it('A1 + « Fenster UG 1,20 » : aucun Ug « lu », rien d’écrit au dossier comme lu', () => {
    const doc = docWith(A1, ['Fenster UG 1,20'], 'fr');
    const p = build(doc, 'fr');
    for (const w of p.model.windowTypes) expect(w.ug?.from ?? 'default').not.toBe('plan');
    expect(JSON.stringify(buildDossier(p, doc.sheets, 'fr', { reading: doc.reading! }))).not.toMatch(/Fenster UG/);
  });
});

describe('débit hors de la plage certifiée de l’appareil', () => {
  it('petit logement : l’appareil proposé reste proposé, mais signalé (source, carte, fonction du moteur)', () => {
    const doc = documentFromTruth(truths.get(A2)!);
    const p = build(doc, 'de');
    expect(p.answers.ventilationFlow!).toBeLessThan(70);
    expect(p.answers.ventilationUnit).toBe('Zehnder ComfoAir Q350');
    const w = ventilationRangeWarning(p.answers, 'de');
    expect(w).toMatchObject({ range: 'below', flow: p.answers.ventilationFlow });
    expect(ventilationRangeWarning(p.answers, 'fr')!.text).toMatch(/sous la plage certifiée de Zehnder ComfoAir Q350 \(70 à 270 m³\/h\)/);
    expect(p.answers.proposed!['ventilationUnit']!.source).not.toMatch(/für \d+ m³\/h;|qui couvre/);
    expect(p.answers.proposed!['ventilationUnit']!.source).toMatch(/unter dem zertifizierten Bereich/);
    const card = cardOf(doc, p, 'de', 'ventilation')!;
    expect(card.details.join(' ')).toContain(w!.text);
    // Le même logement en français : jamais « qui couvre ».
    const fr = build(doc, 'fr');
    expect(fr.answers.proposed!['ventilationUnit']!.source).not.toMatch(/qui couvre/);
  });

  it('appareil choisi trop petit : « above » ; dans la plage : rien', () => {
    const doc = documentFromTruth(truths.get(A1)!);
    const p = build(doc, 'fr');
    expect(ventilationRangeWarning(p.answers, 'fr')).toBeNull();
    const card = cardOf(doc, p, 'fr', 'ventilation')!;
    const done = applyDoubtAnswer(p, card, 'balanced-hr', 'fr', { ventilation: { ventilationUnit: 'Zehnder ComfoAir Q350', ventilationFlow: 300 } });
    expect(ventilationRangeWarning(done.answers, 'fr')).toMatchObject({ range: 'above', flow: 300 });
    expect(done.answers.proposed!['heatRecovery']!.source).toMatch(/au-dessus de la plage certifiée/);
  });
});

describe('autres réponses aux hypothèses', () => {
  it('« VMC simple flux » corrigé en double flux sur un bâtiment neuf : appareil dimensionné par défaut, hypothèses', () => {
    const doc = docWith(A1, ['VMC simple flux'], 'fr');
    const p = build(doc, 'fr');
    const q = asked(doc, p, 'fr', 'ventilation')!;
    expect(q.contradiction).toMatch(/VMC simple flux/);
    const done = applyDoubtAnswer(p, q, 'balanced-hr', 'fr');
    expect(done.answers.ventilation).toBe('balanced-hr');
    expect(done.answers.ventilationUnit).toBe('Zehnder ComfoAir Q350');
    expect(done.answers.ventilationFlow).toBe(designAirFlow(an(done)));
    expect(done.answers).toMatchObject({ heatRecovery: 0.9, fanPower: 0.24, airtightness: 'class-a-with-ventilation' });
    for (const k of ['ventilationUnit', 'ventilationFlow', 'heatRecovery', 'fanPower', 'airtightness']) expect(assumed(done, k), k).toBe(true);
  });

  it('« je ne sais pas » sur une carte d’hypothèse : elle reste une hypothèse, sa carte reste, rien n’est « proposé par la lecture »', () => {
    const doc = documentFromTruth(truths.get(A1)!);
    const p = build(doc, 'fr');
    for (const id of ['ventilation', 'heating', 'windows']) {
      const done = applyDoubtAnswer(p, cardOf(doc, p, 'fr', id)!, DOUBT_UNKNOWN, 'fr');
      expect(done.answers.resolvedDoubts?.[id]).toBeUndefined();
      expect(cardOf(doc, done, 'fr', id)?.assumed, id).toBe(true);
      const key = id === 'ventilation' ? 'ventilation' : id === 'heating' ? 'heatGenerator' : 'windowGeneration';
      expect(assumed(done, key), id).toBe(true);
      expect(users(done)).toBe(users(p));
    }
  });

  it('fichier d’avant « settledAssumptions » : une hypothèse confirmée depuis sa carte reste modifiable, avec ou sans planche', () => {
    const doc = documentFromTruth(truths.get(A1)!);
    const p = build(doc, 'fr');
    const done = applyDoubtAnswer(p, cardOf(doc, p, 'fr', 'ventilation')!, DOUBT_CONFIRM, 'fr');
    const old = { ...done, answers: { ...done.answers } };
    delete old.answers.settledAssumptions;
    const reopened = parseProject(serializeProject(old));
    expect(cardOf(doc, reopened, 'fr', 'ventilation', true)?.confirmed).toBe(true);
    expect(collectAssumptionCards(undefined, reopened, [], 'fr', { confirmed: true }).find((d) => d.id === 'ventilation')?.confirmed).toBe(true);
  });

  it('neuf puis existant : les propositions de la LECTURE recouvertes par les hypothèses reviennent', () => {
    const doc = documentFromTruth(truths.get(A1)!);
    const p = build(doc, 'fr');
    expect(assumed(p, 'heatGenerator')).toBe(true);
    const direct = (() => {
      const d = documentFromTruth(truths.get(A1)!);
      d.reading!.titleBlock!.occasion = { value: 'existing', confidence: 0.9, evidence: [{ source: 'title-block' }] };
      return build(d, 'fr');
    })();
    const occasion = { id: 'occasion', options: [{ value: 'new' }, { value: 'existing' }], proposal: null } as unknown as Doubt;
    const back = applyDoubtAnswer(p, occasion, 'existing', 'fr', { reading: doc.reading, sheets: doc.sheets });
    for (const k of ['heatGenerator', 'hotWater', 'ventilation'] as const) {
      expect(back.answers[k], k).toEqual(direct.answers[k]);
      expect(assumed(back, k), k).toBe(false);
    }
    expect(back.answers.heatGenerator).toBe('heat-pump-air');
    expect(back.answers.proposed!['heatGenerator']!.confidence).toBeGreaterThan(0);
  });
});
