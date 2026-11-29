/**
 * Finitions du moteur : une valeur VIDÉE par l'utilisateur ne revient jamais ; un Uw pré-calculé ne survit pas à un
 * Ug ou un Uf vidé ou changé ; un Ug ou un Uw écrit compatible avec le triple vitrage le confirme (valeur lue, le
 * reste en hypothèse) ; un générateur existant ou à déposer n'est pas celui du projet neuf ; un appareil de la gamme
 * reconnu sous toutes ses formes. Planches synthétiques (données inventées), textes lus par le vrai vocabulaire.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Lang, PlanDocument, Project, WindowType } from '../../src/core/types';
import {
  applyDoubtAnswer,
  buildAutoProject,
  collectAssumptionCards,
  collectDoubts,
  createEmptyProject,
  deriveSheets,
  DOUBT_CONFIRM,
  followNewBuildAssumptions,
  ventilationUnitByName,
  type Doubt,
} from '../../src/engine';
import { buildDossier, parseProject, serializeProject } from '../../src/export';
import { documentFromTruth, readPlancheTruth, writeTextsOnPlan, type PlancheName, type Truth } from './auto-planche';

const truths = new Map<PlancheName, Truth>();
beforeAll(async () => {
  for (const name of ['planche_A1_archicad', 'planche_A2_de_titres_dessus'] as const) truths.set(name, await readPlancheTruth(name));
});
const A1 = 'planche_A1_archicad' as const; // porte « PAC » (dehors) et « Boiler »
const A2 = 'planche_A2_de_titres_dessus' as const; // n'écrit aucune installation
const langOf = (name: PlancheName): Lang => (name.includes('A2') ? 'de' : 'fr');

interface Case {
  doc: PlanDocument;
  p: Project;
  lang: Lang;
  q: (id: string, project?: Project) => Doubt | undefined;
  card: (id: string, project?: Project) => Doubt | undefined;
}
function written(name: PlancheName, texts: readonly string[] = []): Case {
  const lang = langOf(name);
  const doc = writeTextsOnPlan(documentFromTruth(truths.get(name)!), texts.map((text) => ({ text })), lang);
  const p = buildAutoProject(doc, createEmptyProject(lang), lang).project;
  return {
    doc,
    p,
    lang,
    q: (id, project = p) => collectDoubts(doc.reading, project, doc.sheets, lang).find((d) => d.id === id),
    card: (id, project = p) => collectAssumptionCards(doc.reading, project, doc.sheets, lang, { confirmed: true }).find((d) => d.id === id),
  };
}
const assumed = (p: Project, key: string): boolean => p.answers.proposed?.[key]?.assumption === 'new-build';
/** Surfaces des pièces multipliées : le débit de dimensionnement suit (An). */
const scaled = (p: Project, f: number): Project => ({
  ...p,
  model: { ...p.model, storeys: p.model.storeys.map((s) => ({ ...s, rooms: s.rooms.map((r) => ({ ...r, area: { ...r.area, value: r.area.value * f } })) })) },
});
const reopened = (p: Project): Project => parseProject(serializeProject(p));
const ventilationSheet = (c: Case, p: Project) => {
  const s = buildDossier(p, c.doc.sheets, c.lang, { reading: c.doc.reading }).sections.find((x) => x.key === 'ventilation')!;
  return Object.fromEntries(s.fields.map((f) => [f.key, f.value.text]));
};
const answerCard = (c: Case, fields: Record<string, unknown>, p: Project = c.p): Project =>
  applyDoubtAnswer(p, c.card('ventilation', p)!, 'balanced-hr', c.lang, { reading: c.doc.reading, sheets: c.doc.sheets, ventilation: fields });

