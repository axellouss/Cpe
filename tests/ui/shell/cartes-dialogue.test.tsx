// @vitest-environment jsdom
/**
 * Ce que l'utilisateur saisit dans une carte de doute ou dans « Modifier cette hypothèse », avec le VRAI moteur
 * (buildAutoProject, collectDoubts, applyDoubtAnswer, buildDossier) : seuls les lecteurs (document tiré de la vérité
 * des planches synthétiques, tests/engine/auto-planche.ts) et l'éditeur de plan sont simulés. Données inventées.
 *
 * Règle vérifiée partout : « lu » = écrit sur la planche ; « vous » = saisi ou choisi par l'utilisateur ;
 * « hypothèse » = supposé par l'outil ; un champ laissé vide reste vide (« à saisir »), jamais rempli par l'outil.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanDocument } from '../../../src/core/types';
import { deriveSheets, designAirFlow, isNewBuildAssumed, pickVentilationUnit, ventilationUnitName } from '../../../src/engine';
import { answerTrust } from '../../../src/ui/shell/components/cards/edits';
import { App } from '../../../src/ui/shell';
import { CARD_MESSAGES } from '../../../src/ui/shell/messages-cards';
import { selectAssumptionCards, selectOpenDoubts, selectProject } from '../../../src/ui/shell/store';
import { documentFromTruth, writeTextsOnPlan } from '../../engine/auto-planche';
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
const has = (testId: string, scope: ParentNode = document): boolean => scope.querySelector(`[data-testid="${testId}"]`) !== null;
const txt = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const input = (testId: string): HTMLInputElement => q(testId) as HTMLInputElement;
const field = (id: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(`[data-testid="field"][data-field="${id}"]`);
  if (!el) throw new Error(`ligne introuvable : ${id}`);
  return el;
};
/** Étiquette affichée d'une valeur de la carte (lu, vous, hypothèse, à saisir). */
const tag = (name: string): string | null => document.querySelector(`[data-testid="card-trust"][data-field="${name}"]`)?.getAttribute('data-trust') ?? null;

