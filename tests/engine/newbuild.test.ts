/**
 * Hypothèses de construction NEUVE (demande de l'utilisateur) : triple vitrage, pompe à chaleur air/eau qui fait
 * l'eau chaude avec un ballon dans le volume chauffé, ventilation double flux avec un appareil choisi d'après le débit
 * du logement — appliqués sans question, SAUF quand la planche dit autre chose. Documents tirés de la vérité des
 * planches synthétiques (données inventées) ; mentions ajoutées à la lecture pour chaque contradiction.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { ReadEquipment } from '../../src/core/reading';
import type { Lang, PlanDocument, Project } from '../../src/core/types';
import { centroid } from '../../src/core/geometry';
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
  VENTILATION_UNITS,
  type Doubt,
} from '../../src/engine';
import { parseProject, serializeProject } from '../../src/export';
import { documentFromTruth, readPlancheTruth, writeOnPlan, type PlancheName, type Truth } from './auto-planche';

const truths = new Map<PlancheName, Truth>();
beforeAll(async () => {
  for (const name of ['planche_A1_archicad', 'planche_A2_de_titres_dessus', 'planche_2pages', 'planche_sans_titres'] as const) truths.set(name, await readPlancheTruth(name));
});

const NB = ['heating', 'ventilation', 'windows'];
const langOf = (name: PlancheName): Lang => (name.includes('A2') ? 'de' : 'fr');
const docOf = (name: PlancheName, patch?: (doc: PlanDocument) => void): PlanDocument => {
  const doc = documentFromTruth(truths.get(name)!);
  patch?.(doc);
  return doc;
};
const build = (doc: PlanDocument, lang: Lang): Project => buildAutoProject(doc, createEmptyProject(lang), lang).project;
const asked = (doc: PlanDocument, p: Project, lang: Lang): Doubt[] => collectDoubts(doc.reading, p, doc.sheets, lang);
const cards = (doc: PlanDocument, p: Project, lang: Lang): Doubt[] => collectAssumptionCards(doc.reading, p, doc.sheets, lang);
const an = (p: Project, lang: Lang = 'fr'): number => deriveSheets(p, lang).totals.an;

describe('dimensionnement de la ventilation et choix de l’appareil', () => {
  it('débit = 0,35 × An × 2,5 m, arrondi ; 0 sans surface', () => {
    expect(designAirFlow(110)).toBe(96);
    expect(designAirFlow(120)).toBe(105);
    expect(designAirFlow(0)).toBe(0);
    expect(designAirFlow(Number.NaN)).toBe(0);
  });

  it('plus petit appareil qui couvre le débit, aux bornes de la gamme ; aucun au-delà', () => {
    const [q350, q450, q600] = VENTILATION_UNITS;
    expect(pickVentilationUnit(96)).toBe(q350);
    expect(pickVentilationUnit(q350!.maxFlow)).toBe(q350);
    expect(pickVentilationUnit(q350!.maxFlow + 1)).toBe(q450);
    expect(pickVentilationUnit(q450!.maxFlow)).toBe(q450);
    expect(pickVentilationUnit(q450!.maxFlow + 1)).toBe(q600);
    expect(pickVentilationUnit(q600!.maxFlow)).toBe(q600);
    expect(pickVentilationUnit(q600!.maxFlow + 1)).toBeNull();
    expect(pickVentilationUnit(0)).toBeNull();
  });
});

describe('construction neuve : hypothèses appliquées sans question', () => {
  it.each(['planche_A1_archicad', 'planche_A2_de_titres_dessus', 'planche_2pages'] as const)('%s : ni menuiseries, ni chauffage, ni ventilation à demander ; trois cartes', (name) => {
    const lang = langOf(name);
    const doc = docOf(name);
    const p = build(doc, lang);
    const a = p.answers;
    expect(asked(doc, p, lang).map((d) => d.id)).not.toEqual(expect.arrayContaining([expect.stringMatching(/^(windows|heating|ventilation)$/)]));
    const c = cards(doc, p, lang);
    expect(c.map((d) => d.id).sort()).toEqual(NB);
    for (const d of c) {
      expect(d.assumed).toBe(true);
      expect(d.contradiction ?? null).toBeNull();
      expect(d.question.length).toBeGreaterThan(0);
    }
    expect(a).toMatchObject({ windowGeneration: 'triple', heatGenerator: 'heat-pump-air', hotWater: 'with-heating', hotWaterStorageInside: true, heatEmission: 'floor-heating', emissionTemps: '35/28', ventilation: 'balanced-hr', airtightness: 'class-a-with-ventilation' });
    const flow = designAirFlow(an(p, lang));
    const unit = pickVentilationUnit(flow)!;
    expect(a.ventilationFlow).toBe(flow);
    expect(a.ventilationUnit).toBe(`${unit.maker} ${unit.model}`);
    expect(a.heatRecovery).toBe(unit.heatRecovery);
    expect(a.fanPower).toBe(unit.specificPower);
    // Des hypothèses, jamais des réponses de l'utilisateur.
    for (const k of ['windowGeneration', 'heatGenerator', 'hotWater', 'hotWaterStorageInside', 'ventilation', 'ventilationUnit', 'ventilationFlow', 'heatRecovery', 'fanPower', 'airtightness']) {
      expect(a.proposed?.[k]?.assumption, k).toBe('new-build');
    }
    expect(a.proposed!['ventilationFlow']!.confidence).toBe(0);
    expect(a.proposed!['windowGeneration']!.source).toBe(lang === 'de' ? 'Annahme für einen Neubau' : 'Hypothèse de construction neuve');
    expect(JSON.stringify(p)).not.toMatch(/"from":"user"/);
  });

  it('une mention qui confirme relève la confiance et se dit dans la source (« PAC », « triple vitrage », « VMC double flux »)', () => {
    const doc = docOf('planche_A1_archicad', (d) => {
      writeOnPlan(d, { topic: 'glazing', value: 'triple', raw: 'Triple vitrage' });
      writeOnPlan(d, { topic: 'ventilation', value: 'balanced-hr', raw: 'VMC double flux' });
    });
    const p = build(doc, 'fr');
    const a = p.answers.proposed!;
    expect(a['heatGenerator']!.confidence).toBeGreaterThan(0);
    // « PAC » ne dit pas le type (règle P10) : la source cite la mention et ce qu'elle ne dit pas.
    expect(a['heatGenerator']!.source).toMatch(/^Hypothèse de construction neuve : la planche écrit « PAC ».*, sans dire le type de pompe à chaleur$/);
    // « Triple vitrage » écrit tel quel : la génération des fenêtres est lue, et sa source le dit.
    expect(a['windowGeneration']!.source).toMatch(/^Lu sur la planche : « Triple vitrage »/);
    expect(a['windowGeneration']!.read).toBe(true);
    expect(a['ventilation']!.source).toMatch(/« VMC double flux »/);
    const vent = cards(doc, p, 'fr').find((d) => d.id === 'ventilation')!;
    expect(vent.details.join(' ')).toMatch(/Confirmé par la planche/);
    expect(vent.where?.page).toBe(1);
  });

  it('un bâtiment existant garde ses questions, sans carte', () => {
    const doc = docOf('planche_A1_archicad', (d) => {
      d.reading!.titleBlock!.occasion = { value: 'existing', confidence: 0.9, evidence: [{ source: 'title-block' }] };
    });
    const p = build(doc, 'fr');
    expect(p.answers.occasion).toBe('existing');
    expect(asked(doc, p, 'fr').map((d) => d.id)).toEqual(expect.arrayContaining(NB));
    expect(cards(doc, p, 'fr')).toEqual([]);
    expect(p.answers.windowGeneration).toBeNull();
    expect(p.answers.ventilationUnit ?? null).toBeNull();
  });

  it('« neuf ou existant » douteux : posé d’abord ; « neuf » applique les hypothèses, « existant » pose les questions', () => {
    const doc = docOf('planche_sans_titres');
    const p = build(doc, 'fr');
    const first = asked(doc, p, 'fr');
    const occasion = first.find((d) => d.id === 'occasion')!;
    expect(occasion).toBeDefined();
    expect(first.map((d) => d.id)).not.toEqual(expect.arrayContaining([expect.stringMatching(/^(windows|heating|ventilation)$/)]));
    expect(cards(doc, p, 'fr')).toEqual([]);
    const isNew = applyDoubtAnswer(p, occasion, 'new', 'fr');
    expect(isNew.answers.ventilationUnit).toBeTruthy();
    expect(asked(doc, isNew, 'fr').map((d) => d.id)).not.toEqual(expect.arrayContaining([expect.stringMatching(/^(windows|heating|ventilation)$/)]));
    expect(cards(doc, isNew, 'fr').map((d) => d.id).sort()).toEqual(NB);
    const existing = applyDoubtAnswer(p, occasion, 'existing', 'fr');
    expect(asked(doc, existing, 'fr').map((d) => d.id)).toEqual(expect.arrayContaining(NB));
    expect(cards(doc, existing, 'fr')).toEqual([]);
    // Neuf puis existant : les hypothèses sont retirées.
    const back = applyDoubtAnswer({ ...isNew, answers: { ...isNew.answers, resolvedDoubts: {} } }, occasion, 'existing', 'fr');
    expect(back.answers.ventilationUnit ?? null).toBeNull();
    expect(Object.values(back.answers.proposed ?? {}).some((x) => x.assumption === 'new-build')).toBe(false);
  });
});

describe('le débit et l’appareil suivent An tant que la ventilation est une hypothèse', () => {
  it('réponse sur l’escalier : le débit suit la nouvelle surface', () => {
    const doc = docOf('planche_A1_archicad');
    const p = build(doc, 'fr');
    const q = asked(doc, p, 'fr').find((d) => d.id === 'an-unlabelled')!;
    const next = applyDoubtAnswer(p, q, 'include', 'fr');
    expect(an(next)).toBeGreaterThan(an(p));
    expect(next.answers.ventilationFlow).toBe(designAirFlow(an(next)));
    expect(next.answers.proposed!['ventilationFlow']!.source).toContain(String(Math.round(an(next))).slice(0, 2));
  });

  it('grand logement : appareil plus grand ; hors gamme : plus d’appareil et la question est posée', () => {
    const doc = docOf('planche_A1_archicad');
    const p = build(doc, 'fr');
    const sized = (total: number): Project => {
      const n = p.model.storeys.length;
      return followNewBuildAssumptions({ ...p, model: { ...p.model, storeys: p.model.storeys.map((s) => ({ ...s, netAreaOverride: { value: total / n, from: 'plan' as const } })) } }, 'fr');
    };
    const big = sized(400);
    expect(big.answers.ventilationFlow).toBe(designAirFlow(an(big)));
    expect(big.answers.ventilationUnit).toBe('Zehnder ComfoAir Q600');
    expect(big.answers.heatRecovery).toBe(VENTILATION_UNITS[2]!.heatRecovery);
    const huge = sized(700);
    expect(huge.answers.ventilationUnit ?? null).toBeNull();
    expect(huge.answers.heatRecovery ?? null).toBeNull();
    const q = asked(doc, huge, 'fr').find((d) => d.id === 'ventilation');
    expect(q).toBeDefined();
    expect(q!.details[0]).toMatch(/au-delà de la gamme proposée par défaut \(jusqu’à 460 m³\/h\)/);
    expect(cards(doc, huge, 'fr').map((d) => d.id)).not.toContain('ventilation');
    // Revenu dans la gamme : l'appareil revient.
    expect(followNewBuildAssumptions(huge, 'fr').answers.ventilationUnit ?? null).toBeNull();
    expect(sized(110).answers.ventilationUnit).toBe('Zehnder ComfoAir Q350');
  });

  it('ventilation confirmée par l’utilisateur : elle ne suit plus An', () => {
    const doc = docOf('planche_A1_archicad');
    const p = build(doc, 'fr');
    const card = cards(doc, p, 'fr').find((d) => d.id === 'ventilation')!;
    const ok = applyDoubtAnswer(p, card, DOUBT_CONFIRM, 'fr');
    const flow = ok.answers.ventilationFlow;
    const q = asked(doc, ok, 'fr').find((d) => d.id === 'an-unlabelled')!;
    expect(applyDoubtAnswer(ok, q, 'include', 'fr').answers.ventilationFlow).toBe(flow);
  });
});

/** Planche neuve A1 (fr) ou A2 (de) avec une mention ajoutée ; rend la question posée. */
function contradicted(id: 'windows' | 'heating' | 'ventilation', name: PlancheName, patch: (doc: PlanDocument) => void): { doc: PlanDocument; p: Project; d: Doubt } {
  const lang = langOf(name);
  const doc = docOf(name, patch);
  const p = build(doc, lang);
  const d = asked(doc, p, lang).find((x) => x.id === id);
  if (!d) throw new Error(`${id} non posée`);
  expect(cards(doc, p, lang).map((x) => x.id)).not.toContain(id);
  expect(d.assumed ?? false).toBe(false);
  return { doc, p, d };
}

