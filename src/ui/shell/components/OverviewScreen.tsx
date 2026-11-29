/**
 * « Voici ce que j'ai lu » : la planche en miniature (collante sur bureau, ouvrable en grand) avec ses vues reconnues,
 * et les données lues regroupées comme les feuilles de LuxEeB-Tool.
 *  - en tête : « 38 données lues, 6 questions, environ 3 min — Commencer » ;
 *  - par groupe, les lignes sûres sont repliées ; hypothèses, questions, manquants et « à vérifier » restent dépliés ;
 *  - chaque donnée dit à quel point elle est sûre (une seule échelle : auto.trustOf…) ; un seul « Répondre » par
 *    question ; « Voir sur la planche » allume l'endroit (et amène la miniature à l'écran sur mobile) ;
 *    « Corriger sur le plan » quand la donnée s'y corrige.
 * Après un rechargement, la lecture est gardée avec le projet : seules la miniature et les extraits attendent la
 * planche, qu'on propose de redéposer.
 */
import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ChangeEvent } from 'react';
import { budget, hasAssumedBase, OVERVIEW_GROUPS, overviewCounts, sameAnchor, overviewFields, pageThumbs } from '../auto';
import type { OverviewField, OverviewGroup, Trust } from '../auto';
import type { Occasion } from '../../../core/types';
import { assumptionCount, derive } from '../compute';
import { selectAssumptionCards, selectMarks, selectOpenDoubts, selectProject, selectReading, useShell, useShellStore, selectProjectDocuments } from '../store';
import { useT } from './common';
import { Dialog } from './Dialog';
import { Icon } from './icons';
import { SheetThumb } from './SheetThumb';

/** Terme de LuxEeB-Tool de chaque groupe (allemand de l'outil). */
const GROUP_TERM: Record<OverviewGroup, string> = {
  project: 'Allgemeine Projektdaten',
  areas: 'Energiebezugsflächen / Zonen',
  envelope: 'Gebäudehülle · Ve',
  layers: 'U-Werte von Bauteilen',
  windows: 'transparente Bauteile',
  systems: 'Lüftung · Heizung · Warmwasser',
};

export function TrustBadge({ trust, check, assumed, also = [] }: { trust: Trust; check?: boolean; assumed?: boolean; also?: readonly Trust[] }) {
  const tr = useT();
  const bases = [trust, ...also];
  // Hypothèse de construction neuve : « hypothèse · construction neuve » (jamais « lu », jamais « à vérifier ») ; une
  // ligne mixte dit toutes ses bases (« vous + hypothèse · construction neuve »).
  const newBuild = assumed === true && bases.includes('assumption');
  return (
    <span
      className={`trust trust--${trust} ${check ? 'trust--check' : ''} ${newBuild ? 'trust--newbuild' : ''}`}
      title={newBuild ? tr('shell.assume.badge.title') : bases.map((b) => tr(`shell.trust.${b}.title`)).join(' · ')}
      data-testid="trust"
      data-trust={trust}
      data-also={also.length > 0 ? also.join(' ') : undefined}
      data-assumed={newBuild ? 'new-build' : undefined}
    >
      {bases.map((b) => tr(`shell.trust.${b}`)).join(' + ')}
      {/* Espaces insécables : la pastille est une boîte flexible, qui avalerait une espace ordinaire en tête du
          complément (« lu· à vérifier ») ; et le point ne commence jamais une ligne. */}
      {newBuild ? <span className="trust__check">{`\u00a0·\u00a0${tr('shell.assume.newBuild')}`}</span> : null}
      {check && !newBuild ? <span className="trust__check">{`\u00a0·\u00a0${tr('shell.trust.toCheck')}`}</span> : null}
    </span>
  );
}

