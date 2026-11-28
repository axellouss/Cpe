/**
 * Tout le relevé en CSV pour Excel : séparateur « ; », virgule décimale, CRLF, UTF-8 avec BOM.
 * Un seul fichier, plusieurs tableaux séparés par une ligne vide et précédés de leur titre,
 * dans l'ordre de saisie de LuxEeB-Tool (les tableaux sont ceux du guide, avec provenance et remarque).
 */
import { bilingual, LUXEEB_COLUMNS, type DossierColumn, type DossierValue } from '../core/cpe';
import type { Lang, LuxeebSheets, Project, Provenance } from '../core/types';
import { t } from '../i18n';
import { projectFacts, yesNoText } from './answers';
import { buildDossier } from './dossier';
import { excelSafeText, luxeebNumber, provenanceLabel, roomAreaNote } from './format';
import { buildGuide } from './guide';
import { presentedProject } from './presented';
import type { GuideTable } from './index';
import { LUXEEB_SHEET } from './luxeeb-terms';
import './messages';
import { findingLines, totalsFacts } from './summary';

const SEPARATOR = ';';
const EOL = '\r\n';
/** Marque d'ordre des octets : sans elle, Excel lit le fichier en ANSI et abîme les accents. */
const BOM = '\uFEFF';

/** Un nombre déjà mis en forme (« 12,50 », « -3 ») : laissé tel quel pour qu'Excel le lise comme un nombre. */
const NUMERIC = /^-?\d+(?:,\d+)?$/;

