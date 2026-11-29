/**
 * Exports d'une construction neuve et d'un bâtiment existant : chaque valeur porte la bonne base (lu / vous /
 * hypothèse / outil / manquant) dans les 15 feuilles du dossier ; le guide de saisie reprend les valeurs supposées
 * avec leur source ; le rendement s'écrit partout en pourcentage ; un débit hors de la plage certifiée de l'appareil
 * est signalé partout ; les hypothèses ont le même nom, la même valeur et la même source dans le dossier, le CSV, le
 * rapport et le guide ; le fichier de projet garde les champs vidés. Planches synthétiques (données inventées).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { basisOfProvenance, type Dossier, type DossierValue } from '../../src/core/cpe';
import type { Lang, PlanDocument, Project, ProjectAnswers } from '../../src/core/types';
import { applyDoubtAnswer, buildAutoProject, collectAssumptionCards, createEmptyProject, deriveSheets, DOUBT_CONFIRM } from '../../src/engine';
import { buildDossier, buildGuide, countAssumptions, parseProject, reportHtml, serializeProject, sheetsToCsv, type GuideItem } from '../../src/export';
import { escapeHtml } from '../../src/export/format';
import { t } from '../../src/i18n';
import { documentFromTruth, PLANCHES, readPlancheTruth, type PlancheName, type Truth } from '../engine/auto-planche';

const truths = new Map<PlancheName, Truth>();
beforeAll(async () => {
  for (const name of PLANCHES) truths.set(name, await readPlancheTruth(name));
});

type Variant = 'neuf' | 'existant';
const setup = (name: PlancheName, lang: Lang, variant: Variant = 'neuf'): { doc: PlanDocument; project: Project } => {
  const doc = documentFromTruth(truths.get(name)!);
  const base = createEmptyProject(lang);
  if (variant === 'existant') base.answers = { ...base.answers, occasion: 'existing' };
  return { doc, project: buildAutoProject(doc, base, lang).project };
};
const dossierOf = (doc: PlanDocument, p: Project, lang: Lang): Dossier => buildDossier(p, doc.sheets, lang, { reading: doc.reading! });
const fieldOf = (d: Dossier, sheet: string, key: string): DossierValue => d.sections.find((s) => s.key === sheet)!.fields.find((f) => f.key === key)!.value;
const guideItems = (p: Project, lang: Lang): GuideItem[] => buildGuide(deriveSheets(p, lang), p, lang).flatMap((s) => s.items);
const guideItem = (p: Project, lang: Lang, key: string): GuideItem | undefined => guideItems(p, lang).find((i) => i.key === key);

/** Base attendue d'une réponse du questionnaire, d'après le projet seul (règle écrite ici, indépendamment du code). */
function expectedBasis(a: ProjectAnswers, key: string): string {
  const how = a.proposed?.[key];
  if (!how) return 'user';
  // Hypothèse de construction neuve que la planche écrit telle quelle (« Triple vitrage », « PAC air/eau ») : lue.
  if (how.assumption === 'new-build') return how.read === true ? 'read' : 'usage';
  // Déduit par l'outil, pas écrit (air/eau d'une « PAC » sans type, eau chaude « par le générateur ») : hypothèse.
  if (how.tool === true) return 'usage';
  // Un « non » d'équipement déduit de l'absence de mention n'est écrit nulle part : hypothèse.
  if ((key === 'photovoltaic' || key === 'solarThermal') && (a as unknown as Record<string, unknown>)[key] === false) return 'usage';
  return how.confidence > 0 ? 'read' : 'usage';
}

