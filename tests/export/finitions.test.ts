/**
 * Finitions des exports : chaque colonne du dossier porte sa vraie nature (lue, calculée, fixée par l'outil,
 * hypothèse d'usage, saisie) ; CSV, rapport et dossier suivent les réponses aux questions comme l'écran ; un même
 * chiffre est le même partout ; un seul compte d'hypothèses. Planche SYNTHÉTIQUE A1 (données inventées).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Dossier, DossierValue } from '../../src/core/cpe';
import type { Lang, PlanDocument, Project } from '../../src/core/types';
import { applyDoubtAnswer, buildAutoProject, collectAssumptionCards, collectDoubts, createEmptyProject, deriveSheets, DOUBT_CONFIRM, DOUBT_UNKNOWN, type DoubtId } from '../../src/engine';
import { buildDossier, buildGuide, countAssumptions, parseProject, reportHtml, serializeProject, sheetsToCsv } from '../../src/export';
import { documentFromTruth, readPlancheTruth, writeOnPlan, type Truth } from '../engine/auto-planche';

let truth: Truth;
beforeAll(async () => {
  truth = await readPlancheTruth('planche_A1_archicad');
});

const setup = (lang: Lang = 'fr'): { doc: PlanDocument; project: Project } => {
  const doc = documentFromTruth(truth);
  return { doc, project: buildAutoProject(doc, createEmptyProject(lang), lang).project };
};
const dossierOf = (doc: PlanDocument, p: Project, lang: Lang = 'fr'): Dossier => buildDossier(p, doc.sheets, lang, { reading: doc.reading! });
const answer = (doc: PlanDocument, p: Project, id: DoubtId, value: string, lang: Lang = 'fr'): Project => {
  // Une question posée, ou la carte d'une hypothèse de construction neuve appliquée sans question.
  const d = [...collectDoubts(doc.reading, p, doc.sheets, lang), ...collectAssumptionCards(doc.reading, p, doc.sheets, lang)].find((x) => x.id === id);
  if (!d) throw new Error(`question ${id} absente`);
  return applyDoubtAnswer(p, d, value, lang);
};
const answerAll = (doc: PlanDocument, p: Project, how: 'confirm' | 'unknown', lang: Lang = 'fr'): Project => {
  let q = p;
  for (let i = 0; i < 30; i++) {
    const d = collectDoubts(doc.reading, q, doc.sheets, lang)[0];
    if (!d) break;
    q = applyDoubtAnswer(q, d, how === 'unknown' && d.proposal ? DOUBT_UNKNOWN : d.proposal ? DOUBT_CONFIRM : (d.options[0]?.value ?? DOUBT_CONFIRM), lang);
  }
  return q;
};
const envelope = (d: Dossier) => d.sections.find((s) => s.key === 'envelope')!.tables.find((t) => t.key === 'envelope')!;
const field = (d: Dossier, sheet: string, key: string): DossierValue => d.sections.find((s) => s.key === sheet)!.fields.find((f) => f.key === key)!.value;
const supposed = (c: DossierValue): boolean => c.text !== '' && (c.from === 'default' || c.from === 'estimate');
/** Ligne CSV d'un champ (premier champ qui commence par `label`). */
const csvLine = (csv: string, label: RegExp): string => csv.split('\r\n').find((l) => label.test(l)) ?? '';