/** Ligne sûre : rien à faire dessus (ni question, ni « à vérifier »). */
// Une hypothèse de construction neuve, même confirmée, reste en vue avec son « Modifier » (jamais repliée parmi les
// données sûres : sa ligne ne disparaît pas sous les yeux de l'expert qui vient de l'enregistrer).
// « Type de preuve » reste en vue : toute la règle de construction neuve en dépend, et il se corrige de là.
const isSure = (f: OverviewField): boolean => f.id !== 'occasion' && (f.trust === 'crossChecked' || f.trust === 'read' || f.trust === 'tool' || f.trust === 'user') && f.doubt === null && !f.note && !f.warning && f.assumed === undefined;

/** Hauteur de la barre collante du haut (variable --topbar-h posée par la barre), 0 si inconnue. */
function topbarHeight(): number {
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar-h'));
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * Amène à l'écran l'endroit ALLUMÉ de la miniature (sinon la miniature) quand il n'y est pas, sous la barre collante
 * du haut (mobile : la miniature est en haut de la page, la barre la recouvrirait).
 */
export function bringThumb(): void {
  const spot = document.querySelector('[data-testid="thumb-spot"]') ?? document.querySelector('[data-testid="thumb-view"][data-lit="true"]');
  const el = spot ?? document.querySelector('[data-testid="sheet-thumb"]');
  if (!el) return;
  const r = el.getBoundingClientRect();
  const top = topbarHeight() + 8;
  if (r.top >= top && r.bottom <= window.innerHeight) return;
  // L'endroit au centre de la place visible sous la barre (en haut s'il est plus grand qu'elle).
  const room = window.innerHeight - top;
  const offset = r.height < room ? (room - r.height) / 2 : 0;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  window.scrollBy({ top: r.top - top - offset, behavior: reduce ? 'auto' : 'smooth' });
}

/**
 * « Neuf ou existant ? » : corriger le type de preuve lu (toute la règle de construction neuve en dépend). Deux
 * choix ; « Enregistrer » passe par le moteur (un pas d'annulation), « Annuler » referme sans rien changer.
 */
function OccasionDialog({ current, onClose }: { current: Occasion | null; onClose(): void }) {
  const tr = useT();
  const store = useShellStore();
  const [value, setValue] = useState<Occasion | null>(current);
  const save = (): void => {
    if (value === null) return;
    store.getState().changeOccasion(value);
    onClose();
  };
  return (
    <Dialog
      title={tr('shell.occasion.title')}
      onClose={onClose}
      testId="occasion-dialog"
      footer={
        <div className="dcard__actions">
          <button type="button" className="btn btn--primary" onClick={save} disabled={value === null} data-testid="occasion-save">
            <Icon name="check" size={18} />
            <span>{tr('shell.occasion.save')}</span>
          </button>
          <button type="button" className="btn btn--ghost" onClick={onClose} data-testid="occasion-cancel" data-autofocus>
            {tr('shell.occasion.cancel')}
          </button>
        </div>
      }
    >
      <p className="dialog__lead">{tr('shell.occasion.lead')}</p>
      <fieldset className="occasion__choices">
        <legend className="visually-hidden">{tr('shell.occasion.title')}</legend>
        {(['new', 'existing'] as const).map((o) => (
          <label key={o} className={`occasion__choice ${value === o ? 'is-selected' : ''}`} data-testid="occasion-choice" data-value={o}>
            <input type="radio" name="occasion" value={o} checked={value === o} onChange={() => setValue(o)} />
            <span>{tr(`shell.q.occasion.${o}`)}</span>
          </label>
        ))}
      </fieldset>
    </Dialog>
  );
}

function FieldRow({ field, canLocate, answerHere, editHere }: { field: OverviewField; canLocate: boolean; answerHere: boolean; editHere: boolean }) {
  const tr = useT();
  const store = useShellStore();
  const occasion = useShell((s) => selectProject(s).answers.occasion);
  const [editOccasion, setEditOccasion] = useState(false);
  // « Type de preuve » : corrigeable à tout moment (neuf ↔ existant), sauf quand la question est là pour ça.
  const canOccasion = field.id === 'occasion' && !(field.doubt && answerHere);
  // Allumée par CETTE ligne (une autre ligne au même endroit ne passe pas pour active : son toucher rallume).
  const lit = useShell((s) => s.locate !== null && (s.locateBy !== null ? s.locateBy === field.id : sameAnchor(s.locate, field.anchor)));
  const canFix = useShell((s) => field.fix !== undefined && selectProject(s).model.storeys.length > 0);
  return (
    <li className={`ov-field ${lit ? 'is-lit' : ''}`} data-testid="field" data-field={field.id} data-trust={field.trust}>
      <div className="ov-field__head">
        <span className="ov-field__label">
          {field.label}
          {field.term && field.term !== field.label ? <span className="term">{field.term}</span> : null}
        </span>
        <TrustBadge trust={field.trust} check={field.doubt !== null || !!field.note} assumed={field.assumed !== undefined} {...(field.also ? { also: field.also } : {})} />
      </div>
      <div className="ov-field__value">{field.value || <span className="ov-field__missing">{tr(field.doubt ? 'shell.overview.missingAsk' : 'shell.overview.missing')}</span>}</div>
      {field.warning ? (
        <p className="ov-field__warn" data-testid="field-warning">
          <Icon name="warning" size={15} />
          <span>{field.warning}</span>
        </p>
      ) : null}
      {field.note ? (
        <p className="ov-field__note" data-testid="field-note">
          {tr('shell.overview.note', { reason: field.note })}
        </p>
      ) : null}
      {(canLocate && field.anchor) || (field.doubt && answerHere) || canFix || (field.assumed && editHere) || canOccasion ? (
        <div className="ov-field__actions">
          {canLocate && field.anchor ? (
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                store.getState().setLocate(lit ? null : field.anchor, field.id);
                if (!lit) requestAnimationFrame(bringThumb);
              }}
              aria-pressed={lit}
              aria-label={tr('shell.overview.locate.named', { what: field.label })}
              data-testid="locate"
            >
              <Icon name="target" size={15} />
              {tr('shell.ov.locate')}
            </button>
          ) : null}
          {field.doubt && answerHere ? (
            <button type="button" className="link-btn" onClick={() => store.getState().showDoubt(field.doubt)} aria-label={tr('shell.overview.answer.named', { what: field.label })} data-testid="field-question">
              <Icon name="help" size={15} />
              {tr('shell.ov.question')}
            </button>
          ) : null}
          {field.assumed && editHere ? (
            <button
              type="button"
              className="link-btn"
              onClick={() => store.getState().openAssumption(field.assumed!)}
              aria-label={tr('shell.assume.edit.named', { what: field.label })}
              data-testid="field-assumption"
              data-assumption={field.assumed}
            >
              <Icon name="edit" size={15} />
              {tr('shell.assume.edit')}
            </button>
          ) : null}
          {canOccasion ? (
            <button
              type="button"
              className="link-btn"
              onClick={() => setEditOccasion(true)}
              aria-label={tr('shell.occasion.edit.named', { what: field.value || field.label })}
              data-testid="field-occasion"
            >
              <Icon name="edit" size={15} />
              {tr('shell.occasion.edit')}
            </button>
          ) : null}
          {canFix && field.fix ? (
            <button
              type="button"
              className="link-btn"
              onClick={() => store.getState().openFix({ planStep: field.fix!.planStep, storeyId: field.fix!.storeyId, what: `shell.overview.fixWhat.${field.fix!.planStep}` })}
              aria-label={tr('shell.overview.fix.named', { what: field.label })}
              data-testid="field-fix"
            >
              <Icon name="edit" size={15} />
              {tr('shell.doubt.fix')}
            </button>
          ) : null}
        </div>
      ) : null}
      {/* Par-dessus tout l'écran (hors de la ligne, qui crée son propre empilement). */}
      {editOccasion ? createPortal(<OccasionDialog current={occasion} onClose={() => setEditOccasion(false)} />, document.body) : null}
    </li>
  );
}