/** Champs du dossier qui portent une réponse du questionnaire : feuille, champ, clé de la réponse. */
const ANSWER_FIELDS: readonly [string, string, string][] = [
  ['general', 'designation', 'projectName'],
  ['general', 'street', 'street'],
  ['general', 'buildingType', 'buildingType'],
  ['general', 'occasion', 'occasion'],
  ['general', 'yearBuilt', 'yearBuilt'],
  ['general', 'dwellings', 'dwellings'],
  ['general', 'attachment', 'attachment'],
  ['ventilation', 'kind', 'ventilation'],
  ['ventilation', 'unit', 'ventilationUnit'],
  ['ventilation', 'flow', 'ventilationFlow'],
  ['ventilation', 'recovery', 'heatRecovery'],
  ['ventilation', 'power', 'fanPower'],
  ['ventilation', 'airtightness', 'airtightness'],
  ['heating', 'generator', 'heatGenerator'],
  ['heating', 'emission', 'heatEmission'],
  ['heating', 'temps', 'emissionTemps'],
  ['hotWater', 'hotWater', 'hotWater'],
  ['hotWater', 'storageInside', 'hotWaterStorageInside'],
  ['photovoltaic', 'pv', 'photovoltaic'],
  ['photovoltaic', 'solarThermal', 'solarThermal'],
  ['other', 'thermalBridges', 'thermalBridges'],
  ['other', 'construction', 'thermalMass'],
];

/** Une source qui dit « supposé » : jamais sous l'étiquette « lu » ni « vous ». */
const ASSUMED_SOURCE = /Hypothèse|Annahme|valeur d.usage|Erfahrungswert|Rien d.écrit|Nichts im Plan|Valeur par défaut|Standardwert/i;
const NEW_BUILD_SOURCE = /^(Hypothèse de construction neuve|Annahme für einen Neubau)/;

/** Vérifie la base de TOUTES les valeurs du dossier ; rend la liste des écarts (vide = tout est juste). */
function basisErrors(d: Dossier, p: Project): string[] {
  const errors: string[] = [];
  const a = p.answers;
  const check = (where: string, v: DossierValue): void => {
    if (v.text === '') {
      if (v.basis !== undefined) errors.push(`${where} : vide mais base ${v.basis}`);
      return;
    }
    if (!v.basis) return void errors.push(`${where} : « ${v.text} » sans base`);
    if (v.basis === 'tool') {
      if (v.from !== 'calc') errors.push(`${where} : fixé par l'outil mais provenance ${v.from}`);
    } else if (v.basis !== basisOfProvenance(v.from)) errors.push(`${where} : base ${v.basis} pour la provenance ${v.from}`);
    if ((v.basis === 'read' || v.basis === 'user') && ASSUMED_SOURCE.test(v.source ?? '')) errors.push(`${where} : « ${v.text} » ${v.basis} avec la source « ${v.source} »`);
    if (NEW_BUILD_SOURCE.test(v.source ?? '') && v.basis !== 'usage') errors.push(`${where} : hypothèse de construction neuve sous la base ${v.basis}`);
  };
  for (const s of d.sections) {
    for (const f of s.fields) check(`${s.key}/${f.key}`, f.value);
    for (const t of s.tables) for (const r of t.rows) r.cells.forEach((c, i) => check(`${s.key}/${t.key}/${r.id}/${t.columns[i]?.key ?? i}`, c));
  }
  for (const [sheet, key, answer] of ANSWER_FIELDS) {
    const v = d.sections.find((s) => s.key === sheet)!.fields.find((f) => f.key === key)!.value;
    if (v.text === '') continue;
    const want = expectedBasis(a, answer);
    if (v.basis !== want) errors.push(`${sheet}/${key} : base ${v.basis}, attendu ${want}`);
    // Toute réponse supposée figure dans la liste des hypothèses (le compte affiché partout).
    if (want === 'usage' && a.proposed?.[answer] && !d.assumptions.some((x) => x.key === `proposed:${answer}`)) errors.push(`${sheet}/${key} : hypothèse absente de la liste`);
  }
  // Durée de fonctionnement (24 h/j) : une constante fixée par l'outil, jamais « vous », « lu » ni « hypothèse ».
  const hours = fieldOf(d, 'ventilation', 'hours');
  if (hours.text !== '' && hours.basis !== 'tool') errors.push(`ventilation/hours : base ${hours.basis}, attendu tool`);
  // n50 de l'option « classe A » : fixé par l'outil quand l'utilisateur a choisi l'option, sinon de la base du choix.
  if (a.airtightness === 'class-a-with-ventilation') {
    const n50 = fieldOf(d, 'ventilation', 'n50');
    const option = expectedBasis(a, 'airtightness');
    if (n50.basis !== (option === 'user' ? 'tool' : option)) errors.push(`ventilation/n50 : base ${n50.basis}, choix de l'option ${option}`);
  }
  return errors;
}