describe('valeur vidée par l’utilisateur : jamais remplie de nouveau', () => {
  it.each([A1, A2])('%s : rendement vidé, appareil retiré (débit hors de la gamme) puis revenu : le rendement reste vide', (name) => {
    const c = written(name);
    const cleared = answerCard(c, { heatRecovery: null });
    expect(cleared.answers.heatRecovery).toBeNull();
    const big = followNewBuildAssumptions(scaled(cleared, 10), c.lang);
    expect(big.answers.ventilationUnit ?? null).toBeNull(); // hors de la gamme : l'appareil est retiré
    const back = followNewBuildAssumptions(scaled(big, 0.1), c.lang);
    expect(back.answers.ventilationUnit).toBe('Zehnder ComfoAir Q350');
    expect(back.answers.heatRecovery ?? null).toBeNull();
    expect(back.answers.fanPower).toBe(0.24); // non vidée : celle du certificat, hypothèse
    expect(assumed(back, 'fanPower')).toBe(true);
    // Ni dans les exports, ni après réouverture.
    const again = reopened(back);
    expect(again.answers.heatRecovery ?? null).toBeNull();
    expect(ventilationSheet(c, again)['recovery']).toBe('');
  });

  // Décision de raccord : la marque « vidé » de la puissance valait pour l'ancien appareil ; un AUTRE appareil de la
  // gamme choisi la lève, et la puissance de son certificat s'applique comme hypothèse (jamais « vous »).
  it.each([A1, A2])('%s : puissance vidée, puis un autre appareil de la gamme choisi : la puissance de son certificat revient, en hypothèse', (name) => {
    const c = written(name);
    const cleared = answerCard(c, { fanPower: null });
    expect(cleared.answers.fanPower ?? null).toBeNull();
    const changed = answerCard(c, { ventilationUnit: 'Zehnder ComfoAir Q450' }, cleared);
    expect(changed.answers.ventilationUnit).toBe('Zehnder ComfoAir Q450');
    expect(changed.answers.heatRecovery).toBe(0.88); // non vidé : celui du certificat du nouvel appareil
    expect(changed.answers.fanPower).toBe(0.21);
    expect(assumed(changed, 'fanPower')).toBe(true);
    // Le même appareil choisi de nouveau ne lève rien : la puissance vidée reste vide.
    const again = answerCard(c, { fanPower: null }, changed);
    expect(answerCard(c, { ventilationUnit: 'Zehnder ComfoAir Q450' }, again).answers.fanPower ?? null).toBeNull();
  });

  it('appareil vidé, débit encore supposé : aucun appareil ne revient, à l’écran, dans le dossier ni après réouverture', () => {
    const c = written(A1);
    const cleared = answerCard(c, { ventilationUnit: null });
    const after = followNewBuildAssumptions(scaled(cleared, 1.3), c.lang);
    expect(assumed(after, 'ventilationFlow')).toBe(true);
    expect(after.answers.ventilationUnit || null).toBeNull();
    // Fichier dont l'appareil vidé est enregistré null (autre écriture du vide) : la marque suffit.
    const asNull = reopened({ ...after, answers: { ...after.answers, ventilationUnit: null } });
    const shown = ventilationSheet(c, asNull);
    expect(shown['unit']).toBe('');
    expect(shown['recovery']).toBe('');
    expect(followNewBuildAssumptions(scaled(asNull, 1.1), c.lang).answers.ventilationUnit ?? null).toBeNull();
  });

  it('une valeur saisie ensuite par l’utilisateur l’emporte sur la marque', () => {
    const c = written(A1);
    const cleared = answerCard(c, { heatRecovery: null });
    const given = answerCard(c, { heatRecovery: 0.85 }, cleared);
    expect(given.answers.heatRecovery).toBe(0.85);
    expect(given.answers.proposed?.['heatRecovery']).toBeUndefined();
    expect(given.answers.clearedByUser ?? []).not.toContain('heatRecovery');
  });
});

