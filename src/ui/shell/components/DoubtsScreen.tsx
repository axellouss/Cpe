/**
 * Les seules questions où la lecture a un doute, une carte à la fois, dans l'ordre du moteur (engine/doubts) :
 *  - compteur (« Questions restantes : 4 · environ 2 min ») et barre d'avancement, toujours d'accord avec
 *    « question n sur N » (même paquet de cartes) ; le passage d'une carte à l'autre est annoncé ;
 *  - la proposition DÉJÀ choisie, un « pourquoi » propre à la carte, l'effet chiffré quand il est connu, un extrait de
 *    la planche par endroit connu (un toucher l'agrandit) ;
 *  - chaque question a son contrôle : choix, saisie, ou contenu propre (couches et λ, menuiseries, installations,
 *    niveaux, hauteurs de baies — voir cards/CardBodies) ;
 *  - le bouton principal ne valide QUE la carte affichée ; « accepter les propositions restantes » est une action
 *    secondaire qui énumère ce qu'elle accepte (jamais une question sans proposition) et mène à un récapitulatif.
 * Chaque réponse est UN pas d'annulation ; annuler réaffiche la carte annulée.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DOUBT_CONFIRM, DOUBT_UNKNOWN } from '../../../engine';
import type { Doubt } from '../../../engine';
import { anchorsOfDoubt, budget, bulkAcceptable, choicesOf, fixOf, inputKindOf, isAnswered, isUsual, pageThumbs, sheetOf, whyOf } from '../auto';
import { parseNumber } from '../numbers';
import { selectDeck, selectMarks, selectOpenDoubts, selectProject, selectReading, useShell, useShellStore, selectProjectDocuments } from '../store';
import { CardBody, hasOwnBody } from './cards/CardBodies';
import type { Pending } from './cards/CardBodies';
import { useAnnounce, useT } from './common';
import { Icon } from './icons';
import { Snippet } from './SheetThumb';

function Counter({ open, deck }: { open: readonly Doubt[]; deck: readonly Doubt[] }) {
  const tr = useT();
  const b = budget(open);
  const done = deck.length - open.length;
  const pct = deck.length > 0 ? Math.round((done / deck.length) * 100) : 100;
  return (
    <div className="counter">
      <p className="counter__text" data-testid="doubt-counter">
        {open.length === 0 ? tr('shell.doubt.counter.none') : tr('shell.doubt.counter', { count: b.count, minutes: b.minutes })}
      </p>
      <div className="counter__track" role="progressbar" aria-valuemin={0} aria-valuemax={deck.length} aria-valuenow={done} aria-label={tr('shell.doubt.progress', { done, total: deck.length })}>
        <div className="counter__fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** Choix ou saisie d'une carte sans contenu propre. */
export function GenericBody({ doubt, onPending, initial }: { doubt: Doubt; onPending: (p: Pending) => void; initial: string | null }) {
  const choices = choicesOf(doubt);
  const input = inputKindOf(doubt);
  const tr = useT();
  const [choice, setChoice] = useState(initial ?? doubt.proposal?.value ?? choices[0]?.value ?? '');
  const [text, setText] = useState(input ? (initial ?? doubt.proposal?.value ?? '') : '');
  const numberOk = input !== 'number' || parseNumber(text) !== null;
  useEffect(() => {
    // Rien à choisir ni à saisir (valeurs d'usage regroupées) : « Confirmer » envoie la valeur que le moteur attend.
    const value = input ? (input === 'number' ? String(parseNumber(text) ?? '') : text.trim()) : choices.length === 0 ? DOUBT_CONFIRM : choice;
    onPending({ value, ok: value !== '' && numberOk });
  }, [choice, text, input, numberOk, choices.length, onPending]);
  if (choices.length > 0) {
    return (
      <fieldset className="dcard__choices">
        <legend className="visually-hidden">{doubt.question}</legend>
        {choices.map((c) => (
          <label key={c.value} className={`dchoice ${choice === c.value ? 'is-selected' : ''}`} data-testid="doubt-choice" data-value={c.value}>
            <input type="radio" name={`doubt-${doubt.id}`} value={c.value} checked={choice === c.value} onChange={() => setChoice(c.value)} />
            <span className="dchoice__label">{c.label}</span>
            {doubt.proposal?.value === c.value ? <span className="pill pill--proposed">{tr('shell.doubt.proposed')}</span> : null}
          </label>
        ))}
      </fieldset>
    );
  }
  if (!input) return null;
  return (
    <label className="dcard__input">
      <span className="dcard__input-label">{doubt.datum}</span>
      <input className="input" type="text" inputMode={input === 'number' ? 'decimal' : 'text'} value={text} onChange={(e) => setText(e.target.value)} aria-invalid={!numberOk} data-testid="doubt-input" />
    </label>
  );
}