describe('base de chaque valeur du dossier (balayage des 15 feuilles)', () => {
  for (const name of PLANCHES) {
    for (const variant of ['neuf', 'existant'] as const) {
      for (const lang of ['fr', 'de'] as const) {
        it(`${name}, ${variant}, ${lang}`, () => {
          const { doc, project } = setup(name, lang, variant);
          const d = dossierOf(doc, project, lang);
          expect(d.sections).toHaveLength(15);
          expect(basisErrors(d, project)).toEqual([]);
        });
      }
    }
  }

  it('cartes confirmées puis valeurs saisies : « vous » partout, jamais « lu »', () => {
    const { doc, project } = setup('planche_A1_archicad', 'fr');
    let p = project;
    for (const c of collectAssumptionCards(doc.reading, p, doc.sheets, 'fr')) p = applyDoubtAnswer(p, c, DOUBT_CONFIRM, 'fr');
    // L'utilisateur saisit son Ug sur tous les types de fenêtres.
    p = { ...p, model: { ...p.model, windowTypes: p.model.windowTypes.map((w) => ({ ...w, ug: { value: 0.6, from: 'user' as const } })) } };
    const d = dossierOf(doc, p, 'fr');
    expect(basisErrors(d, p)).toEqual([]);
    const windows = d.sections.find((s) => s.key === 'windows')!.tables[0]!;
    const ug = windows.columns.findIndex((c) => c.key === 'ug');
    for (const r of windows.rows) expect(r.cells[ug]).toMatchObject({ text: '0,60', basis: 'user' });
  });

  it('porte dont le U est supposé : hormis les colonnes qui la nomment, rien n’y est lu', () => {
    for (const lang of ['fr', 'de'] as const) {
      const { doc, project } = setup('planche_A1_archicad', lang);
      const own = dossierOf(doc, project, lang).sections.find((s) => s.key === 'ownValues')!.tables[0]!;
      expect(own.rows.length).toBeGreaterThan(0);
      expect(own.columns.filter((c) => c.identifier).map((c) => c.key)).toEqual(['nr', 'name', 'type']);
      for (const r of own.rows) {
        const values = r.cells.filter((c, i) => !own.columns[i]!.identifier && c.text !== '');
        // U supposé (usage), Fx fixé par l'outil (1,00) ou supposé (0,80 vers un local non chauffé).
        expect(values.length, r.id).toBe(2);
        expect(values[0]!.basis, r.id).toBe('usage');
        for (const c of values) expect(['tool', 'usage'], r.id).toContain(c.basis);
      }
    }
  });

  it('Uf effacé : le Uw n’est plus celui de l’ancien Uf, il est à saisir', () => {
    const { doc, project } = setup('planche_A1_archicad', 'fr');
    const before = dossierOf(doc, project, 'fr').sections.find((s) => s.key === 'windows')!.tables[0]!;
    const uwCol = before.columns.findIndex((c) => c.key === 'uw');
    expect(before.rows.every((r) => r.cells[uwCol]!.text !== '')).toBe(true);
    // Uw pré-calculé enregistré sur le type (comme après une confirmation), puis Uf vidé par l'utilisateur.
    const p: Project = {
      ...project,
      model: { ...project.model, windowTypes: project.model.windowTypes.map((w) => ({ ...w, uw: { value: 0.71, from: 'default' as const, note: 'Pré-calcul EN ISO 10077-1 — LuxEeB-Tool fait foi' }, ug: { value: 0.6, from: 'user' as const }, uf: null })) },
    };
    const d = dossierOf(doc, p, 'fr');
    const windows = d.sections.find((s) => s.key === 'windows')!.tables[0]!;
    for (const r of windows.rows) {
      expect(r.cells[uwCol]!.text).toBe('');
      expect(r.cells[uwCol]!.doubt).toMatch(/Uw à saisir/);
    }
    // L'enveloppe ne garde pas non plus l'ancien Uw pour les lignes de fenêtres.
    const env = d.sections.find((s) => s.key === 'envelope')!.tables[0]!;
    const u = env.columns.findIndex((c) => c.key === 'u');
    const ids = new Set(deriveSheets(p, 'fr').envelope.filter((r) => r.kind === 'window').map((r) => r.id));
    for (const r of env.rows.filter((x) => ids.has(x.id))) expect(r.cells[u]!.text).not.toBe('0,71');
  });
});