describe('dossier : nature de chaque colonne', () => {
  it('Fx = 1,00 vers l’extérieur est fixé par l’outil : jamais une hypothèse, et la ligne n’est plus « dont 1 valeur supposée »', () => {
    const { doc, project } = setup();
    const confirmed = answerAll(doc, project, 'confirm');
    const fxAt = envelope(dossierOf(doc, confirmed)).columns.findIndex((c) => c.key === 'fx');
    const rows = envelope(dossierOf(doc, confirmed)).rows;
    const outside = rows.filter((r) => r.cells[fxAt]!.text === '1,00');
    expect(outside.length).toBeGreaterThan(3);
    for (const r of outside) {
      expect(r.cells[fxAt]).toMatchObject({ from: 'calc', confidence: 1, basis: 'tool' });
      // Murs et toiture vers l'extérieur, matériaux confirmés : plus rien de supposé sur la ligne.
      if (/^wall:|^roof:/.test(r.id)) expect(r.cells.filter(supposed), r.id).toEqual([]);
    }
    // Fx 0,80 vers un local non chauffé : observation d'un CPE de référence, à vérifier (hypothèse d'usage).
    const unheated = rows.filter((r) => r.cells[fxAt]!.text === '0,80');
    expect(unheated.length).toBeGreaterThan(0);
    for (const r of unheated) expect(r.cells[fxAt]).toMatchObject({ from: 'default', basis: 'usage' });
  });

  it('chaque valeur renseignée porte sa nature, cohérente avec sa provenance', () => {
    const { doc, project } = setup();
    const d = dossierOf(doc, answerAll(doc, project, 'confirm'));
    const all: DossierValue[] = d.sections.flatMap((s) => [...s.fields.map((f) => f.value), ...s.tables.flatMap((t) => t.rows.flatMap((r) => r.cells))]);
    for (const v of all) {
      if (v.text === '') continue;
      expect(v.basis, v.text).toBeDefined();
      if (v.basis === 'usage') expect(['default', 'estimate']).toContain(v.from);
      if (v.basis === 'tool') expect(v.from === 'default' || v.from === 'estimate').toBe(false);
      if (v.from === 'default' || v.from === 'estimate') expect(v.basis).toBe('usage');
    }
    expect(field(d, 'other', 'regulation').basis).toBe('tool');
  });

  it('épaisseur totale d’un élément : calculée (somme des couches), pas « lue »', () => {
    const { doc, project } = setup();
    const d = dossierOf(doc, project);
    const elements = d.sections.find((s) => s.key === 'opaque')!.tables.find((t) => t.key === 'elements')!;
    const at = elements.columns.findIndex((c) => c.key === 'thickness');
    for (const r of elements.rows) if (r.cells[at]!.text) expect(['calc', 'default']).toContain(r.cells[at]!.from);
  });
});

