// @vitest-environment jsdom
/**
 * Dernières corrections du parcours automatique, avec le VRAI moteur (seuls les lecteurs et l'éditeur de plan sont
 * simulés ; le document lu est fabriqué depuis la vérité des planches synthétiques, tests/engine/auto-planche.ts) :
 *  - « Je ne sais pas » n'est JAMAIS une confirmation : la donnée reste une hypothèse partout (écran « lu », chiffres
 *    clés du dossier, barre du haut), et le compte d'hypothèses est le même partout (countAssumptions du dossier) ;
 *  - carte des hauteurs de baies non écrites : la liste des baies, la hauteur d'usage étiquetée hypothèse, une saisie ;
 *    « Valider » n'est possible qu'avec une hauteur saisie ou la proposition explicitement gardée.
 * Données inventées.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanDocument, Project } from '../../../src/core/types';
import { DOUBT_UNKNOWN } from '../../../src/engine';
import { heightFromOf } from '../../../src/engine/provenance';
import { buildDossier, countAssumptions } from '../../../src/export';
import { App } from '../../../src/ui/shell';
import { serializeWorkspace } from '../../../src/ui/shell/autosave';
import { thicknessCm } from '../../../src/ui/shell/numbers';
import { selectOpenDoubts, selectProject, selectReading } from '../../../src/ui/shell/store';
import { documentFromTruth, writeOnPlan } from '../../engine/auto-planche';
import type { PlancheName, Truth } from '../../engine/auto-planche';
import { testStore } from './helpers';
import type { TestStore } from './helpers';

const readers = vi.hoisted(() => {
  class UnsupportedFormatError extends Error {
    constructor(
      public readonly format: string,
      public readonly fileName: string,
    ) {
      super(`Format non lisible : ${fileName}`);
    }
  }
  return { UnsupportedFormatError, documents: new Map<string, unknown>() };
});

vi.mock('../../../src/readers', () => ({
  UnsupportedFormatError: readers.UnsupportedFormatError,
  readPlanFile: async (f: { name: string }) => {
    const found = readers.documents.get(f.name);
    if (!found) throw new Error('lecture impossible');
    return structuredClone(found);
  },
}));

vi.mock('../../../src/ui/plan', async () => {
  const React = await import('react');
  type Props = import('../../../src/ui/plan').PlanEditorProps;
  const PlanEditor = (props: Props) => React.createElement('div', { 'data-testid': 'stub-editor', 'data-tool': props.tool });
  return { PlanEditor };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Mounted extends TestStore {
  container: HTMLElement;
  root: Root;
}

let mounted: Mounted | null = null;

async function mount(test: TestStore = testStore()): Promise<Mounted> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<App store={test.store} />);
  });
  mounted = { ...test, container, root };
  return mounted;
}

async function unmount(m: Mounted): Promise<void> {
  await act(async () => {
    m.root.unmount();
  });
  m.container.remove();
  m.store.getState().dispose();
  mounted = null;
}

const q = (testId: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`élément introuvable : ${testId}`);
  return el;
};
const all = (testId: string): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`));
const has = (testId: string): boolean => document.querySelector(`[data-testid="${testId}"]`) !== null;

async function click(target: HTMLElement | string): Promise<void> {
  const el = typeof target === 'string' ? q(target) : target;
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

async function type(el: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function drop(m: Mounted, doc: PlanDocument): Promise<void> {
  readers.documents.set(doc.fileName, doc);
  await act(async () => {
    await m.store.getState().ingestFiles([{ name: doc.fileName, arrayBuffer: async () => new ArrayBuffer(4) }]);
  });
}

const TRUTHS: Record<PlancheName, () => Promise<{ default: unknown }>> = {
  planche_A1_archicad: () => import('../../fixtures/pdf/planche/planche_A1_archicad.truth.json'),
  planche_A2_de_titres_dessus: () => import('../../fixtures/pdf/planche/planche_A2_de_titres_dessus.truth.json'),
  planche_2pages: () => import('../../fixtures/pdf/planche/planche_2pages.truth.json'),
  planche_sans_titres: () => import('../../fixtures/pdf/planche/planche_sans_titres.truth.json'),
};

async function plancheDoc(name: PlancheName): Promise<PlanDocument> {
  const truth = structuredClone((await TRUTHS[name]()).default) as Truth;
  return documentFromTruth(truth);
}

/**
 * Planche dont les fenêtres n'ont AUCUNE hauteur écrite (ni cote de baie, ni façade dessinée) : comme sur une planche
 * où le lecteur ne trouve que les largeurs. Les hauteurs deviennent des valeurs d'usage du moteur.
 */