/**
 * Question posée parce que la planche contredit une hypothèse de construction neuve : la carte commence par ce que
 * dit la planche (« La planche indique … : je ne suppose donc pas … »).
 */
export function Contradiction({ doubt }: { doubt: Pick<Doubt, 'id' | 'contradiction'> }) {
  const tr = useT();
  if (!doubt.contradiction) return null;
  const what = doubt.id === 'windows' || doubt.id === 'heating' || doubt.id === 'ventilation' ? tr(`shell.assume.what.${doubt.id}`) : tr('shell.assume.what.other');
  return (
    <p className="dcard__contradiction" data-testid="doubt-contradiction">
      <Icon name="info" size={16} />
      <span>{tr('shell.assume.contradiction', { reason: doubt.contradiction, what })}</span>
    </p>
  );
}

/** « Accepter les propositions restantes » : la liste exacte de ce qui sera accepté, puis un geste. */
function BulkAccept({ list }: { list: readonly Doubt[] }) {
  const tr = useT();
  const store = useShellStore();
  const [open, setOpen] = useState(false);
  if (list.length === 0) return null;
  return (
    <div className="bulk" data-testid="bulk">
      {open ? (
        <div className="bulk__panel" role="group" aria-labelledby="bulk-title">
          <p id="bulk-title" className="bulk__title">
            {tr('shell.doubt.bulk.title', { count: list.length })}
          </p>
          <ul className="bulk__list" data-testid="bulk-list">
            {list.map((d) => (
              <li key={d.id}>
                <span className="bulk__what">{d.datum}</span>
                <span className="bulk__value">{d.proposal?.label}</span>
              </li>
            ))}
          </ul>
          <p className="bulk__note">{tr('shell.doubt.bulk.note')}</p>
          <div className="bulk__actions">
            <button type="button" className="btn btn--ghost" onClick={() => store.getState().confirmAllDoubts(list)} data-testid="confirm-all">
              <Icon name="check" size={18} />
              <span>{tr('shell.doubt.bulk.go', { count: list.length })}</span>
            </button>
            <button type="button" className="link-btn" onClick={() => setOpen(false)}>
              {tr('shell.doubt.bulk.cancel')}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="link-btn bulk__open" onClick={() => setOpen(true)} aria-expanded={false} data-testid="bulk-open">
          {tr('shell.doubt.bulk.open', { count: list.length })}
        </button>
      )}
    </div>
  );
}

/**
 * Le « pourquoi » d'une carte. Menuiseries dont la planche contredit le triple vitrage : rien n'est supposé pour le
 * vitrage, le texte ne parle donc pas des valeurs d'un triple vitrage.
 */
function whyKey(doubt: Doubt): string {
  if (doubt.id === 'windows' && doubt.contradiction) return 'cards.why.windows.contradicted';
  return whyOf(doubt);
}