describe('Uw pré-calculé : jamais périmé', () => {
  const typed = (p: Project): WindowType => p.model.windowTypes.find((w) => w.geometry && w.ug && w.uf)!;
  const withType = (p: Project, id: string, patch: Partial<WindowType>): Project => ({
    ...p,
    model: { ...p.model, windowTypes: p.model.windowTypes.map((w) => (w.id === id ? { ...w, ...patch } : w)) },
  });
  const derivedUw = (p: Project, lang: Lang, id: string) => deriveSheets(p, lang).windows.find((w) => w.windowTypeId === id)?.uw ?? null;

  it.each([A1, A2])('%s : Uf vidé, l’ancien Uw ne survit pas (relevés, puis validation de la carte)', (name) => {
    const c = written(name);
    const w = typed(c.p);
    expect(w.uw).not.toBeNull();
    const emptied = withType(c.p, w.id, { uf: null }); // l'ancien Uw reste enregistré
    expect(derivedUw(emptied, c.lang, w.id)).toBeNull();
    const confirmed = applyDoubtAnswer(emptied, c.card('windows', emptied)!, DOUBT_CONFIRM, c.lang, { reading: c.doc.reading, sheets: c.doc.sheets });
    expect(confirmed.model.windowTypes.find((x) => x.id === w.id)!.uw).toBeNull();
  });

  it.each([A1, A2])('%s : Ug changé, le Uw est refait avec la nouvelle valeur', (name) => {
    const c = written(name);
    const w = typed(c.p);
    const old = w.uw!.value;
    const changed = withType(c.p, w.id, { ug: { value: 0.7, from: 'user' } });
    const uw = derivedUw(changed, c.lang, w.id);
    expect(uw).not.toBeNull();
    expect(uw!.value).toBeGreaterThan(old);
  });

  it('la marque du pré-calcul ne dépend ni de la langue ni de la note, et survit au fichier de projet', () => {
    const c = written(A2);
    const w = typed(c.p);
    expect(w.uw!.precalculated).toBe(true);
    const noted = withType(c.p, w.id, { uw: { value: 0.65, from: 'calc', note: 'Vorberechnung', precalculated: true }, uf: null });
    expect(derivedUw(noted, c.lang, w.id)).toBeNull();
    const back = reopened(c.p);
    expect(back.model.windowTypes.find((x) => x.id === w.id)!.uw!.precalculated).toBe(true);
  });

  it('un Uw ÉCRIT sur la planche reste la valeur, lue, même sans Ug', () => {
    const c = written(A1, ['Uw = 1,4 W/(m²K)']);
    const w = c.p.model.windowTypes.find((x) => x.geometry)!;
    expect(w.uw).toMatchObject({ value: 1.4, from: 'plan' });
    expect(derivedUw(c.p, c.lang, w.id)).toMatchObject({ value: 1.4, from: 'plan' });
    const table = buildDossier(c.p, c.doc.sheets, c.lang, { reading: c.doc.reading }).sections.find((s) => s.key === 'windows')!.tables[0]!;
    const col = table.columns.findIndex((x) => x.key === 'uw');
    expect(table.rows.some((r) => r.cells[col]?.text === '1,40' && r.cells[col]?.basis === 'read')).toBe(true);
  });
});

describe('Ug ou Uw écrit compatible avec un triple vitrage : il le confirme', () => {
  it.each([
    [A1, 'Triple vitrage Uw 0,80 W/m²K', 'uw', 0.8],
    [A1, 'Menuiseries : Uw 0,8 W/m²K', 'uw', 0.8],
    [A2, 'Dreifachverglasung Uw 1,1 W/m²K', 'uw', 1.1],
    [A1, 'Ug = 0,6 W/m²K', 'ug', 0.6],
    [A2, 'Ug-Wert: 0,6 W/m²K', 'ug', 0.6],
    [A1, 'Triple vitrage Ug 0,9 W/m²K', 'ug', 0.9],
  ] as const)('%s + « %s » : triple vitrage gardé, %s %s lu, le reste en hypothèse', (name, text, kind, value) => {
    const c = written(name, [text]);
    expect(c.q('windows')).toBeUndefined();
    expect(c.card('windows')).toBeDefined();
    expect(c.p.answers.windowGeneration).toBe('triple');
    expect(assumed(c.p, 'windowGeneration')).toBe(true);
    const types = c.p.model.windowTypes.filter((w) => w.geometry);
    expect(types.length).toBeGreaterThan(0);
    for (const w of types) {
      expect(w[kind]).toMatchObject({ value, from: 'plan' });
      expect(w.g?.from).toBe('default');
      expect(w.uf?.from).toBe('default');
      if (kind === 'ug') expect(w.uw?.value).not.toBe(0.65); // Uw refait avec le Ug écrit
      else expect(w.ug?.from).toBe('default');
    }
  });

  it.each([
    [A1, 'Ug = 1,1 W/m²K'],
    [A1, 'Ug 0,9 W/m²K'],
    [A1, 'Uw = 1,4 W/(m²K)'],
    [A1, 'Triple vitrage Ug 1,2 W/m²K'],
    [A1, 'Double vitrage Ug 0,6 W/m²K'],
    [A2, 'Zweifachverglasung'],
  ] as const)('%s + « %s » : contradiction, la question est posée', (name, text) => {
    const c = written(name, [text]);
    expect(c.q('windows')?.contradiction).toBeTruthy();
    expect(assumed(c.p, 'windowGeneration')).toBe(false);
  });
});