function GroupBlock({ group, fields, canLocate, answerFirst, rule }: { group: OverviewGroup; fields: readonly OverviewField[]; canLocate: boolean; answerFirst: ReadonlySet<string>; rule: boolean }) {
  const tr = useT();
  if (fields.length === 0) return null;
  const counts = overviewCounts(fields);
  const shown: Trust[] = ['crossChecked', 'read', 'tool', 'user', 'assumption', 'missing'];
  const sure = fields.filter(isSure);
  const rest = fields.filter((f) => !isSure(f));
  // Chaque ligne supposée a son « Modifier » (eau chaude → carte du chauffage, portes → carte des menuiseries).
  const row = (f: OverviewField) => <FieldRow key={f.id} field={f} canLocate={canLocate} answerHere={answerFirst.has(f.id)} editHere={f.assumed !== undefined} />;
  return (
    <section className="ov-group" aria-labelledby={`ov-${group}`} data-testid="ov-group" data-group={group}>
      <h2 id={`ov-${group}`} className="ov-group__title">
        <span>{tr(`shell.ov.group.${group}`)}</span>
        <span className="term">{GROUP_TERM[group]}</span>
      </h2>
      <p className="ov-group__counts">
        {shown
          .filter((t) => counts[t] > 0)
          .map((t) => (
            <span key={t} className={`pill pill--${t}`}>
              {tr(`shell.ov.count.${t}`, { count: counts[t] })}
            </span>
          ))}
      </p>
      {rule ? (
        <p className="ov-group__rule" data-testid="assume-rule">
          <Icon name="info" size={16} />
          <span>{tr('shell.assume.rule')}</span>
        </p>
      ) : null}
      {rest.length > 0 ? <ul className="ov-group__list">{rest.map(row)}</ul> : null}
      {sure.length > 0 ? (
        <details className="ov-sure" data-testid="ov-sure">
          <summary className="ov-sure__summary">{tr('shell.overview.sure', { count: sure.length })}</summary>
          <ul className="ov-group__list">{sure.map(row)}</ul>
        </details>
      ) : null}
    </section>
  );
}