const equip = (doc: PlanDocument, e: Omit<ReadEquipment, 'viewId' | 'page' | 'at' | 'outside'> & Partial<ReadEquipment>): void => {
  const v = doc.reading!.views.find((x) => x.kind === 'floor-plan')!;
  doc.reading!.equipment.push({ viewId: v.id, page: v.page, at: centroid([{ x: v.box.minX, y: v.box.minY }, { x: v.box.maxX, y: v.box.maxY }]), outside: false, ...e });
};

describe('contradictions lues sur la planche : la question est posée, avec ce que dit la planche', () => {
  it.each([
    ['planche_A1_archicad', 'Double vitrage', /double vitrage, pas triple vitrage/],
    ['planche_A2_de_titres_dessus', 'Zweifachverglasung', /Zweifachverglasung, keine Dreifachverglasung/],
  ] as const)('menuiseries %s : « %s »', (name, raw, text) => {
    const { p, d } = contradicted('windows', name, (doc) => writeOnPlan(doc, { topic: 'glazing', value: 'double', raw }));
    expect(d.contradiction).toMatch(text);
    expect(d.contradiction).toContain(raw);
    expect(d.proposal).toBeNull();
    expect(p.answers.windowGeneration).toBe('double-lowe');
    expect(p.answers.proposed!['windowGeneration']!.assumption).toBeUndefined();
    expect(d.where?.page).toBe(1);
  });

  it.each([
    ['planche_A1_archicad', 'ug', 1.1, 'Ug = 1,1 W/m²K', /Ug 1,10/],
    // Un Uw compatible avec un triple vitrage (0,90) le confirme désormais : seul un Uw qui en sort le contredit.
    ['planche_A2_de_titres_dessus', 'uw', 1.4, 'Uw = 1,40', /Uw 1,40/],
  ] as const)('valeur écrite %s : %s', (name, value, number, raw, text) => {
    const { d } = contradicted('windows', name, (doc) => writeOnPlan(doc, { topic: 'glazing', value, number, raw }));
    expect(d.contradiction).toMatch(text);
  });

  it('Ug écrit égal à la valeur d’usage : il confirme', () => {
    const doc = docOf('planche_A1_archicad', (x) => writeOnPlan(x, { topic: 'glazing', value: 'ug', number: 0.5, raw: 'Ug = 0,5' }));
    const p = build(doc, 'fr');
    expect(cards(doc, p, 'fr').map((x) => x.id)).toContain('windows');
    // Un Ug ne dit pas le vitrage (règle P10) : la source cite « Ug = 0,5 » et dit que le vitrage reste supposé.
    expect(p.answers.proposed!['windowGeneration']!.source).toMatch(/la planche écrit « Ug = 0,5 ».*, sans dire le vitrage$/);
  });

  it.each([
    ['planche_A1_archicad', 'VMC simple flux', 'exhaust', /simple flux/],
    ['planche_A2_de_titres_dessus', 'Abluftanlage', 'exhaust', /Abluftanlage ohne Wärmerückgewinnung/],
    ['planche_A1_archicad', 'Ventilation naturelle', 'windows', /ventilation naturelle/],
    ['planche_A2_de_titres_dessus', 'Fensterlüftung', 'windows', /Fensterlüftung, keine Lüftungsanlage/],
  ] as const)('ventilation %s : « %s »', (name, raw, value, text) => {
    const { p, d } = contradicted('ventilation', name, (doc) => writeOnPlan(doc, { topic: 'ventilation', value, raw }));
    expect(d.contradiction).toMatch(text);
    expect(d.proposal?.value).toBe(value);
    expect(p.answers.ventilation).toBe(value);
    expect(p.answers.ventilationUnit ?? null).toBeNull();
  });

  it.each([
    ['planche_A1_archicad', 'Vallox MV 350', /autre appareil de ventilation : « Vallox MV 350 »/],
    ['planche_A2_de_titres_dessus', 'Helios KWL EC 370', /anderes Lüftungsgerät: „Helios KWL EC 370“/],
  ] as const)('autre appareil nommé %s : « %s »', (name, raw, text) => {
    const { p, d } = contradicted('ventilation', name, (doc) => writeOnPlan(doc, { topic: 'ventilation', value: 'unit', raw }));
    expect(d.contradiction).toMatch(text);
    expect(d.proposal?.value).toBe('balanced-hr');
    expect(p.answers.ventilationUnit).toBe(raw);
    expect(p.answers.heatRecovery ?? null).toBeNull();
  });

  it('appareil de la gamme nommé : il est pris, sans question', () => {
    const doc = docOf('planche_A1_archicad', (x) => writeOnPlan(x, { topic: 'ventilation', value: 'unit', raw: 'Zehnder ComfoAir Q450' }));
    const p = build(doc, 'fr');
    expect(asked(doc, p, 'fr').map((x) => x.id)).not.toContain('ventilation');
    expect(p.answers.ventilationUnit).toBe('Zehnder ComfoAir Q450');
    expect(p.answers.heatRecovery).toBe(VENTILATION_UNITS[1]!.heatRecovery);
    expect(p.answers.proposed!['ventilationUnit']!.source).toMatch(/Appareil écrit sur la planche/);
    expect(cards(doc, p, 'fr').map((x) => x.id)).toContain('ventilation');
  });

  it.each([
    // Un seul libellé par générateur, partout (le même qu'au dossier).
    ['planche_A1_archicad', 'Sondes géothermiques', /pompe à chaleur géothermique \(sol\/eau\)/],
    ['planche_A2_de_titres_dessus', 'Erdwärmesonde', /Erdwärmepumpe \(Sole\/Wasser\)/],
  ] as const)('générateur %s : « %s »', (name, raw, text) => {
    const { d } = contradicted('heating', name, (doc) => writeOnPlan(doc, { topic: 'heating', value: 'heat-pump-ground', raw }));
    expect(d.contradiction).toMatch(text);
    expect(d.proposal?.value).toBe('heat-pump-ground');
  });

  it.each([
    ['planche_A1_archicad', 'Chaudière gaz', /chaudière gaz à condensation, pas une pompe à chaleur air\/eau/],
    ['planche_A2_de_titres_dessus', 'Gas-Brennwerttherme', /Gas-Brennwertkessel, keine Luft-Wasser-Wärmepumpe/],
  ] as const)('chaudière gaz écrite %s : « %s »', (name, raw, text) => {
    const { d } = contradicted('heating', name, (doc) => {
      doc.reading!.equipment = doc.reading!.equipment.filter((e) => e.kind !== 'heat-pump');
      equip(doc, { kind: 'gas', raw });
      doc.reading!.systems = { heatGenerator: { value: 'gas-condensing', confidence: 0.55, evidence: [], doubt: null }, hotWater: null, ventilation: null, photovoltaic: null, solarThermal: null };
    });
    expect(d.contradiction).toMatch(text);
    expect(d.proposal?.value).toBe('gas-condensing');
  });

  it.each([
    ['planche_A1_archicad', 'Poêle à bois', /aucune pompe à chaleur : est-ce le chauffage principal/],
    ['planche_A2_de_titres_dessus', 'Kaminofen', /keine Wärmepumpe: Ist das die Hauptheizung/],
  ] as const)('poêle sans pompe à chaleur %s : « %s »', (name, raw, text) => {
    const { d } = contradicted('heating', name, (doc) => {
      doc.reading!.equipment = doc.reading!.equipment.filter((e) => e.kind !== 'heat-pump');
      if (doc.reading!.systems) doc.reading!.systems.heatGenerator = null;
      writeOnPlan(doc, { topic: 'heating', value: 'stove', raw });
    });
    expect(d.contradiction).toMatch(text);
  });

  it('un poêle avec une pompe à chaleur écrite ne contredit rien', () => {
    const doc = docOf('planche_A1_archicad', (x) => writeOnPlan(x, { topic: 'heating', value: 'stove', raw: 'Poêle à bois' }));
    expect(asked(doc, build(doc, 'fr'), 'fr').map((x) => x.id)).not.toContain('heating');
  });

  it.each([
    ['planche_A1_archicad', 'electric', 'Chauffe-eau électrique', /chauffe-eau électrique/, 'separate-electric'],
    ['planche_A2_de_titres_dessus', 'electric', 'Durchlauferhitzer', /Elektro-Warmwasserbereiter/, 'separate-electric'],
    ['planche_A1_archicad', 'heat-pump-water-heater', 'Chauffe-eau thermodynamique', /chauffe-eau thermodynamique/, 'separate-heat-pump'],
    ['planche_A2_de_titres_dessus', 'heat-pump-water-heater', 'Brauchwasser-Wärmepumpe', /Warmwasser-Wärmepumpe/, 'separate-heat-pump'],
  ] as const)('eau chaude %s : « %s »', (name, value, raw, text, hotWater) => {
    const { p, d } = contradicted('heating', name, (doc) => writeOnPlan(doc, { topic: 'hot-water', value, raw }));
    expect(d.contradiction).toMatch(text);
    expect(p.answers.hotWater).toBe(hotWater);
  });

  it.each([
    ['planche_A1_archicad', 'Capteurs solaires', /capteurs solaires thermiques/],
    ['planche_A2_de_titres_dessus', 'Solarthermie', /Solarthermie/],
  ] as const)('capteurs solaires thermiques %s : « %s »', (name, raw, text) => {
    const { d } = contradicted('heating', name, (doc) => equip(doc, { kind: 'solar-thermal', raw }));
    expect(d.contradiction).toMatch(text);
  });

  it('ballon dessiné dans le garage (non chauffé) : la question est posée, ballon hors du volume chauffé proposé', () => {
    const { p, d } = contradicted('heating', 'planche_A1_archicad', (doc) => {
      const sheet = doc.sheets.find((s) => s.detected.rooms.some((r) => r.name === 'Garage'))!;
      const garage = sheet.detected.rooms.find((r) => r.name === 'Garage')!;
      const view = doc.reading!.views.find((v) => v.sheetId === sheet.id)!;
      doc.reading!.equipment.push({ kind: 'hot-water-tank', raw: 'Boiler', viewId: view.id, outside: false, page: view.page, at: centroid(garage.polygon!) });
      doc.reading!.equipment = doc.reading!.equipment.filter((e) => !(e.kind === 'hot-water-tank' && e.viewId === null));
    });
    expect(d.contradiction).toMatch(/Le ballon « Boiler » est dessiné dans un local non chauffé \(Garage\)/);
    expect(p.answers.hotWaterStorageInside).toBe(false);
  });

  it('ballon hors du contour chauffé (allemand)', () => {
    const { d } = contradicted('heating', 'planche_A2_de_titres_dessus', (doc) => {
      const view = doc.reading!.views.find((v) => v.kind === 'floor-plan' && v.sheetId && doc.sheets.find((s) => s.id === v.sheetId)?.detected.heatedOutline)!;
      doc.reading!.equipment.push({ kind: 'hot-water-tank', raw: 'Warmwasserspeicher', viewId: view.id, outside: true, page: view.page, at: { x: view.box.minX + 1, y: view.box.minY + 1 } });
    });
    expect(d.contradiction).toMatch(/Speicher „Warmwasserspeicher“ ist außerhalb des beheizten Volumens/);
  });
});