describe('générateur existant ou à déposer : pas celui du projet neuf', () => {
  it.each([
    'Chaudière existante à démonter',
    'Chaudière à supprimer',
    'Chaudière gaz à déposer',
    'Dépose de la chaudière',
    'Chaudière fioul - démontage',
    'Chaudière existante',
    'Kessel Bestand',
    'Gaskessel (Bestand)',
    'bestehende Gasheizung',
    'Kessel Abbruch',
    'Ölkessel zu entfernen',
    'Kessel rückbauen',
  ])('A1 (« PAC ») + « %s » : ni contradiction ni deux générateurs, pompe à chaleur air/eau supposée', (text) => {
    const c = written(A1, [text]);
    expect(c.q('heating')).toBeUndefined();
    expect(c.card('heating')).toBeDefined();
    expect(c.p.answers.heatGenerator).toBe('heat-pump-air');
    expect(assumed(c.p, 'heatGenerator')).toBe(true);
  });

  it.each([
    [A2, 'Kessel Bestand'],
    [A2, 'Gaskessel (Bestand)'],
    [A2, 'Gaskessel abbauen'],
  ] as const)('%s + « %s » : rien ne contredit la pompe à chaleur supposée', (name, text) => {
    const c = written(name, [text]);
    expect(c.q('heating')?.contradiction ?? null).toBeNull();
    expect(c.p.answers.heatGenerator).toBe('heat-pump-air');
  });

  it.each(['Chaudière', 'Chaudière gaz à condensation', 'Kessel'])('A1 (« PAC ») + « %s » : un vrai doute, la question est posée', (text) => {
    const c = written(A1, [text]);
    expect(c.q('heating')?.contradiction).toBeTruthy();
    expect(assumed(c.p, 'heatGenerator')).toBe(false);
  });
});

describe('appareil de la gamme saisi sous une autre forme : reconnu', () => {
  it.each([
    ['Q350', 'zehnder-comfoair-q350'],
    ['q 350', 'zehnder-comfoair-q350'],
    ['Zehnder Q 350', 'zehnder-comfoair-q350'],
    ['zehnder q-450', 'zehnder-comfoair-q450'],
    ['comfoair q450', 'zehnder-comfoair-q450'],
    ['COMFOAIR Q600', 'zehnder-comfoair-q600'],
    ['VMC double flux Zehnder ComfoAir Q350', 'zehnder-comfoair-q350'],
    ['zehnder-comfoair-q450', 'zehnder-comfoair-q450'],
  ])('« %s » → %s', (name, id) => {
    expect(ventilationUnitByName(name)?.id).toBe(id);
  });

  it.each(['Q3500', 'Brink Q350', 'Vallox MV 350', 'Zehnder ComfoAir Q350 ou Q450', 'Zehnder', ''])('« %s » : aucun appareil de la gamme', (name) => {
    expect(ventilationUnitByName(name)).toBeNull();
  });

  it.each(['Zehnder ComfoAir Q350 ERV', 'ComfoAir Q350 TR', 'Zehnder Q350 enthalpique', 'ComfoAir Q 450 ERV'])(
    '« %s » : une variante a son propre certificat, aucun appareil de la gamme (valeurs « à saisir »)',
    (name) => {
      expect(ventilationUnitByName(name)).toBeNull();
    },
  );

  it('A1 : « Q350 » saisi sur la carte reçoit les valeurs de son certificat', () => {
    const c = written(A1);
    const p = answerCard(c, { ventilationUnit: 'Q 450' });
    expect(p.answers.heatRecovery).toBe(0.88);
    expect(p.answers.fanPower).toBe(0.21);
  });
});

describe('la planche contredit encore : « existant » ou « à déposer » ne font pas taire une mention du projet', () => {
  it.each([
    'Chaudière gaz à condensation, raccordée au conduit existant',
    'Chaudière gaz à condensation sur mur existant',
    'Gas-Brennwertkessel an bestehenden Kamin',
    'Gasheizung (vorhandener Gasanschluss)',
  ])('A2 + « %s » : la question est posée, chaudière gaz proposée', (text) => {
    const c = written(A2, [text]);
    const q = c.q('heating');
    expect(q?.contradiction).toBeTruthy();
    expect(q?.proposal?.value).toBe('gas-condensing');
    expect(assumed(c.p, 'heatGenerator')).toBe(false);
  });

  it.each([
    [A1, 'Chaudière gaz existante conservée'],
    [A2, 'Bestehender Gaskessel bleibt'],
  ] as const)('%s + « %s » : un générateur existant GARDÉ contredit la pompe à chaleur, la question est posée', (name, text) => {
    const c = written(name, [text]);
    expect(c.q('heating')?.contradiction).toBeTruthy();
    expect(assumed(c.p, 'heatGenerator')).toBe(false);
  });

  it.each([
    [A1, 'Menuiseries à remplacer par double vitrage'],
    [A2, 'Fenster Zweifachverglasung, alte Fenster entfernen'],
    [A1, 'Châssis existants à démonter, nouveaux châssis double vitrage'],
  ] as const)('%s + « %s » : le double vitrage écrit contredit le triple vitrage', (name, text) => {
    const c = written(name, [text]);
    expect(c.q('windows')?.contradiction).toBeTruthy();
    expect(assumed(c.p, 'windowGeneration')).toBe(false);
    expect(c.p.answers.windowGeneration).not.toBe('triple');
  });

  it('A2 + « PAC air/eau, chaudière existante à démonter » : la pompe à chaleur écrite reste lue', () => {
    const c = written(A2, ['PAC air/eau, chaudière existante à démonter']);
    expect((c.doc.reading?.equipment ?? []).map((e) => `${e.kind}:${e.generator ?? ''}`)).toContain('heat-pump:heat-pump-air');
    expect(c.q('heating')).toBeUndefined();
    expect(c.p.answers.heatGenerator).toBe('heat-pump-air');
  });
});

