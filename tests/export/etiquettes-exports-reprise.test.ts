/**
 * Reprise du lot « exports et étiquettes » après vérification : n50 fixé par l'option de l'outil dans le relevé CSV
 * et le rapport (jamais « vous ») ; provenance honnête des lignes du dossier dans le CSV (cotes lues ET Ug saisi) ;
 * source d'un appareil écrit sur la planche gardée hors de la plage ; appareil reconnu dans un nom plus long ; débit
 * non entier gardé. Planches synthétiques (données inventées).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Dossier, DossierValue } from '../../src/core/cpe';
import type { Lang, PlanDocument, Project } from '../../src/core/types';
import { applyDoubtAnswer, buildAutoProject, collectAssumptionCards, createEmptyProject, deriveSheets, DOUBT_CONFIRM } from '../../src/engine';
import { buildDossier, buildGuide, reportHtml, sheetsToCsv, type GuideItem } from '../../src/export';
import { escapeHtml } from '../../src/export/format';
import { t } from '../../src/i18n';
import { documentFromTruth, PLANCHES, readPlancheTruth, type PlancheName, type Truth } from '../engine/auto-planche';

const truths = new Map<PlancheName, Truth>();
beforeAll(async () => {
  for (const name of PLANCHES) truths.set(name, await readPlancheTruth(name));
});

const setup = (name: PlancheName, lang: Lang): { doc: PlanDocument; project: Project } => {
  const doc = documentFromTruth(truths.get(name)!);
  return { doc, project: buildAutoProject(doc, createEmptyProject(lang), lang).project };
};
const confirmAll = (doc: PlanDocument, project: Project, lang: Lang): Project => {
  let p = project;
  for (const c of collectAssumptionCards(doc.reading, p, doc.sheets, lang)) p = applyDoubtAnswer(p, c, DOUBT_CONFIRM, lang);
  return p;
};
const dossierOf = (doc: PlanDocument, p: Project, lang: Lang): Dossier => buildDossier(p, doc.sheets, lang, { reading: doc.reading! });
const fieldOf = (d: Dossier, sheet: string, key: string): DossierValue => d.sections.find((s) => s.key === sheet)!.fields.find((f) => f.key === key)!.value;
const guideItem = (p: Project, lang: Lang, key: string): GuideItem | undefined =>
  buildGuide(deriveSheets(p, lang), p, lang)
    .flatMap((s) => s.items)
    .find((i) => i.key === key);

/** Découpe une ligne CSV (séparateur « ; », guillemets doublés). */
function csvCells(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') (cur += '"'), i++;
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ';') out.push(cur), (cur = '');
    else cur += ch;
  }
  out.push(cur);
  return out;
}
const csvLines = (csv: string): string[][] => csv.replace(/^﻿/, '').split('\r\n').map(csvCells);

/** Ligne du rapport dont la première cellule est `label` (texte HTML de la ligne entière). */
function reportRow(html: string, label: string): string {
  const row = html.split('<tr>').find((r) => r.startsWith(`<td>${escapeHtml(label)}</td>`));
  expect(row, label).toBeDefined();
  return row!;
}

