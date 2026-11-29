/**
 * Modifier une hypothèse de construction neuve (triple vitrage, pompe à chaleur air/eau avec ballon dans le volume
 * chauffé, ventilation double flux) : la MÊME carte que la question qui aurait été posée (engine/assumptions
 * `collectAssumptionCards`), avec ses contenus propres (cards/CardBodies), dans une boîte par-dessus l'écran courant.
 *  - ce n'est pas une question : elle ne compte ni dans « Répondre aux questions (n) » ni dans le temps estimé ;
 *  - « Enregistrer » passe par applyDoubtAnswer comme une réponse (UN pas d'annulation) : le choix devient « vous » ;
 *    sur la carte de ventilation, seuls les champs changés deviennent « vous » (le reste garde son étiquette) ;
 *  - « Garder l'hypothèse », Échap ou la croix referment sans rien changer : on revient à l'écran d'où l'on vient.
 */
import { useCallback, useState } from 'react';
import { selectAssumptionCards, useShell, useShellStore } from '../store';
import { CardBody, cardContext, hasOwnBody } from './cards/CardBodies';
import type { Pending } from './cards/CardBodies';
import { useT } from './common';
import { Dialog } from './Dialog';
import { GenericBody } from './DoubtsScreen';
import { Icon } from './icons';
import { TrustBadge } from './OverviewScreen';

export function AssumptionDialog() {
  const id = useShell((s) => s.assumptionId);
  const cards = useShell(selectAssumptionCards);
  const card = id !== null ? (cards.find((d) => d.id === id) ?? null) : null;
  if (!card) return null;
  return <AssumptionCard key={card.id} card={card} />;
}

function AssumptionCard({ card }: { card: NonNullable<ReturnType<typeof selectAssumptionCards>[number]> }) {
  const tr = useT();
  const store = useShellStore();
  const [pending, setPending] = useState<Pending | null>(null);
  const onPending = useCallback((p: Pending) => setPending(p), []);
  const canSave = pending !== null && pending.ok && pending.value !== '';
  const close = (): void => store.getState().openAssumption(null);
  const save = (): void => {
    if (!canSave || !pending) return;
    store.getState().saveAssumption(card, pending.value, pending.edit, cardContext(pending));
  };
  return (
    <Dialog
      title={tr('shell.assume.title')}
      subtitle={card.datum}
      onClose={close}
      testId="assumption-dialog"
      footer={
        <div className="dcard__actions assume__actions">
          <button type="button" className="btn btn--primary" onClick={save} disabled={!canSave} data-testid="assumption-save">
            <Icon name="check" size={18} />
            <span>{tr('shell.assume.save')}</span>
          </button>
          <button type="button" className="btn btn--ghost" onClick={close} data-testid="assumption-keep" data-autofocus>
            {tr('shell.assume.keep')}
          </button>
        </div>
      }
    >
      <article className="dcard dcard--assumed" data-testid="assumption-card" data-doubt={card.id}>
        <p className="dcard__assumed-lead" data-testid="assumption-lead">
          {/* « vous » seulement si plus rien n'est supposé (la question dit ce qui a été saisi, ce qui reste supposé). */}
          <TrustBadge trust={card.confirmed && (card.review?.assumed ?? 0) === 0 ? 'user' : 'assumption'} assumed />
          <span>{tr(card.confirmed ? 'shell.assume.leadConfirmed' : 'shell.assume.lead')}</span>
        </p>
        <h3 className="dcard__question dcard__question--small">{card.question}</h3>
        {hasOwnBody(card) ? <CardBody doubt={card} onPending={onPending} /> : <GenericBody doubt={card} onPending={onPending} initial={null} />}
      </article>
    </Dialog>
  );
}