describe('guide de saisie d’une construction neuve', () => {
  for (const lang of ['fr', 'de'] as const) {
    it(`${lang} : appareil, débit, durée, rendement, puissance, étanchéité, vitrage, chauffage, eau chaude, ballon — hypothèses avec la source du dossier`, () => {
      const { doc, project } = setup('planche_A1_archicad', lang);
      const a = project.answers;
      const d = dossierOf(doc, project, lang);
      const items = guideItems(project, lang);
      const get = (key: string): GuideItem => {
        const x = items.find((i) => i.key === key);
        expect(x, key).toBeDefined();
        return x!;
      };
      const pairs: [string, string, string][] = [
        ['remaining.ventilationUnit', a.ventilationUnit!, 'ventilationUnit'],
        ['remaining.ventilationFlow', `${a.ventilationFlow} m³/h`, 'ventilationFlow'],
        ['remaining.heatRecovery', '90 %', 'heatRecovery'],
        ['remaining.fanPower', '0,24 W/(m³/h)', 'fanPower'],
        ['remaining.airtightness', t(lang, 'export.dossier.airtightness.classA'), 'airtightness'],
        ['windows.generation', t(lang, 'export.enum.windowGeneration.triple'), 'windowGeneration'],
        ['remaining.heating', t(lang, 'export.enum.generator.heat-pump-air'), 'heatGenerator'],
        ['remaining.hotWater', t(lang, 'export.enum.hotWater.with-heating'), 'hotWater'],
        ['remaining.hotWaterStorage', t(lang, 'export.common.yes'), 'hotWaterStorageInside'],
        ['remaining.emissionTemps', '35/28', 'emissionTemps'],
      ];
      for (const [key, value, answer] of pairs) {
        const x = get(key);
        expect(x.value, key).toBe(value);
        expect(x.from, key).toBe('default');
        // Même source que dans le dossier.
        expect(x.note, key).toContain(a.proposed![answer]!.source);
        expect(d.assumptions.find((y) => y.key === `proposed:${answer}`)!.source).toBe(a.proposed![answer]!.source);
      }
      // 24 h/j : constante fixée par l'outil, montrée « outil » (jamais une hypothèse ni « vous »).
      expect(get('remaining.ventilationHours')).toMatchObject({ copy: '24', from: 'calc', tool: true });
      expect(get('remaining.ventilationFlow').copy).toBe(String(a.ventilationFlow));
      expect(get('remaining.n50').value).toBe('0,60 1/h');
      expect(get('remaining.n50').value).not.toMatch(/pas de test|kein Luftdichtheitstest/);
    });
  }

  it('jamais « votre réponse » pour ce que l’utilisateur n’a pas répondu ; « votre réponse » une fois confirmé', () => {
    for (const lang of ['fr', 'de'] as const) {
      for (const name of PLANCHES) {
        for (const variant of ['neuf', 'existant'] as const) {
          const { project } = setup(name, lang, variant);
          for (const x of guideItems(project, lang)) {
            if (x.from !== 'user') expect(x.note ?? '', `${name} ${variant} ${lang} ${x.key}`).not.toMatch(/votre réponse|Ihre Antwort|Ihrer Antwort/i);
          }
        }
      }
    }
    const { doc, project } = setup('planche_A1_archicad', 'fr');
    let p = project;
    for (const c of collectAssumptionCards(doc.reading, p, doc.sheets, 'fr')) p = applyDoubtAnswer(p, c, DOUBT_CONFIRM, 'fr');
    for (const key of ['windows.generation', 'remaining.heating', 'remaining.ventilationUnit', 'remaining.heatRecovery']) {
      expect(guideItem(p, 'fr', key), key).toMatchObject({ from: 'user' });
      expect(guideItem(p, 'fr', key)!.note, key).toMatch(/^Votre réponse\./);
    }
  });
});