async function withoutHeights(name: PlancheName): Promise<PlanDocument> {
  const truth = structuredClone((await TRUTHS[name]()).default) as Truth;
  const d = documentFromTruth(truth, { noElevations: true });
  for (const s of d.sheets)
    s.detected.openings = s.detected.openings.map((o) => {
      if (o.kind === 'door') return o;
      const { height: _h, heightFrom: _f, ...rest } = o;
      return rest;
    });
  if (d.reading) d.reading.openingPairs = [];
  return d;
}

/** Le compte d'hypothèses du dossier, calculé ici par l'export lui-même. */
function dossierCount(m: Mounted): number {
  const s = m.store.getState();
  const reading = selectReading(s).reading;
  return countAssumptions(buildDossier(selectProject(s), s.documents.flatMap((d) => d.doc.sheets), 'fr', reading ? { reading } : {}));
}

/** Fenêtres dont la hauteur est une valeur d'usage. */
const guessed = (p: Project) => p.model.storeys.flatMap((s) => s.openings.filter((o) => o.kind === 'window' && heightFromOf(o) === 'default'));

beforeEach(() => {
  readers.documents.clear();
  window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  window.scrollTo = (() => undefined) as typeof window.scrollTo;
});

afterEach(async () => {
  if (mounted) await unmount(mounted);
  document.body.innerHTML = '';
});

describe.each(['planche_A1_archicad', 'planche_2pages'] as const)('%s — « je ne sais pas » n’est jamais une confirmation', (name) => {
  it('après « je ne sais pas » sur toutes les cartes : ni « vous » ni « confirmées par vous », et UN seul compte d’hypothèses', async () => {
    const m = await mount();
    await drop(m, await plancheDoc(name));
    expect(m.store.getState().step).toBe('overview');
    // Le compte annoncé sur l'écran « lu » est celui du dossier, dès la lecture.
    expect(q('ov-lead').textContent).toContain(`Hypothèses à relire dans le dossier : ${dossierCount(m)}.`);

    await click('answer-doubts');
    let turn = 0;
    while (m.store.getState().step === 'doubts' && has('doubt-card') && turn < 20) {
      await click('doubt-unknown');
      turn++;
    }
    expect(turn).toBeGreaterThan(0);
    expect(m.store.getState().step).toBe('dossier');
    const decided = selectProject(m.store.getState()).answers.resolvedDoubts ?? {};
    expect(Object.values(decided).every((v) => v === 'unknown')).toBe(true);

    // Dossier : An (et toute autre figure) n'est jamais « vous ».
    expect(all('dossier-figure').map((f) => f.getAttribute('data-trust'))).not.toContain('user');
    // Barre du haut : le compte du dossier.
    const count = dossierCount(m);
    expect(count).toBeGreaterThan(0);
    expect(q('doubts-left').textContent).toContain(`hypothèses à relire : ${count}`);
    // Le pli des hypothèses du dossier : le même compte.
    expect(q('dossier-assumptions').textContent).toContain(`Hypothèses à vérifier avant de signer : ${count}`);

    // Écran « lu » : aucun badge « vous », pas de « confirmées par vous », le même compte.
    act(() => m.store.getState().goTo('overview'));
    const trusts = all('field').map((f) => f.getAttribute('data-trust'));
    expect(trusts).not.toContain('user');
    expect(trusts).toContain('assumption');
    expect(q('ov-lead').textContent).not.toContain('Confirmées par vous');
    expect(q('ov-lead').textContent).toContain(`Hypothèses à relire dans le dossier : ${count}.`);
  });
});

