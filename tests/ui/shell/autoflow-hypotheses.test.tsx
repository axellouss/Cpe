// @vitest-environment jsdom
/**
 * Hypothèses de construction neuve, vues par l'expert, avec le VRAI moteur (buildAutoProject, collectDoubts,
 * collectAssumptionCards, applyDoubtAnswer, buildDossier) : seuls les lecteurs (document fabriqué depuis la vérité
 * des planches synthétiques, tests/engine/auto-planche.ts) et l'éditeur de plan sont simulés. Données inventées.
 *
 * En construction neuve, le triple vitrage, la pompe à chaleur air/eau avec ballon dans le volume chauffé et la
 * ventilation double flux (appareil de la gamme par défaut) entrent dans le projet SANS question ; l'écran « lu » et
 * le dossier les montrent comme hypothèses, modifiables à tout moment ; une mention de la planche qui les contredit
 * fait poser la question. Bâtiment existant : comme avant.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanDocument, Storey } from '../../../src/core/types';
import { deriveSheets, designAirFlow, DOUBT_CONFIRM, DOUBT_UNKNOWN, isNewBuildAssumed, pickVentilationUnit, ventilationUnitName } from '../../../src/engine';
import { buildDossier, countAssumptions } from '../../../src/export';
import { App } from '../../../src/ui/shell';
import { serializeWorkspace } from '../../../src/ui/shell/autosave';
import { selectAssumptionCards, selectOpenDoubts, selectProject, selectProjectDocuments, selectReading } from '../../../src/ui/shell/store';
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

// ───────────────────────────── Montage ─────────────────────────────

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

const q = (testId: string, scope: ParentNode = document): HTMLElement => {
  const el = scope.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`élément introuvable : ${testId}`);
  return el;
};
const all = (testId: string, scope: ParentNode = document): HTMLElement[] => Array.from(scope.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`));
/** Texte d'un élément, espaces insécables ramenés à des espaces simples. */
const txt = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const has = (testId: string, scope: ParentNode = document): boolean => scope.querySelector(`[data-testid="${testId}"]`) !== null;
const field = (id: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(`[data-testid="field"][data-field="${id}"]`);
  if (!el) throw new Error(`ligne introuvable : ${id}`);
  return el;
};
const entry = (id: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(`[data-testid="newbuild-assumption"][data-assumption="${id}"]`);
  if (!el) throw new Error(`hypothèse du dossier introuvable : ${id}`);
  return el;
};