describe('rendement de récupération : une seule écriture, en pourcentage', () => {
  for (const lang of ['fr', 'de'] as const) {
    it(`${lang} : dossier, CSV, rapport, guide et fichier de projet`, () => {
      const { doc, project } = setup('planche_A1_archicad', lang);
      expect(project.answers.heatRecovery).toBe(0.9);
      const d = dossierOf(doc, project, lang);
      expect(fieldOf(d, 'ventilation', 'recovery')).toMatchObject({ text: '90 %', number: 0.9 });
      const plaus = d.sections.find((s) => s.key === 'plausibility')!.tables[0]!.rows.find((r) => r.id === 'heatRecovery')!;
      expect(plaus.cells.slice(1, 3).map((c) => c.text)).toEqual(['90 %', '60–95 %']);
      const der = deriveSheets(project, lang);
      const csv = sheetsToCsv(der, project, lang);
      const wrg = csv.split('\r\n').filter((l) => l.startsWith('Wärmebereitstellungsgrad'));
      expect(wrg.length).toBeGreaterThan(0);
      for (const l of wrg) {
        expect(l).toContain('90 %');
        expect(l).not.toMatch(/;0,90?;|0,9 %|9000|90,0 %/);
      }
      const html = reportHtml(der, project, lang);
      expect(html).toContain('<td>90 %</td>');
      expect(html).not.toMatch(/<td[^>]*>0,90<\/td>/);
      expect(guideItem(project, lang, 'remaining.heatRecovery')).toMatchObject({ value: '90 %', copy: '90%' });
      for (const text of [csv, html, guideItems(project, lang).map((x) => `${x.value} ${x.note ?? ''}`).join('\n')]) expect(text).not.toMatch(/0,9 %|9000 %|90,0 %/);
      // Le fichier de projet garde la valeur interne.
      expect(parseProject(serializeProject(project)).answers.heatRecovery).toBe(0.9);
    });
  }

  it('un rendement non entier garde sa décimale (88,5 %)', () => {
    const { doc, project } = setup('planche_A1_archicad', 'fr');
    const p: Project = { ...project, answers: { ...project.answers, heatRecovery: 0.885, proposed: { ...project.answers.proposed } } };
    delete p.answers.proposed!.heatRecovery;
    expect(fieldOf(dossierOf(doc, p, 'fr'), 'ventilation', 'recovery').text).toBe('88,5 %');
    expect(guideItem(p, 'fr', 'remaining.heatRecovery')).toMatchObject({ value: '88,5 %', copy: '88,5%', from: 'user' });
  });
});