function cell(value: string): string {
  const text = NUMERIC.test(value) ? value : excelSafeText(value);
  return /[;"\n\r]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function line(cells: readonly string[]): string {
  return cells.map(cell).join(SEPARATOR);
}

/** Titre CSV d'un tableau du guide : nom allemand de la feuille suivi de notre titre. */
function tableTitle(table: GuideTable, lang: Lang): string {
  const titles: Record<string, [string, string]> = {
    constructions: [LUXEEB_SHEET.opaque, 'export.csv.section.constructions'],
    windowTypes: [LUXEEB_SHEET.windows, 'export.csv.section.windows'],
    envelope: [LUXEEB_SHEET.envelope, 'export.csv.section.envelope'],
    zones: [LUXEEB_SHEET.zones, 'export.csv.section.zones'],
    volumes: [LUXEEB_SHEET.volumes, 'export.csv.section.volumes'],
  };
  const entry = titles[table.key];
  return entry ? `${entry[0]} — ${t(lang, entry[1])}` : table.key;
}

/**
 * Zones et volumes dans l'ordre des colonnes de la feuille LuxEeB-Tool 6.25 (celui du dossier) : Bezeichnung |
 * Anzahl | Länge (vide) | Breite od. Fläche (la surface) | Höhe, puis la valeur de contrôle. Une ligne par ligne
 * du guide, dans le même ordre ; null si les deux ne se correspondent pas.
 */
function areaLayout(table: GuideTable, sheets: LuxeebSheets, lang: Lang): { columns: string[]; rows: string[][] } | null {
  const one = luxeebNumber(1);
  if (table.key === 'zones') {
    if (table.rows.length !== sheets.zones.length) return null;
    const Z = LUXEEB_COLUMNS.zones;
    return {
      columns: [bilingual(Z.name, lang), bilingual(Z.count, lang), bilingual(Z.length, lang), bilingual(Z.widthOrArea, lang), `${bilingual(Z.height, lang)} — ${t(lang, 'export.col.clearHeight')}`, table.columns[5] ?? ''],
      rows: sheets.zones.map((z) => [excelSafeText(z.label), one, '', luxeebNumber(z.area), luxeebNumber(z.clearHeight), luxeebNumber(z.airVolume)]),
    };
  }
  if (table.rows.length !== sheets.volumes.length) return null;
  const V = LUXEEB_COLUMNS.volumes;
  return {
    columns: [bilingual(V.name, lang), bilingual(V.count, lang), bilingual(V.length, lang), bilingual(V.widthOrArea, lang), bilingual(V.height, lang), table.columns[5] ?? ''],
    rows: table.rows.map((r) => [r.cells[0] ?? '', one, '', r.cells[3] ?? '', r.cells[4] ?? '', r.cells[5] ?? '']),
  };
}

/** Rang d'une base dans la colonne de provenance du dossier : du plus faible au plus fort. */
const BASIS_ORDER: readonly (Provenance | 'tool')[] = ['estimate', 'default', 'plan', 'calc', 'tool', 'user'];

/**
 * Provenance d'une ligne (ou d'un champ) du dossier dans le CSV : chaque base PRÉSENTE parmi ses valeurs, de la plus
 * faible à la plus forte (« lu sur le plan + saisi ou confirmé par l'expert » pour une fenêtre aux cotes lues et au
 * Ug saisi) ; une valeur fixée par l'outil (Fx = 1,00, n50 de l'option « classe A ») est dite « fixé par l'outil ».
 * Les colonnes qui NOMMENT la ligne (numéro, nom, type) ne comptent pas, sauf s'il n'y a qu'elles.
 */
function provenanceOfCells(cells: readonly DossierValue[], lang: Lang, columns?: readonly DossierColumn[]): string {
  const filled = cells.map((c, i) => ({ c, naming: !!columns?.[i]?.identifier })).filter(({ c }) => c.text !== '' && c.from !== null);
  const values = filled.filter((x) => !x.naming).map((x) => x.c);
  const counted = values.length > 0 ? values : filled.map((x) => x.c);
  if (counted.length === 0) return provenanceLabel(null, lang);
  const bases = new Set(counted.map((c) => (c.basis === 'tool' ? 'tool' : c.from!)));
  return BASIS_ORDER.filter((b) => bases.has(b))
    .map((b) => (b === 'tool' ? t(lang, 'export.basis.tool') : provenanceLabel(b, lang)))
    .join(' + ');
}

/** Tout le relevé en CSV (séparateur « ; », virgule décimale, UTF-8 avec BOM pour Excel). */
export function sheetsToCsv(sheets: LuxeebSheets, input: Project, lang: Lang): string {
  // Même projet que le dossier et le guide (ventilation supposée recalée sur An, sources honnêtes).
  const project = presentedProject(input, lang);
  const lines: string[] = [];
  const blank = (): void => {
    lines.push('');
  };
  const provenanceHeader = t(lang, 'export.common.provenance');
  const noteHeader = t(lang, 'export.common.note');

  lines.push(line([t(lang, 'export.csv.title')]));
  lines.push(line([t(lang, 'export.csv.responsibility')]));
  blank();

  // Données du projet
  lines.push(line([t(lang, 'export.csv.section.project')]));
  lines.push(line([t(lang, 'export.common.field'), t(lang, 'export.common.value'), provenanceHeader]));
  for (const fact of projectFacts(project, lang)) {
    lines.push(line([fact.label, fact.value || t(lang, 'export.common.missing'), fact.tool ? t(lang, 'export.basis.tool') : provenanceLabel(fact.from, lang)]));
  }
  blank();

  // Grandeurs principales
  lines.push(line([t(lang, 'export.csv.section.totals')]));
  lines.push(line([t(lang, 'export.common.field'), t(lang, 'export.common.value'), t(lang, 'export.common.unit'), provenanceHeader]));
  for (const total of totalsFacts(sheets, project, lang)) {
    lines.push(line([total.label, luxeebNumber(total.value), total.unit, provenanceLabel(total.from, lang)]));
  }
  blank();

  // Tableaux du guide, dans l'ordre de saisie de l'outil. Zones et volumes : les colonnes de la feuille 6.25, dans
  // le même ordre que le dossier (« Länge » vide, la surface dans « Breite od. Fläche », puis la hauteur).
  for (const section of buildGuide(sheets, project, lang)) {
    for (const table of section.tables) {
      const layout = table.key === 'zones' || table.key === 'volumes' ? areaLayout(table, sheets, lang) : null;
      lines.push(line([tableTitle(table, lang)]));
      lines.push(line([...(layout?.columns ?? table.columns), provenanceHeader, noteHeader]));
      table.rows.forEach((row, i) => {
        lines.push(line([...(layout?.rows[i] ?? row.cells), provenanceLabel(row.from, lang), row.note ?? '']));
      });
      blank();
    }
  }

  // Pièces : le détail de la surface de référence énergétique, étage par étage
  lines.push(line([t(lang, 'export.report.section.rooms')]));
  lines.push(
    line([
      t(lang, 'export.report.storey.name'),
      t(lang, 'export.report.room.name'),
      t(lang, 'export.report.room.area'),
      t(lang, 'export.report.room.heated'),
      t(lang, 'export.report.room.review'),
      provenanceHeader,
      noteHeader,
    ]),
  );
  for (const storey of project.model.storeys) {
    for (const room of storey.rooms) {
      lines.push(
        line([
          storey.name,
          room.name.trim() || t(lang, 'export.report.room.unnamed'),
          luxeebNumber(room.area.value),
          yesNoText(lang, room.heated) ?? '',
          room.needsReview ? (yesNoText(lang, true) ?? '') : '',
          provenanceLabel(room.area.from, lang),
          roomAreaNote(room.area.note, lang),
        ]),
      );
    }
  }
  blank();

  // Contrôles de plausibilité
  lines.push(line([t(lang, 'export.csv.section.findings')]));
  lines.push(line([t(lang, 'export.col.severity'), t(lang, 'export.col.code'), t(lang, 'export.col.message')]));
  for (const finding of findingLines(sheets.findings, lang)) {
    lines.push(line([finding.severityLabel, finding.code, finding.text]));
  }

  // Dossier CPE : un tableau par feuille de LuxEeB-Tool, colonnes de l'outil, puis provenance, confiance, source, doute.
  const dossier = buildDossier(project, [], lang, { derived: sheets });
  const extra = [provenanceHeader, t(lang, 'export.dossier.col.confidence'), t(lang, 'export.dossier.col.source'), t(lang, 'export.dossier.col.doubt')];
  const meta = (cells: readonly DossierValue[], columns?: readonly DossierColumn[]): string[] => {
    const confidences = cells.map((c) => c.confidence).filter((c): c is number => c !== null);
    const unique = (list: (string | undefined | null)[]): string => [...new Set(list.filter((x): x is string => !!x))].join(' | ');
    return [
      provenanceOfCells(cells, lang, columns),
      confidences.length > 0 ? luxeebNumber(Math.min(...confidences)) : '',
      unique(cells.map((c) => c.source)),
      unique(cells.map((c) => c.doubt)),
    ];
  };
  blank();
  lines.push(line([t(lang, 'export.dossier.title')]));
  for (const section of dossier.sections) {
    const heading = section.luxeebName === section.title ? section.title : `${section.luxeebName} — ${section.title}`;
    if (section.fields.length > 0) {
      blank();
      lines.push(line([`${heading} — ${t(lang, 'export.common.field')}`]));
      lines.push(line([t(lang, 'export.common.field'), t(lang, 'export.common.value'), ...extra]));
      for (const f of section.fields) lines.push(line([bilingual(f, lang), f.value.text, ...meta([f.value])]));
    }
    for (const table of section.tables) {
      blank();
      lines.push(line([`${heading} (${table.key})`]));
      lines.push(line([...table.columns.map((c) => bilingual(c, lang)), ...extra]));
      for (const row of table.rows) lines.push(line([...row.cells.map((c) => c.text), ...meta(row.cells, table.columns)]));
    }
  }
  blank();
  lines.push(line([t(lang, 'export.csv.section.dossierAssumptions')]));
  lines.push(line([t(lang, 'export.common.value'), t(lang, 'export.dossier.col.source')]));
  let group: string | undefined;
  for (const a of dossier.assumptions) {
    // Hypothèses de construction neuve : sous leur intitulé.
    if (a.group && a.group !== group) lines.push(line([t(lang, 'export.dossier.assumptions.newBuild')]));
    group = a.group;
    lines.push(line([a.text, a.source]));
  }
  if ((dossier.answeredDoubts ?? []).length > 0) {
    blank();
    lines.push(line([t(lang, 'export.dossier.doubts.title')]));
    lines.push(line([t(lang, 'export.dossier.doubts.col.datum'), t(lang, 'export.dossier.doubts.col.status')]));
    for (const d of dossier.answeredDoubts ?? []) lines.push(line([d.label, d.status]));
  }

  return BOM + lines.join(EOL) + EOL;
}