function DoubtCard({ doubt, index, total, bulk }: { doubt: Doubt; index: number; total: number; bulk: readonly Doubt[] }) {
  const tr = useT();
  const store = useShellStore();
  const lang = useShell((s) => s.lang);
  const marks = useShell(selectMarks);
  const documents = useShell(selectProjectDocuments);
  const { reading } = useShell(selectReading);
  const project = useShell(selectProject);
  const sheets = useMemo(() => documents.flatMap((d) => d.doc.sheets), [documents]);
  const previous = marks.doubts?.[doubt.id];
  const answered = isAnswered(doubt, project);
  const initial = answered && previous && previous.value !== DOUBT_UNKNOWN && previous.value !== DOUBT_CONFIRM ? previous.value : null;
  const [pending, setPending] = useState<Pending | null>(null);
  const onPending = useCallback((p: Pending) => setPending(p), []);
  const head = useRef<HTMLHeadingElement>(null);
  const announce = useAnnounce();
  useEffect(() => {
    head.current?.focus({ preventScroll: true });
    announce(tr('shell.doubt.announce', { index, total, question: doubt.question }));
    // Annonce au changement de carte seulement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doubt.id]);

  const anchors = useMemo(() => anchorsOfDoubt(doubt, reading, sheets, project), [doubt, reading, sheets, project]);
  const thumbs = useMemo(() => pageThumbs(reading, sheets), [reading, sheets]);
  const sheet = sheetOf(doubt.sheet, lang);
  const fix = fixOf(doubt);
  const own = hasOwnBody(doubt);
  const canSend = pending !== null && pending.ok && pending.value !== '';
  const send = (): void => {
    if (!canSend || !pending) return;
    store.getState().answerDoubt(doubt, pending.value, pending.edit, pending.ventilation ? { ventilation: pending.ventilation } : undefined);
  };
  const others = bulk.filter((d) => d.id !== doubt.id);

  return (
    <article className={`dcard ${isUsual(doubt) ? 'dcard--usual' : ''}`} aria-labelledby={`dq-${doubt.id}`} data-testid="doubt-card" data-doubt={doubt.id}>
      <p className="dcard__kicker">
        <span data-testid="doubt-kicker">{tr('shell.doubt.kicker', { index, total })}</span> · {sheet.title}
        {sheet.luxeeb !== sheet.title ? <span className="term">{sheet.luxeeb}</span> : null}
      </p>
      {doubt.contradiction ? <Contradiction doubt={doubt} /> : null}
      <h2 id={`dq-${doubt.id}`} className="dcard__question" tabIndex={-1} ref={head}>
        {doubt.question}
      </h2>
      <p className="dcard__why">
        <strong>{tr('shell.doubt.why')}</strong> {tr(whyKey(doubt))}
      </p>
      {doubt.effect ? (
        <p className="dcard__effect" data-testid="doubt-effect">
          <Icon name="info" size={16} />
          <span>{doubt.effect}</span>
        </p>
      ) : null}
      {anchors.length > 0 ? (
        <div className={`dcard__snippets ${anchors.length > 1 ? 'is-many' : ''}`}>
          {anchors.slice(0, 4).map((a, i) => (
            <Snippet key={i} anchor={a.anchor} page={thumbs.find((p) => p.page === a.anchor.page)} label={doubt.datum} caption={a.label} />
          ))}
        </div>
      ) : null}
      {!own && doubt.details.length > 0 ? (
        <ul className="dcard__details" data-testid="doubt-details">
          {doubt.details.map((d, i) => (
            <li key={i}>{d}</li>
          ))}
        </ul>
      ) : null}

      {answered && previous ? (
        <p className="dcard__answered" data-testid="doubt-answered">
          <Icon name="check" size={16} />
          {previous.value === DOUBT_UNKNOWN ? tr('shell.doubt.answered.unknown') : tr('shell.doubt.answered')}
        </p>
      ) : null}

      {own ? <CardBody doubt={doubt} onPending={onPending} /> : <GenericBody doubt={doubt} onPending={onPending} initial={initial} />}

      <div className="dcard__actions">
        <button type="button" className="btn btn--primary" onClick={send} disabled={!canSend} data-testid="doubt-ok">
          <span>{tr('shell.doubt.ok')}</span>
          <Icon name="arrowRight" size={18} />
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => store.getState().answerDoubt(doubt, DOUBT_UNKNOWN)} data-testid="doubt-unknown">
          {tr(doubt.proposal ? 'shell.doubt.unknown.keep' : 'shell.doubt.unknown.later')}
        </button>
        {fix ? (
          <button type="button" className="btn btn--ghost" onClick={() => store.getState().openFix({ planStep: fix.planStep, storeyId: fix.storeyId, what: `doubt.${doubt.id}.datum` })} data-testid="doubt-fix">
            <Icon name="edit" size={16} />
            <span>{tr('shell.doubt.fix')}</span>
          </button>
        ) : null}
        <button type="button" className="link-btn dcard__back" onClick={() => store.getState().previousDoubt()} data-testid="doubt-previous">
          <Icon name="arrowLeft" size={16} />
          {tr('shell.doubt.previous')}
        </button>
      </div>
      <p className="dcard__unknown-hint">{tr(doubt.proposal ? 'shell.doubt.unknown.hint' : 'shell.doubt.unknown.hintNone')}</p>
      <BulkAccept key={doubt.id} list={others.length > 0 ? bulk : []} />
    </article>
  );
}

/** Après « accepter les propositions » : ce qui a été accepté, ce qui reste, puis le dossier. */
function Recap({ accepted, open }: { accepted: readonly Doubt[]; open: readonly Doubt[] }) {
  const tr = useT();
  const store = useShellStore();
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => head.current?.focus({ preventScroll: true }), []);
  return (
    <div className="card recap" data-testid="doubts-recap">
      <h2 className="recap__title" tabIndex={-1} ref={head}>
        <Icon name="check" />
        <span>{tr('shell.doubt.recap.title', { count: accepted.length })}</span>
      </h2>
      <ul className="bulk__list">
        {accepted.map((d) => (
          <li key={d.id}>
            <span className="bulk__what">{d.datum}</span>
            <span className="bulk__value">{d.proposal?.label}</span>
          </li>
        ))}
      </ul>
      <p className="bulk__note">{tr('shell.doubt.recap.note')}</p>
      <div className="recap__actions">
        {open.length > 0 ? (
          <button type="button" className="btn btn--primary btn--large" onClick={() => store.getState().showDoubt(open[0]!.id)} data-testid="recap-continue">
            <span>{tr('shell.doubt.recap.continue', { count: open.length })}</span>
            <Icon name="arrowRight" size={18} />
          </button>
        ) : null}
        <button type="button" className={`btn ${open.length > 0 ? 'btn--ghost' : 'btn--primary btn--large'}`} onClick={() => store.getState().goTo('dossier')} data-testid="recap-dossier">
          <span>{tr('shell.ov.dossier')}</span>
          <Icon name="arrowRight" size={18} />
        </button>
        <button type="button" className="link-btn" onClick={() => store.getState().undoBulk()} data-testid="recap-undo">
          <Icon name="undo" size={16} />
          {tr('shell.doubt.recap.undo')}
        </button>
      </div>
    </div>
  );
}

