/**
 * De bout en bout, sur les planches SYNTHÉTIQUES lues par le vrai lecteur (données inventées) : aucune valeur
 * seulement lue ou proposée n'est étiquetée « saisi ou confirmé par l'expert » dans le CSV, le rapport imprimable et
 * les tableaux du guide (blocs à coller), et la provenance y est la même que dans le dossier. Trois parcours : aucune
 * réponse ; « je ne sais pas » partout ; tout confirmé.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Lang, PlanDocument, Project, Provenance } from '../../src/core/types';
import { applyDoubtAnswer, buildAutoProject, collectDoubts, createEmptyProject, deriveSheets, DOUBT_CONFIRM, DOUBT_UNKNOWN } from '../../src/engine';
import { buildDossier, buildGuide, reportHtml, sheetsToCsv } from '../../src/export';
import { projectFacts } from '../../src/export/answers';
import { provenanceLabel } from '../../src/export/format';
import { LUXEEB_SHEET } from '../../src/export/luxeeb-terms';
import { readPdfDetailed } from '../../src/readers/pdf';
import { fixtureBytes } from '../readers/pdf/helpers';

const PLANCHES = [
  ['planche_A1_archicad', 'fr'],
  ['planche_2pages', 'fr'],
  ['planche_A2_de_titres_dessus', 'de'],
] as const;
const docs = new Map<string, PlanDocument>();
beforeAll(async () => {
  for (const [name, lang] of PLANCHES) docs.set(name, (await readPdfDetailed(fixtureBytes(`planche/${name}.pdf`), `${name}.pdf`, { lang })).doc);
}, 60000);

type Mode = 'none' | 'unknown' | 'confirm';

function play(doc: PlanDocument, lang: Lang, mode: Mode): Project {
  let p = buildAutoProject(doc, createEmptyProject(lang), lang).project;
  if (mode === 'none') return p;
  for (let i = 0; i < 40; i++) {
    const open = collectDoubts(doc.reading, p, doc.sheets, lang);
    if (open.length === 0) break;
    const d = open[0]!;
    const v = mode === 'unknown' ? DOUBT_UNKNOWN : d.proposal ? DOUBT_CONFIRM : (d.options[0]?.value ?? DOUBT_CONFIRM);
    p = applyDoubtAnswer(p, d, v, lang);
  }
  return p;
}

/** Lignes du CSV, cellules séparées (sans guillemets dans ces fichiers d'essai). */
const rows = (csv: string): string[][] => csv.replace(/^﻿/, '').split('\r\n').map((l) => l.split(';'));

describe.each(PLANCHES)('%s', (name, lang) => {
  const userLabel = provenanceLabel('user', lang);

  it.each(['none', 'unknown'] as const)('parcours « %s » : rien n’est étiqueté « confirmé par l’expert »', (mode) => {
    const doc = docs.get(name)!;
    const p = play(doc, lang, mode);
    const derived = deriveSheets(p, lang);
    expect(sheetsToCsv(derived, p, lang)).not.toContain(userLabel);
    // Rapport imprimable : la seule étiquette « expert » est celle de la légende.
    expect(reportHtml(derived, p, lang).match(/class="tag tag-user"/g) ?? []).toHaveLength(1);
    const dossier = buildDossier(p, doc.sheets, lang, { reading: doc.reading!, derived });
    const values = dossier.sections.flatMap((s) => [...s.fields.map((f) => f.value), ...s.tables.flatMap((t) => t.rows.flatMap((r) => r.cells))]);
    expect(values.filter((v) => v.from === 'user').map((v) => v.text)).toEqual([]);
    for (const tb of buildGuide(derived, p, lang).flatMap((s) => s.tables)) expect(tb.rows.every((r) => r.from !== 'user'), tb.key).toBe(true);
    expect(projectFacts(p, lang).every((f) => f.from !== 'user')).toBe(true);
  });

  it('tout confirmé : la provenance du CSV et du rapport est celle du dossier', () => {
    const doc = docs.get(name)!;
    const p = play(doc, lang, 'confirm');
    const derived = deriveSheets(p, lang);
    const dossier = buildDossier(p, doc.sheets, lang, { reading: doc.reading!, derived });
    const field = (section: string, key: string): Provenance | null => dossier.sections.find((s) => s.key === section)!.fields.find((f) => f.key === key)!.value.from;
    const facts = new Map(projectFacts(p, lang).map((f) => [f.key, f.from]));
    const pairs: [string, string, string][] = [
      ['name', 'general', 'designation'],
      ['street', 'general', 'street'],
      ['buildingType', 'general', 'buildingType'],
      ['occasion', 'general', 'occasion'],
      ['yearBuilt', 'general', 'yearBuilt'],
      ['dwellings', 'general', 'dwellings'],
      ['heating', 'heating', 'generator'],
      ['emission', 'heating', 'emission'],
      ['hotWater', 'hotWater', 'hotWater'],
      ['ventilation', 'ventilation', 'kind'],
      ['photovoltaic', 'photovoltaic', 'pv'],
      ['solarThermal', 'photovoltaic', 'solarThermal'],
    ];
    for (const [fact, section, key] of pairs) expect(facts.get(fact) ?? null, `${fact}`).toBe(field(section, key));
    // Ce que la lecture a seulement proposé, sans question posée (cartouche), reste « lu » partout.
    for (const key of ['projectName', 'street', 'occasion', 'yearBuilt'] as const) {
      if (!p.answers.proposed?.[key] || !p.answers[key]) continue;
      expect(p.answers.resolvedDoubts?.[key === 'yearBuilt' ? 'year' : key === 'occasion' ? 'occasion' : 'identity'], key).toBeUndefined();
    }
    const csv = rows(sheetsToCsv(derived, p, lang));
    const project = csv.findIndex((r) => r[0] === (lang === 'de' ? 'Projektdaten' : 'Données du projet'));
    expect(project).toBeGreaterThan(0);
    for (const f of projectFacts(p, lang)) {
      const line = csv.slice(project).find((r) => r[0] === f.label)!;
      expect(line[2], f.key).toBe(provenanceLabel(f.value ? f.from : null, lang));
    }
    // Lignes d'enveloppe : même provenance dans le guide (blocs à coller) que dans le relevé.
    const env = buildGuide(derived, p, lang).flatMap((s) => s.tables).find((t) => t.key === 'envelope')!;
    for (const r of env.rows) expect(r.from, r.id).toBe(derived.envelope.find((x) => x.id === r.id)!.from);
  });
});