export function OverviewScreen() {
  const tr = useT();
  const store = useShellStore();
  const project = useShell(selectProject);
  const marks = useShell(selectMarks);
  const lang = useShell((s) => s.lang);
  const documents = useShell(selectProjectDocuments);
  const { reading } = useShell(selectReading);
  const open = useShell(selectOpenDoubts);
  const assumedCards = useShell(selectAssumptionCards);
  const locate = useShell((s) => s.locate);
  const busy = useShell((s) => s.busy);
  const input = useRef<HTMLInputElement>(null);
  const sheets = useMemo(() => documents.flatMap((d) => d.doc.sheets), [documents]);
  const derived = derive(project, lang).sheets;
  const fields = useMemo(() => overviewFields({ project, derived, reading, sheets, open, marks, lang, assumed: assumedCards }), [project, derived, reading, sheets, open, marks, lang, assumedCards]);
  const pages = useMemo(() => pageThumbs(reading, sheets), [reading, sheets]);
  const counts = overviewCounts(fields);
  // Hypothèses à relire : LE compte du dossier (le même que la barre du haut et le dossier).
  const assumed = assumptionCount(project, documents, reading, lang);
  const b = budget(open);
  // Sans image de la page (planche reprise de l'enregistrement), pas de miniature : les données restent là.
  const canLocate = pages.some((p) => p.image !== null);
  // Un seul « Répondre » par question : sur la première donnée qu'elle concerne. Chaque ligne supposée, elle, a son
  // « Modifier » (qui ouvre la carte de son hypothèse).
  const answerFirst = useMemo(() => {
    const seen = new Set<string>();
    const out = new Set<string>();
    for (const g of OVERVIEW_GROUPS)
      for (const f of fields.filter((x) => x.group === g && !isSure(x))) {
        if (f.doubt && !seen.has(f.doubt)) {
          seen.add(f.doubt);
          out.add(f.id);
        }
      }
    return out;
  }, [fields]);
  // La règle de construction neuve se dit une fois : près des installations quand elles portent une hypothèse encore
  // supposée (pompe à chaleur, ventilation), sinon en tête du premier groupe qui en porte une.
  const supposed = (g: OverviewGroup): boolean => fields.some((f) => f.group === g && f.assumed && hasAssumedBase(f));
  const ruleGroup = supposed('systems') ? 'systems' : (OVERVIEW_GROUPS.find(supposed) ?? null);

  const onPick = (e: ChangeEvent<HTMLInputElement>): void => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length > 0) void store.getState().ingestFiles(files);
  };

  const go =
    open.length > 0 ? (
      <button type="button" className="btn btn--primary btn--large" onClick={() => store.getState().goTo('doubts')} data-testid="answer-doubts">
        <span>{tr('shell.ov.answer', { count: open.length })}</span>
        <Icon name="arrowRight" size={18} />
      </button>
    ) : (
      <button type="button" className="btn btn--primary btn--large" onClick={() => store.getState().goTo('dossier')} data-testid="see-dossier">
        <span>{tr('shell.ov.dossier')}</span>
        <Icon name="arrowRight" size={18} />
      </button>
    );

  return (
    <section className="overview" aria-labelledby="ov-title">
      <header className="screen-head overview__head">
        <h1 id="ov-title">{tr('shell.ov.title')}</h1>
        <p className="lead" data-testid="ov-lead">
          {tr('shell.ov.lead', { total: counts.total, sure: counts.sure })}
          {assumed !== null && assumed > 0 ? ` ${tr('shell.ov.lead.assumed', { count: assumed })}` : ''}
          {counts.missing > 0 ? ` ${tr('shell.ov.lead.missing', { count: counts.missing })}` : ''}
          {counts.user > 0 ? ` ${tr('shell.ov.lead.user', { count: counts.user })}` : ''}
        </p>
        <div className="overview__start" data-testid="ov-start">
          <p className="overview__budget">
            {open.length > 0 ? tr('shell.overview.start', { total: counts.total, count: open.length, minutes: b.minutes }) : tr('shell.overview.startNone', { total: counts.total })}
          </p>
          {go}
        </div>
      </header>

      <div className="overview__layout">
        <div className="overview__sheet">
          {canLocate ? (
            <SheetThumb pages={pages} locate={locate} />
          ) : (
            <div className="notice notice--info overview__nosheet" data-testid="redrop">
              <Icon name="file" />
              <div className="notice__body">
                <strong>{tr('shell.ov.nosheet.title')}</strong>
                <span>{tr('shell.overview.nosheet.text')}</span>
              </div>
              <div className="notice__actions">
                <button type="button" className="btn btn--ghost btn--small" onClick={() => input.current?.click()} disabled={busy}>
                  <Icon name="upload" size={16} />
                  <span>{tr('shell.ov.nosheet.button')}</span>
                </button>
              </div>
              <input ref={input} className="visually-hidden" type="file" accept=".pdf,application/pdf" onChange={onPick} tabIndex={-1} aria-hidden="true" data-testid="redrop-input" />
            </div>
          )}
        </div>

        <div className="overview__data">
          {OVERVIEW_GROUPS.map((g) => (
            <GroupBlock key={g} group={g} fields={fields.filter((f) => f.group === g)} canLocate={canLocate} answerFirst={answerFirst} rule={ruleGroup === g} />
          ))}

          <div className="overview__go">
            {open.length > 0 ? (
              <>
                <button type="button" className="btn btn--primary btn--large" onClick={() => store.getState().goTo('doubts')} data-testid="answer-doubts-bottom">
                  <span>{tr('shell.ov.answer', { count: open.length })}</span>
                  <Icon name="arrowRight" size={18} />
                </button>
                <button type="button" className="btn btn--ghost" onClick={() => store.getState().goTo('dossier')} data-testid="ov-dossier-anyway">
                  {tr('shell.ov.dossierAnyway')}
                </button>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