describe('exports : la provenance suit les réponses, comme à l’écran', () => {
  it('An passe à « vous » après la réponse sur les surfaces sans étiquette, dans le CSV comme dans le rapport', () => {
    const { doc, project } = setup();
    const anLine = (p: Project): string => csvLine(sheetsToCsv(deriveSheets(p, 'fr'), p, 'fr'), /^Energiebezugsfläche An/);
    expect(anLine(project)).toMatch(/lu sur le plan$/);
    const next = answer(doc, project, 'an-unlabelled', 'include');
    expect(anLine(next)).toMatch(/saisi ou confirmé par l'expert$/);
    // « Je ne sais pas » : la surface reste une hypothèse, jamais « vous ».
    expect(anLine(answer(doc, project, 'an-unlabelled', DOUBT_UNKNOWN))).not.toMatch(/expert$/);
    const html = reportHtml(deriveSheets(next, 'fr'), next, 'fr');
    expect(html).toContain('Questions tranchées');
  });

  it('réponse seulement proposée (émission, températures) : « valeur par défaut » dans le CSV, jamais « confirmé par l’expert »', () => {
    // La QUESTION du chauffage (et non la carte d'hypothèse) : posée parce que la planche écrit un chauffe-eau électrique.
    const doc = writeOnPlan(documentFromTruth(truth), { topic: 'hot-water', value: 'electric', raw: 'Chauffe-eau électrique' });
    const project = buildAutoProject(doc, createEmptyProject('fr'), 'fr').project;
    const next = answer(doc, project, 'heating', DOUBT_CONFIRM);
    const csv = sheetsToCsv(deriveSheets(next, 'fr'), next, 'fr');
    expect(csvLine(csv, /^Installation de chauffage;/)).toMatch(/confirmé par l'expert$/);
    expect(csvLine(csv, /^Émission de chaleur;/)).toMatch(/valeur par défaut — à confirmer$/);
    // Réponses et hypothèses restantes : dans le CSV et dans le rapport.
    expect(csv).toContain('Questions tranchées');
    expect(csv).toMatch(/Émission[^\r\n]*Plancher chauffant/);
    const html = reportHtml(deriveSheets(next, 'fr'), next, 'fr');
    expect(html).toContain('Plancher chauffant');
  });

  it('« non chauffé » : la paroi contre le garage porte la décision de l’utilisateur', () => {
    const doc = documentFromTruth(truth);
    for (const s of doc.sheets) for (const e of s.detected.heatedEdges ?? []) if (e.boundary === 'unheated') e.sources = ['room-name'];
    const project = buildAutoProject(doc, createEmptyProject('fr'), 'fr').project;
    const before = envelope(dossierOf(doc, project)).rows.find((r) => r.id.startsWith('wall:') && r.id.includes('unheated'))!;
    expect(before.cells[0]!.from).not.toBe('user');
    const next = answer(doc, project, 'unheated-zone', 'unheated');
    const after = envelope(dossierOf(doc, next)).rows.find((r) => r.id === before.id)!;
    expect(after.cells[0]!.from).toBe('user');
  });
});

describe('un même chiffre partout', () => {
  it('An, Ve, A et fenêtres : CSV, guide, dossier et fichier de projet relu donnent les mêmes nombres', () => {
    const { doc, project } = setup();
    const p = answerAll(doc, project, 'confirm');
    const sheets = deriveSheets(p, 'fr');
    const T = sheets.totals;
    const csv = sheetsToCsv(sheets, p, 'fr');
    const fmt = (n: number): string => n.toFixed(2).replace('.', ',');
    expect(csvLine(csv, /^Energiebezugsfläche An/)).toContain(`;${fmt(T.an)};`);
    expect(csvLine(csv, /^Beheiztes Bruttogebäudevolumen Ve/)).toContain(`;${fmt(T.ve)};`);
    expect(csvLine(csv, /^Surface de l'enveloppe thermique A;/)).toContain(`;${fmt(T.envelopeArea)};`);
    const guideAn = buildGuide(sheets, p, 'fr').flatMap((s) => s.items).find((i) => i.key === 'areas.sumAn')!;
    expect(guideAn.copy).toBe(fmt(T.an));
    const d = buildDossier(p, doc.sheets, 'fr', { derived: sheets });
    const zones = d.sections.find((s) => s.key === 'zones')!.tables[0]!;
    const areaAt = zones.columns.findIndex((c) => c.key === 'widthOrArea');
    expect(zones.rows.reduce((s, r) => s + (r.cells[areaAt]!.number ?? 0), 0)).toBeCloseTo(T.an, 6);
    const reread = parseProject(serializeProject(p));
    expect(deriveSheets(reread, 'fr').totals).toEqual(T);
  });
});

describe('un seul compte d’hypothèses', () => {
  it('après l’acceptation groupée : émission, températures et eau chaude listées une seule fois, et le compte est celui de la liste', () => {
    const { doc, project } = setup();
    for (const how of ['confirm', 'unknown'] as const) {
      const d = dossierOf(doc, answerAll(doc, project, how));
      const keys = d.assumptions.map((a) => a.key);
      expect(new Set(keys).size, how).toBe(keys.length);
      expect(countAssumptions(d)).toBe(keys.length);
      for (const k of ['proposed:heatEmission', 'proposed:emissionTemps', 'proposed:hotWaterStorageInside']) expect(keys.filter((x) => x === k), `${how} ${k}`).toHaveLength(1);
      // Ces propositions restent des hypothèses (confiance nulle), avec leur raison.
      expect(field(d, 'heating', 'emission')).toMatchObject({ from: 'default', confidence: 0, basis: 'usage' });
    }
  });
});

describe('chauffage autre qu’une pompe à chaleur', () => {
  for (const lang of ['fr', 'de'] as const) {
    it(`${lang} : émission et températures « à choisir dans LuxEeB-Tool », étiquetées à saisir`, () => {
      const { doc, project } = setup(lang);
      const next = answer(doc, project, 'heating', 'gas-condensing', lang);
      const d = dossierOf(doc, next, lang);
      for (const key of ['emission', 'temps']) {
        const v = field(d, 'heating', key);
        expect(v.text).toBe('');
        expect(v.from).toBeNull();
        expect(v.doubt).toMatch(lang === 'fr' ? /^À choisir dans LuxEeB-Tool/ : /^Im LuxEeB-Tool wählen/);
      }
      expect(field(d, 'heating', 'generator').from).toBe('user');
    });
  }
});