describe('« je ne sais pas » puis une vraie réponse', () => {
  it('seule une vraie réponse fait « vous »', async () => {
    const m = await mount();
    await drop(m, await plancheDoc('planche_A1_archicad'));
    const d = selectOpenDoubts(m.store.getState()).find((x) => x.id === 'an-unlabelled')!;
    expect(d).toBeTruthy();
    act(() => m.store.getState().answerDoubt(d, DOUBT_UNKNOWN));
    act(() => m.store.getState().goTo('overview'));
    expect(document.querySelector('[data-field="an"]')?.getAttribute('data-trust')).toBe('assumption');
    act(() => m.store.getState().answerDoubt(d, 'include'));
    act(() => m.store.getState().goTo('overview'));
    expect(document.querySelector('[data-field="an"]')?.getAttribute('data-trust')).toBe('user');
  });
});

describe('fichier de projet rouvert', () => {
  async function answeredA1(): Promise<Mounted> {
    const m = await mount();
    await drop(m, await plancheDoc('planche_A1_archicad'));
    await click('answer-doubts');
    let turn = 0;
    while (m.store.getState().step === 'doubts' && has('doubt-card') && turn < 20) {
      await click('doubt-ok');
      if (m.store.getState().step === 'doubts' && has('doubt-card')) await click('doubt-unknown');
      turn++;
    }
    expect(m.store.getState().step).toBe('dossier');
    return m;
  }

  it('reprend à l’écran d’où l’export a été fait, sans question revenue dans le dossier', async () => {
    const m = await answeredA1();
    const before = q('dossier').textContent ?? '';
    const s = m.store.getState();
    const json = serializeWorkspace(s.history.present, 'fr', s.step);
    await unmount(m);

    // Un autre navigateur : rien d'enregistré, on ouvre le fichier.
    const again = await mount();
    act(() => {
      again.store.getState().openProjectText(json);
    });
    expect(again.store.getState().step).toBe('dossier');
    expect(selectOpenDoubts(again.store.getState())).toHaveLength(0);
    const after = q('dossier').textContent ?? '';
    expect(after).not.toContain('À trancher');
    expect(before).not.toContain('À trancher');
  });

  it('le dossier ne pose que les questions que l’interface pose (projet repris sans la planche complète)', async () => {
    const m = await mount();
    await drop(m, await plancheDoc('planche_A1_archicad'));
    const open = selectOpenDoubts(m.store.getState()).map((d) => d.id);
    expect(open.length).toBeGreaterThan(1);
    const s = m.store.getState();
    // Lecture gardée : seule la première question avait été posée avec la planche.
    const ws = { ...s.history.present, marks: { ...s.history.present.marks, asked: [open[0]!] } };
    const json = serializeWorkspace(ws, 'fr', 'dossier');
    await unmount(m);
    const again = await mount();
    act(() => {
      again.store.getState().openProjectText(json);
    });
    expect(selectOpenDoubts(again.store.getState()).map((d) => d.id)).toEqual([open[0]]);
    const text = q('dossier').textContent ?? '';
    expect(text.match(/À trancher/g) ?? []).toHaveLength(1);
  });

  it('un fichier sans écran enregistré s’ouvre sur l’écran « lu »', async () => {
    const m = await answeredA1();
    const json = serializeWorkspace(m.store.getState().history.present, 'fr');
    await unmount(m);
    const again = await mount();
    act(() => {
      again.store.getState().openProjectText(json);
    });
    expect(again.store.getState().step).toBe('overview');
  });
});