async function click(target: HTMLElement | string): Promise<void> {
  const el = typeof target === 'string' ? q(target) : target;
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

async function type(input: HTMLElement, value: string): Promise<void> {
  const el = input as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const choice = (group: string, value: string): HTMLInputElement => {
  const el = document.querySelector<HTMLElement>(`[data-testid="doubt-choice"][data-group="${group}"][data-value="${value}"] input`);
  if (!el) throw new Error(`choix introuvable : ${group}=${value}`);
  return el as HTMLInputElement;
};
const unit = (value: string): HTMLInputElement => {
  const el = document.querySelector<HTMLElement>(`[data-testid="vent-unit"][data-value="${value}"] input`);
  if (!el) throw new Error(`appareil introuvable : ${value}`);
  return el as HTMLInputElement;
};
const saveButton = (): HTMLButtonElement => q('assumption-save') as HTMLButtonElement;
async function pick(input: HTMLInputElement): Promise<void> {
  await act(async () => {
    input.click();
  });
}

const TRUTHS: Record<PlancheName, () => Promise<{ default: unknown }>> = {
  planche_A1_archicad: () => import('../../fixtures/pdf/planche/planche_A1_archicad.truth.json'),
  planche_A2_de_titres_dessus: () => import('../../fixtures/pdf/planche/planche_A2_de_titres_dessus.truth.json'),
  planche_2pages: () => import('../../fixtures/pdf/planche/planche_2pages.truth.json'),
  planche_sans_titres: () => import('../../fixtures/pdf/planche/planche_sans_titres.truth.json'),
};

async function plancheDoc(name: PlancheName, patch?: (doc: PlanDocument) => void): Promise<PlanDocument> {
  const doc = documentFromTruth(structuredClone((await TRUTHS[name]()).default) as Truth);
  patch?.(doc);
  return doc;
}

async function drop(m: Mounted, doc: PlanDocument): Promise<void> {
  readers.documents.set(doc.fileName, doc);
  await act(async () => {
    await m.store.getState().ingestFiles([{ name: doc.fileName, arrayBuffer: async () => new ArrayBuffer(4) }]);
  });
}

async function read(name: PlancheName, patch?: (doc: PlanDocument) => void): Promise<Mounted> {
  const m = await mount();
  await drop(m, await plancheDoc(name, patch));
  expect(m.store.getState().step).toBe('overview');
  return m;
}

const existing = (d: PlanDocument): void => {
  d.reading!.titleBlock!.occasion = { value: 'existing', confidence: 0.9, evidence: [{ source: 'title-block' }] };
};

/** Débit et appareil que le moteur doit proposer pour le projet en cours. */
function expectedVentilation(m: Mounted): { flow: number; name: string } {
  const p = selectProject(m.store.getState());
  const flow = designAirFlow(deriveSheets(p, m.store.getState().lang).totals.an);
  return { flow, name: ventilationUnitName(pickVentilationUnit(flow)!) };
}

/** Le seul compte d'hypothèses : celui du dossier du moteur, pour l'état courant. */
function dossierCount(m: Mounted): number {
  const s = m.store.getState();
  const sheets = selectProjectDocuments(s).flatMap((d) => d.doc.sheets);
  const reading = selectReading(s).reading;
  return countAssumptions(buildDossier(selectProject(s), sheets, s.lang, reading ? { reading } : {}));
}

const NEW_BUILD_ROWS = ['glazing', 'heating', 'hotWater', 'ventilation'];
/**
 * Questions qui restent sur une planche neuve sans contradiction (voir docs/lecture-automatique.md) : surfaces sans
 * étiquette, matériaux, ponts thermiques (les trois planches en ont) — la convention des hauteurs de baies n'y est
 * pas (plan et façade s'accordent) — et les énergies renouvelables quand la planche n'a PAS de plan de toiture (rien
 * ne dit s'il y a des panneaux) : un doute réel, vérifié ci-dessous sur la vérité de la planche.
 */
const LEFT_ON_NEW: Record<'planche_A1_archicad' | 'planche_A2_de_titres_dessus' | 'planche_2pages', string[]> = {
  planche_A1_archicad: ['an-unlabelled', 'materials', 'thermal-bridges'],
  planche_A2_de_titres_dessus: ['an-unlabelled', 'materials', 'renewables', 'thermal-bridges'],
  planche_2pages: ['an-unlabelled', 'materials', 'renewables', 'thermal-bridges'],
};
async function hasRoofPlan(name: PlancheName): Promise<boolean> {
  const truth = (await TRUTHS[name]()).default as { pages: { views?: { kind: string }[] | null }[] };
  return truth.pages.some((p) => (p.views ?? []).some((v) => v.kind === 'roof-plan'));
}

beforeEach(() => {
  readers.documents.clear();
  window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  window.scrollTo = (() => undefined) as typeof window.scrollTo;
});

afterEach(async () => {
  if (mounted) await unmount(mounted);
  document.body.innerHTML = '';
});

// ───────────────────────────── Parcours complet ─────────────────────────────

describe.each([
  ['planche_A1_archicad', 'fr'],
  ['planche_A2_de_titres_dessus', 'de'],
  ['planche_2pages', 'fr'],
] as const)('%s — construction neuve de bout en bout', (name, lang) => {
  it('dépôt → lu → « Modifier » la ventilation (gamme puis appareil libre) → dossier → annuler / rétablir → rechargement → fichier de projet', async () => {
    const m = await mount();
    if (lang === 'de') act(() => m.store.getState().setLang('de'));
    await drop(m, await plancheDoc(name));
    expect(m.store.getState().step).toBe('overview');
    const de = lang === 'de';

    // ── Écran « lu » : quatre lignes d'hypothèse, en clair, jamais « lu » ni « vous » ni « à vérifier ». ──
    const { flow, name: unitName } = expectedVentilation(m);
    expect(flow).toBeGreaterThan(0);
    for (const id of NEW_BUILD_ROWS) {
      const badge = q('trust', field(id));
      expect(badge.getAttribute('data-trust'), id).toBe('assumption');
      expect(badge.getAttribute('data-assumed'), id).toBe('new-build');
      expect(txt(badge), id).toBe(de ? 'Annahme · Neubau' : 'hypothèse · construction neuve');
      expect(has('field-question', field(id)), id).toBe(false);
    }
    expect(field('glazing').textContent).toContain(de ? 'Dreifachverglasung' : 'Triple vitrage');
    expect(field('hotWater').textContent).toContain(de ? 'Speicher im beheizten Volumen' : 'ballon dans le volume chauffé');
    // Type, appareil, débit, rendement et puissance, écrits comme dans les exports.
    expect(txt(field('ventilation'))).toContain(`${de ? 'Zu- und Abluftanlage' : 'Double flux'} — ${unitName} · ${flow} m³/h · 90 % · 0,24 W/(m³/h)`);
    // La règle, une fois ; un « Modifier » sur chaque ligne supposée (eau chaude → chauffage, portes → menuiseries).
    expect(all('assume-rule')).toHaveLength(1);
    expect(all('field-assumption').map((b) => b.getAttribute('data-assumption')).sort()).toEqual(['heating', 'heating', 'ventilation', 'windows', 'windows']);
    // Questions restantes : la liste attendue, écrite à part (jamais menuiseries, chauffage ni ventilation).
    const open = selectOpenDoubts(m.store.getState()).map((d) => d.id);
    expect([...open].sort()).toEqual(LEFT_ON_NEW[name]);
    expect(open.includes('renewables')).toBe(!(await hasRoofPlan(name)));
    expect(txt(q('answer-doubts'))).toBe(`${de ? 'Fragen beantworten' : 'Répondre aux questions'} (${LEFT_ON_NEW[name].length})`);

    // ── « Modifier » la ventilation : un autre appareil de la gamme. ──
    const past = m.store.getState().history.past.length;
    await click(q('field-assumption', field('ventilation')));
    expect(q('assumption-card').getAttribute('data-doubt')).toBe('ventilation');
    expect(unit(pickVentilationUnit(flow)!.id).checked).toBe(true);
    expect((q('vent-flow') as HTMLInputElement).value).toBe(String(flow));
    await pick(unit('zehnder-comfoair-q450'));
    expect((q('vent-recovery') as HTMLInputElement).value).toBe('88');
    await click(saveButton());
    expect(has('assumption-dialog')).toBe(false);
    expect(m.store.getState().history.past.length).toBe(past + 1);
    let a = selectProject(m.store.getState()).answers;
    expect(a.ventilationUnit).toBe('Zehnder ComfoAir Q450');
    expect(a.heatRecovery).toBeCloseTo(0.88, 6);
    expect(a.resolvedDoubts?.ventilation).toBe('user');
    // Seul l'appareil est choisi : débit, rendement et puissance restent supposés ; la ligne dit ses deux bases
    // (« vous + hypothèse »), jamais « vous » seul.
    expect(q('trust', field('ventilation')).getAttribute('data-trust')).toBe('user');
    expect(q('trust', field('ventilation')).getAttribute('data-also')).toBe('assumption');
    expect(q('trust', field('ventilation')).getAttribute('data-assumed')).toBe('new-build');
    expect(txt(field('ventilation'))).toContain(`Zehnder ComfoAir Q450 · ${flow} m³/h · 88 %`);
    // Les questions n'ont pas bougé ; les autres hypothèses restent des hypothèses.
    expect(selectOpenDoubts(m.store.getState()).map((d) => d.id)).toEqual(open);
    expect(q('trust', field('heating')).getAttribute('data-assumed')).toBe('new-build');

    // ── … puis un autre appareil, en saisie libre : la carte confirmée reste modifiable. ──
    expect(has('field-assumption', field('ventilation'))).toBe(true);
    await click(q('field-assumption', field('ventilation')));
    expect(q('assumption-lead').textContent).toContain(de ? 'bereits festgelegt' : 'déjà tranché');
    expect(unit('zehnder-comfoair-q450').checked).toBe(true);
    await pick(unit('other'));
    expect(saveButton().disabled).toBe(true);
    await type(q('vent-name'), 'Centrale Exemple 200');
    await type(q('vent-recovery'), '85');
    await type(q('vent-power'), '0,3');
    await click(saveButton());
    a = selectProject(m.store.getState()).answers;
    expect(a.ventilationUnit).toBe('Centrale Exemple 200');
    expect(a.heatRecovery).toBeCloseTo(0.85, 6);
    expect(a.fanPower).toBeCloseTo(0.3, 6);
    expect(txt(field('ventilation'))).toContain('Centrale Exemple 200');

    // ── Dossier : feuille ventilation, groupe « Hypothèses de construction neuve », compte unique. ──
    act(() => m.store.getState().goTo('dossier'));
    const ventSheet = document.querySelector<HTMLElement>('[data-testid="dossier-sheet"][data-sheet="ventilation"]')!;
    expect(ventSheet.textContent).toContain('Centrale Exemple 200');
    expect(ventSheet.textContent).toContain('85');
    const group = q('newbuild-assumptions');
    expect(group.closest('[data-testid="dossier-assumptions"]')).not.toBeNull();
    expect(group.querySelector('h3')!.textContent).toBe(de ? 'Annahmen für einen Neubau' : 'Hypothèses de construction neuve');
    expect(all('newbuild-assumption').map((x) => x.getAttribute('data-assumption'))).toEqual(['windows', 'heating', 'ventilation']);
    expect(all('newbuild-edit')).toHaveLength(3);
    expect(q('trust', entry('windows')).getAttribute('data-trust')).toBe('assumption');
    expect(q('trust', entry('heating')).getAttribute('data-trust')).toBe('assumption');
    // Seuls l'appareil, son rendement et sa puissance ont été saisis : le système (double flux), le débit (qui suit An)
    // et l'étanchéité, non touchés, restent des hypothèses — l'entrée reste donc « hypothèse », avec ces trois valeurs.
    expect(q('trust', entry('ventilation')).getAttribute('data-trust')).toBe('assumption');
    expect(entry('ventilation').textContent).toContain('Centrale Exemple 200');
    expect(all('assumption', entry('ventilation'))).toHaveLength(3);
    expect(all('assumption', entry('ventilation')).map((x) => x.textContent ?? '').join(' ')).not.toMatch(/Centrale|85|0,3/);
    // Les valeurs supposées du groupe viennent du dossier du moteur, chacune une fois, jamais aussi par feuille.
    const listed = all('assumption').map((x) => x.textContent ?? '');
    expect(new Set(listed).size).toBe(listed.length);
    expect(all('assumption', group).length).toBeGreaterThan(0);
    for (const el of all('assumption')) {
      const inGroup = group.contains(el);
      expect(el.getAttribute('data-group') === 'new-build', el.textContent ?? '').toBe(inGroup);
    }
    // Un seul compte : le titre du pli = le dossier du moteur = la somme des pastilles des feuilles.
    const title = q('dossier-assumptions').querySelector('summary')!.textContent!;
    expect(Number(title.replace(/\D+/g, ''))).toBe(dossierCount(m));

    // « Modifier » depuis le dossier : la boîte s'ouvre par-dessus, on revient au dossier.
    await click(q('newbuild-edit', entry('windows')));
    expect(q('assumption-card').getAttribute('data-doubt')).toBe('windows');
    await click('assumption-keep');
    expect(m.store.getState().step).toBe('dossier');

    // ── Annuler / rétablir : un pas par enregistrement. ──
    await click('undo');
    expect(selectProject(m.store.getState()).answers.ventilationUnit).toBe('Zehnder ComfoAir Q450');
    await click('undo');
    a = selectProject(m.store.getState()).answers;
    expect(a.ventilationUnit).toBe(unitName);
    expect(a.proposed?.ventilationUnit?.assumption).toBe('new-build');
    expect(a.resolvedDoubts?.ventilation).toBeUndefined();
    expect(q('trust', entry('ventilation')).getAttribute('data-trust')).toBe('assumption');
    expect(m.store.getState().step).toBe('dossier');
    await click('redo');
    await click('redo');
    expect(selectProject(m.store.getState()).answers.ventilationUnit).toBe('Centrale Exemple 200');
    const csvCount = dossierCount(m);

    // ── Rechargement : l'appareil saisi est gardé, la ligne reste « hypothèse » (le débit suit toujours An) et modifiable. ──
    act(() => m.store.getState().goTo('overview'));
    m.store.getState().flushAutosave();
    const saved = m.storage.dump();
    const json = serializeWorkspace(m.store.getState().history.present, lang, 'overview');
    await unmount(m);
    const again = await mount(testStore({}, saved));
    expect(again.store.getState().step).toBe('overview');
    expect(selectProject(again.store.getState()).answers.ventilationUnit).toBe('Centrale Exemple 200');
    // Appareil saisi, débit supposé : « vous + hypothèse ».
    expect(q('trust', field('ventilation')).getAttribute('data-trust')).toBe('user');
    expect(q('trust', field('ventilation')).getAttribute('data-also')).toBe('assumption');
    expect(has('field-assumption', field('ventilation'))).toBe(true);
    expect(q('trust', field('heating')).getAttribute('data-assumed')).toBe('new-build');
    expect(selectAssumptionCards(again.store.getState()).find((d) => d.id === 'ventilation')?.confirmed).toBe(true);
    await click(q('field-assumption', field('ventilation')));
    expect(unit('other').checked).toBe(true);
    expect((q('vent-name') as HTMLInputElement).value).toBe('Centrale Exemple 200');
    await click('assumption-keep');
    expect(dossierCount(again)).toBe(csvCount);
    await unmount(again);

    // ── Fichier de projet rouvert ailleurs : mêmes réponses, mêmes hypothèses, toujours modifiables. ──
    const other = await mount();
    act(() => {
      other.store.getState().openProjectText(json);
    });
    expect(selectProject(other.store.getState()).answers.ventilationUnit).toBe('Centrale Exemple 200');
    act(() => other.store.getState().goTo('overview'));
    expect(has('field')).toBe(true);
    expect(q('trust', field('ventilation')).getAttribute('data-trust')).toBe('user');
    expect(q('trust', field('ventilation')).getAttribute('data-also')).toBe('assumption');
    expect(has('field-assumption', field('ventilation'))).toBe(true);
    expect(q('trust', field('glazing')).getAttribute('data-assumed')).toBe('new-build');
    expect(selectAssumptionCards(other.store.getState()).map((d) => d.id).sort()).toEqual(['heating', 'ventilation', 'windows']);
    expect(dossierCount(other)).toBe(csvCount);
  });
});

// ───────────────────────────── Modifier, garder ─────────────────────────────

describe('modifier une hypothèse (vrai moteur)', () => {
  it('chauffage : « Enregistrer » un autre générateur passe à « vous » en un pas ; annuler remet l’hypothèse', async () => {
    const m = await read('planche_A1_archicad');
    const past = m.store.getState().history.past.length;
    await click(q('field-assumption', field('heating')));
    expect(q('assumption-dialog').textContent).toContain('Modifier cette hypothèse');
    expect(has('doubt-kicker', q('assumption-dialog'))).toBe(false);
    expect(choice('heat-gen', 'heat-pump-air').checked).toBe(true);
    await pick(choice('heat-gen', 'gas-condensing'));
    await click(saveButton());
    expect(m.store.getState().history.past.length).toBe(past + 1);
    expect(selectProject(m.store.getState()).answers.heatGenerator).toBe('gas-condensing');
    expect(q('trust', field('heating')).getAttribute('data-trust')).toBe('user');
    expect(has('field-assumption', field('heating'))).toBe(true);
    // Elle reste en vue (pas repliée parmi les données sûres) : son « Modifier » est à portée.
    expect(field('heating').closest('.ov-sure')).toBeNull();
    // La règle reste dite (les autres hypothèses sont encore supposées).
    expect(all('assume-rule')).toHaveLength(1);
    await click('undo');
    expect(selectProject(m.store.getState()).answers.heatGenerator).toBe('heat-pump-air');
    expect(q('trust', field('heating')).getAttribute('data-assumed')).toBe('new-build');
  });

  it('« Garder l’hypothèse » referme sans rien changer', async () => {
    const m = await read('planche_A1_archicad');
    const before = m.store.getState().history;
    await click(q('field-assumption', field('glazing')));
    expect(q('assumption-card').getAttribute('data-doubt')).toBe('windows');
    await click('assumption-keep');
    expect(has('assumption-dialog')).toBe(false);
    expect(m.store.getState().history).toBe(before);
  });

  it('menuiseries : un Ug saisi devient la valeur de l’expert', async () => {
    const m = await read('planche_A1_archicad');
    await click(q('field-assumption', field('glazing')));
    await type(q('windows-ug'), '0,7');
    await click(saveButton());
    const types = selectProject(m.store.getState()).model.windowTypes;
    expect(types.length).toBeGreaterThan(0);
    expect(types.every((w) => w.ug?.value === 0.7 && w.ug.from === 'user')).toBe(true);
    expect(q('trust', field('glazing')).getAttribute('data-trust')).toBe('user');
  });

  it('ventilation : valeurs refusées, hors plage, au-delà de la gamme', async () => {
    await read('planche_A1_archicad');
    await click(q('field-assumption', field('ventilation')));
    await type(q('vent-recovery'), '120');
    // Message du rendement en % (« de 1 à moins de 100 : par exemple 88 »).
    expect(q('vent-recovery-invalid').textContent).toContain('moins de 100');
    expect(saveButton().disabled).toBe(true);
    await type(q('vent-recovery'), '90');
    await type(q('vent-flow'), '0');
    expect(has('vent-flow-invalid')).toBe(true);
    await type(q('vent-flow'), '300');
    expect(saveButton().disabled).toBe(false);
    expect(q('vent-out-of-range').textContent).toContain('70 à 270 m³/h');
    await type(q('vent-flow'), '600');
    expect(has('vent-beyond')).toBe(true);
  });
});

// ───────────────────────────── Correction du plan ─────────────────────────────

describe('correction faite dans l’éditeur de plan', () => {
  it('débit et appareil supposés suivent An dans le même pas ; une ventilation confirmée ne bouge plus', async () => {
    const m = await read('planche_A1_archicad');
    const before = selectProject(m.store.getState()).answers.ventilationFlow!;
    const storey = selectProject(m.store.getState()).model.storeys[0]!;
    // Pièces agrandies (comme une correction de contour dans l'éditeur) : An monte nettement.
    const bigger: Storey = { ...storey, rooms: storey.rooms.map((r) => ({ ...r, area: { ...r.area, value: r.area.value * 3 } })) };
    const past = m.store.getState().history.past.length;
    act(() => m.store.getState().storeyChanged(bigger));
    const { flow, name } = expectedVentilation(m);
    expect(flow).toBeGreaterThan(before);
    const a = selectProject(m.store.getState()).answers;
    expect(a.ventilationFlow).toBe(flow);
    expect(a.ventilationUnit).toBe(name);
    expect(m.store.getState().history.past.length).toBe(past + 1);
    expect(txt(field('ventilation'))).toContain(`${name} · ${flow} m³/h`);
    await click('undo');
    expect(selectProject(m.store.getState()).answers.ventilationFlow).toBe(before);

    // « Enregistrer » sans toucher au débit : il reste une hypothèse et suit encore An (seul ce que l'expert change
    // devient « vous »). Un débit SAISI, lui, ne suit plus An.
    await click(q('field-assumption', field('ventilation')));
    await click(saveButton());
    let st = selectProject(m.store.getState()).model.storeys[0]!;
    act(() => m.store.getState().storeyChanged({ ...st, rooms: st.rooms.map((r) => ({ ...r, area: { ...r.area, value: r.area.value * 2 } })) }));
    expect(selectProject(m.store.getState()).answers.ventilationFlow).toBe(expectedVentilation(m).flow);
    await click(q('field-assumption', field('ventilation')));
    await type(q('vent-flow'), '150');
    await click(saveButton());
    st = selectProject(m.store.getState()).model.storeys[0]!;
    act(() => m.store.getState().storeyChanged({ ...st, rooms: st.rooms.map((r) => ({ ...r, area: { ...r.area, value: r.area.value * 2 } })) }));
    expect(selectProject(m.store.getState()).answers.ventilationFlow).toBe(150);
  });
});

// ───────────────────────────── Contradictions ─────────────────────────────

describe('la planche contredit une hypothèse (vrai moteur)', () => {
  it('la question est posée, sa carte commence par la phrase du moteur, qui suit la langue', async () => {
    const m = await read('planche_A1_archicad', (d) => writeOnPlan(d, { topic: 'heating', value: 'heat-pump-ground', raw: 'Sonde géothermique' }));
    expect(selectOpenDoubts(m.store.getState()).map((d) => d.id)).toContain('heating');
    expect(selectAssumptionCards(m.store.getState()).map((d) => d.id)).not.toContain('heating');
    // Sur l'écran « lu » : une question, pas une hypothèse.
    expect(q('trust', field('heating')).getAttribute('data-assumed')).toBeNull();
    expect(has('field-question', field('heating'))).toBe(true);
    act(() => m.store.getState().showDoubt('heating'));
    const cardEl = q('doubt-card');
    const first = cardEl.querySelector('.dcard__kicker')!.nextElementSibling as HTMLElement;
    expect(first.getAttribute('data-testid')).toBe('doubt-contradiction');
    expect(txt(first)).toMatch(/^La planche écrit « Sonde géothermique » .*Je ne suppose donc pas une pompe à chaleur air\/eau avec ballon dans le volume chauffé\.$/);
    act(() => m.store.getState().setLang('de'));
    expect(txt(q('doubt-contradiction'))).toMatch(/^Der Plan nennt „Sonde géothermique“.*Deshalb gehe ich nicht von einer Luft\/Wasser-Wärmepumpe mit Speicher im beheizten Volumen aus\.$/);
  });

  it('« neuf » tranché par une réponse : l’analyse de la planche s’applique aussi', async () => {
    // Cartouche peu sûr : « neuf ou existant » est demandé d'abord, les hypothèses attendent la réponse.
    const m = await read('planche_A1_archicad', (d) => {
      d.reading!.titleBlock!.occasion = { value: 'new', confidence: 0.3, evidence: [] };
      writeOnPlan(d, { topic: 'hot-water', value: 'electric', raw: 'Chauffe-eau électrique' });
    });
    const occasion = selectOpenDoubts(m.store.getState()).find((d) => d.id === 'occasion')!;
    expect(occasion).toBeDefined();
    expect(selectAssumptionCards(m.store.getState())).toEqual([]);
    act(() => m.store.getState().answerDoubt(occasion, 'new'));
    const a = selectProject(m.store.getState()).answers;
    expect(a.occasion).toBe('new');
    // Ce que dit la planche est gardé, l'hypothèse n'est pas posée par-dessus.
    expect(a.hotWater).toBe('separate-electric');
    const heating = selectOpenDoubts(m.store.getState()).find((d) => d.id === 'heating');
    expect(heating?.contradiction).toMatch(/Chauffe-eau électrique/);
    // Menuiseries et ventilation deviennent des hypothèses.
    expect(selectAssumptionCards(m.store.getState()).map((d) => d.id).sort()).toEqual(['ventilation', 'windows']);
  });
});

// ───────────────────────────── Contradiction répondue ─────────────────────────────

describe('question posée parce que la planche contredit l’hypothèse, puis répondue (vrai moteur)', () => {
  const simpleFlux = (d: PlanDocument): void => void writeOnPlan(d, { topic: 'ventilation', value: 'exhaust', raw: 'VMC simple flux' });
  const groupIds = (): (string | null)[] => all('newbuild-assumption').map((x) => x.getAttribute('data-assumption'));

  it('« VMC simple flux » acceptée : une réponse ordinaire, jamais dans le groupe « Hypothèses de construction neuve »', async () => {
    const m = await read('planche_A1_archicad', simpleFlux);
    const vent = selectOpenDoubts(m.store.getState()).find((d) => d.id === 'ventilation')!;
    expect(vent.contradiction).toMatch(/VMC simple flux/);
    act(() => m.store.getState().answerDoubt(vent, DOUBT_CONFIRM));
    expect(selectProject(m.store.getState()).answers.ventilation).toBe('exhaust');
    // Ni carte d'hypothèse ni carte « confirmée par vous ».
    expect(selectAssumptionCards(m.store.getState()).map((d) => d.id).sort()).toEqual(['heating', 'windows']);
    act(() => m.store.getState().goTo('overview'));
    expect(q('trust', field('ventilation')).getAttribute('data-assumed')).toBeNull();
    expect(has('field-assumption', field('ventilation'))).toBe(false);
    act(() => m.store.getState().goTo('dossier'));
    expect(groupIds()).toEqual(['windows', 'heating']);
    expect(q('newbuild-assumptions').textContent).not.toContain('Extraction');
    // Après un rechargement aussi.
    m.store.getState().flushAutosave();
    const saved = m.storage.dump();
    await unmount(m);
    const again = await mount(testStore({}, saved));
    expect(selectAssumptionCards(again.store.getState()).map((d) => d.id).sort()).toEqual(['heating', 'windows']);
    act(() => again.store.getState().goTo('dossier'));
    expect(groupIds()).toEqual(['windows', 'heating']);
  });

  it('acceptation groupée sur une planche contredite : ce qui est lu ou répondu sort du groupe, ce qui reste supposé y reste', async () => {
    const m = await read('planche_A1_archicad', (d) => {
      simpleFlux(d);
      writeOnPlan(d, { topic: 'hot-water', value: 'electric', raw: 'Chauffe-eau électrique' });
    });
    const asked = selectOpenDoubts(m.store.getState()).map((d) => d.id);
    expect(asked).toEqual(expect.arrayContaining(['ventilation', 'heating']));
    act(() => m.store.getState().confirmAllDoubts(selectOpenDoubts(m.store.getState())));
    const a = selectProject(m.store.getState()).answers;
    expect([a.resolvedDoubts?.ventilation, a.resolvedDoubts?.heating]).toEqual(['user', 'user']);
    expect(selectAssumptionCards(m.store.getState()).map((d) => d.id)).toEqual(['windows']);
    // Le chauffe-eau électrique lu et le générateur répondu ne sont plus des hypothèses ; l'émission et ses
    // températures, dont la planche ne dit rien, le restent : la contradiction ne portait que sur l'eau chaude.
    expect(a.hotWater).toBe('separate-electric');
    expect(isNewBuildAssumed(a, 'hotWater')).toBe(false);
    expect(isNewBuildAssumed(a, 'heatGenerator')).toBe(false);
    expect(isNewBuildAssumed(a, 'heatEmission')).toBe(true);
    act(() => m.store.getState().goTo('dossier'));
    expect(groupIds()).toEqual(['windows', 'heating']);
    const heating = all('newbuild-assumption').find((x) => x.getAttribute('data-assumption') === 'heating')!;
    expect(heating.textContent).not.toMatch(/électrique/i);
    expect(groupIds()).not.toContain('ventilation');
  });

  it('« je ne sais pas » sur un chauffage contredit : ni « confirmés par vous », ni « hypothèse · construction neuve »', async () => {
    const m = await read('planche_A1_archicad', (d) => writeOnPlan(d, { topic: 'hot-water', value: 'electric', raw: 'Chauffe-eau électrique' }));
    const heating = selectOpenDoubts(m.store.getState()).find((d) => d.id === 'heating')!;
    act(() => m.store.getState().answerDoubt(heating, DOUBT_UNKNOWN));
    expect(selectAssumptionCards(m.store.getState()).map((d) => d.id)).not.toContain('heating');
    act(() => m.store.getState().goTo('overview'));
    for (const id of ['heating', 'hotWater']) expect(q('trust', field(id)).getAttribute('data-assumed'), id).toBeNull();
  });
});

describe('toutes les hypothèses tranchées par l’expert', () => {
  it('le bloc du dossier ne se dit plus « hypothèses » ; chaque entrée reste modifiable', async () => {
    const m = await read('planche_A1_archicad');
    for (const id of ['windows', 'heating', 'ventilation'] as const) {
      const card = selectAssumptionCards(m.store.getState()).find((d) => d.id === id)!;
      act(() => m.store.getState().saveAssumption(card, card.proposal!.value));
    }
    const cards = selectAssumptionCards(m.store.getState());
    expect(cards.map((d) => [d.id, d.confirmed === true, d.assumed === true])).toEqual(
      expect.arrayContaining([
        ['windows', true, false],
        ['heating', true, false],
        ['ventilation', true, false],
      ]),
    );
    act(() => m.store.getState().goTo('dossier'));
    const group = q('newbuild-assumptions');
    const entries = all('newbuild-assumption').map((x) => [x.getAttribute('data-assumption'), q('trust', x).getAttribute('data-trust')]);
    expect(entries).toEqual([
      ['windows', 'user'],
      ['heating', 'user'],
      ['ventilation', 'user'],
    ]);
    expect(all('assumption', group)).toHaveLength(0);
    expect(group.getAttribute('data-settled')).toBe('true');
    expect(group.querySelector('h3')!.textContent).toBe('Construction neuve : valeurs tranchées par vous');
    expect(group.textContent).not.toContain('Valeurs supposées pour un bâtiment neuf');
    expect(all('newbuild-edit', group)).toHaveLength(3);
  });
});

// ───────────────────────────── Bâtiment existant ─────────────────────────────

describe('bâtiment existant (vrai moteur) : comme avant', () => {
  it('les trois questions restent posées, sans hypothèse, sans règle, sans gamme, sans bornes nouvelles', async () => {
    const m = await read('planche_A1_archicad', existing);
    expect(selectAssumptionCards(m.store.getState())).toEqual([]);
    expect(has('assume-rule')).toBe(false);
    expect(has('field-assumption')).toBe(false);
    expect(document.querySelector('[data-assumed="new-build"]')).toBeNull();
    expect(selectOpenDoubts(m.store.getState()).map((d) => d.id)).toEqual(expect.arrayContaining(['windows', 'heating', 'ventilation']));
    act(() => m.store.getState().showDoubt('ventilation'));
    expect(q('doubt-card').getAttribute('data-doubt')).toBe('ventilation');
    expect(has('vent-units')).toBe(false);
    await pick(choice('vent-kind', 'balanced-hr'));
    // Un grand débit n'est pas refusé (pas de gamme pour un bâtiment existant). Un rendement de 100 % ou plus, lui,
    // est physiquement impossible : refusé ici aussi (avant : accepté).
    await type(q('vent-flow'), '6000');
    await type(q('vent-recovery'), '120');
    expect(has('vent-flow-invalid')).toBe(false);
    expect(has('vent-recovery-invalid')).toBe(true);
    expect((q('doubt-ok') as HTMLButtonElement).disabled).toBe(true);
    await type(q('vent-recovery'), '80');
    expect((q('doubt-ok') as HTMLButtonElement).disabled).toBe(false);
    // Une saisie qui n'est pas un nombre reste refusée.
    await type(q('vent-power'), 'abc');
    expect((q('doubt-ok') as HTMLButtonElement).disabled).toBe(true);
    act(() => m.store.getState().goTo('dossier'));
    expect(has('newbuild-assumptions')).toBe(false);
  });
});