describe('débit hors de la plage certifiée de l’appareil', () => {
  const BELOW = { fr: /débit de (\d+) m³\/h sous la plage certifiée de l’appareil \(70 à 270 m³\/h\)/, de: /Volumenstrom von (\d+) m³\/h unter dem zertifizierten Bereich des Geräts \(70 bis 270 m³\/h\)/ };
  for (const lang of ['fr', 'de'] as const) {
    it(`${lang} : petit logement (moins de 70 m³/h), signalé dans le dossier, le CSV, le rapport et le guide, jamais « couvre »`, () => {
      const { doc, project } = setup('planche_A2_de_titres_dessus', lang);
      const flow = project.answers.ventilationFlow!;
      expect(flow).toBeLessThan(70);
      expect(project.answers.ventilationUnit).toBe('Zehnder ComfoAir Q350');
      const d = dossierOf(doc, project, lang);
      for (const key of ['unit', 'flow']) expect(fieldOf(d, 'ventilation', key).doubt ?? '', key).toMatch(BELOW[lang]);
      expect(d.assumptions.find((x) => x.key === 'proposed:ventilationUnit')!.text).toMatch(BELOW[lang]);
      const der = deriveSheets(project, lang);
      const csv = sheetsToCsv(der, project, lang);
      const html = reportHtml(der, project, lang);
      const guide = guideItems(project, lang);
      expect(csv).toMatch(BELOW[lang]);
      expect(html).toContain(escapeHtml(fieldOf(d, 'ventilation', 'unit').doubt!));
      expect(guide.find((x) => x.key === 'remaining.ventilationUnit')!.note).toMatch(BELOW[lang]);
      expect(Number(BELOW[lang].exec(csv)![1])).toBe(flow);
      for (const text of [JSON.stringify(d), csv, html, JSON.stringify(guide)]) expect(text).not.toMatch(/qui couvre|deckt .* ab\b/);
    });
  }

  it('au-dessus de la plage d’un appareil choisi par l’utilisateur', () => {
    const { doc, project } = setup('planche_A1_archicad', 'fr');
    const p: Project = { ...project, answers: { ...project.answers, ventilationUnit: 'Zehnder ComfoAir Q350', ventilationFlow: 300, proposed: { ...project.answers.proposed } } };
    delete p.answers.proposed!.ventilationUnit;
    delete p.answers.proposed!.ventilationFlow;
    const d = dossierOf(doc, p, 'fr');
    expect(fieldOf(d, 'ventilation', 'unit').doubt).toBe('débit de 300 m³/h au-dessus de la plage certifiée de l’appareil (70 à 270 m³/h)');
    expect(guideItem(p, 'fr', 'remaining.ventilationUnit')!.note).toContain('au-dessus de la plage certifiée');
    // Choisi par l'utilisateur (pas une hypothèse) : le CSV et le rapport le disent aussi, à côté de l'appareil.
    const der = deriveSheets(p, 'fr');
    const range = 'Zehnder ComfoAir Q350 (débit de 300 m³/h au-dessus de la plage certifiée de l’appareil (70 à 270 m³/h))';
    expect(sheetsToCsv(der, p, 'fr')).toContain(range);
    expect(reportHtml(der, p, 'fr')).toContain(escapeHtml(range));
  });

  it('dans la plage : rien n’est signalé', () => {
    const { doc, project } = setup('planche_A1_archicad', 'fr');
    const d = dossierOf(doc, project, 'fr');
    expect(fieldOf(d, 'ventilation', 'unit').doubt).toBeUndefined();
    expect(JSON.stringify(d)).not.toMatch(/plage certifiée de l’appareil/);
  });
});

