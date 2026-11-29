/**
 * Dossier et exports d'une construction NEUVE : la feuille « Ventilation et étanchéité » porte l'appareil supposé,
 * son débit, 24 h/j, son rendement et sa puissance, étiquetés hypothèses avec la source de l'appareil ; menuiseries,
 * chauffage et eau chaude portent la source « Hypothèse de construction neuve » ; le bloc des hypothèses les regroupe
 * sous un intitulé ; CSV, rapport et fichier de projet suivent. Planches synthétiques (données inventées).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Dossier, DossierValue } from '../../src/core/cpe';
import type { Lang, PlanDocument, Project } from '../../src/core/types';
import { applyDoubtAnswer, buildAutoProject, collectAssumptionCards, collectDoubts, createEmptyProject, deriveSheets, DOUBT_CONFIRM } from '../../src/engine';
import { buildDossier, buildGuide, countAssumptions, parseProject, reportHtml, serializeProject, sheetsToCsv } from '../../src/export';
import { documentFromTruth, readPlancheTruth, type Truth } from '../engine/auto-planche';

let a1: Truth;
let a2: Truth;
beforeAll(async () => {
  a1 = await readPlancheTruth('planche_A1_archicad');
  a2 = await readPlancheTruth('planche_A2_de_titres_dessus');
});

const setup = (lang: Lang = 'fr'): { doc: PlanDocument; project: Project } => {
  const doc = documentFromTruth(lang === 'de' ? a2 : a1);
  return { doc, project: buildAutoProject(doc, createEmptyProject(lang), lang).project };
};
const dossierOf = (doc: PlanDocument, p: Project, lang: Lang = 'fr'): Dossier => buildDossier(p, doc.sheets, lang, { reading: doc.reading! });
const field = (d: Dossier, sheet: string, key: string): DossierValue => d.sections.find((s) => s.key === sheet)!.fields.find((f) => f.key === key)!.value;

describe('dossier d’une construction neuve', () => {
  for (const lang of ['fr', 'de'] as const) {
    it(`${lang} : feuille de ventilation (appareil, débit, 24 h/j, rendement, puissance), hypothèses avec la source de l’appareil`, () => {
      const { doc, project } = setup(lang);
      const d = dossierOf(doc, project, lang);
      const a = project.answers;
      expect(field(d, 'ventilation', 'unit')).toMatchObject({ text: a.ventilationUnit, from: 'default', confidence: 0, basis: 'usage' });
      expect(field(d, 'ventilation', 'unit').source).toMatch(lang === 'fr' ? /certificat Passive House Institute/ : /Zertifikat des Passive House Institute/);
      expect(field(d, 'ventilation', 'flow')).toMatchObject({ number: a.ventilationFlow, from: 'default' });
      expect(field(d, 'ventilation', 'flow').source).toMatch(lang === 'fr' ? /renouvellement d’air de 0,35 par heure × An/ : /Luftwechsel 0,35 pro Stunde × An/);
      // 24 h/j : constante fixée par l'outil (« outil »), pas une hypothèse.
      expect(field(d, 'ventilation', 'hours')).toMatchObject({ text: '24', from: 'calc', basis: 'tool' });
      expect(field(d, 'ventilation', 'recovery')).toMatchObject({ number: a.heatRecovery, from: 'default' });
      expect(field(d, 'ventilation', 'power')).toMatchObject({ number: a.fanPower, from: 'default' });
      for (const [sheet, key] of [['heating', 'generator'], ['heating', 'emission'], ['hotWater', 'hotWater'], ['hotWater', 'storageInside']] as const) {
        const v = field(d, sheet, key);
        expect(v.from, key).toBe('default');
        expect(v.source, key).toMatch(lang === 'fr' ? /^Hypothèse de construction neuve/ : /^Annahme für einen Neubau/);
      }
      // Le bloc des hypothèses : un groupe « construction neuve », compté une fois par clé.
      const group = d.assumptions.filter((x) => x.group === 'new-build');
      const keys = group.map((x) => x.key);
      expect(keys).toEqual(expect.arrayContaining(['proposed:windowGeneration', 'proposed:heatGenerator', 'proposed:hotWater', 'proposed:hotWaterStorageInside', 'proposed:ventilation', 'proposed:ventilationUnit', 'proposed:ventilationFlow', 'proposed:heatRecovery', 'proposed:fanPower', 'proposed:airtightness']));
      expect(keys.some((k) => k.startsWith('window:'))).toBe(true);
      for (const x of group.filter((g) => g.key.startsWith('window:'))) expect(x.source).toMatch(lang === 'fr' ? /^Hypothèse de construction neuve \(triple vitrage\)/ : /^Annahme für einen Neubau \(Dreifachverglasung\)/);
      // Le groupe vient après les autres hypothèses, d'un seul tenant.
      const first = d.assumptions.findIndex((x) => x.group === 'new-build');
      expect(d.assumptions.slice(first).every((x) => x.group === 'new-build')).toBe(true);
      expect(countAssumptions(d)).toBe(new Set(d.assumptions.map((x) => x.key)).size);
      for (const x of group) expect(x.text, x.key).not.toMatch(/balanced-hr|heat-pump|with-heating|class-a|\btriple\b(?! vitrage)/);
    });
  }

  it('la confirmation de la planche se lit dans la source, sans présenter la valeur comme lue', () => {
    const { doc, project } = setup('fr');
    const v = field(dossierOf(doc, project), 'heating', 'generator');
    expect(v.from).toBe('default');
    // « PAC » ne dit pas le type (règle P10) : jamais « confirmée par la planche ».
    expect(v.source).toMatch(/la planche écrit « PAC ».*, sans dire le type de pompe à chaleur/);
    expect(v.source).not.toMatch(/confirmée/);
  });

  it('cartes confirmées : plus d’hypothèse de construction neuve, valeurs « vous »', () => {
    const { doc, project } = setup('fr');
    let p = project;
    for (const c of collectAssumptionCards(doc.reading, p, doc.sheets, 'fr')) p = applyDoubtAnswer(p, c, DOUBT_CONFIRM, 'fr');
    const d = dossierOf(doc, p);
    expect(d.assumptions.filter((x) => x.group === 'new-build')).toEqual([]);
    for (const key of ['unit', 'flow', 'recovery', 'power']) expect(field(d, 'ventilation', key).from, key).toBe('user');
    // 24 h/j : constante de l'outil, jamais « vous », même cartes confirmées.
    expect(field(d, 'ventilation', 'hours').basis).toBe('tool');
  });

  it('CSV et rapport : intitulé « Hypothèses de construction neuve », appareil et débit ; guide : jamais « vous »', () => {
    const { doc, project } = setup('fr');
    const der = deriveSheets(project, 'fr');
    const csv = sheetsToCsv(der, project, 'fr');
    expect(csv).toContain('Hypothèses de construction neuve');
    expect(csv).toContain(project.answers.ventilationUnit!);
    expect(csv).toMatch(/Débit de ventilation : \d+ m³\/h/);
    const html = reportHtml(der, project, 'fr');
    expect(html).toContain('Hypothèses de construction neuve');
    expect(html).toContain(project.answers.ventilationUnit!);
    const guide = buildGuide(der, project, 'fr');
    const items = guide.flatMap((s) => s.items);
    for (const key of ['remaining.ventilation', 'remaining.heating', 'remaining.hotWater', 'windows.generation']) {
      const it = items.find((x) => x.key === key);
      expect(it, key).toBeDefined();
      expect(it!.from, key).toBe('default');
    }
    void doc;
  });

  it('fichier de projet : aller-retour, le dossier est le même', () => {
    const { doc, project } = setup('fr');
    const back = parseProject(serializeProject(project));
    expect(dossierOf(doc, back)).toEqual(dossierOf(doc, project));
  });

  it('les questions hors plan restantes d’une planche neuve : matériaux et ponts thermiques', () => {
    const { doc, project } = setup('fr');
    const ids = collectDoubts(doc.reading, project, doc.sheets, 'fr').map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining(['materials', 'thermal-bridges']));
    expect(ids).not.toEqual(expect.arrayContaining([expect.stringMatching(/^(windows|heating|ventilation)$/)]));
  });
});
