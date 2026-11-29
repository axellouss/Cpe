/**
 * Le dossier du parcours automatique, en UN seul parcours (il remplace « feuille par feuille » + « tableaux à copier »,
 * qui disaient deux fois la même chose) :
 *  - en tête : les chiffres clés (An, Ve, A, fenêtres, A/Ve) avec leur confiance, la même que sur l'écran « lu »
 *    (même fonction overviewFields de auto.ts pour An, Ve et A) ;
 *  - repliables : les questions encore ouvertes, puis les valeurs d'usage et lectures peu sûres à vérifier avant de
 *    signer (une seule liste, un seul total : la somme des pastilles « hypothèses » des feuilles) ;
 *  - les feuilles de LuxEeB-Tool dans leur ordre (export/dossier `buildDossier`), chacune repliée avec son résumé en
 *    une ligne et ses compteurs ; dedans, ses lignes telles qu'on les saisit dans l'outil : libellé de l'outil en
 *    regard, valeur, confiance, « copier », case « saisie » ; le bloc à coller de la feuille quand il existe ;
 *  - en pied : ce qui reste à faire dans LuxEeB-Tool. Le passeport officiel et ses classes sortent de l'outil, signés
 *    par l'expert : aucune classe n'est estimée ici.
 *
 * Confiance d'une ligne mesurée dont une partie est supposée (fenêtre lue sur le plan, vitrage d'usage) : « lu · dont
 * 2 valeurs supposées », jamais « hypothèse » pour toute la ligne ; une ligne entièrement supposée est « hypothèse ».
 * Une ligne qui mêle des valeurs lues et des valeurs saisies montre les deux (« lu + vous ») ; une valeur fixée par
 * LuxEeB-Tool (n50 de l'option, Fx, règlement) se lit « outil », jamais « lu ». Les colonnes qui ne font que NOMMER
 * la ligne (numéro, nom, type : DossierColumn.identifier) ne comptent pas.
 */
import { useMemo } from 'react';
import type { ReactNode } from 'react';
import type { Dossier, DossierAssumption, DossierSection, DossierSheetKey, DossierValue } from '../../../core/cpe';
import type { Lang, LuxeebSheets } from '../../../core/types';
import { NEW_BUILD_FIELDS, NEW_BUILD_IDS } from '../../../engine';
import type { Doubt, DoubtId, NewBuildId } from '../../../engine';
import type { GuideItem, GuideSection } from '../../../export';
import { countAssumptions } from '../../../export/dossier';
import { fanPowerText, flowText } from '../../../export/presented';
import { isAnswered, overviewFields, sheetOf, trustOfProvenance, weakestTrust } from '../auto';
import type { Trust } from '../auto';
import { derive, dossierOf, dossierWithOpen } from '../compute';
import '../messages-dossier';
import { selectAssumptionCards, selectMarks, selectOpenDoubts, selectProject, selectReading, useShell, useShellStore, selectProjectDocuments } from '../store';
import { AnimatedNumber, CopyButton, useT } from './common';
import { TrustBadge } from './OverviewScreen';
import { Icon } from './icons';

/** Dossier mémorisé pour le dernier état (compute.dossierOf) ; null si l'export a échoué (l'écran le dit sans s'effondrer). */
export function useDossier(): Dossier | null {
  const project = useShell(selectProject);
  const lang = useShell((s) => s.lang);
  const documents = useShell(selectProjectDocuments);
  const { reading } = useShell(selectReading);
  const open = useShell(selectOpenDoubts);
  return useMemo(() => {
    const dossier = dossierOf(project, documents, reading, lang);
    return dossier ? dossierWithOpen(dossier, project, documents, reading, lang, open) : null;
  }, [project, lang, documents, reading, open]);
}

/**
 * Ce qui identifie une valeur pour la coche « saisie » : le nombre lui-même quand c'en est un (« 0,9 » reste la même
 * valeur, écrite « 0,90 » ou « 90 % »), sinon le texte. Une coche ne se perd donc que si la VALEUR change.
 */
export function stampOfValue(v: Pick<DossierValue, 'text' | 'number'>): string {
  return v.number !== undefined && Number.isFinite(v.number) && v.text !== '' ? `#${Math.round(v.number * 1e6) / 1e6}` : v.text;
}

/**
 * Texte copié d'une valeur : le même que le guide de saisie pour une même valeur — un pourcentage sans espace
 * (« 90% », que la cellule de LuxEeB-Tool reconnaît), le reste tel qu'affiché.
 */
export function copyOfValue(text: string): string {
  return /%$/.test(text.trim()) ? text.replace(/\s+/g, '') : text;
}