describe('cohérence des hypothèses de construction neuve entre dossier, CSV, rapport et guide', () => {
  const GUIDE_KEY: Record<string, string> = {
    windowGeneration: 'windows.generation',
    heatGenerator: 'remaining.heating',
    heatEmission: 'remaining.emission',
    emissionTemps: 'remaining.emissionTemps',
    hotWater: 'remaining.hotWater',
    hotWaterStorageInside: 'remaining.hotWaterStorage',
    ventilation: 'remaining.ventilation',
    ventilationUnit: 'remaining.ventilationUnit',
    ventilationFlow: 'remaining.ventilationFlow',
    heatRecovery: 'remaining.heatRecovery',
    fanPower: 'remaining.fanPower',
    airtightness: 'remaining.airtightness',
  };
  for (const name of ['planche_A1_archicad', 'planche_A2_de_titres_dessus', 'planche_2pages'] as const) {
    for (const lang of ['fr', 'de'] as const) {
      it(`${name}, ${lang} : même nom, valeur, unité et source partout ; même compte`, () => {
        const { doc, project } = setup(name, lang);
        const d = dossierOf(doc, project, lang);
        const der = deriveSheets(project, lang);
        const csv = sheetsToCsv(der, project, lang);
        const html = reportHtml(der, project, lang);
        const items = guideItems(project, lang);
        const sep = lang === 'de' ? ': ' : ' : ';
        const group = d.assumptions.filter((x) => x.group === 'new-build' && x.key.startsWith('proposed:'));
        expect(group.length).toBeGreaterThan(5);
        for (const x of group) {
          const key = x.key.slice('proposed:'.length);
          expect(csv, x.key).toContain(x.text);
          expect(csv, x.key).toContain(x.source);
          expect(html, x.key).toContain(escapeHtml(x.text));
          expect(html, x.key).toContain(escapeHtml(x.source));
          const g = items.find((i) => i.key === GUIDE_KEY[key]);
          expect(g, x.key).toBeDefined();
          // « Nom : valeur » du dossier : le guide porte le même nom et la même valeur, et la même source.
          const [label, ...rest] = x.text.split(sep);
          expect(g!.label.toLowerCase(), x.key).toContain(label!.toLowerCase());
          expect(rest.join(sep), x.key).toContain(g!.value);
          expect(g!.from, x.key).toBe('default');
          expect(g!.note, x.key).toContain(x.source);
        }
        // Le compte des hypothèses : le même dans le dossier, le CSV et le rapport.
        const lines = csv.split('\r\n');
        const start = lines.indexOf(t(lang, 'export.csv.section.dossierAssumptions')) + 2;
        const end = lines.indexOf('', start);
        const csvRows = lines.slice(start, end === -1 ? undefined : end).filter((l) => l !== t(lang, 'export.dossier.assumptions.newBuild'));
        expect(csvRows.length).toBe(countAssumptions(d));
        const block = html.slice(html.indexOf(escapeHtml(t(lang, 'export.report.section.dossierAssumptions'))));
        const table = block.slice(0, block.indexOf('</table>'));
        expect((table.match(/<tr><td>/g) ?? []).length).toBe(countAssumptions(d));
        // Unités écrites, aucune clé brute, typographie allemande.
        expect(fieldOf(d, 'ventilation', 'flow').text).toMatch(/^\d+$/);
        const texts = d.assumptions.map((y) => y.text);
        for (const s of texts) expect(s).not.toMatch(/(^|[\s:])(ug|uf|psi)\s\d/);
        expect(csv).not.toMatch(/:\s(ug|uf|psi)\s\d/);
        if (lang === 'de') for (const s of texts) expect(s, s).not.toMatch(/\s:\s/);
      });
    }
  }
});

describe('fichier de projet : champs des hypothèses gardés tels quels', () => {
  it('settledAssumptions, propositions marquées, valeurs vidées par l’utilisateur (null)', () => {
    const { doc, project } = setup('planche_A1_archicad', 'fr');
    const ventilation = collectAssumptionCards(doc.reading, project, doc.sheets, 'fr').find((c) => c.id === 'ventilation')!;
    let p = applyDoubtAnswer(project, ventilation, DOUBT_CONFIRM, 'fr');
    expect(p.answers.settledAssumptions).toContain('ventilation');
    // L'utilisateur vide le rendement et l'appareil, et le Uf d'un type de fenêtre.
    const proposed = { ...(p.answers.proposed ?? {}) };
    delete proposed.heatRecovery;
    delete proposed.ventilationUnit;
    p = {
      ...p,
      answers: { ...p.answers, heatRecovery: null, ventilationUnit: null, proposed },
      model: { ...p.model, windowTypes: p.model.windowTypes.map((w, i) => (i === 0 ? { ...w, uf: null } : w)) },
    };
    const back = parseProject(serializeProject(p));
    expect(back.answers).toEqual(p.answers);
    expect(back.answers.heatRecovery).toBeNull();
    expect(back.answers.ventilationUnit).toBeNull();
    expect('heatRecovery' in (back.answers.proposed ?? {})).toBe(false);
    expect(back.model.windowTypes[0]!.uf).toBeNull();
    expect(back.answers.proposed?.windowGeneration?.assumption).toBe('new-build');
    // Rouvert, le dossier montre ces champs vides (à saisir), pas une valeur du certificat.
    const d = dossierOf(doc, back, 'fr');
    expect(fieldOf(d, 'ventilation', 'recovery').text).toBe('');
    expect(fieldOf(d, 'ventilation', 'unit').text).toBe('');
    expect(dossierOf(doc, back, 'fr')).toEqual(dossierOf(doc, p, 'fr'));
  });
});