describe('lignes vers un local non chauffé : pas d’orientation inventée', () => {
  it('CSV, guide et bloc à coller laissent l’orientation vide, comme le dossier', () => {
    const doc = docs.get('planche_A1_archicad')!;
    const p = play(doc, 'fr', 'confirm');
    const derived = deriveSheets(p, 'fr');
    const unheated = derived.envelope.filter((r) => r.boundary === 'unheated');
    expect(unheated.length).toBeGreaterThan(0);
    const env = buildGuide(derived, p, 'fr').flatMap((s) => s.tables).find((t) => t.key === 'envelope')!;
    for (const r of env.rows.filter((x) => unheated.some((u) => u.id === x.id))) {
      expect(r.cells[5], r.id).toBe('');
      // L'aide de lecture ne garde que « horizontal » (plancher), jamais une orientation de mur inventée.
      const u = unheated.find((x) => x.id === r.id)!;
      expect(r.cells[9], r.id).toBe(u.orientation === 'H' ? 'Horizontal' : '');
    }
    const block = env.pasteBlock.split('\r\n');
    env.rows.forEach((r, i) => {
      if (unheated.some((u) => u.id === r.id)) expect(block[i]!.split('\t')[3], r.id).toBe('');
    });
    const csv = sheetsToCsv(derived, p, 'fr');
    expect(csv).not.toMatch(/local non chauffé[^\r\n]*Nord \(0°\)/);
  });
});

describe('zones et volumes : même ordre et même colonne porteuse de la surface que le dossier', () => {
  it('CSV : « Länge » vide, la surface dans « Breite od. Fläche », puis la hauteur', () => {
    const doc = docs.get('planche_A1_archicad')!;
    const p = play(doc, 'fr', 'confirm');
    const derived = deriveSheets(p, 'fr');
    const dossier = buildDossier(p, doc.sheets, 'fr', { reading: doc.reading!, derived });
    const csv = rows(sheetsToCsv(derived, p, 'fr'));
    for (const key of ['zones', 'volumes'] as const) {
      const table = dossier.sections.find((s) => s.key === key)!.tables[0]!;
      const at = (k: string) => table.columns.findIndex((c) => c.key === k);
      expect([at('count'), at('length'), at('widthOrArea'), at('height')]).toEqual([1, 2, 3, 4]);
      for (const r of table.rows) {
        const label = r.cells[0]!.text;
        // Première ligne du CSV qui porte ce nom après le titre du tableau : celle du guide.
        const title = csv.findIndex((x) => x[0]!.startsWith(key === 'zones' ? `${LUXEEB_SHEET.zones} — ` : `${LUXEEB_SHEET.volumes} — `));
        expect(title, key).toBeGreaterThan(0);
        const line = csv.slice(title).find((x) => x[0] === label)!;
        const n = (x: string | undefined): number => Number((x ?? '').replace(',', '.'));
        expect(line[2], `${key} ${label}`).toBe('');
        expect([n(line[1]), n(line[3]), n(line[4])], `${key} ${label}`).toEqual([r.cells[1]!.number, r.cells[3]!.number, r.cells[4]!.number]);
      }
    }
  });
});

describe('hypothèses du dossier : hauteurs d’usage des portes et fenêtres toujours listées', () => {
  it.each(PLANCHES)('%s, tout confirmé', (name, lang) => {
    const doc = docs.get(name)!;
    const p = play(doc, lang, 'confirm');
    const dossier = buildDossier(p, doc.sheets, lang, { reading: doc.reading! });
    const keys = new Set(dossier.assumptions.map((a) => a.key));
    for (const st of p.model.storeys) {
      for (const o of st.openings as (typeof st.openings[number] & { heightFrom?: Provenance })[]) {
        const guessed = (o.heightFrom ?? (o.from === 'default' ? 'default' : o.from)) === 'default';
        expect(keys.has(`opening-height:${st.id}:${o.id}`), `${st.id}:${o.id}`).toBe(guessed);
      }
      expect(keys.has(`clear:${st.id}`), st.id).toBe(st.clearHeight.from === 'default' || st.clearHeight.from === 'estimate');
    }
  });
});