describe('n50 de l’option « classe A » : fixé par l’outil dans le CSV et le rapport, jamais « vous »', () => {
  // La planche sans titres ne propose pas l'option (rien n'y dit une construction neuve ventilée) : vérifié à part.
  it('planche sans titres : pas d’option « classe A » proposée', () => {
    expect(setup('planche_sans_titres', 'fr').project.answers.airtightness).not.toBe('class-a-with-ventilation');
  });
  for (const name of PLANCHES.filter((n) => n !== 'planche_sans_titres')) {
    for (const lang of ['fr', 'de'] as const) {
      it(`${name}, ${lang}`, () => {
        const { doc, project } = setup(name, lang);
        const label = t(lang, 'export.fact.n50');
        const toolLabel = t(lang, 'export.basis.tool');
        const userLabel = t(lang, 'export.prov.user');
        const factLine = (p: Project): string[] => {
          const lines = csvLines(sheetsToCsv(deriveSheets(p, lang), p, lang)).filter((l) => l[0] === label);
          expect(lines, 'une seule ligne n50 dans le relevé du projet').toHaveLength(1);
          return lines[0]!;
        };

        // Option supposée (construction neuve) : hypothèse, comme dans le dossier.
        expect(project.answers.airtightness).toBe('class-a-with-ventilation');
        expect(fieldOf(dossierOf(doc, project, lang), 'ventilation', 'n50').basis).toBe('usage');
        expect(factLine(project)[2]).toBe(t(lang, 'export.prov.default'));
        expect(reportRow(reportHtml(deriveSheets(project, lang), project, lang), label)).toContain('tag-default');

        // Option confirmée : n50 = 0,6 est fixé par l'outil — ni « vous », ni « lu ».
        const p = confirmAll(doc, project, lang);
        expect(p.answers.airtightness).toBe('class-a-with-ventilation');
        expect(p.answers.proposed?.airtightness).toBeUndefined();
        expect(fieldOf(dossierOf(doc, p, lang), 'ventilation', 'n50').basis).toBe('tool');
        const line = factLine(p);
        expect(line[2]).toBe(toolLabel);
        expect(line.join(';')).not.toContain(userLabel);
        const html = reportHtml(deriveSheets(p, lang), p, lang);
        const row = reportRow(html, label);
        expect(row).toContain(`title="${escapeHtml(toolLabel)}"`);
        expect(row).not.toMatch(/tag-user|tag-plan/);
        // La légende du rapport explique cette étiquette.
        expect(html).toContain(`<td>${escapeHtml(toolLabel)}</td>`);
        // Le guide le dit aussi (valeur fixée par l'outil, rien à saisir).
        expect(guideItem(p, lang, 'remaining.n50')).toMatchObject({ tool: true, copy: '' });
      });
    }
  }

  it('n50 mesuré saisi par l’utilisateur (sans l’option) : « vous », pas « outil »', () => {
    const { project } = setup('planche_A1_archicad', 'fr');
    const proposed = { ...project.answers.proposed };
    delete proposed.airtightness;
    const p: Project = { ...project, answers: { ...project.answers, airtightness: null, n50: 0.45, proposed } };
    const line = csvLines(sheetsToCsv(deriveSheets(p, 'fr'), p, 'fr')).find((l) => l[0] === t('fr', 'export.fact.n50'))!;
    expect(line.slice(1, 3)).toEqual(['0,45 1/h', t('fr', 'export.prov.user')]);
    expect(guideItem(p, 'fr', 'remaining.n50')!.tool).toBeUndefined();
  });
});

describe('provenance des lignes du dossier dans le CSV : chaque base présente, jamais la seule « lu » pour un Ug saisi', () => {
  for (const lang of ['fr', 'de'] as const) {
    it(`fenêtres aux cotes lues et au Ug saisi, ${lang}`, () => {
      const { doc, project } = setup('planche_A1_archicad', lang);
      let p = confirmAll(doc, project, lang);
      p = { ...p, model: { ...p.model, windowTypes: p.model.windowTypes.map((w) => ({ ...w, ug: { value: 0.6, from: 'user' as const } })) } };
      const d = dossierOf(doc, p, lang);
      const section = d.sections.find((s) => s.key === 'windows')!;
      const table = section.tables[0]!;
      expect(table.rows.length).toBeGreaterThan(0);
      const lines = csvLines(sheetsToCsv(deriveSheets(p, lang), p, lang));
      const heading = lines.findIndex((l) => l.length === 1 && l[0]!.startsWith(section.luxeebName) && l[0]!.endsWith(`(${table.key})`));
      expect(heading).toBeGreaterThan(0);
      const rows = lines.slice(heading + 2, heading + 2 + table.rows.length);
      const read = t(lang, 'export.prov.plan');
      const user = t(lang, 'export.prov.user');
      table.rows.forEach((r, i) => {
        const prov = rows[i]![table.columns.length]!;
        const bases = new Set(r.cells.filter((c, j) => c.text !== '' && !table.columns[j]!.identifier).map((c) => c.basis));
        // Ug saisi : « vous » figure toujours ; « lu » seulement à côté, jamais seul.
        expect(prov, r.id).toContain(user);
        expect(prov, r.id).not.toBe(read);
        if (bases.has('read')) expect(prov, r.id).toContain(read);
        if (bases.has('usage')) expect(prov, r.id).toContain(t(lang, 'export.prov.default'));
      });
    });
  }

  it('porte au U supposé et au Fx fixé : « hypothèse » d’abord, puis « outil », jamais « lu »', () => {
    const { doc, project } = setup('planche_A1_archicad', 'fr');
    const d = dossierOf(doc, project, 'fr');
    const section = d.sections.find((s) => s.key === 'ownValues')!;
    const table = section.tables[0]!;
    const lines = csvLines(sheetsToCsv(deriveSheets(project, 'fr'), project, 'fr'));
    const heading = lines.findIndex((l) => l.length === 1 && l[0]!.endsWith(`(${table.key})`) && l[0]!.includes(section.title));
    const rows = lines.slice(heading + 2, heading + 2 + table.rows.length);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      const prov = r[table.columns.length]!;
      expect(prov.startsWith(t('fr', 'export.prov.default'))).toBe(true);
      expect(prov).not.toContain(t('fr', 'export.prov.plan'));
    }
  });
});