describe('planche_2pages — carte des hauteurs de baies non écrites', () => {
  async function toHeightsCard(): Promise<Mounted> {
    const m = await mount();
    await drop(m, await withoutHeights('planche_2pages'));
    const d = selectOpenDoubts(m.store.getState()).find((x) => x.id === 'opening-heights');
    expect(d, 'question des hauteurs posée').toBeTruthy();
    expect(d!.options.some((o) => o.value === 'elevation')).toBe(false);
    act(() => m.store.getState().showDoubt('opening-heights'));
    expect(q('doubt-card').getAttribute('data-doubt')).toBe('opening-heights');
    return m;
  }

  it('montre les baies (étage, façade, largeur) et la hauteur d’usage étiquetée hypothèse ; « Valider » est inactif sans saisie', async () => {
    const m = await toHeightsCard();
    const bays = guessed(selectProject(m.store.getState()));
    expect(bays.length).toBeGreaterThan(0);
    expect(all('bay-row')).toHaveLength(bays.length);
    const row = all('bay-row')[0]!.textContent ?? '';
    expect(row).toMatch(/Nord|Est|Sud|Ouest/);
    expect(row).toMatch(/\d,\d\d m/);
    expect(all('bay-proposed')[0]!.textContent).toContain('hypothèse');
    expect(q('bays-proposal').textContent).toContain('C’est une hypothèse');
    expect((q('doubt-ok') as HTMLButtonElement).disabled).toBe(true);
  });

  it('une hauteur saisie pour toutes : toutes ces baies prennent la hauteur de l’expert', async () => {
    const m = await toHeightsCard();
    await type(q('bays-all') as HTMLInputElement, '1,25');
    expect((q('doubt-ok') as HTMLButtonElement).disabled).toBe(false);
    const ids = guessed(selectProject(m.store.getState())).map((o) => o.id);
    await click('doubt-ok');
    const p = selectProject(m.store.getState());
    const after = p.model.storeys.flatMap((s) => s.openings).filter((o) => ids.includes(o.id));
    expect(after.every((o) => o.height === 1.25 && heightFromOf(o) === 'user')).toBe(true);
    expect(p.answers.resolvedDoubts?.['opening-heights']).toBe('user');
  });

  it('une saisie invalide garde « Valider » inactif', async () => {
    await toHeightsCard();
    await type(q('bays-all') as HTMLInputElement, '12');
    expect((q('doubt-ok') as HTMLButtonElement).disabled).toBe(true);
    expect(q('bays-all').getAttribute('aria-invalid')).toBe('true');
  });

  it('baie par baie : ce qui n’est pas saisi reste une hypothèse', async () => {
    const m = await toHeightsCard();
    const before = guessed(selectProject(m.store.getState()));
    expect(before.length).toBeGreaterThan(1);
    await click('bays-detail');
    const inputs = all('bay-input') as HTMLInputElement[];
    expect(inputs).toHaveLength(before.length);
    await type(inputs[0]!, '1,10');
    expect((q('doubt-ok') as HTMLButtonElement).disabled).toBe(false);
    await click('doubt-ok');
    const p = selectProject(m.store.getState());
    const openings = p.model.storeys.flatMap((s) => s.openings);
    const first = openings.find((o) => o.id === before[0]!.id)!;
    expect(first.height).toBe(1.1);
    expect(heightFromOf(first)).toBe('user');
    for (const o of before.slice(1)) {
      const now = openings.find((x) => x.id === o.id)!;
      expect(heightFromOf(now)).toBe('default');
      expect(now.height).toBe(o.height);
    }
    // Une réponse partielle n'est pas une confirmation de toutes les baies.
    expect(p.answers.resolvedDoubts?.['opening-heights']).toBe('unknown');
  });

  it('garder la proposition est un geste explicite, et elle reste une hypothèse', async () => {
    const m = await toHeightsCard();
    const before = guessed(selectProject(m.store.getState())).length;
    await click(q('bays-keep').querySelector('input') as HTMLInputElement);
    expect((q('doubt-ok') as HTMLButtonElement).disabled).toBe(false);
    await click('doubt-ok');
    const p = selectProject(m.store.getState());
    expect(guessed(p)).toHaveLength(before);
    expect(p.answers.resolvedDoubts?.['opening-heights']).toBe('unknown');
  });
});

