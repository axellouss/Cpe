/**
 * « Sauf si les plans contredisent » : ce que la planche ÉCRIT fait-il tomber l'hypothèse de construction neuve, et
 * laquelle ? Table de cas POSITIFS (la question est posée, avec ce qui a été lu) et NÉGATIFS (l'hypothèse reste, sa
 * carte aussi), en français et en allemand. Les textes sont écrits sur les planches synthétiques (données inventées)
 * et lus par le vrai vocabulaire (semantics/equipment).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Lang, PlanDocument, Project } from '../../src/core/types';
import {
  applyDoubtAnswer,
  buildAutoProject,
  collectAssumptionCards,
  collectDoubts,
  createEmptyProject,
  DOUBT_CONFIRM,
  DOUBT_UNKNOWN,
  type Doubt,
} from '../../src/engine';
import { buildDossier } from '../../src/export';
import { documentFromTruth, readPlancheTruth, writeTextsOnPlan, type PlancheName, type TextPlace, type Truth } from './auto-planche';

const truths = new Map<PlancheName, Truth>();
beforeAll(async () => {
  for (const name of ['planche_A1_archicad', 'planche_A2_de_titres_dessus'] as const) truths.set(name, await readPlancheTruth(name));
});

const A1 = 'planche_A1_archicad' as const; // porte « PAC » (dehors) et « Boiler » (local technique)
const A2 = 'planche_A2_de_titres_dessus' as const; // n'écrit aucune installation
const langOf = (name: PlancheName): Lang => (name.includes('A2') ? 'de' : 'fr');

interface Case {
  doc: PlanDocument;
  p: Project;
  lang: Lang;
  q: (id: string) => Doubt | undefined;
  card: (id: string) => Doubt | undefined;
}
function written(name: PlancheName, texts: readonly (string | { text: string; place: TextPlace })[]): Case {
  const lang = langOf(name);
  const doc = writeTextsOnPlan(documentFromTruth(truths.get(name)!), texts.map((x) => (typeof x === 'string' ? { text: x } : x)), lang);
  const p = buildAutoProject(doc, createEmptyProject(lang), lang).project;
  return {
    doc,
    p,
    lang,
    q: (id) => collectDoubts(doc.reading, p, doc.sheets, lang).find((d) => d.id === id),
    card: (id) => collectAssumptionCards(doc.reading, p, doc.sheets, lang).find((d) => d.id === id),
  };
}
const assumed = (p: Project, key: string): boolean => p.answers.proposed?.[key]?.assumption === 'new-build';

describe('chauffage : la planche nomme un autre générateur', () => {
  it.each([
    [A1, 'Chaudière gaz à condensation'],
    [A1, 'Chauffage gaz'],
    [A1, 'Chaudière à granulés'],
    [A1, 'Pellets'],
    [A1, 'Chauffage urbain'],
    [A1, 'Réseau de chaleur'],
    [A1, 'Mazout'],
    [A1, 'Chaudière bois'],
  ])('%s + « %s » à côté de « PAC » : deux générateurs, question qui cite les deux, rien de supposé ni de proposé', (name, text) => {
    const c = written(name, [text]);
    const q = c.q('heating');
    expect(q, text).toBeDefined();
    expect(q!.contradiction).toContain('« PAC »');
    expect(q!.contradiction).toContain(`« ${text} »`);
    expect(q!.proposal).toBeNull();
    expect(c.card('heating')).toBeUndefined();
    expect(assumed(c.p, 'heatGenerator')).toBe(false);
  });

  it.each([
    [A2, 'Gasheizung', 'gas-condensing'],
    [A2, 'Gaskessel', 'gas-condensing'],
    [A2, 'Gasbrennwerttherme', 'gas-condensing'],
    [A2, 'Ölheizung', 'oil-condensing'],
    [A2, 'Ölkessel', 'oil-condensing'],
    [A2, 'Pelletkessel', 'pellets'],
    [A2, 'Stückholzkessel', 'wood-logs'],
    [A2, 'Holzheizung', 'wood-logs'],
    [A2, 'Nahwärme', 'district-heating'],
    [A2, 'Fernwärme', 'district-heating'],
    [A2, 'Sole/Wasser-Wärmepumpe', 'heat-pump-ground'],
    [A2, 'Wasser/Wasser-Wärmepumpe', 'heat-pump-ground'],
    [A2, 'Erdwärme', 'heat-pump-ground'],
    [A1, 'PAC sol/eau', 'heat-pump-ground'],
    [A1, 'PAC eau/eau', 'heat-pump-ground'],
    [A1, 'Pompe à chaleur géothermique', 'heat-pump-ground'],
    [A1, 'Sonde géothermique', 'heat-pump-ground'],
  ])('%s + « %s » : question posée, %s proposé, jamais air/eau', (name, text, generator) => {
    const c = written(name, [text]);
    const q = c.q('heating');
    expect(q, text).toBeDefined();
    expect(q!.contradiction).toContain(text);
    expect(q!.proposal?.value).toBe(generator);
    expect(c.p.answers.heatGenerator).toBe(generator);
    expect(assumed(c.p, 'heatGenerator')).toBe(false);
  });

  it.each([
    [A2, 'Compteur gaz'],
    [A2, 'Raccordement gaz'],
    [A2, 'Arrivée gaz'],
    [A2, 'Gaszähler'],
    [A2, 'Hausanschluss Gas'],
    [A2, 'Gasleitung'],
    [A2, 'Heizraum'],
    [A1, 'Chaufferie'],
    [A1, 'PAC air/eau'],
    [A1, 'Aérothermie'],
    [A2, 'Luft/Wasser-Wärmepumpe'],
    [A2, 'LWWP'],
    [A2, 'WP'],
    [A1, 'Poêle à granulés'],
  ])('%s + « %s » : pas une contradiction, pompe à chaleur air/eau supposée, rien de « lu : chaudière »', (name, text) => {
    const c = written(name, [text]);
    expect(c.q('heating'), text).toBeUndefined();
    expect(c.card('heating')).toBeDefined();
    expect(c.p.answers.heatGenerator).toBe('heat-pump-air');
    expect(assumed(c.p, 'heatGenerator')).toBe(true);
    // Rien d'autre n'est « lu » ; le générateur ne l'est que si la planche écrit le type air/eau (« PAC air/eau »,
    // « LWWP ») — et jamais comme une chaudière.
    const { heatGenerator: gen, ...others } = c.p.answers.proposed ?? {};
    expect(JSON.stringify(others)).not.toMatch(/Lu sur la planche|Im Plan gelesen/);
    expect(gen?.source ?? '').not.toMatch(/chaudière|Kessel/i);
  });

  it('A1 + « Chauffage au sol » : pas une contradiction ; l’émission écrite est lue, le générateur reste supposé, rien de « lu : chaudière »', () => {
    const c = written(A1, ['Chauffage au sol']);
    expect(c.q('heating')).toBeUndefined();
    expect(c.card('heating')).toBeDefined();
    expect(c.p.answers.heatGenerator).toBe('heat-pump-air');
    expect(assumed(c.p, 'heatGenerator')).toBe(true);
    expect(c.p.answers.heatEmission).toBe('floor-heating');
    const { heatGenerator: gen, heatEmission: emission, ...others } = c.p.answers.proposed ?? {};
    // L'émission est écrite sur la planche : elle est lue ; rien d'autre ne l'est.
    expect(emission?.read).toBe(true);
    expect(emission?.source ?? '').toContain('Chauffage au sol');
    expect(JSON.stringify(others)).not.toMatch(/Lu sur la planche|Im Plan gelesen/);
    expect(gen?.source ?? '').not.toMatch(/chaudière|Kessel/i);
  });
});

describe('chauffage : la planche ne contredit que l’eau chaude ou le ballon', () => {
  it.each([
    [A1, 'Ballon ECS électrique 200 L', 'separate-electric'],
    [A1, 'ECS électrique', 'separate-electric'],
    [A1, 'Chauffe-eau instantané', 'separate-electric'],
    [A2, 'Elektro-Boiler', 'separate-electric'],
    [A2, 'E-Boiler', 'separate-electric'],
    [A2, 'Durchlauferhitzer', 'separate-electric'],
    [A2, 'Brauchwasser-Wärmepumpe', 'separate-heat-pump'],
  ])('%s + « %s » : question sur l’eau chaude ; générateur et émission restent supposés (proposés), l’eau chaude est lue', (name, text, hotWater) => {
    const c = written(name, [text]);
    const q = c.q('heating');
    expect(q, text).toBeDefined();
    expect(q!.contradiction).toContain(text);
    expect(q!.proposal?.value).toBe('heat-pump-air');
    expect(c.p.answers).toMatchObject({ heatGenerator: 'heat-pump-air', heatEmission: 'floor-heating', emissionTemps: '35/28', hotWater });
    for (const k of ['heatGenerator', 'heatEmission', 'emissionTemps']) expect(assumed(c.p, k), k).toBe(true);
    expect(assumed(c.p, 'hotWater')).toBe(false);
    expect(c.p.answers.proposed!['hotWater']!.source).toMatch(/Lu sur la planche|Im Plan gelesen/);
  });

  it('ballon dans un local non chauffé : la place du ballon est lue, la pompe à chaleur reste supposée', () => {
    const c = written(A2, [{ text: 'Boiler', place: 'unheated' }]);
    const q = c.q('heating')!;
    expect(q.contradiction).toMatch(/Boiler/);
    expect(q.proposal?.value).toBe('heat-pump-air');
    expect(c.p.answers).toMatchObject({ heatGenerator: 'heat-pump-air', hotWater: 'with-heating', hotWaterStorageInside: false });
    expect(assumed(c.p, 'heatGenerator')).toBe(true);
    expect(assumed(c.p, 'hotWater')).toBe(true);
    expect(assumed(c.p, 'hotWaterStorageInside')).toBe(false);
  });

  it.each([
    ['DOUBT_CONFIRM', DOUBT_CONFIRM],
    ['heat-pump-air', 'heat-pump-air'],
    ['DOUBT_UNKNOWN', DOUBT_UNKNOWN],
  ])('répondre %s : le générateur est tranché ; émission, températures et ballon supposés restent des HYPOTHÈSES, jamais « proposé par la lecture »', (_n, answer) => {
    const c = written(A1, ['Ballon ECS électrique 200 L']);
    const done = applyDoubtAnswer(c.p, c.q('heating')!, answer, c.lang, { reading: c.doc.reading, sheets: c.doc.sheets });
    expect(done.answers.heatGenerator).toBe('heat-pump-air');
    expect(assumed(done, 'heatGenerator')).toBe(false);
    for (const k of ['heatEmission', 'emissionTemps', 'hotWaterStorageInside']) expect(assumed(done, k), k).toBe(true);
    expect(done.answers).toMatchObject({ heatEmission: 'floor-heating', emissionTemps: '35/28', hotWaterStorageInside: true, hotWater: 'separate-electric' });
    expect(done.answers.proposed?.['hotWater']?.assumption).toBeUndefined();
    const dossier = buildDossier(done, c.doc.sheets, c.lang, { reading: c.doc.reading! });
    for (const k of ['heatEmission', 'emissionTemps', 'hotWaterStorageInside']) {
      const entry = dossier.assumptions.find((x) => x.key === `proposed:${k}`);
      expect(entry, k).toBeDefined();
      expect(entry!.group, k).toBe('new-build');
      expect(entry!.source, k).not.toMatch(/Proposé par la lecture/);
    }
  });

  it('deux générateurs écrits (« PAC » et « Chaudière gaz ») : aucun générateur retenu tant que la question n’est pas tranchée', () => {
    const c = written(A1, ['Chaudière gaz']);
    expect(c.q('heating')!.proposal).toBeNull();
    expect(c.p.answers.heatGenerator ?? null).toBeNull();
    expect(c.p.answers.proposed?.['heatGenerator']).toBeUndefined();
    const done = applyDoubtAnswer(c.p, c.q('heating')!, 'gas-condensing', c.lang, { reading: c.doc.reading, sheets: c.doc.sheets });
    expect(done.answers.heatGenerator).toBe('gas-condensing');
  });

  it.each([
    [A1, 'Unité extérieure PAC sur console'],
    [A1, 'PAC console murale'],
    [A1, 'PAC sonde extérieure'],
    [A2, 'WP Außeneinheit auf Konsole'],
  ])('%s + « %s » : pas sol/eau, la pompe à chaleur air/eau reste supposée, carte gardée', (name, text) => {
    const c = written(name, [text]);
    expect(c.q('heating'), text).toBeUndefined();
    expect(c.card('heating')).toBeDefined();
    expect(c.p.answers.heatGenerator).toBe('heat-pump-air');
    expect(assumed(c.p, 'heatGenerator')).toBe(true);
  });

  it.each([[A1, 'Chaudière existante à démonter'], [A2, 'Heizkessel Abbruch']])('%s + « %s » : pas un second générateur, pas de question', (name, text) => {
    const c = written(name, [text]);
    expect(c.q('heating'), text).toBeUndefined();
    expect(assumed(c.p, 'heatGenerator')).toBe(true);
  });

  it('répondre un autre générateur : l’émission d’une pompe à chaleur supposée est retirée (à choisir)', () => {
    const c = written(A1, ['Ballon ECS électrique 200 L']);
    const done = applyDoubtAnswer(c.p, c.q('heating')!, 'gas-condensing', c.lang);
    expect(done.answers.heatGenerator).toBe('gas-condensing');
    expect(assumed(done, 'heatEmission')).toBe(false);
  });
});

describe('vitrage : « UG » de sous-sol', () => {
  it.each(['UG 2,45', 'Raumhöhe UG 2,45', 'UG +2,45'])('A2 + « %s » : pas un Ug, le triple vitrage reste supposé', (text) => {
    const c = written(A2, [text]);
    expect(c.q('windows'), text).toBeUndefined();
    expect(c.card('windows')).toBeDefined();
    expect(c.p.answers.windowGeneration).toBe('triple');
  });
});

describe('ventilation : ce qui la contredit, ce qui ne la contredit pas', () => {
  it.each([
    [A1, 'Simple-flux'],
    [A1, 'VMC SF'],
    [A1, 'VMC simple-flux hygro'],
  ])('%s + « %s » : simple flux, question posée', (name, text) => {
    const c = written(name, [text]);
    const q = c.q('ventilation');
    expect(q, text).toBeDefined();
    expect(q!.proposal?.value).toBe('exhaust');
  });

  it.each([
    [A1, 'VMC DF'],
    [A1, 'VMC double-flux'],
    [A2, 'KWL mit WRG'],
    [A2, 'Komfortlüftung'],
    [A1, 'Stiebel Eltron WPL 25 A'],
    [A1, 'Vaillant aroTHERM plus 7'],
    [A1, 'Daikin Altherma 3 H'],
  ])('%s + « %s » : double flux supposée, appareil de la gamme, carte', (name, text) => {
    const c = written(name, [text]);
    expect(c.q('ventilation'), text).toBeUndefined();
    expect(c.card('ventilation')).toBeDefined();
    expect(c.p.answers.ventilationUnit).toMatch(/^Zehnder ComfoAir Q/);
  });

  it.each([
    ['Zehnder Q350', 'Zehnder ComfoAir Q350', 0.9],
    ['ComfoAir Q 450', 'Zehnder ComfoAir Q450', 0.88],
    ['Zehnder ComfoAir Q600', 'Zehnder ComfoAir Q600', 0.87],
  ])('A1 + « %s » : appareil de la gamme RETENU, lu (même plus grand que le dimensionnement), valeurs du certificat supposées', (text, unit, recovery) => {
    const c = written(A1, [text]);
    expect(c.q('ventilation'), text).toBeUndefined();
    expect(c.p.answers.ventilationUnit).toBe(unit);
    expect(assumed(c.p, 'ventilationUnit')).toBe(false);
    expect(c.p.answers.proposed!['ventilationUnit']!.source).toMatch(/Appareil écrit sur la planche/);
    expect(c.p.answers.heatRecovery).toBe(recovery);
    expect(assumed(c.p, 'heatRecovery')).toBe(true);
  });

  it('appareil de la gamme écrit, mais le débit du logement sort de sa plage : retenu, lu, et la question est posée', () => {
    // A2 : petit logement, débit de dimensionnement sous les 70 m³/h du Q350.
    const c = written(A2, ['Zehnder Q350']);
    const q = c.q('ventilation');
    expect(q).toBeDefined();
    expect(q!.contradiction).toMatch(/Zehnder Q350/);
    expect(c.p.answers.ventilationUnit).toBe('Zehnder ComfoAir Q350');
    expect(assumed(c.p, 'ventilationUnit')).toBe(false);
    expect(c.p.answers.heatRecovery).toBe(0.9);
    expect(assumed(c.p, 'heatRecovery')).toBe(true);
    expect(c.p.answers.proposed!['heatRecovery']!.source).toMatch(/unter dem zertifizierten Bereich/);
    expect(q!.details.join(' ')).toMatch(/außerhalb des Gerätebereichs/);
    // L'étanchéité d'un bâtiment neuf reste l'hypothèse d'usage, comme dans le cas nominal.
    expect(c.p.answers.airtightness).toBe('class-a-with-ventilation');
    expect(assumed(c.p, 'airtightness')).toBe(true);
  });

  it.each([
    [A1, 'Rue Paul Eyschen 12'],
    [A1, 'Paul Wurth 2'],
    [A1, 'Architecte Paul 2024'],
    [A2, 'Paul Wurth 2'],
  ])('%s + « %s » : pas un appareil de ventilation, la double flux et l’appareil de la gamme restent supposés', (name, text) => {
    const c = written(name, [text]);
    expect(c.q('ventilation'), text).toBeUndefined();
    expect(c.card('ventilation')).toBeDefined();
    expect(c.p.answers.ventilationUnit).toMatch(/^Zehnder ComfoAir Q/);
    expect(assumed(c.p, 'ventilationUnit')).toBe(true);
    expect(c.p.answers.heatRecovery).not.toBeNull();
  });
});