async function click(target: HTMLElement | string): Promise<void> {
  const el = typeof target === 'string' ? q(target) : target;
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

async function type(el: HTMLElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const radio = (selector: string): HTMLInputElement => {
  const el = document.querySelector<HTMLInputElement>(`${selector} input`);
  if (!el) throw new Error(`choix introuvable : ${selector}`);
  return el;
};
const unit = (value: string): HTMLInputElement => radio(`[data-testid="vent-unit"][data-value="${value}"]`);
const choice = (group: string, value: string): HTMLInputElement => radio(`[data-testid="doubt-choice"][data-group="${group}"][data-value="${value}"]`);
async function pick(el: HTMLInputElement): Promise<void> {
  await act(async () => {
    el.click();
  });
}
const saveButton = (): HTMLButtonElement => q('assumption-save') as HTMLButtonElement;
const okButton = (): HTMLButtonElement => q('doubt-ok') as HTMLButtonElement;

const TRUTHS: Record<'planche_A1_archicad' | 'planche_A2_de_titres_dessus', () => Promise<{ default: unknown }>> = {
  planche_A1_archicad: () => import('../../fixtures/pdf/planche/planche_A1_archicad.truth.json'),
  planche_A2_de_titres_dessus: () => import('../../fixtures/pdf/planche/planche_A2_de_titres_dessus.truth.json'),
};

async function read(name: Extract<PlancheName, keyof typeof TRUTHS>, texts: string[] = [], lang: 'fr' | 'de' = 'fr'): Promise<Mounted> {
  const m = await mount();
  if (lang === 'de') act(() => m.store.getState().setLang('de'));
  const doc: PlanDocument = documentFromTruth(structuredClone((await TRUTHS[name]()).default) as Truth);
  if (texts.length > 0) writeTextsOnPlan(doc, texts.map((text) => ({ text })), lang);
  readers.documents.set(doc.fileName, doc);
  await act(async () => {
    await m.store.getState().ingestFiles([{ name: doc.fileName, arrayBuffer: async () => new ArrayBuffer(4) }]);
  });
  expect(m.store.getState().step).toBe('overview');
  return m;
}

const answers = (m: Mounted) => selectProject(m.store.getState()).answers;
const design = (m: Mounted): number => designAirFlow(deriveSheets(selectProject(m.store.getState()), m.store.getState().lang).totals.an);
const openVentilation = async (): Promise<void> => click(q('field-assumption', field('ventilation')));
const ventSheet = (): HTMLElement => document.querySelector<HTMLElement>('[data-testid="dossier-sheet"][data-sheet="ventilation"]')!;

beforeEach(() => {
  readers.documents.clear();
  window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  window.scrollTo = (() => undefined) as typeof window.scrollTo;
});

afterEach(async () => {
  if (mounted) await unmount(mounted);
  document.body.innerHTML = '';
});

// ───────────────────────────── G1 : champs vides, autre appareil ─────────────────────────────

describe('ventilation : un champ laissé vide reste vide, jamais rempli par l’outil', () => {
  it('« Autre appareil » vide les valeurs de la gamme ; laissés vides, rendement et puissance restent à saisir jusque dans le dossier et après rechargement', async () => {
    const m = await read('planche_A1_archicad');
    await openVentilation();
    // Avant : l'appareil supposé et ses valeurs de certificat, étiquetés « hypothèse ».
    expect(input('vent-recovery').value).toBe('90');
    expect(tag('vent-recovery')).toBe('assumption');
    expect(tag('vent-unit')).toBe('assumption');
    await pick(unit('other'));
    // Les valeurs du Q350 ne sont pas celles de cet appareil : vides, « à saisir », et c'est dit avant d'enregistrer.
    expect(input('vent-recovery').value).toBe('');
    expect(input('vent-power').value).toBe('');
    expect(tag('vent-recovery')).toBe('missing');
    expect(tag('vent-power')).toBe('missing');
    expect(has('vent-recovery-empty')).toBe(true);
    expect(has('vent-other-empty')).toBe(true);
    await type(q('vent-name'), 'Centrale Exemple 200');
    expect(saveButton().disabled).toBe(false);
    await click(saveButton());
    let a = answers(m);
    expect(a.ventilationUnit).toBe('Centrale Exemple 200');
    expect(a.heatRecovery ?? null).toBeNull();
    expect(a.fanPower ?? null).toBeNull();
    // Dossier, feuille 8 : ni 0,90 ni 90 %, ni 0,24 ; l'appareil est « vous ».
    act(() => m.store.getState().goTo('dossier'));
    expect(ventSheet().textContent).toContain('Centrale Exemple 200');
    expect(ventSheet().textContent).not.toMatch(/0,90|90 %|0,24/);
    // Rechargement : toujours vides ; le dialogue rouvert les montre vides, à saisir.
    act(() => m.store.getState().goTo('overview'));
    m.store.getState().flushAutosave();
    const saved = m.storage.dump();
    await unmount(m);
    const again = await mount(testStore({}, saved));
    a = answers(again);
    expect(a.heatRecovery ?? null).toBeNull();
    expect(a.fanPower ?? null).toBeNull();
    await openVentilation();
    expect(unit('other').checked).toBe(true);
    expect(input('vent-recovery').value).toBe('');
    expect(tag('vent-recovery')).toBe('missing');
  });

  it('un rendement vidé sur un appareil de la gamme reste vide (jamais les 88 % du Q450 sous « vous »)', async () => {
    const m = await read('planche_A1_archicad');
    await openVentilation();
    await pick(unit('zehnder-comfoair-q450'));
    expect(input('vent-recovery').value).toBe('88');
    await type(q('vent-recovery'), '');
    expect(tag('vent-recovery')).toBe('missing');
    expect(has('vent-recovery-empty')).toBe(true);
    await click(saveButton());
    expect(answers(m).heatRecovery ?? null).toBeNull();
    // La puissance, non touchée, reste celle du certificat du Q450, en hypothèse.
    expect(answers(m).fanPower).toBeCloseTo(0.21, 6);
    expect(isNewBuildAssumed(answers(m), 'fanPower')).toBe(true);
    await openVentilation();
    expect(input('vent-recovery').value).toBe('');
  });
});

// ───────────────────────────── G2 : seul ce qui change devient « vous » ─────────────────────────────

describe('ventilation : le dialogue n’envoie comme « vous » que ce que l’utilisateur a changé', () => {
  it('choisir seulement le Q450 : appareil « vous », débit hypothèse qui suit An, valeurs du certificat du Q450 en hypothèse', async () => {
    const m = await read('planche_A1_archicad');
    const before = answers(m).ventilationFlow!;
    await openVentilation();
    await pick(unit('zehnder-comfoair-q450'));
    expect(tag('vent-unit')).toBe('user');
    expect(tag('vent-flow')).toBe('assumption');
    expect(tag('vent-recovery')).toBe('assumption');
    await click(saveButton());
    let a = answers(m);
    expect(a.ventilationUnit).toBe('Zehnder ComfoAir Q450');
    expect(isNewBuildAssumed(a, 'ventilationUnit')).toBe(false);
    expect(isNewBuildAssumed(a, 'ventilationFlow')).toBe(true);
    expect(a.heatRecovery).toBeCloseTo(0.88, 6);
    expect(isNewBuildAssumed(a, 'heatRecovery')).toBe(true);
    expect(isNewBuildAssumed(a, 'fanPower')).toBe(true);
    // Puis la surface sans étiquette comptée dans An : le débit supposé suit.
    const stair = selectOpenDoubts(m.store.getState()).find((d) => d.id === 'an-unlabelled')!;
    act(() => m.store.getState().answerDoubt(stair, 'include'));
    a = answers(m);
    expect(design(m)).toBeGreaterThan(before);
    expect(a.ventilationFlow).toBe(design(m));
    expect(a.ventilationUnit).toBe('Zehnder ComfoAir Q450');
  });

  it('un débit saisi est « vous » et figé ; le dialogue montre l’écart au débit de dimensionnement et permet d’y revenir', async () => {
    const m = await read('planche_A1_archicad');
    const d0 = design(m);
    await openVentilation();
    expect(has('vent-flow-follows')).toBe(true);
    await type(q('vent-flow'), String(d0 - 20));
    expect(tag('vent-flow')).toBe('user');
    await click(saveButton());
    expect(answers(m).ventilationFlow).toBe(d0 - 20);
    const stair = selectOpenDoubts(m.store.getState()).find((d) => d.id === 'an-unlabelled')!;
    act(() => m.store.getState().answerDoubt(stair, 'include'));
    const d1 = design(m);
    expect(d1).toBeGreaterThan(d0);
    expect(answers(m).ventilationFlow).toBe(d0 - 20);
    // Rouvert : l'écart est dit, avec le moyen de reprendre le dimensionnement.
    await openVentilation();
    expect(txt(q('vent-flow-gap'))).toContain(`${d1 - (d0 - 20)} m³/h sous le débit de dimensionnement (${d1} m³/h)`);
    await click('vent-flow-reset');
    expect(input('vent-flow').value).toBe(String(d1));
    expect(tag('vent-flow')).toBe('assumption');
    expect(has('vent-flow-gap')).toBe(false);
    await click(saveButton());
    expect(answers(m).ventilationFlow).toBe(d1);
    expect(isNewBuildAssumed(answers(m), 'ventilationFlow')).toBe(true);
  });

  it('en allemand, l’écart est dit en allemand', async () => {
    await read('planche_A1_archicad', [], 'de');
    await openVentilation();
    await type(q('vent-flow'), '300');
    expect(txt(q('vent-flow-gap'))).toMatch(/^Ihr Volumenstrom: 300 m³\/h, \d+ m³\/h über dem Auslegungsvolumenstrom/);
    expect(txt(q('vent-flow-reset'))).toBe('Auslegungsvolumenstrom übernehmen');
  });
});

// ───────────────────────────── G6 : débit hors de la plage ─────────────────────────────

describe('ventilation : débit hors de la plage de l’appareil choisi', () => {
  it('trop petit, trop grand, dans la plage, pour un appareil choisi par l’utilisateur', async () => {
    await read('planche_A1_archicad');
    await openVentilation();
    // Un vrai choix : un autre appareil, puis le Q350.
    await pick(unit('zehnder-comfoair-q450'));
    await pick(unit('zehnder-comfoair-q350'));
    expect(tag('vent-unit')).toBe('user');
    await type(q('vent-flow'), '50');
    expect(q('vent-out-of-range').getAttribute('data-range')).toBe('below');
    expect(q('vent-out-of-range').textContent).toContain('70 à 270 m³/h');
    expect(q('vent-out-of-range').textContent).toContain('moins que son minimum de 70 m³/h');
    await type(q('vent-flow'), '300');
    expect(q('vent-out-of-range').getAttribute('data-range')).toBe('above');
    await type(q('vent-flow'), '150');
    expect(has('vent-out-of-range')).toBe(false);
    await pick(unit('zehnder-comfoair-q450'));
    await type(q('vent-flow'), '400');
    expect(q('vent-out-of-range').getAttribute('data-range')).toBe('above');
    expect(q('vent-out-of-range').textContent).toContain('70 à 345 m³/h');
    await type(q('vent-flow'), '60');
    expect(q('vent-out-of-range').getAttribute('data-range')).toBe('below');
    // Un autre appareil n'a pas de plage connue : rien n'est affirmé.
    await pick(unit('other'));
    expect(has('vent-out-of-range')).toBe(false);
  });
});

// ───────────────────────────── G5 : bornes de saisie ─────────────────────────────

describe('bornes de saisie des cartes', () => {
  it('menuiseries : g dans ]0 ; 1], Ug et Uf plausibles, U de porte, cadre ; messages clairs', async () => {
    await read('planche_A1_archicad');
    await click(q('field-assumption', field('glazing')));
    for (const [id, value, ok] of [
      ['windows-ug', '50', false],
      ['windows-ug', '0,6', true],
      ['windows-uf', '50', false],
      ['windows-uf', '1,2', true],
      ['windows-g', '1,5', false],
      ['windows-g', '1', true],
      ['windows-frame', '2', false],
      ['windows-frame', '0,1', true],
    ] as const) {
      await type(q(id), value);
      expect(saveButton().disabled, `${id}=${value}`).toBe(!ok);
      expect(has(`${id}-invalid`), `${id}=${value}`).toBe(!ok);
    }
    await type(q('windows-g'), '0');
    expect(q('windows-g-invalid').textContent).toBe('g attendu : plus de 0 et au plus 1.');
    await type(q('windows-g'), '0,5');
    await type(q('windows-door'), '50');
    expect(saveButton().disabled).toBe(true);
    expect(has('windows-door-invalid')).toBe(true);
    await type(q('windows-door'), '1,1');
    expect(saveButton().disabled).toBe(false);
  });

  it('ventilation : un rendement de 100 % est refusé, 99 % accepté ; messages en allemand', async () => {
    await read('planche_A1_archicad', [], 'de');
    await openVentilation();
    await type(q('vent-recovery'), '100');
    expect(saveButton().disabled).toBe(true);
    expect(q('vent-recovery-invalid').textContent).toBe('Wirkungsgrad in %, von 1 bis unter 100: zum Beispiel 88.');
    await type(q('vent-recovery'), '99');
    expect(saveButton().disabled).toBe(false);
    // Une fraction tapée en % (« 0,88 ») : refusée, avec l'exemple en %.
    await type(q('vent-recovery'), '0,88');
    expect(saveButton().disabled).toBe(true);
    expect(q('vent-recovery-invalid').textContent).toContain('88');
    await type(q('vent-recovery'), '1');
    expect(saveButton().disabled).toBe(false);
  });

  it('menuiseries en allemand : Ug absurde refusé avec un message allemand', async () => {
    await read('planche_A1_archicad', [], 'de');
    await click(q('field-assumption', field('glazing')));
    await type(q('windows-ug'), '50');
    expect(q('windows-ug-invalid').textContent).toBe('Erwartetes Ug: mehr als 0 und höchstens 6 W/(m²K).');
  });
});

// ───────────────────────────── G3 : vitrage contredit ─────────────────────────────

describe('menuiseries : la planche contredit le triple vitrage', () => {
  it('« Double vitrage » : rien de prérempli pour Ug et g, le texte ne parle plus de triple vitrage, « Valider » n’inscrit rien comme « vous »', async () => {
    const m = await read('planche_A1_archicad', ['Double vitrage']);
    expect(selectOpenDoubts(m.store.getState()).map((d) => d.id)).toContain('windows');
    act(() => m.store.getState().showDoubt('windows'));
    const card = q('doubt-card');
    expect(card.getAttribute('data-doubt')).toBe('windows');
    expect(card.textContent).not.toMatch(/triple vitrage courant/);
    expect(input('windows-ug').value).toBe('');
    expect(input('windows-g').value).toBe('');
    expect(tag('windows-ug')).toBe('missing');
    expect(tag('windows-g')).toBe('missing');
    expect(input('windows-ug').value).not.toBe('0,50');
    // Uf et cadre : valeurs d'usage d'un cadre neuf, montrées comme hypothèses.
    expect(tag('windows-uf')).toBe('assumption');
    expect(has('windows-contradicted')).toBe(true);
    await click(okButton());
    const types = selectProject(m.store.getState()).model.windowTypes;
    for (const w of types) {
      for (const v of [w.ug, w.uf, w.g, w.uw, w.psiG, w.geometry?.frameWidth]) expect(v?.from ?? null).not.toBe('user');
      expect(w.ug ?? null).toBeNull();
    }
    const doors = selectProject(m.store.getState()).model.constructions.filter((c) => c.category === 'door');
    for (const d of doors) expect(d.u?.from ?? null).not.toBe('user');
  });

  it('un Ug écrit sur la planche est prérempli et étiqueté « lu » ; il reste lu après « Valider »', async () => {
    const m = await read('planche_A1_archicad', ['Fenêtres Ug 1,1 W/m²K']);
    act(() => m.store.getState().showDoubt('windows'));
    expect(input('windows-ug').value).toBe('1,10');
    expect(tag('windows-ug')).toBe('read');
    expect(tag('windows-g')).toBe('missing');
    await click(okButton());
    for (const w of selectProject(m.store.getState()).model.windowTypes) if (w.ug) expect(w.ug.from).toBe('plan');
  });

  it('en allemand, le « pourquoi » ne parle pas non plus de Dreifachverglasung', async () => {
    const m = await read('planche_A1_archicad', ['Zweifachverglasung'], 'de');
    act(() => m.store.getState().showDoubt('windows'));
    expect(q('doubt-card').textContent).not.toMatch(/üblichen Dreifachverglasung/);
    expect(input('windows-g').value).toBe('');
  });
});

// ───────────────────────────── G4 : Uf ou Ug effacé ─────────────────────────────

describe('menuiseries : une valeur effacée', () => {
  it('Uf effacé : le Uw n’est plus calculé avec l’ancienne valeur ; le Ug saisi est « vous »', async () => {
    const m = await read('planche_A1_archicad');
    await click(q('field-assumption', field('glazing')));
    await type(q('windows-ug'), '0,6');
    await type(q('windows-uf'), '');
    expect(tag('windows-uf')).toBe('missing');
    expect(tag('windows-ug')).toBe('user');
    expect(has('windows-empty')).toBe(true);
    await click(saveButton());
    const types = selectProject(m.store.getState()).model.windowTypes;
    expect(types.length).toBeGreaterThan(0);
    for (const w of types) {
      expect(w.uf ?? null).toBeNull();
      expect(w.uw ?? null).toBeNull();
      expect(w.ug).toMatchObject({ value: 0.6, from: 'user' });
    }
  });

  it('Ug effacé sur la question de vitrage contredit : pas de Uw', async () => {
    const m = await read('planche_A1_archicad', ['Fenêtres Ug 1,1 W/m²K']);
    act(() => m.store.getState().showDoubt('windows'));
    await type(q('windows-ug'), '');
    await type(q('windows-g'), '0,5');
    await click(okButton());
    for (const w of selectProject(m.store.getState()).model.windowTypes) {
      expect(w.ug ?? null).toBeNull();
      expect(w.uw ?? null).toBeNull();
      expect(w.g).toMatchObject({ value: 0.5, from: 'user' });
    }
  });
});

// ───────────────────────────── G9 : cartes de chauffage ─────────────────────────────

describe('chauffage : deux générateurs écrits, ou contradiction de l’eau chaude seule', () => {
  it('deux générateurs : rien de présélectionné, ce qui est lu montré comme lu ; valider n’inscrit comme « vous » que le choix', async () => {
    const m = await read('planche_A1_archicad', ['Chaudière gaz à condensation']);
    const heating = selectOpenDoubts(m.store.getState()).find((d) => d.id === 'heating')!;
    expect(heating.proposal ?? null).toBeNull();
    act(() => m.store.getState().showDoubt('heating'));
    expect(has('heat-none')).toBe(true);
    const checked = (group: string): string[] => Array.from(document.querySelectorAll<HTMLInputElement>(`[data-testid="doubt-choice"][data-group="${group}"] input`)).filter((i) => i.checked).map((i) => i.value);
    expect(checked('heat-gen')).toEqual([]);
    expect(okButton().disabled).toBe(true);
    // Ballon : rien n'est lu ni supposé → « à choisir », pas « oui ».
    expect(checked('heat-tank')).toEqual(['later']);
    expect(tag('heat-tank')).toBe('missing');
    // Eau chaude « par le générateur » : déduite d'un ballon écrit, pas écrite — une hypothèse, jamais « lu ».
    expect(checked('heat-water')).toEqual(['with-heating']);
    expect(tag('heat-water')).toBe('assumption');
    await pick(choice('heat-gen', 'heat-pump-air'));
    // Avec la pompe à chaleur, la carte montre ce que le dossier écrira : l'émission d'usage, étiquetée « hypothèse »
    // (jamais « à choisir » pour une valeur que le moteur remplit ensuite).
    expect(checked('heat-emission')).toEqual(['floor-heating']);
    expect(tag('heat-emission')).toBe('assumption');
    await click(okButton());
    const a = answers(m);
    expect(a.heatGenerator).toBe('heat-pump-air');
    // Ce que la carte n'a pas touché n'est jamais « vous » : l'eau chaude reste une proposition (déduite, hypothèse) ;
    // le ballon, l'émission et les températures, posés par le moteur avec la pompe à chaleur, restent supposés.
    expect(a.proposed?.hotWater).toBeDefined();
    expect(answerTrust(a, 'hotWater')).toBe('assumption');
    for (const k of ['hotWaterStorageInside', 'heatEmission', 'emissionTemps'] as const) {
      const v = a[k];
      if (v !== null && v !== undefined) expect(a.proposed?.[k]?.confidence ?? null, k).toBe(0);
    }
  });

  it.each([
    ['planche_A1_archicad', 'fr', 'Pas de plancher chauffant'],
    ['planche_A2_de_titres_dessus', 'de', 'Keine Fußbodenheizung'],
  ] as const)('%s %s « %s » : avec la pompe à chaleur, ni le plancher chauffant ni 35/28 ne sont « proposés » ; l’émission reste à choisir', async (name, lang, text) => {
    const m = await read(name, [text], lang);
    act(() => m.store.getState().showDoubt('heating'));
    const checked = (group: string): string[] => Array.from(document.querySelectorAll<HTMLInputElement>(`[data-testid="doubt-choice"][data-group="${group}"] input`)).filter((i) => i.checked).map((i) => i.value);
    const proposedIn = (group: string): number => document.querySelectorAll(`[data-testid="doubt-choice"][data-group="${group}"] .pill--proposed`).length;
    await pick(choice('heat-gen', 'heat-pump-air'));
    expect(checked('heat-emission')).toEqual(['later']);
    expect(checked('heat-temps')).toEqual(['later']);
    expect(proposedIn('heat-emission')).toBe(0);
    expect(proposedIn('heat-temps')).toBe(0);
    // Un autre générateur puis de nouveau la pompe à chaleur : toujours rien de proposé.
    await pick(choice('heat-gen', 'gas-condensing'));
    await pick(choice('heat-gen', 'heat-pump-air'));
    expect(proposedIn('heat-emission')).toBe(0);
    expect(proposedIn('heat-temps')).toBe(0);
    await click(okButton());
    const a = answers(m);
    expect(a.heatGenerator).toBe('heat-pump-air');
    expect(a.heatEmission ?? null).toBeNull();
    expect(a.emissionTemps ?? null).toBeNull();
  });

  it('sans négation, « à choisir » avec une pompe à chaleur signale toujours le plancher chauffant et 35/28 comme « proposés »', async () => {
    const m = await read('planche_A1_archicad', ['Chaudière gaz à condensation']);
    act(() => m.store.getState().showDoubt('heating'));
    const proposedIn = (group: string): number => document.querySelectorAll(`[data-testid="doubt-choice"][data-group="${group}"] .pill--proposed`).length;
    await pick(choice('heat-gen', 'heat-pump-air'));
    await pick(choice('heat-emission', 'later'));
    await pick(choice('heat-temps', 'later'));
    expect(proposedIn('heat-emission')).toBe(1);
    expect(proposedIn('heat-temps')).toBe(1);
  });

  it('eau chaude seule contredite (allemand) : la PAC proposée est cochée, l’eau chaude lue est « lu », le reste « hypothèse », et le reste le reste', async () => {
    const m = await read('planche_A2_de_titres_dessus', ['Elektroboiler'], 'de');
    const heating = selectOpenDoubts(m.store.getState()).find((d) => d.id === 'heating')!;
    expect(heating.proposal?.value).toBe('heat-pump-air');
    act(() => m.store.getState().showDoubt('heating'));
    expect(choice('heat-gen', 'heat-pump-air').checked).toBe(true);
    expect(choice('heat-water', 'separate-electric').checked).toBe(true);
    expect(tag('heat-water')).toBe('read');
    expect(choice('heat-tank', 'yes').checked).toBe(true);
    expect(tag('heat-tank')).toBe('assumption');
    expect(tag('heat-emission')).toBe('assumption');
    expect(txt(document.querySelector('[data-testid="card-trust"][data-field="heat-water"]')!)).toBe('gelesen');
    await click(okButton());
    const a = answers(m);
    expect(a.heatGenerator).toBe('heat-pump-air');
    for (const k of ['heatEmission', 'emissionTemps', 'hotWaterStorageInside'] as const) expect(isNewBuildAssumed(a, k), k).toBe(true);
    expect(a.hotWater).toBe('separate-electric');
    expect(a.proposed?.hotWater?.assumption).toBeUndefined();
    expect(selectAssumptionCards(m.store.getState()).map((d) => d.id)).not.toContain('heating');
  });
});

// ───────────────────────────── Nom de l'appareil proposé ─────────────────────────────

describe('appareil supposé par défaut', () => {
  it('est celui du dimensionnement, étiqueté « hypothèse » tant que l’utilisateur ne l’a pas choisi', async () => {
    const m = await read('planche_A1_archicad');
    await openVentilation();
    const expected = pickVentilationUnit(design(m))!;
    expect(unit(expected.id).checked).toBe(true);
    expect(tag('vent-unit')).toBe('assumption');
    expect(txt(field('ventilation'))).toContain(ventilationUnitName(expected));
  });
});

// ───────────────────────────── Textes des cartes ─────────────────────────────

describe('textes des cartes (messages-cards)', () => {
  const fr = CARD_MESSAGES.fr;
  const de = CARD_MESSAGES.de;
  const RAW = import.meta.glob(['../../../src/ui/shell/**/*.ts', '../../../src/ui/shell/**/*.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const code = Object.entries(RAW)
    .filter(([path]) => !path.endsWith('/messages-cards.ts'))
    .map(([, text]) => text)
    .join('\n');

  it('mêmes clés et mêmes variables en français et en allemand, préfixe « cards. », aucun mot français en allemand', () => {
    expect(Object.keys(de).sort()).toEqual(Object.keys(fr).sort());
    const vars = (t: string): string[] => [...t.matchAll(/\{(\w+)\}/g)].map((x) => x[1]!).sort();
    for (const key of Object.keys(fr)) {
      expect(key.startsWith('cards.'), key).toBe(true);
      expect(vars(de[key]!), key).toEqual(vars(fr[key]!));
    }
    for (const [key, text] of Object.entries(de)) expect(text, key).not.toMatch(/\b(valeur|planche|vous|à saisir|hypothèse)\b/);
  });

  it('chaque clé écrite dans le code existe, et chaque clé sert', () => {
    const used = [...code.matchAll(/[`'](cards\.[A-Za-z0-9_.-]+?)(?:\$\{|['`])/g)].map((x) => x[1]!);
    for (const key of used) expect(Object.keys(fr).some((k) => k === key || k.startsWith(key)), key).toBe(true);
    for (const key of Object.keys(fr)) expect(code.includes(`'${key}'`) || used.some((u) => key.startsWith(u)), key).toBe(true);
  });
});