export function DoubtsScreen() {
  const tr = useT();
  const store = useShellStore();
  const open = useShell(selectOpenDoubts);
  const deck = useShell(selectDeck);
  const doubtId = useShell((s) => s.doubtId);
  const recap = useShell((s) => s.doubtRecap);
  const current = recap !== null ? null : (deck.find((d) => d.id === doubtId) ?? open[0] ?? null);
  const bulk = bulkAcceptable(open);

  return (
    <section className="doubts" aria-labelledby="doubts-title">
      <header className="screen-head doubts__head">
        <h1 id="doubts-title">{tr('shell.doubt.title')}</h1>
        <Counter open={open} deck={deck} />
      </header>
      {recap !== null ? (
        <Recap accepted={deck.filter((d) => recap.includes(d.id))} open={open} />
      ) : current ? (
        <DoubtCard key={current.id} doubt={current} index={Math.max(1, deck.findIndex((d) => d.id === current.id) + 1)} total={deck.length} bulk={bulk} />
      ) : (
        <div className="card doubts__none" data-testid="doubts-none">
          <p className="doubts__none-text">
            <Icon name="check" />
            <span>{tr('shell.doubt.none')}</span>
          </p>
          <button type="button" className="btn btn--primary btn--large" onClick={() => store.getState().goTo('dossier')} data-testid="doubts-dossier">
            <span>{tr('shell.ov.dossier')}</span>
            <Icon name="arrowRight" size={18} />
          </button>
        </div>
      )}
      {current ? (
        <footer className="actions doubts__foot">
          <button type="button" className="btn btn--ghost btn--small" onClick={() => store.getState().goTo('overview')}>
            <Icon name="arrowLeft" size={16} />
            <span>{tr('shell.doubt.backOverview')}</span>
          </button>
          <span className="actions__spacer" />
          <button type="button" className="btn btn--ghost btn--small" onClick={() => store.getState().goTo('dossier')} data-testid="doubts-skip-dossier">
            <span>{tr('shell.doubt.toDossier')}</span>
            <Icon name="arrowRight" size={16} />
          </button>
        </footer>
      ) : null}
    </section>
  );
}
