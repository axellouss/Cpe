/**
 * Dernières corrections du moteur après les deux vérifications indépendantes : hauteurs de baies sans valeur,
 * convention des hauteurs, garage déclaré chauffé, hauteurs libres par niveau, surplomb fantôme, convention des
 * hauteurs d'étage, questions tranchées par la lecture. Planches SYNTHÉTIQUES (données inventées), lues par le
 * vrai lecteur PDF quand le défaut venait de la lecture réelle.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Lang, PlanDocument, Project, Storey } from '../../src/core/types';
import {
  collectAssumptionCards,
  applyDoubtAnswer,
  buildAutoProject,
  collectDoubts,
  createEmptyProject,
  deriveSheets,
  DOUBT_CONFIRM,
  DOUBT_UNKNOWN,
  restoreFootprint,
  type Doubt,
} from '../../src/engine';
import type { OpeningHeights } from '../../src/engine/provenance';
import { buildDossier, parseProject, serializeProject, sheetsToCsv } from '../../src/export';
import { readPdfDetailed } from '../../src/readers/pdf';
import { fixtureBytes } from '../readers/pdf/helpers';
import { documentFromTruth, PLANCHES, readPlancheTruth, type PlancheName, type Truth } from './auto-planche';

const read = new Map<string, PlanDocument>();
const truths = new Map<PlancheName, Truth>();
beforeAll(async () => {
  for (const [name, lang] of [['planche_A1_archicad', 'fr'], ['planche_2pages', 'fr'], ['planche_sans_titres', 'fr']] as const) {
    read.set(name, (await readPdfDetailed(fixtureBytes(`planche/${name}.pdf`), `${name}.pdf`, { lang })).doc);
  }
  for (const n of PLANCHES) truths.set(n, await readPlancheTruth(n));
}, 60000);

const build = (doc: PlanDocument, lang: Lang = 'fr'): Project => buildAutoProject(doc, createEmptyProject(lang), lang).project;
const doubtsOf = (doc: PlanDocument, p: Project): Doubt[] => collectDoubts(doc.reading, p, doc.sheets, 'fr');
// Questions et cartes des hypothèses de construction neuve (menuiseries, chauffage, ventilation appliqués sans question).
const cardsOf = (doc: PlanDocument, p: Project): Doubt[] => [...doubtsOf(doc, p), ...collectAssumptionCards(doc.reading, p, doc.sheets, 'fr')];
const openingsOf = (p: Project): OpeningHeights[] => p.model.storeys.flatMap((s) => s.openings) as OpeningHeights[];

// ───────────────────────────── 1. Hauteurs de baies sans proposition ─────────────────────────────

describe('question des hauteurs de baies sans hauteur écrite (planche 2 pages lue)', () => {
  const setup = () => {
    const doc = read.get('planche_2pages')!;
    const project = build(doc);
    const q = doubtsOf(doc, project).find((d) => d.id === 'opening-heights');
    return { doc, project, q: q! };
  };

  it('porte la liste des baies concernées : étage, façade, largeur, hauteur d’usage proposée', () => {
    const { project, q } = setup();
    expect(q).toBeDefined();
    expect(q.proposal).toBeNull();
    const guessed = openingsOf(project).filter((o) => o.kind === 'window' && o.heightFrom === 'default');
    expect(guessed.length).toBeGreaterThan(0);
    expect(q.openings).toBeDefined();
    expect(q.openings!.map((o) => o.openingId).sort()).toEqual(guessed.map((o) => o.id).sort());
    for (const o of q.openings!) {
      const m = guessed.find((x) => x.id === o.openingId)!;
      expect(o.storey).not.toBe('');
      expect(o.orientation).not.toBeNull();
      expect(o.facade).not.toBeNull();
      expect(o.width).toBe(m.width);
      expect(o.height).toBe(m.height);
      expect(o.count).toBe(m.count);
    }
    // Une ligne de détail par groupe de baies, et le nombre total dans la question.
    expect(q.details).toHaveLength(q.openings!.length);
    expect(q.question).toContain(String(q.openings!.reduce((n, o) => n + o.count, 0)));
  });

  it('« confirmer » sans hauteur : rien n’est marqué « vous » ni « lu », la question est notée « je ne sais pas »', () => {
    const { doc, project, q } = setup();
    for (const answer of [DOUBT_CONFIRM, DOUBT_UNKNOWN]) {
      const next = applyDoubtAnswer(project, q, answer, 'fr');
      expect(next.answers.resolvedDoubts?.['opening-heights']).toBe('unknown');
      expect(JSON.stringify(next.model.storeys)).toBe(JSON.stringify(project.model.storeys));
      expect(JSON.stringify(next.model)).not.toMatch(/"heightFrom":"user"/);
      // Les lignes d'enveloppe de ces baies restent des valeurs d'usage.
      const rows = deriveSheets(next, 'fr').envelope.filter((r) => r.kind === 'window' && q.openings!.some((o) => r.label.includes(`${Math.round(o.width * 100)}*${Math.round(o.height * 100)}`)));
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.from === 'default')).toBe(true);
      expect(doubtsOf(doc, next).map((d) => d.id)).not.toContain('opening-heights');
    }
  });

  it('hauteur saisie : seules les baies annoncées changent ; hauteur « vous », largeur inchangée ; types renommés', () => {
    const { project, q } = setup();
    const next = applyDoubtAnswer(project, q, '1,25', 'fr');
    const listed = new Set(q.openings!.map((o) => `${o.storeyId}:${o.openingId}`));
    for (const st of next.model.storeys) {
      const before = project.model.storeys.find((x) => x.id === st.id)!;
      for (const o of st.openings as OpeningHeights[]) {
        const old = before.openings.find((x) => x.id === o.id) as OpeningHeights;
        if (!listed.has(`${st.id}:${o.id}`)) {
          expect({ ...o, windowTypeId: null }).toEqual({ ...old, windowTypeId: null });
          continue;
        }
        expect(o.height).toBe(1.25);
        expect(o.heightFrom).toBe('user');
        expect(o.width).toBe(old.width);
        // La baie entière garde la provenance de sa largeur (lue) : jamais « vous » par ricochet.
        expect(o.from).toBe(old.from === 'default' ? 'plan' : old.from);
      }
    }
    // Types de fenêtres : nom, géométrie et lignes d'enveloppe à la nouvelle hauteur.
    const names = next.model.windowTypes.map((w) => w.name);
    expect(names.some((n) => /\*135\b/.test(n))).toBe(false);
    for (const o of q.openings!) expect(names.some((n) => n.includes(`${Math.round(o.width * 100)}*125`))).toBe(true);
    const derived = deriveSheets(next, 'fr');
    for (const w of derived.windows) {
      const type = next.model.windowTypes.find((x) => x.id === w.windowTypeId)!;
      expect(type.geometry?.height).toBe(w.typicalHeight);
      expect(type.name).toContain(`*${Math.round(w.typicalHeight * 100)}`);
    }
  });

  it('hauteur saisie pour une liste réduite : les autres baies ne bougent pas', () => {
    const { project, q } = setup();
    const only = { ...q, openings: q.openings!.slice(0, 1) };
    const next = applyDoubtAnswer(project, only, '1,10', 'fr');
    const changed = openingsOf(next).filter((o) => o.heightFrom === 'user');
    expect(changed.map((o) => o.id)).toEqual([only.openings[0]!.openingId]);
  });
});

// ───────────────────────────── 3. Convention « plan + 5 cm » ou « façade » ─────────────────────────────

describe('convention des hauteurs de baies : tout suit le choix', () => {
  const withHeights = (gap: number): PlanDocument => {
    const doc = documentFromTruth(truths.get('planche_2pages')!);
    for (const s of doc.sheets) {
      for (const o of s.detected.openings) {
        if (o.kind !== 'window' || o.height === undefined) continue;
        o.heightPlan = o.height;
        o.heightElevation = Math.round((o.height + gap) * 1000) / 1000;
      }
    }
    return doc;
  };

  it.each([
    ['plan+5', 0.05],
    ['elevation', 0.1],
  ] as const)('« %s » : feuille des fenêtres, noms des types, lignes d’enveloppe, surface vitrée et exports', (choice, delta) => {
    const doc = withHeights(0.1);
    let p = build(doc);
    // Menuiseries confirmées d'abord : leurs valeurs doivent suivre sur les types refaits.
    const windows = cardsOf(doc, p).find((d) => d.id === 'windows')!;
    p = applyDoubtAnswer(p, windows, DOUBT_CONFIRM, 'fr');
    const before = deriveSheets(p, 'fr');
    const q = doubtsOf(doc, p).find((d) => d.id === 'opening-heights')!;
    const next = applyDoubtAnswer(p, q, choice, 'fr');
    const after = deriveSheets(next, 'fr');
    const split = openingsOf(next).filter((o) => o.heightPlan !== undefined);
    expect(split.length).toBeGreaterThan(0);
    // Surface vitrée : exactement + delta × largeur × nombre sur les baies concernées.
    const gain = split.reduce((s, o) => s + Math.round(delta * 100) / 100 * o.width * o.count, 0);
    expect(after.totals.windowArea).toBeCloseTo(before.totals.windowArea + gain, 1);
    expect(after.totals.windowArea).toBeCloseTo(after.envelope.filter((r) => r.kind === 'window').reduce((s, r) => s + r.grossArea, 0), 6);
    // Chaque type utilisé : nom « AV 120*… », géométrie et lignes à la même hauteur, valeurs confirmées gardées.
    for (const w of after.windows) {
      const type = next.model.windowTypes.find((x) => x.id === w.windowTypeId)!;
      const rows = after.envelope.filter((r) => r.windowTypeId === w.windowTypeId);
      expect(rows.every((r) => r.width === type.geometry!.height)).toBe(true);
      expect(type.name).toContain(`${Math.round(type.geometry!.width * 100)}*${Math.round(type.geometry!.height * 100)}`);
      expect(type.ug?.from).toBe('user');
    }
    // Dossier (feuille des fenêtres) et CSV : les nouvelles hauteurs et les nouveaux noms, plus les anciens.
    const dossier = buildDossier(next, doc.sheets, 'fr', { reading: doc.reading! });
    const table = dossier.sections.find((s) => s.key === 'windows')!.tables[0]!;
    const hAt = table.columns.findIndex((c) => c.key === 'height');
    for (const r of table.rows) {
      const type = next.model.windowTypes.find((x) => x.id === r.id)!;
      expect(r.cells[hAt]!.number).toBe(type.geometry!.height);
    }
    const csv = sheetsToCsv(after, next, 'fr');
    const oldNames = before.windows.map((w) => w.name).filter((n) => !after.windows.some((x) => x.name === n));
    expect(oldNames.length).toBeGreaterThan(0);
    for (const n of oldNames) expect(csv).not.toContain(`;${n};`);
    for (const w of after.windows) expect(csv).toContain(w.name);
  });
});

// ───────────────────────────── 4. Garage déclaré chauffé ─────────────────────────────

describe('garage déclaré chauffé (planche A1 lue)', () => {
  const forced = (): Doubt => ({
    id: 'unheated-zone',
    sheet: 'envelope',
    impact: 'high',
    grouped: false,
    datum: '',
    question: '',
    proposal: { value: 'unheated', label: '' },
    options: [
      { value: 'unheated', label: '' },
      { value: 'heated', label: '' },
    ],
    details: [],
    effect: null,
    effectShare: null,
    confidence: 0,
    signals: [],
  });

  it('plus de plancher vers le non chauffé ; la zone dans An et le contour ; ses baies dans l’enveloppe ; le mitoyen reste mitoyen', () => {
    const doc = read.get('planche_A1_archicad')!;
    const p = build(doc);
    const before = deriveSheets(p, 'fr');
    expect(before.envelope.some((r) => r.id.startsWith('floor:overUnheated'))).toBe(true);
    const next = applyDoubtAnswer(p, forced(), 'heated', 'fr');
    const after = deriveSheets(next, 'fr');
    expect(after.envelope.some((r) => r.boundary === 'unheated')).toBe(false);
    expect(next.model.storeys.some((s) => s.floorOverUnheated)).toBe(false);
    const garage = p.model.storeys[0]!.rooms.find((r) => /garage/i.test(r.name))!;
    expect(after.totals.an - before.totals.an).toBeCloseTo(garage.area.value, 2);
    expect(after.envelope.filter((r) => r.kind === 'door').length).toBeGreaterThan(before.envelope.filter((r) => r.kind === 'door' && r.boundary === 'outside').length);
    // Mitoyen : aucune nouvelle façade, la longueur mitoyenne du rez ne diminue pas.
    const facades = (d: typeof before) => [...new Set(d.envelope.filter((r) => r.kind === 'wall' && r.boundary === 'outside').map((r) => r.orientation))].sort();
    expect(facades(after)).toEqual(facades(before));
    const partyLength = (s: Storey) => s.edges.reduce((n, e, i) => {
      if (e.boundary !== 'heated') return n;
      const a = s.outline[i]!;
      const b = s.outline[(i + 1) % s.outline.length]!;
      return n + Math.hypot(b.x - a.x, b.y - a.y) * s.metresPerUnit.value;
    }, 0);
    expect(partyLength(next.model.storeys[0]!)).toBeGreaterThanOrEqual(partyLength(p.model.storeys[0]!) - 0.01);
    expect(partyLength(next.model.storeys[0]!)).toBeGreaterThan(0);
  });

  it('« non chauffé » ne change rien d’autre que la décision', () => {
    const doc = read.get('planche_A1_archicad')!;
    const p = build(doc);
    const next = applyDoubtAnswer(p, forced(), 'unheated', 'fr');
    expect(next.model).toEqual(p.model);
    expect({ ...next.answers, resolvedDoubts: undefined }).toEqual({ ...p.answers, resolvedDoubts: undefined });
    expect(next.answers.resolvedDoubts?.['unheated-zone']).toBe('user');
  });

  it('emprise réintégrée : une arête mitoyenne lue en partie reste mitoyenne sur toute sa longueur', () => {
    // Emprise 10 × 8 ; partie chauffée 10 × 3 ; mitoyen à droite (x = 10) lu sur la partie chauffée seulement.
    const footprint = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 8 }, { x: 0, y: 8 }];
    const heated = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 3 }, { x: 0, y: 3 }];
    const storey: Storey = {
      id: 's0',
      name: 'RDC',
      sheetId: 'p1',
      outline: heated,
      edges: [
        { boundary: 'outside', constructionId: null },
        { boundary: 'heated', constructionId: null },
        { boundary: 'unheated', constructionId: null },
        { boundary: 'outside', constructionId: null },
      ],
      rooms: [],
      openings: [],
      metresPerUnit: { value: 1, from: 'plan' },
      grossHeight: { value: 3, from: 'plan' },
      clearHeight: { value: 2.5, from: 'default' },
    } as unknown as Storey;
    const sheet = { id: 'p1', name: 'RDC', bbox: { minX: 0, minY: 0, maxX: 10, maxY: 8 }, metresPerUnit: { value: 1, from: 'plan' }, detected: { outline: footprint, rooms: [], openings: [], notes: [] } } as never;
    const restored = restoreFootprint(storey, sheet)!;
    const right = restored.outline.findIndex((p, i) => p.x === 10 && restored.outline[(i + 1) % 4]!.x === 10);
    expect(restored.edges[right]!.boundary).toBe('heated');
    expect(restored.edges.filter((e) => e.boundary === 'heated')).toHaveLength(1);
    expect(restored.edges.some((e) => e.boundary === 'unheated')).toBe(false);
  });
});

// ───────────────────────────── 5. Hauteur libre par niveau ─────────────────────────────

describe('hauteur libre lue pour un niveau', () => {
  it('A1 lue : 2,58 lu au rez, le même chiffre pour l’étage montré sur la même coupe, étiqueté « niveau voisin »', () => {
    const doc = read.get('planche_A1_archicad')!;
    const p = build(doc);
    const [rdc, etage] = p.model.storeys;
    expect(rdc!.clearHeight).toMatchObject({ value: 2.58, from: 'plan' });
    expect(etage!.clearHeight.value).toBe(2.58);
    expect(etage!.clearHeight.from).toBe('plan');
    expect(etage!.clearHeight.note).toMatch(/voisin/);
    expect(etage!.clearHeight.confidence!).toBeLessThan(rdc!.clearHeight.confidence!);
    // Le dossier porte la source de la hauteur libre de chaque zone.
    const zones = buildDossier(p, doc.sheets, 'fr', { reading: doc.reading! }).sections.find((s) => s.key === 'zones')!.tables[0]!;
    const hAt = zones.columns.findIndex((c) => c.key === 'height');
    expect(zones.rows[1]!.cells[hAt]!.source).toMatch(/voisin/);
  });

  it('chaque valeur lue sert pour son niveau ; sans voisin lu sur la même coupe, la valeur d’usage reste', () => {
    const doc = documentFromTruth(truths.get('planche_A1_archicad')!);
    const reading = doc.reading!;
    const floors = reading.levels!.floors;
    const section = reading.views.find((v) => v.kind === 'section')!.id;
    reading.levels = { ...reading.levels!, clearHeights: [], floors: floors.map((f) => ({ ...f, viewIds: [...f.viewIds, section] })) };
    reading.clearHeightsByFloor = [
      { floorIndex: 0, value: 2.6, confidence: 0.8, viewId: section },
      { floorIndex: 1, value: 2.55, confidence: 0.8, viewId: section },
    ];
    const both = build(doc);
    expect(both.model.storeys.map((s) => s.clearHeight.value)).toEqual([2.6, 2.55]);
    // Le voisin n'est lu que sur une coupe qui ne montre pas l'étage : pas de report, la valeur d'usage reste.
    reading.levels = { ...reading.levels!, floors: floors.map((f, i) => ({ ...f, viewIds: i === 1 ? f.viewIds.filter((v) => v !== section) : [...f.viewIds, section] })) };
    reading.clearHeightsByFloor = [{ floorIndex: 0, value: 2.6, confidence: 0.8, viewId: section }];
    const one = build(doc);
    expect(one.model.storeys[0]!.clearHeight.value).toBe(2.6);
    expect(one.model.storeys[1]!.clearHeight.from).toBe('default');
  });
});

// ───────────────────────────── 8. Surplomb fantôme, convention des hauteurs ─────────────────────────────

describe('hauteurs d’enveloppe et décalages entre étages', () => {
  it('deux plans identiques (planche sans titres lue) : ni toiture-terrasse ni surplomb', () => {
    const doc = read.get('planche_sans_titres')!;
    const rows = deriveSheets(build(doc), 'fr').envelope;
    expect(rows.some((r) => r.id.startsWith('floor:overhang') || r.id.startsWith('roof:terrace'))).toBe(false);
  });

  it('un vrai retrait reste vu (étage plus petit)', () => {
    const doc = documentFromTruth(truths.get('planche_sans_titres')!);
    const p = build(doc);
    const upper = p.model.storeys[1]!;
    // Étage raccourci de 15 % : une vraie toiture-terrasse.
    const xs = upper.outline.map((q) => q.x);
    const min = Math.min(...xs);
    const max = Math.max(...xs);
    const cut = max - 0.15 * (max - min);
    const shrunk = { ...upper, outline: upper.outline.map((q) => ({ ...q, x: Math.min(q.x, cut) })) };
    const next = { ...p, model: { ...p.model, storeys: [p.model.storeys[0]!, shrunk] } };
    expect(deriveSheets(next, 'fr').envelope.some((r) => r.id.startsWith('roof:terrace'))).toBe(true);
  });

  it('la convention des hauteurs d’étage est gardée dans le projet et dite dans le dossier, repli compris', () => {
    for (const [name, expected] of [['planche_A1_archicad', 'external'], ['planche_2pages', 'levels']] as const) {
      const doc = read.get(name)!;
      const p = build(doc);
      expect(p.model.heightConventionApplied, name).toBe(expected);
      const notes = buildDossier(p, doc.sheets, 'fr', { reading: doc.reading! }).sections.find((s) => s.key === 'envelope')!.notes;
      expect(notes.some((n) => (expected === 'levels' ? /repli/ : /cotes extérieures/).test(n)), name).toBe(true);
      expect(parseProject(serializeProject(p)).model.heightConventionApplied).toBe(expected);
    }
  });
});

// ───────────────────────────── 10. Projet rouvert ─────────────────────────────

describe('fichier de projet rouvert sans sa planche', () => {
  it('une question tranchée par la lecture (neuf ou existant) ne revient pas ; une question posée reste posée', () => {
    const doc = read.get('planche_A1_archicad')!;
    const p = build(doc);
    const asked = doubtsOf(doc, p).map((d) => d.id);
    expect(asked).not.toContain('occasion');
    expect(p.answers.readSettled).toContain('occasion');
    for (const id of asked) expect(p.answers.readSettled).not.toContain(id);
    const reopened = parseProject(serializeProject(p));
    expect(reopened.answers.readSettled).toEqual(p.answers.readSettled);
    // Sans la planche : exactement les questions posées après la lecture, rien de plus.
    const blind = collectDoubts(undefined, reopened, [], 'fr').map((d) => d.id);
    expect(blind).not.toContain('occasion');
    for (const id of blind) expect(asked).toContain(id);
    // Toujours une lecture, jamais une réponse de l'utilisateur.
    expect(reopened.answers.proposed?.['occasion']).toEqual(p.answers.proposed?.['occasion']);
    // Sans la liste (ancien fichier), la question revient : on ne sait pas si la lecture l'avait tranchée.
    const old = structuredClone(reopened);
    delete old.answers.readSettled;
    expect(collectDoubts(undefined, old, [], 'fr').map((d) => d.id)).toContain('occasion');
  });

  it('une question confirmée par l’utilisateur ne revient pas non plus', () => {
    const doc = documentFromTruth(truths.get('planche_A1_archicad')!, { noTitleBlock: true });
    const p = build(doc);
    const q = doubtsOf(doc, p).find((d) => d.id === 'occasion');
    expect(q).toBeDefined();
    const answered = applyDoubtAnswer(p, q!, 'new', 'fr');
    const reopened = parseProject(serializeProject(answered));
    expect(collectDoubts(undefined, reopened, [], 'fr').map((d) => d.id)).not.toContain('occasion');
  });
});