describe('seconde planche alors qu’un projet automatique est ouvert', () => {
  it('l’accueil dit qu’elle remplace le projet, demande confirmation, et « garder » ne change rien', async () => {
    const m = await mount();
    await drop(m, await plancheDoc('planche_A1_archicad'));
    const before = selectProject(m.store.getState());
    act(() => m.store.getState().goTo('home'));
    expect(q('home-current-text').textContent).toContain('ouvre un nouveau projet à la place');
    const other = await plancheDoc('planche_2pages');
    readers.documents.set(other.fileName, other);
    await act(async () => {
      await m.store.getState().dropPlans([{ name: other.fileName, arrayBuffer: async () => new ArrayBuffer(4) }]);
    });
    expect(q('replace-dialog').textContent).toContain(other.fileName);
    await click('replace-cancel');
    expect(has('replace-dialog')).toBe(false);
    expect(selectProject(m.store.getState())).toBe(before);
    expect(m.store.getState().step).toBe('home');
  });

  it('« remplacer » ouvre la nouvelle planche ; annuler ramène le projet ET sa planche (mêmes questions)', async () => {
    const m = await mount();
    await drop(m, await plancheDoc('planche_A1_archicad'));
    await click('answer-doubts');
    let turn = 0;
    while (m.store.getState().step === 'doubts' && has('doubt-card') && turn < 20) {
      await click('doubt-unknown');
      turn++;
    }
    const first = selectProject(m.store.getState());
    expect(selectOpenDoubts(m.store.getState())).toHaveLength(0);
    act(() => m.store.getState().goTo('home'));
    const other = await plancheDoc('planche_2pages');
    readers.documents.set(other.fileName, other);
    await act(async () => {
      await m.store.getState().dropPlans([{ name: other.fileName, arrayBuffer: async () => new ArrayBuffer(4) }]);
    });
    await click('replace-yes');
    expect(m.store.getState().step).toBe('overview');
    expect(selectProject(m.store.getState())).not.toBe(first);
    act(() => m.store.getState().undo());
    expect(selectProject(m.store.getState()).answers.resolvedDoubts).toEqual(first.answers.resolvedDoubts);
    // La lecture suivie redevient celle de la première planche : aucune question ne revient.
    expect(selectOpenDoubts(m.store.getState())).toHaveLength(0);
  });

  it('la même planche redéposée ne demande rien', async () => {
    const m = await mount();
    const d = await plancheDoc('planche_A1_archicad');
    await drop(m, d);
    act(() => m.store.getState().goTo('home'));
    await act(async () => {
      await m.store.getState().dropPlans([{ name: d.fileName, arrayBuffer: async () => new ArrayBuffer(4) }]);
    });
    expect(has('replace-dialog')).toBe(false);
  });
});

describe('« voir sur la planche » et carte des matériaux', () => {
  it('une ligne au même endroit que la précédente garde le repère allumé ; un second toucher sur ELLE l’éteint', async () => {
    const m = await mount();
    const d = await plancheDoc('planche_A1_archicad');
    // La page rendue par le lecteur (fond de la miniature). Hauteurs et Ve se montrent tous deux sur la coupe.
    for (const s of d.sheets) s.image = { url: 'data:,', x: s.bbox.minX, y: s.bbox.minY, width: s.bbox.maxX - s.bbox.minX, height: s.bbox.maxY - s.bbox.minY };
    await drop(m, d);
    const locate = (field: string): HTMLButtonElement => document.querySelector(`[data-field="${field}"] [data-testid="locate"]`) as HTMLButtonElement;
    expect(locate('heights')).toBeTruthy();
    expect(locate('ve')).toBeTruthy();
    await click(locate('heights'));
    expect(locate('heights').getAttribute('aria-pressed')).toBe('true');
    expect(locate('ve').getAttribute('aria-pressed')).toBe('false');
    const lit = all('thumb-spot').length;
    expect(lit).toBeGreaterThan(0);
    await click(locate('ve'));
    expect(locate('ve').getAttribute('aria-pressed')).toBe('true');
    expect(locate('heights').getAttribute('aria-pressed')).toBe('false');
    expect(all('thumb-spot')).toHaveLength(lit);
    await click(locate('ve'));
    expect(locate('ve').getAttribute('aria-pressed')).toBe('false');
    expect(all('thumb-spot')).toHaveLength(0);
  });

  it('matériaux : la paroi en cours de saisie ne change pas de place pendant la frappe', async () => {
    const m = await mount();
    await drop(m, await plancheDoc('planche_A1_archicad'));
    act(() => m.store.getState().showDoubt('materials'));
    const order = (): string[] => all('materials-wall').map((w) => w.getAttribute('data-wall')!);
    const start = order();
    expect(start.length).toBeGreaterThan(1);
    // Chaque couche douteuse de la première paroi reçoit une λ valable : la paroi n'est plus douteuse.
    const wall = all('materials-wall')[0]!;
    const rows = Array.from(wall.querySelectorAll<HTMLElement>('[data-testid="materials-row"]'));
    for (const row of rows) {
      const input = row.querySelector('[data-testid="materials-lambda"]') as HTMLInputElement;
      await type(input, '0,5');
      expect(order()).toEqual(start);
    }
    expect(all('materials-wall')[0]!.classList.contains('is-doubtful')).toBe(false);
    expect(order()).toEqual(start);
  });
});

