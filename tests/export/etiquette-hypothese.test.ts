/**
 * Une valeur supposée par l'outil porte la même étiquette partout : « hypothèse » (« Annahme »), dans le rapport
 * imprimable et dans le relevé CSV comme à l'écran et dans le dossier ; jamais « défaut ». A et A/Ve ont la base
 * des parois qui composent A, partout. Planches synthétiques.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Lang, Project } from '../../src/core/types';
import { buildAutoProject, createEmptyProject, deriveSheets } from '../../src/engine';
import { buildGuide, reportHtml, sheetsToCsv } from '../../src/export';
import { readPdfDetailed } from '../../src/readers/pdf';
import { overviewFields } from '../../src/ui/shell/auto';
import { fixtureBytes } from '../readers/pdf/helpers';
import { documentFromTruth, readPlancheTruth, type Truth } from '../engine/auto-planche';

let truth: Truth;
beforeAll(async () => {
  truth = await readPlancheTruth('planche_A1_archicad');
});

const projectOf = (lang: Lang): Project => buildAutoProject(documentFromTruth(structuredClone(truth)), createEmptyProject(lang), lang).project;

describe('hypothèses de construction neuve : « hypothèse » dans le rapport et le CSV', () => {
  it.each([
    ['fr', 'hypothèse', /\bdéfaut\b/, /valeur par défaut/],
    ['de', 'Annahme', /\bStandard\b(?!typ|wert)/, /Standardwert/],
  ] as const)('%s : appareil, débit et pompe à chaleur étiquetés « %s »', (lang, tag, shortWord, longWord) => {
    const p = projectOf(lang);
    const sheets = deriveSheets(p, lang);
    const html = reportHtml(sheets, p, lang);
    const unitRow = /<tr><td>[^<]*(?:Appareil de ventilation|Lüftungsgerät)[^<]*<\/td>.*?<\/tr>/.exec(html)?.[0] ?? '';
    expect(unitRow).toContain('Zehnder ComfoAir Q350');
    expect(unitRow).toContain(`>${tag}</span>`);
    const tags = [...html.matchAll(/<span class="tag [^"]*"[^>]*>([^<]*)<\/span>/g)].map((m) => m[1]);
    expect(tags).toContain(tag);
    expect(tags.some((x) => shortWord.test(x ?? ''))).toBe(false);
    const csv = sheetsToCsv(sheets, p, lang);
    expect(csv).not.toMatch(longWord);
  });
});

describe('A et A/Ve : une seule étiquette, celle des parois qui composent A', () => {
  it('hauteurs de fenêtres supposées : A garde la base de ses parois ; la surface des fenêtres, elle, est supposée', async () => {
    const doc = (await readPdfDetailed(fixtureBytes('planche/planche_2pages.pdf'), 'planche_2pages.pdf', { lang: 'fr' })).doc;
    const p = buildAutoProject(doc, createEmptyProject('fr'), 'fr').project;
    const sheets = deriveSheets(p, 'fr');
    // Les fenêtres de cette planche ont une hauteur d'usage (supposée) ; leurs parois, non.
    expect(sheets.envelope.some((r) => r.kind === 'window' && r.deduct && (r.from === 'default' || r.from === 'estimate'))).toBe(true);
    expect(sheets.envelope.filter((r) => !r.deduct).some((r) => r.from === 'default' || r.from === 'estimate')).toBe(false);
    const check = buildGuide(sheets, p, 'fr').find((s) => s.key === 'check')!.items;
    const of = (key: string) => check.find((i) => i.key === key)!.from;
    expect(of('check.windowArea')).toBe('default');
    expect(of('check.envelopeGross')).not.toBe('default');
    expect(of('check.aOverVe')).not.toBe('default');
    // L'écran « lu » dit la même chose.
    const screen = overviewFields({ project: p, derived: sheets, reading: doc.reading, sheets: doc.sheets, open: [], lang: 'fr' }).find((f) => f.id === 'envelopeArea')!;
    expect(screen.trust).not.toBe('assumption');
    // Le rapport aussi, pour A et A/Ve.
    const html = reportHtml(sheets, p, 'fr');
    const tagOf = (label: string): string => new RegExp(`<tr><td>${label}[^<]*</td><td[^>]*>[^<]*<span class="tag [^"]*"[^>]*>([^<]*)</span>`).exec(html)?.[1] ?? '?';
    expect(['lu', 'calculé']).toContain(tagOf('Surface de l&#39;enveloppe thermique A'));
    expect(['lu', 'calculé']).toContain(tagOf('A/Ve'));
  });
});