describe('réponse sur une carte d’hypothèse', () => {
  it('confirmer : les valeurs passent à l’utilisateur, la carte disparaît et ne revient pas', () => {
    const doc = docOf('planche_A1_archicad');
    let p = build(doc, 'fr');
    for (const id of NB) {
      const card = cards(doc, p, 'fr').find((d) => d.id === id)!;
      p = applyDoubtAnswer(p, card, DOUBT_CONFIRM, 'fr');
      expect(p.answers.resolvedDoubts?.[id]).toBe('user');
      expect(cards(doc, p, 'fr').map((d) => d.id)).not.toContain(id);
      expect(asked(doc, p, 'fr').map((d) => d.id)).not.toContain(id);
    }
    expect(cards(doc, p, 'fr')).toEqual([]);
    const proposed = p.answers.proposed ?? {};
    for (const k of ['windowGeneration', 'heatGenerator', 'hotWater', 'hotWaterStorageInside', 'heatEmission', 'emissionTemps', 'ventilation', 'ventilationUnit', 'ventilationFlow', 'heatRecovery', 'fanPower', 'airtightness']) expect(proposed[k], k).toBeUndefined();
    const used = new Set(deriveSheets(p, 'fr').envelope.map((r) => r.windowTypeId).filter((x) => x !== null));
    expect(used.size).toBeGreaterThan(0);
    expect(p.model.windowTypes.filter((w) => used.has(w.id)).every((w) => w.ug?.from === 'user')).toBe(true);
  });

  it('modifier : un autre générateur retire l’émission d’une pompe à chaleur ; une autre ventilation retire l’appareil', () => {
    const doc = docOf('planche_A1_archicad');
    const p = build(doc, 'fr');
    const heat = applyDoubtAnswer(p, cards(doc, p, 'fr').find((d) => d.id === 'heating')!, 'gas-condensing', 'fr');
    expect(heat.answers.heatGenerator).toBe('gas-condensing');
    expect(heat.answers.heatEmission).toBeNull();
    expect(heat.answers.emissionTemps).toBeNull();
    expect(heat.answers.hotWater).toBe('with-heating');
    expect(heat.answers.proposed!['hotWater']!.assumption).toBe('new-build');
    const vent = applyDoubtAnswer(p, cards(doc, p, 'fr').find((d) => d.id === 'ventilation')!, 'exhaust', 'fr');
    expect(vent.answers.ventilation).toBe('exhaust');
    expect(vent.answers.ventilationUnit ?? null).toBeNull();
    expect(vent.answers.heatRecovery ?? null).toBeNull();
    expect(vent.answers.ventilationFlow).toBe(p.answers.ventilationFlow);
    expect(cards(doc, vent, 'fr').map((d) => d.id)).not.toContain('ventilation');
    expect(asked(doc, vent, 'fr').map((d) => d.id)).not.toContain('ventilation');
    const windows = applyDoubtAnswer(p, cards(doc, p, 'fr').find((d) => d.id === 'ventilation')!, 'windows', 'fr');
    expect(windows.answers.ventilationFlow ?? null).toBeNull();
    expect(windows.answers.airtightness ?? null).toBeNull();
  });
});

describe('fichier de projet', () => {
  it('aller-retour : les hypothèses restent des hypothèses, cartes identiques, même sans la planche', () => {
    const doc = docOf('planche_A1_archicad');
    const p = build(doc, 'fr');
    const back = parseProject(serializeProject(p));
    expect(back.answers.proposed).toEqual(p.answers.proposed);
    expect(back.answers.ventilationUnit).toBe(p.answers.ventilationUnit);
    expect(cards(doc, back, 'fr').map((d) => d.id)).toEqual(cards(doc, p, 'fr').map((d) => d.id));
    // Rouvert sans la planche : les hypothèses restent des cartes, aucune question ne revient.
    expect(collectAssumptionCards(undefined, back, [], 'fr').map((d) => d.id).sort()).toEqual(NB);
    expect(collectDoubts(undefined, back, [], 'fr').map((d) => d.id)).not.toEqual(expect.arrayContaining([expect.stringMatching(/^(windows|heating|ventilation)$/)]));
  });
});