describe('épaisseurs écrites sur le plan', () => {
  it('gardent leurs deux décimales quand elles existent (1,25 cm et non 1,3)', async () => {
    expect(thicknessCm(1.25)).toBe('1,25');
    expect(thicknessCm(24)).toBe('24,0');
    expect(thicknessCm(17.5)).toBe('17,5');
    const m = await mount();
    await drop(m, await plancheDoc('planche_A2_de_titres_dessus'));
    act(() => m.store.getState().showDoubt('materials'));
    const cells = all('materials-row').map((r) => r.querySelectorAll('td')[1]?.textContent ?? '');
    expect(cells).toContain('1,25');
    expect(cells).not.toContain('1,3');
  });
});

describe('annuler et revenir', () => {
  it('annuler une réponse MODIFIÉE réaffiche sa carte', async () => {
    const m = await mount();
    await drop(m, await plancheDoc('planche_A1_archicad'));
    await click('answer-doubts');
    const firstId = q('doubt-card').getAttribute('data-doubt')!;
    await click('doubt-ok');
    expect(q('doubt-card').getAttribute('data-doubt')).not.toBe(firstId);
    await click('doubt-previous');
    expect(q('doubt-card').getAttribute('data-doubt')).toBe(firstId);
    await click('doubt-unknown');
    expect(q('doubt-card').getAttribute('data-doubt')).not.toBe(firstId);
    act(() => m.store.getState().undo());
    expect(m.store.getState().step).toBe('doubts');
    expect(q('doubt-card').getAttribute('data-doubt')).toBe(firstId);
    expect(selectProject(m.store.getState()).answers.resolvedDoubts?.[firstId]).toBe('user');
  });

  it('l’acceptation groupée reste annulable après un rechargement de la page', async () => {
    const m = await mount();
    // Construction neuve dont la planche contredit deux hypothèses (ventilation simple flux, chauffe-eau électrique) :
    // ces questions sont posées avec ce que dit la planche comme proposition, et s'acceptent d'un geste avec les
    // autres valeurs d'usage. (Sans contradiction, menuiseries, chauffage et ventilation sont des hypothèses, pas
    // des questions : il ne resterait qu'une question acceptable d'un geste.)
    const doc = await plancheDoc('planche_A1_archicad');
    writeOnPlan(doc, { topic: 'ventilation', value: 'exhaust', raw: 'VMC simple flux' });
    writeOnPlan(doc, { topic: 'hot-water', value: 'electric', raw: 'Chauffe-eau électrique' });
    await drop(m, doc);
    await click('answer-doubts');
    await click('bulk-open');
    await click('confirm-all');
    expect(has('doubts-recap')).toBe(true);
    const accepted = Object.keys(selectProject(m.store.getState()).answers.resolvedDoubts ?? {});
    expect(accepted.length).toBeGreaterThan(1);
    expect(accepted).toEqual(expect.arrayContaining(['ventilation', 'heating']));
    const openBefore = selectOpenDoubts(m.store.getState()).length;
    m.store.getState().flushAutosave();
    const saved = m.storage.dump();
    await unmount(m);

    const again = await mount(testStore({}, saved));
    expect(again.store.getState().step).toBe('doubts');
    // Le récapitulatif revient, et son « annuler » marche encore (l'historique, lui, est reparti à zéro).
    expect(has('doubts-recap')).toBe(true);
    await click('recap-undo');
    const p = selectProject(again.store.getState());
    for (const id of accepted) expect(Object.keys(p.answers.resolvedDoubts ?? {})).not.toContain(id);
    expect(selectOpenDoubts(again.store.getState()).length).toBe(openBefore + accepted.length);
    expect(again.store.getState().step).toBe('doubts');
    expect(has('doubt-card')).toBe(true);
    // Et cette annulation s'annule à son tour.
    act(() => again.store.getState().undo());
    expect(Object.keys(selectProject(again.store.getState()).answers.resolvedDoubts ?? {})).toEqual(accepted);
  });

  it('« revenir au projet » de l’accueil ramène à l’écran du parcours automatique d’où l’on venait', async () => {
    const m = await mount();
    await drop(m, await plancheDoc('planche_A1_archicad'));
    act(() => m.store.getState().goTo('dossier'));
    act(() => m.store.getState().goTo('home'));
    expect(q('home-back').textContent).toContain('Revenir au projet');
    await click('home-back');
    expect(m.store.getState().step).toBe('dossier');
  });
});