/** Empreinte courte d'un texte : une ligne cochée dont une valeur change se décoche. */
function stampOf(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** Clé d'une coche « saisie » du dossier : feuille, ligne, empreinte de ce qui s'y saisit (rien de traduit). */
export function dossierLineKey(sheet: DossierSheetKey, lineId: string, values: readonly string[]): string {
  return `dossier/${sheet}/${lineId}/${stampOf(values.join('␟'))}`;
}

// ───────────────────────────── Confiance ─────────────────────────────

/**
 * Confiance d'une valeur du dossier (même traduction que l'écran « lu »), d'après sa nature quand le dossier la donne
 * (DossierValue.basis) : fixée par l'outil = « outil », valeur d'usage = « hypothèse », saisie = « vous ».
 */
export function trustOfValue(v: Pick<DossierValue, 'text' | 'from' | 'confidence' | 'basis'>): Trust {
  if (!v.text) return 'missing';
  if (v.basis === 'tool') return 'tool';
  if (v.basis === 'usage') return 'assumption';
  if (v.basis === 'user') return 'user';
  return trustOfProvenance(v.from, v.confidence);
}

/**
 * Confiance d'une ligne : la base de ses valeurs (« lu », « vous », ou les deux : `also`), et le nombre de valeurs
 * supposées. Une valeur fixée par l'outil ne fait pas la confiance d'une ligne qui porte d'autres valeurs.
 */
export interface LineTrust {
  trust: Trust;
  assumed: number;
  /** Autre base présente dans la ligne (« lu + vous ») ; absente si une seule. */
  also?: Trust[];
}

const READ_FAMILY: readonly Trust[] = ['read', 'crossChecked'];

export function lineTrust(values: readonly Pick<DossierValue, 'text' | 'from' | 'confidence' | 'basis'>[]): LineTrust {
  const trusts = values.filter((v) => v.text !== '').map(trustOfValue);
  if (trusts.length === 0) return { trust: 'missing', assumed: 0 };
  const info = trusts.filter((t) => t !== 'tool');
  // Rien que des valeurs fixées par l'outil : « outil ».
  if (info.length === 0) return { trust: 'tool', assumed: 0 };
  const assumed = info.filter((t) => t === 'assumption').length;
  const sure = info.filter((t) => t !== 'assumption');
  // Entièrement supposée : une hypothèse. Mesurée avec une part supposée : la mesure, et la part supposée dite à côté.
  if (sure.length === 0) return { trust: 'assumption', assumed: 0 };
  const read = sure.filter((t) => READ_FAMILY.includes(t));
  const user = sure.includes('user');
  if (read.length > 0) return { trust: weakestTrust(read), assumed, ...(user ? { also: ['user' as Trust] } : {}) };
  return { trust: 'user', assumed };
}

/** Confiance d'une ligne de tableau : sans ses colonnes qui ne font que la nommer. */
export function rowTrust(table: Pick<DossierSection['tables'][number], 'columns'>, cells: readonly DossierValue[]): LineTrust {
  return lineTrust(cells.filter((_, i) => table.columns[i]?.identifier !== true));
}

/** Une entrée d'un contrôle de plausibilité : un champ d'une feuille, ou une colonne d'un tableau. */
type CheckInput = { field: string } | { table: string; column: string };

const GEOMETRY_AN: readonly CheckInput[] = [{ table: 'zones', column: 'widthOrArea' }];
const GEOMETRY_ENVELOPE: readonly CheckInput[] = [{ table: 'envelope', column: 'area' }];
const GEOMETRY_VOLUME: readonly CheckInput[] = [
  { table: 'volumes', column: 'widthOrArea' },
  { table: 'volumes', column: 'height' },
];
const GEOMETRY_ZONES: readonly CheckInput[] = [...GEOMETRY_AN, { table: 'zones', column: 'height' }];

/**
 * Valeurs du dossier dont chaque contrôle du Plausibilitätscheck est CALCULÉ (export/dossier `plausibilityChecks`) :
 * le contrôle n'est pas lu sur la planche, il hérite de la base de ses entrées.
 */
const CHECK_INPUTS: Readonly<Record<string, readonly CheckInput[]>> = {
  anPerStorey: GEOMETRY_AN,
  roofPerAn: [...GEOMETRY_ENVELOPE, ...GEOMETRY_AN],
  floorPerAn: [...GEOMETRY_ENVELOPE, ...GEOMETRY_AN],
  facadePerAn: [...GEOMETRY_ENVELOPE, ...GEOMETRY_AN],
  windowPerAn: [...GEOMETRY_ENVELOPE, ...GEOMETRY_AN],
  envelopePerAn: [...GEOMETRY_ENVELOPE, ...GEOMETRY_AN],
  windowShare: GEOMETRY_ENVELOPE,
  aOverVe: [...GEOMETRY_ENVELOPE, ...GEOMETRY_VOLUME],
  vnOverVe: [...GEOMETRY_ZONES, ...GEOMETRY_VOLUME],
  meanU: [{ table: 'envelope', column: 'u' }, { field: 'thermalBridges' }],
  n50: [{ field: 'n50' }],
  heatRecovery: [{ field: 'recovery' }],
};
const CHECK_DEFAULT: readonly CheckInput[] = [...GEOMETRY_ENVELOPE, ...GEOMETRY_ZONES, ...GEOMETRY_VOLUME];

function inputValues(dossier: Pick<Dossier, 'sections'>, inputs: readonly CheckInput[]): DossierValue[] {
  const out: DossierValue[] = [];
  for (const input of inputs) {
    for (const section of dossier.sections) {
      if ('field' in input) {
        for (const f of section.fields) if (f.key === input.field) out.push(f.value);
        continue;
      }
      for (const table of section.tables) {
        if (table.key !== input.table) continue;
        const at = table.columns.findIndex((c) => c.key === input.column);
        if (at < 0) continue;
        for (const row of table.rows) {
          const cell = row.cells[at];
          if (cell) out.push(cell);
        }
      }
    }
  }
  return out;
}

/**
 * Confiance d'un contrôle du Plausibilitätscheck : celle des valeurs dont il est calculé (n50 de l'option supposée →
 * « hypothèse », rendement de l'appareil supposé → « hypothèse », rapports de surfaces lues → « lu », avec la part
 * supposée). Jamais la plage ni le verdict de l'outil, qui ne sont pas des valeurs du projet. null : contrôle non
 * calculé (aucune étiquette).
 */
export function plausibilityRowTrust(dossier: Pick<Dossier, 'sections'>, rowId: string, value: Pick<DossierValue, 'text'> | undefined): LineTrust | null {
  if (!value || value.text === '') return null;
  const inputs = inputValues(dossier, CHECK_INPUTS[rowId] ?? CHECK_DEFAULT);
  const trust = lineTrust(inputs);
  return trust.trust === 'missing' ? null : trust;
}

export function LineTrustBadge({ trust, assumed = 0, also = [] }: LineTrust | { trust: Trust; assumed?: number; also?: Trust[] }) {
  const tr = useT();
  const bases = [trust, ...also];
  const base = bases.map((b) => tr(`shell.trust.${b}`)).join(' + ');
  const text = assumed === 0 ? base : tr(assumed === 1 ? 'ui.dossier.trust.partOne' : 'ui.dossier.trust.partMany', { trust: base, count: assumed });
  const baseTitle = bases.map((b) => tr(`shell.trust.${b}.title`)).join(' · ');
  const title = assumed === 0 ? baseTitle : tr(assumed === 1 ? 'ui.dossier.trust.partOne.title' : 'ui.dossier.trust.partMany.title', { count: assumed });
  return (
    <span
      className={`trust trust--${trust} ${assumed > 0 ? 'dtrust--part' : ''}`}
      title={title}
      data-testid="trust"
      data-trust={trust}
      data-also={also.length > 0 ? also.join(' ') : undefined}
      data-assumed={assumed}
    >
      {text}
    </span>
  );
}

// ───────────────────────────── Chiffres clés ─────────────────────────────

interface Figure {
  key: string;
  label: string;
  value: number;
  unit: string;
  digits: number;
  trust: Trust;
}

/** An, Ve, A, fenêtres, A/Ve, avec la confiance de l'écran « lu » pour la même donnée. */
export function DossierFigures({ sheets, sections }: { sheets: LuxeebSheets; sections: readonly GuideSection[] }) {
  const tr = useT();
  const project = useShell(selectProject);
  const lang = useShell((s) => s.lang);
  const documents = useShell(selectProjectDocuments);
  const { reading } = useShell(selectReading);
  const open = useShell(selectOpenDoubts);
  const fields = useMemo(
    () => overviewFields({ project, derived: sheets, reading, sheets: documents.flatMap((d) => d.doc.sheets), open, lang }),
    [project, sheets, reading, documents, open, lang],
  );
  const T = sheets.totals;
  const check = sections.find((s) => s.key === 'check')?.items ?? [];
  const fromCheck = (key: string): Trust => {
    const item = check.find((i) => i.key === key);
    return item ? trustOfProvenance(item.from === 'calc' ? 'plan' : item.from, null) : 'missing';
  };
  const trustOf = (id: string, fallback: Trust): Trust => fields.find((f) => f.id === id)?.trust ?? fallback;
  const an = trustOf('an', trustOfProvenance(T.anFrom === 'calc' ? 'plan' : T.anFrom, null));
  const ve = trustOf('ve', trustOfProvenance(T.veFrom === 'calc' ? 'plan' : T.veFrom, null));
  const envelope = trustOf('envelopeArea', fromCheck('check.envelopeGross'));
  const figures: Figure[] = [
    { key: 'an', label: tr('shell.total.an'), value: T.an, unit: 'm²', digits: 1, trust: T.an > 0 ? an : 'missing' },
    { key: 've', label: tr('shell.total.ve'), value: T.ve, unit: 'm³', digits: 1, trust: T.ve > 0 ? ve : 'missing' },
    { key: 'envelope', label: tr('shell.total.envelope'), value: T.envelopeArea, unit: 'm²', digits: 1, trust: T.envelopeArea > 0 ? envelope : 'missing' },
    { key: 'windows', label: tr('shell.total.windows'), value: T.windowArea, unit: 'm²', digits: 1, trust: T.windowArea > 0 ? fromCheck('check.windowArea') : 'missing' },
    { key: 'aOverVe', label: tr('shell.total.aOverVe'), value: T.aOverVe, unit: '1/m', digits: 2, trust: T.aOverVe > 0 ? weakestTrust([envelope, ve]) : 'missing' },
  ];
  return (
    <section className="dfig" aria-labelledby="dfig-title" data-testid="dossier-figures">
      <h2 id="dfig-title" className="visually-hidden">
        {tr('ui.dossier.figures.title')}
      </h2>
      <dl className="dfig__list">
        {figures.map((f) => (
          <div className="dfig__item" key={f.key} data-testid="dossier-figure" data-key={f.key} data-trust={f.trust}>
            <dt className="dfig__label">{f.label}</dt>
            <dd className="dfig__value">
              <AnimatedNumber value={f.value} digits={f.digits} />
              <span className="dfig__unit"> {f.unit}</span>
            </dd>
            <dd className="dfig__trust">
              <LineTrustBadge trust={f.trust} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

// ───────────────────────────── Questions ouvertes ─────────────────────────────

/** Les questions encore ouvertes, repliées (le titre dit combien il en reste). */
export function OpenDoubts() {
  const tr = useT();
  const open = useShell(selectOpenDoubts);
  if (open.length === 0) return null;
  return (
    <details className="dfold dfold--doubts" data-testid="open-doubts" open={open.length <= 2}>
      <summary className="dfold__summary" data-testid="open-doubts-fold">
        <Icon name="warning" size={20} />
        <span className="dfold__title">{tr('shell.dossier.open.title', { count: open.length })}</span>
        <span className="dfold__hint">{tr('shell.dossier.open.fold', { count: open.length })}</span>
      </summary>
      <div className="dfold__body">
        <p className="dfold__lead">{tr('shell.dossier.open.text')}</p>
        <OpenDoubtList open={open} />
      </div>
    </details>
  );
}

function OpenDoubtList({ open }: { open: readonly Doubt[] }) {
  const tr = useT();
  const store = useShellStore();
  const lang = useShell((s) => s.lang);
  return (
    <ul className="dfold__list">
      {open.map((d) => (
        <li key={d.id} className="dfold__row" data-testid="open-doubt">
          <span className="dfold__what">
            <strong>{d.question}</strong>
            <span className="dfold__meta">
              {d.proposal ? tr('shell.dossier.open.kept', { value: d.proposal.label }) : tr('shell.dossier.open.empty')} · {sheetOf(d.sheet, lang).title}
            </span>
          </span>
          <button type="button" className="btn btn--ghost btn--small dfold__go" onClick={() => store.getState().showDoubt(d.id)} data-testid="open-doubt-answer">
            <span>{tr('shell.dossier.open.answer')}</span>
            <Icon name="arrowRight" size={16} />
          </button>
        </li>
      ))}
    </ul>
  );
}

// ───────────────────────────── À vérifier avant de signer ─────────────────────────────

/** Au-delà, les valeurs d'une même source se résument (« et 14 autres valeurs de la même source »). */
const SAME_SOURCE_SHOWN = 4;

/**
 * Regroupe les hypothèses par feuille, puis par source, dans l'ordre du dossier. Les hypothèses de construction neuve
 * (group 'new-build') n'y sont pas : elles ont leur propre bloc (NewBuildAssumptions), chacune n'est listée qu'une fois.
 */
function groupAssumptions(dossier: Dossier): { sheet: DossierSection; groups: { source: string; items: DossierAssumption[] }[] }[] {
  const out: { sheet: DossierSection; groups: { source: string; items: DossierAssumption[] }[] }[] = [];
  for (const sheet of dossier.sections) {
    const mine = dossier.assumptions.filter((a) => a.sheet === sheet.key && a.group !== 'new-build');
    if (mine.length === 0) continue;
    const groups: { source: string; items: DossierAssumption[] }[] = [];
    for (const a of mine) {
      const g = groups.find((x) => x.source === a.source);
      if (g) g.items.push(a);
      else groups.push({ source: a.source, items: [a] });
    }
    out.push({ sheet, groups });
  }
  return out;
}

/** Lignes regroupées par source, dans leur ordre. */
function bySource(items: readonly DossierAssumption[]): { source: string; items: DossierAssumption[] }[] {
  const out: { source: string; items: DossierAssumption[] }[] = [];
  for (const a of items) {
    const g = out.find((x) => x.source === a.source);
    if (g) g.items.push(a);
    else out.push({ source: a.source, items: [a] });
  }
  return out;
}

/** Hypothèse de construction neuve dont relève une ligne du dossier (clé de engine/export), null si aucune. */
export function newBuildIdOf(key: string): NewBuildId | null {
  if (/^(window:|own:door)/.test(key)) return 'windows';
  const answer = key.startsWith('proposed:') ? key.slice('proposed:'.length) : null;
  if (!answer) return null;
  return NEW_BUILD_IDS.find((id) => (NEW_BUILD_FIELDS[id] as readonly string[]).includes(answer)) ?? null;
}

/**
 * Hypothèses de construction neuve : le groupe du dossier (DossierAssumption.group === 'new-build', sous l'intitulé
 * du moteur), une entrée par hypothèse — ce qu'elle suppose, dit comme sur l'écran « lu », les valeurs du dossier
 * qu'elle porte avec leur source, et UN « Modifier » qui ouvre sa carte. Une hypothèse déjà tranchée par l'expert
 * (carte `confirmed`) reste là, « vous », modifiable. Ce bloc ne compte rien à part : le seul compte d'hypothèses
 * reste celui du dossier (barre du haut, titre du pli) ; chaque valeur n'y figure qu'une fois (pas aussi dans les
 * valeurs à confirmer par feuille).
 */
function NewBuildAssumptions({ cards, items }: { cards: readonly Doubt[]; items: readonly DossierAssumption[] }) {
  const tr = useT();
  const store = useShellStore();
  const project = useShell(selectProject);
  const lang = useShell((s) => s.lang);
  const documents = useShell(selectProjectDocuments);
  const { reading } = useShell(selectReading);
  const open = useShell(selectOpenDoubts);
  const derived = derive(project, lang).sheets;
  const fields = useMemo(
    () => overviewFields({ project, derived, reading, sheets: documents.flatMap((d) => d.doc.sheets), open, lang, assumed: cards }),
    [project, derived, reading, documents, open, lang, cards],
  );
  const byId = (id: NewBuildId | null): DossierAssumption[] => items.filter((a) => newBuildIdOf(a.key) === id);
  const ids = NEW_BUILD_IDS.filter((id) => cards.some((c) => c.id === id) || byId(id).length > 0);
  // Ligne du groupe qu'aucune hypothèse ne porte (ne devrait pas arriver) : montrée quand même, sans « Modifier ».
  const loose = items.filter((a) => newBuildIdOf(a.key) === null);
  if (ids.length === 0 && loose.length === 0) return null;
  // Toutes tranchées par l'expert (aucune valeur supposée ne reste) : le bloc ne se dit plus « hypothèses ».
  const settled = loose.length === 0 && ids.every((id) => cards.find((c) => c.id === id)?.confirmed === true && byId(id).length === 0);
  return (
    <div className="dcheck dcheck--newbuild" data-testid="newbuild-assumptions" data-settled={settled ? 'true' : undefined}>
      <h3 className="dfold__sub">{tr(settled ? 'shell.assume.dossier.titleSettled' : 'export.dossier.assumptions.newBuild')}</h3>
      <p className="dcheck__source">{tr(settled ? 'shell.assume.dossier.leadSettled' : 'shell.assume.dossier.lead')}</p>
      <ul className="dcheck__list dcheck__list--newbuild">
        {ids.map((id) => {
          const card = cards.find((c) => c.id === id) ?? null;
          const rows = fields.filter((f) => f.assumed === id);
          const value = rows.map((f) => f.value).filter(Boolean).join(' · ');
          const mine = byId(id);
          // « et 1 autre valeur » ne vaut pas une ligne de moins : on la montre.
          const shown = mine.length === SAME_SOURCE_SHOWN + 1 ? mine.length : SAME_SOURCE_SHOWN;
          // « vous » une fois tranchée par l'expert (aucune valeur du groupe ne reste supposée), sinon hypothèse.
          const trust: Trust = card?.confirmed && mine.length === 0 ? 'user' : 'assumption';
          const datum = card?.datum ?? tr(`doubt.${id}.datum`);
          // Plus de carte (la question posée sur cette donnée est répondue) mais des valeurs encore supposées
          // (émission, températures, ballon après une contradiction de l'eau chaude) : on rouvre la question.
          const reopen = !card && mine.length > 0 && isAnswered({ id }, project);
          const warning = rows.map((f) => f.warning).find(Boolean);
          return (
            <li key={id} className="dnewbuild" data-testid="newbuild-assumption" data-assumption={id}>
              <span className="dnewbuild__what">
                <strong>{datum}</strong>
                {value ? <span className="dnewbuild__value">{value}</span> : null}
                {warning ? (
                  <span className="dnewbuild__warn" data-testid="newbuild-warning">
                    <Icon name="warning" size={15} />
                    {warning}
                  </span>
                ) : null}
              </span>
              <TrustBadge trust={trust} assumed />
              {card ? (
                <button type="button" className="link-btn" onClick={() => store.getState().openAssumption(id)} aria-label={tr('shell.assume.edit.named', { what: datum })} data-testid="newbuild-edit">
                  <Icon name="edit" size={15} />
                  {tr('shell.assume.edit')}
                </button>
              ) : reopen ? (
                <button type="button" className="link-btn" onClick={() => store.getState().reopenDoubt(id)} aria-label={tr('shell.assume.heating.reopen.named', { what: datum })} data-testid="newbuild-reopen">
                  <Icon name="edit" size={15} />
                  {tr('shell.assume.heating.reopen')}
                </button>
              ) : null}
              {mine.length > 0 ? (
                <div className="dnewbuild__items">
                  {/* Valeurs groupées par source : la source se lit une fois, au-dessus de ses valeurs. */}
                  {bySource(mine.slice(0, shown)).map((g) => (
                    <div key={g.source} className="dnewbuild__group">
                      <p className="dnewbuild__source">{g.source}</p>
                      <ul>
                        {g.items.map((a) => (
                          <li key={a.key} data-testid="assumption" data-group="new-build">
                            {a.text}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                  {mine.length > shown ? <p className="dcheck__more">{tr('ui.dossier.check.moreValues', { count: mine.length - shown })}</p> : null}
                </div>
              ) : null}
            </li>
          );
        })}
        {loose.map((a) => (
          <li key={a.key} className="dnewbuild" data-testid="assumption" data-group="new-build">
            {a.text}
            <span className="dnewbuild__source">{a.source}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Valeurs d'usage et lectures peu sûres, et les contrôles du relevé qui ne bloquent pas : repliés, avec un seul total
 * (celui des pastilles « hypothèses » des feuilles). Les contrôles bloquants restent hors du pli (voir ResultScreen).
 */
export function CheckFold({ findings, findingCount }: { findings: ReactNode; findingCount: number }) {
  const tr = useT();
  const dossier = useDossier();
  const assumed = useShell(selectAssumptionCards);
  const assumptions = dossier ? countAssumptions(dossier) : 0;
  const newBuild = dossier ? dossier.assumptions.filter((a) => a.group === 'new-build') : [];
  if (assumptions === 0 && findingCount === 0 && assumed.length === 0) return null;
  const grouped = dossier ? groupAssumptions(dossier) : [];
  return (
    <details className="dfold dfold--check" data-testid="dossier-assumptions">
      <summary className="dfold__summary">
        <Icon name="info" size={20} />
        <span className="dfold__title">{tr('shell.dossier.assumptions.title', { count: assumptions })}</span>
      </summary>
      <div className="dfold__body">
        <p className="dfold__lead">{tr('shell.dossier.assumptions.lead')}</p>
        {assumed.length > 0 || newBuild.length > 0 ? <NewBuildAssumptions cards={assumed} items={newBuild} /> : null}
        {grouped.length > 0 ? (
          <>
            <h3 className="dfold__sub">{tr('ui.dossier.check.values')}</h3>
            {grouped.map(({ sheet, groups }) => (
              <div className="dcheck" key={sheet.key} data-testid="assumption-sheet" data-sheet={sheet.key}>
                <h4 className="dcheck__sheet">{sheet.title}</h4>
                {groups.map((g) => (
                  <div className="dcheck__group" key={g.source}>
                    <p className="dcheck__source">{g.source}</p>
                    <ul className="dcheck__list">
                      {g.items.slice(0, SAME_SOURCE_SHOWN).map((a) => (
                        <li key={a.key} data-testid="assumption">
                          {a.text}
                        </li>
                      ))}
                      {g.items.length > SAME_SOURCE_SHOWN ? <li className="dcheck__more">{tr('ui.dossier.check.more', { count: g.items.length - SAME_SOURCE_SHOWN })}</li> : null}
                    </ul>
                  </div>
                ))}
              </div>
            ))}
          </>
        ) : null}
        {findingCount > 0 ? findings : null}
      </div>
    </details>
  );
}

// ───────────────────────────── Feuilles ─────────────────────────────

/** Une ligne telle qu'on la saisit dans l'outil. */
interface Line {
  id: string;
  /** Libellé de l'outil (allemand) et sa traduction (vide en allemand). */
  term: string;
  translation: string;
  value: string;
  copy: string;
  trust: LineTrust;
  /** D'où vient la valeur, ou ce qu'il faut en faire (affiché sous la ligne). */
  note: string;
  /** Les valeurs saisies (empreinte de la coche). */
  stamp: string[];
  /** Ligne de contrôle (pas de coche « saisie »). */
  check?: boolean;
  /** Valeur à saisir sur laquelle une question est encore ouverte : « Répondre » y mène. */
  ask?: Doubt;
}

const colLabel = (c: { de: string; fr: string }, lang: Lang): [string, string] => [c.de, lang === 'fr' && c.fr !== c.de ? c.fr : ''];

/** « Terme allemand — traduction » → les deux moitiés. */
function splitTerm(label: string): [string, string] {
  const cut = label.indexOf(' — ');
  return cut < 0 ? [label, ''] : [label.slice(0, cut), label.slice(cut + 3)];
}

/** Les valeurs isolées du guide de saisie rattachées à une feuille (lignes à marquer, sommes, contrôles). */
const GUIDE_ITEMS: Partial<Record<DossierSheetKey, readonly string[]>> = { envelope: ['envelope'], zones: ['areas'], plausibility: ['check'] };
/** Les blocs à coller du guide, par feuille : [section du guide, tableau]. */
const PASTE_BLOCKS: Partial<Record<DossierSheetKey, readonly [string, string][]>> = { envelope: [['envelope', 'envelope']], zones: [['areas', 'zones']], volumes: [['areas', 'volumes']] };

function guideLine(item: GuideItem): Line {
  const [term, translation] = splitTerm(item.label);
  const from = item.from === 'calc' ? 'plan' : item.from;
  // Valeur fixée par l'outil (n50 de l'option choisie) : « outil », jamais « lu ».
  const trust: Trust = !(item.copy || item.from) ? 'missing' : item.tool ? 'tool' : trustOfProvenance(from, null);
  return {
    id: `g:${item.key}`,
    term,
    translation,
    value: item.value,
    copy: item.copy,
    trust: { trust, assumed: 0 },
    note: item.note ?? '',
    stamp: [item.copy || item.value],
    check: true,
  };
}

function fieldLines(section: DossierSection, lang: Lang): Line[] {
  return section.fields.map((f) => {
    const [term, translation] = colLabel(f, lang);
    return { id: `f:${f.key}`, term, translation, value: f.value.text, copy: copyOfValue(f.value.text), trust: lineTrust([f.value]), note: f.value.doubt ?? f.value.source ?? '', stamp: [stampOfValue(f.value)] };
  });
}

function LineRow({ sheet, line }: { sheet: DossierSheetKey; line: Line }) {
  const tr = useT();
  const store = useShellStore();
  const key = dossierLineKey(sheet, line.id, line.stamp);
  const entered = useShell((s) => selectMarks(s).entered[key] === true);
  const name = line.translation || line.term;
  return (
    <li className={`dline ${entered ? 'is-entered' : ''} ${line.value ? '' : 'is-empty'}`} data-testid="dossier-line" data-line={line.id}>
      {/* La case entière (44 px) coche : le libellé l'enveloppe. */}
      <label className="dline__check">
        {line.check ? null : (
          <input type="checkbox" checked={entered} onChange={() => store.getState().toggleEntered(key)} aria-label={tr('ui.dossier.line.enteredAria', { name })} data-testid="line-entered" />
        )}
      </label>
      <span className="dline__label">
        <span className="dline__term" lang="de">
          {line.term}
        </span>
        {line.translation ? <span className="dline__translation">{line.translation}</span> : null}
      </span>
      <span className="dline__value">{line.value ? line.value : <span className="dline__none">{tr('ui.dossier.line.empty')}</span>}</span>
      <span className="dline__trust">{line.check && !line.copy ? null : <LineTrustBadge {...line.trust} />}</span>
      <span className="dline__copy">
        {line.copy ? (
          <CopyButton text={line.copy} ariaLabel={tr('ui.dossier.line.copyAria', { name })} testId="copy-item" />
        ) : line.ask ? (
          <button type="button" className="link-btn" onClick={() => store.getState().showDoubt(line.ask!.id)} aria-label={tr('shell.overview.answer.named', { what: name })} data-testid="line-question">
            <Icon name="help" size={15} />
            {tr('shell.ov.question')}
          </button>
        ) : null}
      </span>
      {line.note ? <span className="dline__note">{line.note}</span> : null}
    </li>
  );
}

function SheetTable({ sheet, table, dossier }: { sheet: DossierSheetKey; table: DossierSection['tables'][number]; dossier: Pick<Dossier, 'sections'> }) {
  const tr = useT();
  const store = useShellStore();
  const lang = useShell((s) => s.lang);
  const entered = useShell((s) => selectMarks(s).entered);
  const name = tr(`shell.dossier.table.${table.key}`);
  const heads = table.columns.map((c) => colLabel(c, lang));
  return (
    <div className="dtable" data-testid="dossier-table" data-table={table.key}>
      <h4 className="dtable__name">
        {name} <span className="dtable__count">{tr(table.rows.length === 1 ? 'ui.dossier.sheet.rowsOne' : 'ui.dossier.sheet.rowsMany', { count: table.rows.length })}</span>
      </h4>
      <div className="dtable__frame">
        <table className="dtable__table">
          <thead>
            <tr>
              <th scope="col" className="dtable__tick">
                <span className="visually-hidden">{tr('ui.dossier.line.entered')}</span>
                <Icon name="check" size={15} />
              </th>
              {heads.map(([term, translation], i) => (
                <th scope="col" key={table.columns[i]!.key}>
                  <span lang="de">{term}</span>
                  {translation ? <span className="dtable__translation">{translation}</span> : null}
                </th>
              ))}
              <th scope="col">{tr('ui.dossier.line.trust')}</th>
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, n) => {
              const key = dossierLineKey(sheet, `r:${table.key}:${row.id}`, row.cells.map(stampOfValue));
              const done = entered[key] === true;
              // Plausibilitätscheck : un contrôle calculé prend la base de ses entrées (jamais « lu » d'office) ; non
              // calculé, il n'a pas d'étiquette.
              const check = table.key === 'plausibility';
              const valueAt = table.columns.findIndex((c) => c.key === 'value');
              const trust = check ? plausibilityRowTrust(dossier, row.id, row.cells[valueAt]) : rowTrust(table, row.cells);
              return (
                <tr key={row.id} className={done ? 'is-entered' : ''} data-testid="dossier-row" data-row={row.id}>
                  <td className="dtable__tick">
                    <label className="dtable__hit">
                      <input type="checkbox" checked={done} onChange={() => store.getState().toggleEntered(key)} aria-label={tr('ui.dossier.line.rowAria', { n: n + 1, table: name })} data-testid="row-entered" />
                    </label>
                  </td>
                  {row.cells.map((cell, i) => {
                    const [term] = heads[i] ?? ['', ''];
                    const assumed = cell.text !== '' && (check ? i === valueAt && trust?.trust === 'assumption' : trustOfValue(cell) === 'assumption');
                    return (
                      <td key={i} className={assumed ? 'is-assumed' : ''} data-label={term} title={cell.source ?? cell.doubt ?? undefined}>
                        {cell.text ? (
                          <CopyButton text={copyOfValue(cell.text)} variant="cell" ariaLabel={tr('shell.copy.cell', { value: cell.text, column: term })}>
                            {cell.text}
                          </CopyButton>
                        ) : (
                          <span className="dtable__none" aria-hidden="true">
                            –
                          </span>
                        )}
                      </td>
                    );
                  })}
                  <td className="dtable__trust" data-label={tr('ui.dossier.line.trust')}>
                    {trust ? <LineTrustBadge {...trust} /> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function hasContent(section: DossierSection): boolean {
  return section.fields.length > 0 || section.tables.some((t) => t.rows.length > 0) || section.notes.length > 0;
}

/**
 * Valeur d'un champ dans le résumé d'une feuille, avec son unité quand la ligne de l'outil la porte dans son libellé
 * (débit « 105 m³/h », puissance « 0,24 W/(m³/h) ») ; le rendement est déjà « 90 % ».
 */
function summaryValue(section: DossierSection, f: DossierSection['fields'][number]): string {
  const n = f.value.number;
  if (section.key === 'ventilation' && n !== undefined && f.value.text !== '') {
    if (f.key === 'flow') return flowText(n);
    if (f.key === 'power') return fanPowerText(n);
  }
  return f.value.text;
}

/** Résumé d'une feuille en une ligne : ses premières valeurs, ou ses tableaux, ou sa remarque. */
function summaryOf(section: DossierSection, tr: ReturnType<typeof useT>): string {
  const values = section.fields.filter((f) => f.value.text !== '').map((f) => summaryValue(section, f));
  if (values.length > 0) return values.slice(0, 3).join(' · ');
  const tables = section.tables.filter((t) => t.rows.length > 0);
  if (tables.length > 0)
    return tables.map((t) => tr('ui.dossier.sheet.tableCount', { table: tr(`shell.dossier.table.${t.key}`), rows: tr(t.rows.length === 1 ? 'ui.dossier.sheet.rowsOne' : 'ui.dossier.sheet.rowsMany', { count: t.rows.length }) })).join(' · ');
  return section.notes[0] ?? tr('ui.dossier.sheet.nothing');
}

/** Champs des feuilles (export/dossier, DossierField.key) que tranche chaque question. */
const DOUBT_FIELDS: Partial<Record<DoubtId, readonly string[]>> = {
  occasion: ['occasion'],
  attached: ['attachment'],
  'building-type': ['buildingType', 'dwellings'],
  year: ['yearBuilt'],
  identity: ['designation', 'street', 'postcodeLocality'],
  ventilation: ['kind', 'unit', 'flow', 'hours', 'recovery', 'power', 'airtightness', 'n50'],
  heating: ['generator', 'emission', 'temps', 'hotWater', 'storageInside'],
  'thermal-bridges': ['thermalBridges'],
  renewables: ['pv', 'solarThermal'],
};

function SheetPanel({ section, index, guide, assumed, dossier }: { section: DossierSection; index: number; guide: readonly GuideSection[]; assumed: number; dossier: Pick<Dossier, 'sections'> }) {
  const tr = useT();
  const lang = useShell((s) => s.lang);
  const entered = useShell((s) => selectMarks(s).entered);
  const open = useShell(selectOpenDoubts);
  const asks = open.filter((d) => d.sheet === section.key && d.proposal === null);
  const fields = fieldLines(section, lang);
  // Une valeur à saisir mène à la question encore ouverte qui LA tranche (générateur quand la planche en écrit deux) :
  // « à saisir », avec son lien. Une valeur qu'aucune question ouverte ne tranche n'a pas de lien.
  for (const l of fields) {
    if (l.value) continue;
    const key = l.id.replace(/^f:/, '');
    const ask = asks.find((d) => DOUBT_FIELDS[d.id]?.includes(key));
    if (ask) l.ask = ask;
  }
  const items = (GUIDE_ITEMS[section.key] ?? []).flatMap((k) => guide.find((g) => g.key === k)?.items ?? []).map(guideLine);
  const blocks = (PASTE_BLOCKS[section.key] ?? []).flatMap(([s, t]) => {
    const table = guide.find((g) => g.key === s)?.tables.find((x) => x.key === t);
    return table && table.pasteBlock ? [table] : [];
  });
  const tables = section.tables.filter((t) => t.rows.length > 0);
  const keys = [
    ...fields.map((l) => dossierLineKey(section.key, l.id, l.stamp)),
    ...tables.flatMap((t) => t.rows.map((r) => dossierLineKey(section.key, `r:${t.key}:${r.id}`, r.cells.map(stampOfValue)))),
  ];
  const done = keys.filter((k) => entered[k]).length;
  const toFill = fields.filter((l) => !l.value).length;
  return (
    <details className="dsheet" data-testid="dossier-sheet" data-sheet={section.key}>
      <summary className="dsheet__summary">
        <span className="dsheet__num" aria-hidden="true">
          {index + 1}
        </span>
        <span className="dsheet__name">
          <span className="dsheet__title">{section.title}</span>
          {section.luxeebName !== section.title ? (
            <span className="dsheet__term" lang="de">
              {section.luxeebName}
            </span>
          ) : null}
          <span className="dsheet__line" data-testid="sheet-summary">
            {summaryOf(section, tr)}
          </span>
        </span>
        <span className="dsheet__state">
          {assumed > 0 ? <span className="pill pill--assumption">{tr('shell.ov.count.assumption', { count: assumed })}</span> : null}
          {toFill > 0 ? <span className="pill pill--missing">{tr('shell.dossier.toFill', { count: toFill })}</span> : null}
          {keys.length > 0 ? <span className={`pill ${done === keys.length ? 'pill--done' : 'pill--plain'}`}>{tr('shell.result.entered', { done, total: keys.length })}</span> : null}
        </span>
      </summary>
      <div className="dsheet__body">
        {fields.length > 0 ? (
          <ul className="dlines" aria-label={section.title}>
            {fields.map((l) => (
              <LineRow key={l.id} sheet={section.key} line={l} />
            ))}
          </ul>
        ) : null}
        {tables.map((t) => (
          <SheetTable key={t.key} sheet={section.key} table={t} dossier={dossier} />
        ))}
        {blocks.map((b) => (
          <div className="dpaste" key={b.key} data-testid="paste-block" data-table={b.key}>
            <div className="dpaste__bar">
              <span className="dpaste__name">{tr('ui.dossier.paste.block')}</span>
              <CopyButton text={b.pasteBlock} label={tr('shell.result.copyBlock')} variant="solid" testId="copy-block" />
            </div>
            {b.pasteHint ? <p className="dpaste__hint">{b.pasteHint}</p> : null}
          </div>
        ))}
        {items.length > 0 ? (
          <ul className="dlines dlines--check">
            {items.map((l) => (
              <LineRow key={l.id} sheet={section.key} line={l} />
            ))}
          </ul>
        ) : null}
        {section.notes.length > 0 ? (
          <ul className="dsheet__notes">
            {section.notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        ) : null}
      </div>
    </details>
  );
}

/** Les feuilles de LuxEeB-Tool dans leur ordre, chacune repliée. */
export function DossierSheets({ guide }: { guide: readonly GuideSection[] }) {
  const tr = useT();
  const dossier = useDossier();
  if (!dossier) {
    return (
      <div className="notice notice--warn" role="alert">
        <div className="notice__body">
          <strong>{tr('shell.dossier.failed')}</strong>
          <span>{tr('shell.error.text')}</span>
        </div>
      </div>
    );
  }
  const sections = dossier.sections.filter(hasContent);
  return (
    <section className="dsheets" aria-labelledby="dossier-sheets-title" data-testid="dossier-sheets">
      <h2 id="dossier-sheets-title" className="dsheets__title">
        {tr('shell.dossier.paste.title')}
      </h2>
      <p className="dsheets__lead">{tr('shell.dossier.sheets.lead', { version: dossier.tool.version })}</p>
      <div className="dsheets__list" role="group" aria-label={tr('shell.dossier.sheets.title')}>
        {sections.map((s, i) => (
          <SheetPanel key={s.key} section={s} index={i} guide={guide} assumed={dossier.assumptions.filter((a) => a.sheet === s.key).length} dossier={dossier} />
        ))}
      </div>
    </section>
  );
}

/** « Ce qui reste à faire dans LuxEeB-Tool » : le dossier prépare la saisie, l'outil et l'expert font le reste. */
export function StillInLuxeeb() {
  const tr = useT();
  return (
    <section className="card still" aria-labelledby="still-title" data-testid="still-in-luxeeb">
      <h2 id="still-title" className="card__title still__title">
        <Icon name="table" size={20} />
        <span>{tr('shell.dossier.still.title')}</span>
      </h2>
      <p>{tr('shell.dossier.still.lead')}</p>
      <ol className="still__list">
        {[1, 2, 3].map((n) => (
          <li key={n}>{tr(`shell.dossier.still.${n}`)}</li>
        ))}
      </ol>
    </section>
  );
}