describe('« tableau électrique » à côté du ballon : pas un chauffe-eau électrique', () => {
  it.each([
    [A1, 'Ballon ECS, tableau électrique'],
    [A1, 'Local technique : ballon ECS, tableau élec.'],
    [A2, 'Boiler, Elektr. Verteiler'],
  ] as const)('%s + « %s » : eau chaude par la pompe à chaleur gardée, aucune contradiction « chauffe-eau électrique »', (name, text) => {
    const c = written(name, [text]);
    // A1 : ballon dans un local chauffé, aucune question. A2 : le texte tombe dans la cave (local non chauffé) : la
    // seule question est celle du ballon hors du volume chauffé, jamais un chauffe-eau électrique.
    if (name === A1) expect(c.q('heating')).toBeUndefined();
    expect(c.q('heating')?.contradiction ?? '').not.toMatch(/lectri|Elektro/);
    expect(c.p.answers.hotWater).toBe('with-heating');
    expect(c.doc.reading?.systems?.hotWater?.value ?? null).not.toBe('separate-electric');
  });
});

describe('Uw ÉCRIT compatible avec le triple vitrage : la validation de la carte le garde', () => {
  it.each([
    [A1, 'Triple vitrage Uw 0,80 W/m²K', 0.8],
    [A2, 'Dreifachverglasung Uw-Wert: 0,8 W/m²K', 0.8],
    [A2, 'Dreifachverglasung Uw 1,1 W/m²K', 1.1],
  ] as const)('%s + « %s » : Uw %s sur chaque type après « valider »', (name, text, value) => {
    const c = written(name, [text]);
    const card = c.card('windows');
    expect(card).toBeDefined();
    const confirmed = applyDoubtAnswer(c.p, card!, DOUBT_CONFIRM, c.lang, { reading: c.doc.reading, sheets: c.doc.sheets });
    const types = confirmed.model.windowTypes.filter((w) => w.geometry);
    expect(types.length).toBeGreaterThan(0);
    for (const w of types) {
      expect(w.uw?.value).toBe(value);
      expect(w.uw?.precalculated).toBeUndefined();
      // Validée, la valeur écrite reste « lu » (jamais « vous ») ; les valeurs d'usage validées deviennent « vous ».
      expect(w.uw?.from).toBe('plan');
      expect(w.g?.from).toBe('user');
      const derived = deriveSheets(confirmed, c.lang).windows.find((x) => x.windowTypeId === w.id)?.uw ?? null;
      if (derived) expect(derived.value).toBe(value);
    }
    // Les relevés gardent la valeur écrite ; la carte, validée, ne revient pas ; la réouverture garde tout.
    expect(deriveSheets(confirmed, c.lang).windows.some((x) => x.uw?.value === value)).toBe(true);
    expect(c.q('windows', confirmed)).toBeUndefined();
    const again = reopened(confirmed);
    expect(again.model.windowTypes.filter((w) => w.geometry).every((w) => w.uw?.value === value && w.uw.from === 'plan')).toBe(true);
  });

  it('A1 + « Triple vitrage Ug 0,6 W/m²K » : validée, le Ug écrit reste « lu », le Uw est refait dessus', () => {
    const c = written(A1, ['Triple vitrage Ug 0,6 W/m²K']);
    const confirmed = applyDoubtAnswer(c.p, c.card('windows')!, DOUBT_CONFIRM, c.lang, { reading: c.doc.reading, sheets: c.doc.sheets });
    const types = confirmed.model.windowTypes.filter((w) => w.geometry);
    expect(types.length).toBeGreaterThan(0);
    for (const w of types) {
      expect(w.ug).toMatchObject({ value: 0.6, from: 'plan' });
      expect(w.uw?.precalculated).toBe(true);
      expect(w.uw?.from).toBe('calc'); // pré-calcul, jamais « lu » : la planche n'écrit pas ce Uw
    }
    expect(c.q('windows', confirmed)).toBeUndefined();
  });
});