describe('ventilation : source, nom et débit tels que le projet les porte', () => {
  it('appareil ÉCRIT sur la planche, débit hors plage : sa source « écrit sur la planche » reste', () => {
    const { doc, project } = setup('planche_A1_archicad', 'fr');
    const named = t('fr', 'newbuild.source.unitNamed', { unit: 'Zehnder ComfoAir Q350', source: 'certificat de l’appareil' });
    const proposed = { ...project.answers.proposed };
    delete proposed.ventilationFlow;
    proposed.ventilationUnit = { confidence: 0.7, source: named };
    proposed.heatRecovery = { confidence: 0, source: named, assumption: 'new-build' };
    proposed.fanPower = { confidence: 0, source: named, assumption: 'new-build' };
    const p: Project = { ...project, answers: { ...project.answers, ventilation: 'balanced-hr', ventilationUnit: 'Zehnder ComfoAir Q350', ventilationFlow: 300, heatRecovery: 0.9, fanPower: 0.24, proposed } };
    const d = dossierOf(doc, p, 'fr');
    for (const key of ['proposed:heatRecovery', 'proposed:fanPower']) expect(d.assumptions.find((x) => x.key === key)?.source, key).toBe(named);
    expect(fieldOf(d, 'ventilation', 'recovery').source).toBe(named);
    // Le débit hors plage reste signalé à côté de l'appareil.
    expect(fieldOf(d, 'ventilation', 'unit').doubt).toBe('débit de 300 m³/h au-dessus de la plage certifiée de l’appareil (70 à 270 m³/h)');
  });

  const BELOW = { fr: /débit de \d+ m³\/h sous la plage certifiée de l’appareil \(70 à 270 m³\/h\)/, de: /Volumenstrom von \d+ m³\/h unter dem zertifizierten Bereich des Geräts \(70 bis 270 m³\/h\)/ };
  const withUnit = (project: Project, unit: string): Project => {
    const proposed = { ...project.answers.proposed };
    delete proposed.ventilationUnit;
    return { ...project, answers: { ...project.answers, ventilationUnit: unit, proposed } };
  };
  for (const lang of ['fr', 'de'] as const) {
    it(`appareil nommé dans un texte plus long (${lang}) : la plage certifiée est quand même signalée`, () => {
      const { doc, project } = setup('planche_A2_de_titres_dessus', lang);
      expect(project.answers.ventilationFlow!).toBeLessThan(70);
      for (const unit of ['VMC double flux Zehnder ComfoAir Q350', 'ZEHNDER COMFOAIR Q-350', 'Lüftungsgerät Zehnder Comfoair Q 350 (Wohnung)', 'comfoair q350']) {
        const p = withUnit(project, unit);
        const d = dossierOf(doc, p, lang);
        expect(fieldOf(d, 'ventilation', 'unit').doubt ?? '', unit).toMatch(BELOW[lang]);
        expect(guideItem(p, lang, 'remaining.ventilationUnit')!.note ?? '', unit).toMatch(BELOW[lang]);
        expect(sheetsToCsv(deriveSheets(p, lang), p, lang), unit).toMatch(BELOW[lang]);
      }
      // Pas un modèle de la gamme, ou plusieurs : rien n'est affirmé.
      for (const unit of ['Zehnder ComfoAir Q3500', 'Zehnder ComfoAir Q350 ou ComfoAir Q450', 'Autre appareil']) {
        expect(fieldOf(dossierOf(doc, withUnit(project, unit), lang), 'ventilation', 'unit').doubt, unit).toBeUndefined();
      }
    });
  }

  it('débit non entier saisi par l’utilisateur : « 112,5 » partout, jamais arrondi à 113', () => {
    const { doc, project } = setup('planche_A1_archicad', 'fr');
    const proposed = { ...project.answers.proposed };
    delete proposed.ventilationFlow;
    const p: Project = { ...project, answers: { ...project.answers, ventilationFlow: 112.5, proposed } };
    expect(fieldOf(dossierOf(doc, p, 'fr'), 'ventilation', 'flow').text).toBe('112,5');
    expect(guideItem(p, 'fr', 'remaining.ventilationFlow')).toMatchObject({ value: '112,5 m³/h', copy: '112,5' });
    const csv = sheetsToCsv(deriveSheets(p, 'fr'), p, 'fr');
    expect(csv).toContain('112,5 m³/h');
    expect(csv).not.toMatch(/\b113\b/);
  });
});
