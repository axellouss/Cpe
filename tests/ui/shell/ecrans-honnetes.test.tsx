// @vitest-environment jsdom
/**
 * Écrans « Voici ce que j'ai lu », dossier et parcours guidé : étiquettes honnêtes (« lu » = sur la planche, « vous » =
 * saisi par l'utilisateur, « hypothèse » = supposé par l'outil, « outil » = fixé par LuxEeB-Tool), ligne de
 * ventilation complète, neuf ou existant corrigeable, construction neuve dans le parcours guidé. VRAI moteur et vrais
 * exports ; seuls les lecteurs (documents fabriqués depuis la vérité des planches synthétiques,
 * tests/engine/auto-planche.ts) et l'éditeur de plan sont simulés. Données inventées.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanDocument, Project } from '../../../src/core/types';
import { DOUBT_CONFIRM, DOUBT_UNKNOWN, isNewBuildAssumed, newBuildSettled } from '../../../src/engine';
import { buildDossier, buildGuide, sheetsToCsv } from '../../../src/export';
import { deriveSheets } from '../../../src/engine';
import { App } from '../../../src/ui/shell';
import { copyOfValue, stampOfValue } from '../../../src/ui/shell/components/DossierExtras';
import { selectAssumptionCards, selectOpenDoubts, selectProject, selectProjectDocuments, selectReading } from '../../../src/ui/shell/store';
import { documentFromTruth, writeOnPlan, writeTextsOnPlan } from '../../engine/auto-planche';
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
const copied: string[] = [];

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

const q = (testId: string, scope: ParentNode = document): HTMLElement => {
  const el = scope.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`élément introuvable : ${testId}`);
  return el;
};
const all = (testId: string, scope: ParentNode = document): HTMLElement[] => Array.from(scope.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`));
const has = (testId: string, scope: ParentNode = document): boolean => scope.querySelector(`[data-testid="${testId}"]`) !== null;
const txt = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const field = (id: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(`[data-testid="field"][data-field="${id}"]`);
  if (!el) throw new Error(`ligne introuvable : ${id}`);
  return el;
};
const trustOf = (el: HTMLElement): string | null => q('trust', el).getAttribute('data-trust');
const sheet = (key: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(`[data-testid="dossier-sheet"][data-sheet="${key}"]`);
  if (!el) throw new Error(`feuille introuvable : ${key}`);
  return el;
};
const line = (sheetKey: string, id: string): HTMLElement => {
  const el = sheet(sheetKey).querySelector<HTMLElement>(`[data-testid="dossier-line"][data-line="${id}"]`);
  if (!el) throw new Error(`ligne du dossier introuvable : ${sheetKey}/${id}`);
  return el;
};

async function click(target: HTMLElement | string): Promise<void> {
  const el = typeof target === 'string' ? q(target) : target;
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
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

async function read(name: PlancheName, patch?: (doc: PlanDocument) => void, lang: 'fr' | 'de' = 'fr'): Promise<Mounted> {
  const m = await mount();
  if (lang === 'de') act(() => m.store.getState().setLang('de'));
  await drop(m, await plancheDoc(name, patch));
  expect(m.store.getState().step).toBe('overview');
  return m;
}

const existing = (d: PlanDocument): void => {
  d.reading!.titleBlock!.occasion = { value: 'existing', confidence: 0.9, evidence: [{ source: 'title-block' }] };
};

/** Le dossier du moteur pour l'état courant (celui que les exports écrivent). */
function dossierNow(m: Mounted) {
  const s = m.store.getState();
  const reading = selectReading(s).reading;
  return buildDossier(selectProject(s), selectProjectDocuments(s).flatMap((d) => d.doc.sheets), s.lang, reading ? { reading } : {});
}

function openAllSheets(): void {
  for (const d of all('dossier-sheet')) (d as HTMLDetailsElement).open = true;
}

beforeEach(() => {
  readers.documents.clear();
  copied.length = 0;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (value: string) => {
        copied.push(value);
      },
    },
  });
  window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  window.scrollTo = (() => undefined) as typeof window.scrollTo;
});

afterEach(async () => {
  if (mounted) {
    const m = mounted;
    await act(async () => {
      m.root.unmount();
    });
    m.container.remove();
    m.store.getState().dispose();
    mounted = null;
  }
  document.body.innerHTML = '';
});

// ───────────────────────────── Étiquettes honnêtes ─────────────────────────────

describe('écran « lu » : rien d’étiqueté « lu » qui ne soit sur la planche', () => {
  it('photovoltaïque et solaire thermique « Non » seulement déduits (plan de toiture sans panneau) : « hypothèse », jamais « lu »', async () => {
    const m = await read('planche_A1_archicad');
    const a = selectProject(m.store.getState()).answers;
    expect(a.photovoltaic).toBe(false);
    expect(trustOf(field('renewables'))).toBe('assumption');
  });

  it('une réponse donnée par l’utilisateur (mode expert, questions) est « vous », et le dossier la dit « vous »', async () => {
    const m = await read('planche_A1_archicad');
    act(() => m.store.getState().answer({ photovoltaic: false, solarThermal: false }));
    const a = selectProject(m.store.getState()).answers;
    expect(a.proposed?.['photovoltaic']).toBeUndefined();
    expect(a.proposed?.['solarThermal']).toBeUndefined();
    expect(trustOf(field('renewables'))).toBe('user');
    const pv = dossierNow(m).sections.find((s) => s.key === 'photovoltaic')!.fields.find((f) => f.key === 'pv')!;
    expect(pv.value.from).toBe('user');
  });

  it.each(['fr', 'de'] as const)('bâtiment existant (%s) : rien n’est « hypothèse · construction neuve », ni « vous » sans réponse', async (lang) => {
    await read('planche_A1_archicad', existing, lang);
    expect(document.querySelector('[data-assumed="new-build"]')).toBeNull();
    for (const f of all('field')) {
      const id = f.getAttribute('data-field')!;
      // Rien n'a été répondu : aucune ligne « vous ».
      expect(trustOf(f), id).not.toBe('user');
    }
  });
});

describe('dossier à l’écran : « outil », « lu + vous », portes supposées', () => {
  it('n50 de l’option « classe A » choisie et règlement : « outil », jamais « lu et recoupé »', async () => {
    const m = await read('planche_A1_archicad');
    act(() => m.store.getState().answer({ airtightness: 'class-a-with-ventilation' }));
    act(() => m.store.getState().goTo('dossier'));
    openAllSheets();
    expect(trustOf(line('ventilation', 'f:n50'))).toBe('tool');
    expect(txt(q('trust', line('ventilation', 'f:n50')))).toBe('outil');
    expect(trustOf(line('other', 'f:regulation'))).toBe('tool');
  });

  it.each(['fr', 'de'] as const)('Plausibilitätscheck (%s) : un contrôle calculé prend la base de ses entrées ; non calculé, aucune étiquette', async (lang) => {
    const m = await read('planche_A1_archicad', undefined, lang);
    act(() => m.store.getState().goTo('dossier'));
    openAllSheets();
    const row = (id: string): HTMLElement => {
      const el = sheet('plausibility').querySelector<HTMLElement>(`[data-testid="dossier-row"][data-row="${id}"]`);
      if (!el) throw new Error(`contrôle introuvable : ${id}`);
      return el;
    };
    // n50 de l'option « classe A » supposée et rendement de l'appareil supposé : des hypothèses, pas des lectures.
    expect(trustOf(row('n50'))).toBe('assumption');
    expect(trustOf(row('heatRecovery'))).toBe('assumption');
    // Rapport de surfaces lues : « lu ».
    expect(['read', 'crossChecked']).toContain(trustOf(row('anPerStorey')));
    // Contrôles que l'outil calcule lui-même (vides ici) : ni « lu » ni aucune autre étiquette.
    const empty = all('dossier-row', sheet('plausibility')).filter((r) => r.querySelector('td:nth-child(3) .dtable__none'));
    expect(empty.length).toBeGreaterThan(0);
    for (const r of empty) expect(has('trust', r), r.getAttribute('data-row') ?? '').toBe(false);
    // Plus aucune rangée « lu » dont la valeur vienne d'une hypothèse.
    for (const r of all('dossier-row', sheet('plausibility'))) {
      const badge = r.querySelector('[data-testid="trust"]');
      if (badge && ['n50', 'heatRecovery'].includes(r.getAttribute('data-row')!)) expect(badge.getAttribute('data-trust')).toBe('assumption');
    }
    // Une étanchéité choisie par l'utilisateur : le n50 qu'elle fixe est « outil ».
    act(() => m.store.getState().answer({ airtightness: 'class-a-with-ventilation' }));
    openAllSheets();
    expect(trustOf(row('n50'))).toBe('tool');
  });

  it('porte dont le U est supposé : « hypothèse » (son numéro et son nom ne sont pas des valeurs lues)', async () => {
    const m = await read('planche_A1_archicad');
    act(() => m.store.getState().goTo('dossier'));
    openAllSheets();
    const door = all('dossier-row', sheet('ownValues'))[0]!;
    expect(trustOf(door)).toBe('assumption');
    expect(q('trust', door).getAttribute('data-assumed')).toBe('0');
  });

  it('fenêtre aux dimensions lues et au Ug saisi : « lu + vous », pas « lu »', async () => {
    const m = await read('planche_A1_archicad');
    act(() =>
      m.store.getState().updateProject((p: Project) => ({
        ...p,
        model: { ...p.model, windowTypes: p.model.windowTypes.map((w) => ({ ...w, ug: { value: 0.6, from: 'user' as const } })) },
      })),
    );
    act(() => m.store.getState().goTo('dossier'));
    openAllSheets();
    const win = all('dossier-row', sheet('windows'))[0]!;
    const badge = q('trust', win);
    expect(badge.getAttribute('data-trust')).toBe('read');
    expect(badge.getAttribute('data-also')).toBe('user');
    expect(txt(badge)).toMatch(/^lu \+ vous/);
  });
});

// ───────────────────────────── Ligne de ventilation ─────────────────────────────

describe('écran « lu » : lignes supposées', () => {
  it('ventilation : appareil, débit, rendement et puissance ; chaque ligne supposée a son « Modifier » ; la règle près des installations', async () => {
    const m = await read('planche_A1_archicad');
    expect(txt(field('ventilation'))).toMatch(/Double flux — Zehnder ComfoAir Q\d+ · \d+ m³\/h · 90 % · 0,24 W\/\(m³\/h\)/);
    for (const id of ['glazing', 'doors', 'heating', 'hotWater', 'ventilation']) expect(has('field-assumption', field(id)), id).toBe(true);
    expect(q('field-assumption', field('hotWater')).getAttribute('data-assumption')).toBe('heating');
    expect(q('field-assumption', field('doors')).getAttribute('data-assumption')).toBe('windows');
    await click(q('field-assumption', field('hotWater')));
    expect(m.store.getState().assumptionId).toBe('heating');
    expect(has('assumption-dialog')).toBe(true);
    // La règle, une fois, dans le groupe des installations (pas dans celui des fenêtres).
    expect(all('assume-rule')).toHaveLength(1);
    expect(q('assume-rule').closest('[data-testid="ov-group"]')!.getAttribute('data-group')).toBe('systems');
  });

  it.each(['fr', 'de'] as const)('débit sous la plage certifiée (petit logement, %s) : la ligne, le groupe du dossier et la feuille 8 le disent', async (lang) => {
    const m = await read('planche_A2_de_titres_dessus', undefined, lang);
    const warn = q('field-warning', field('ventilation'));
    expect(txt(warn)).toMatch(lang === 'de' ? /70 bis 270/ : /70 à 270/);
    act(() => m.store.getState().goTo('dossier'));
    openAllSheets();
    (q('dossier-assumptions') as HTMLDetailsElement).open = true;
    expect(txt(q('newbuild-warning'))).toMatch(lang === 'de' ? /70 bis 270/ : /70 à 270/);
    expect(txt(line('ventilation', 'f:flow'))).toMatch(lang === 'de' ? /70 bis 270/ : /70 à 270/);
  });

  it('autre générateur enregistré sur la carte du chauffage : l’eau chaude restée supposée est « hypothèse », pas « vous »', async () => {
    const m = await read('planche_A1_archicad');
    const card = selectAssumptionCards(m.store.getState()).find((d) => d.id === 'heating')!;
    act(() => m.store.getState().saveAssumption(card, 'gas-condensing'));
    const a = selectProject(m.store.getState()).answers;
    expect(a.heatGenerator).toBe('gas-condensing');
    expect(isNewBuildAssumed(a, 'hotWater')).toBe(true);
    expect(trustOf(field('heating'))).toBe('user');
    expect(trustOf(field('hotWater'))).toBe('assumption');
    expect(has('field-assumption', field('hotWater'))).toBe(true);
  });

  it('« je ne sais pas » sur une carte d’hypothèse : la ligne reste « hypothèse » et garde son « Modifier »', async () => {
    const m = await read('planche_A1_archicad');
    const card = selectAssumptionCards(m.store.getState()).find((d) => d.id === 'ventilation')!;
    act(() => m.store.getState().saveAssumption(card, DOUBT_UNKNOWN));
    expect(q('trust', field('ventilation')).getAttribute('data-assumed')).toBe('new-build');
    expect(trustOf(field('ventilation'))).toBe('assumption');
    expect(has('field-assumption', field('ventilation'))).toBe(true);
  });
});

// ───────────────────────────── Dossier : résumés, copies, coches ─────────────────────────────

describe('dossier à l’écran : résumés et copies', () => {
  it.each(['fr', 'de'] as const)('résumé de la feuille 8 avec ses unités (%s), rendement en %, typographie de la langue', async (lang) => {
    const m = await read('planche_A1_archicad', undefined, lang);
    act(() => m.store.getState().goTo('dossier'));
    const summary = txt(q('sheet-summary', sheet('ventilation')));
    expect(summary).toMatch(/Zehnder ComfoAir Q\d+ · \d+ m³\/h$/);
    expect(summary).not.toMatch(/\d,0\b/);
    openAllSheets();
    expect(txt(line('ventilation', 'f:recovery'))).toContain('90 %');
    (q('dossier-assumptions') as HTMLDetailsElement).open = true;
    const group = txt(q('newbuild-assumptions'));
    expect(group).not.toMatch(/\bug 0,500|\buf 1,000|\bpsi\b/);
    if (lang === 'de') expect(group).not.toMatch(/\w : U \d/);
  });

  it('un même rendement se copie de la même façon sur l’écran et dans le guide de saisie', async () => {
    const m = await read('planche_A1_archicad');
    act(() => m.store.getState().goTo('dossier'));
    openAllSheets();
    await click(q('copy-item', line('ventilation', 'f:recovery')));
    const s = m.store.getState();
    const p = selectProject(s);
    const guide = buildGuide(deriveSheets(p, 'fr'), p, 'fr').flatMap((g) => g.items).find((i) => i.key === 'remaining.heatRecovery')!;
    expect(copied.at(-1)).toBe(guide.copy);
    expect(copyOfValue('90 %')).toBe(guide.copy);
  });

  it('la coche « saisie » tient à la valeur, pas à la forme de son texte', () => {
    expect(stampOfValue({ text: '0,90', number: 0.9 })).toBe(stampOfValue({ text: '90 %', number: 0.9 }));
    expect(stampOfValue({ text: '105,0', number: 105 })).toBe(stampOfValue({ text: '105', number: 105 }));
    expect(stampOfValue({ text: '105', number: 105 })).not.toBe(stampOfValue({ text: '96', number: 96 }));
  });
});

// ───────────────────────────── Chauffage : question rouverte, deux générateurs ─────────────────────────────

describe('chauffage après une contradiction', () => {
  it('eau chaude contredite puis répondue : l’entrée « chauffage » du dossier (émission, ballon supposés) rouvre la question', async () => {
    const m = await read('planche_A1_archicad', (d) => void writeOnPlan(d, { topic: 'hot-water', value: 'electric', raw: 'Chauffe-eau électrique' }));
    const heating = selectOpenDoubts(m.store.getState()).find((d) => d.id === 'heating')!;
    act(() => m.store.getState().answerDoubt(heating, DOUBT_CONFIRM));
    expect(isNewBuildAssumed(selectProject(m.store.getState()).answers, 'heatEmission')).toBe(true);
    act(() => m.store.getState().goTo('dossier'));
    (q('dossier-assumptions') as HTMLDetailsElement).open = true;
    const entry = document.querySelector<HTMLElement>('[data-testid="newbuild-assumption"][data-assumption="heating"]')!;
    expect(entry).not.toBeNull();
    await click(q('newbuild-reopen', entry));
    expect(m.store.getState().step).toBe('doubts');
    expect(m.store.getState().doubtId).toBe('heating');
    expect(has('doubt-answered')).toBe(true);
  });

  it('deux générateurs écrits : le générateur est « à saisir » avec son lien vers la question, à l’écran « lu » et dans le dossier', async () => {
    const m = await read('planche_A1_archicad', (d) => void writeTextsOnPlan(d, [{ text: 'Chaudière gaz' }]));
    expect(selectProject(m.store.getState()).answers.heatGenerator ?? null).toBeNull();
    expect(txt(field('heating'))).toContain('à saisir');
    expect(has('field-question', field('heating'))).toBe(true);
    act(() => m.store.getState().goTo('dossier'));
    openAllSheets();
    const gen = line('heating', 'f:generator');
    expect(txt(gen)).toContain('à saisir');
    await click(q('line-question', gen));
    expect(m.store.getState().doubtId).toBe('heating');
  });

  it('valeur à saisir : son lien mène à la question qui la tranche, pas à une autre question de la même feuille', async () => {
    // Cartouche sans adresse ni date : deux questions ouvertes sur la feuille « Allgemein ».
    const m = await read('planche_2pages', (d) => {
      const tb = d.reading!.titleBlock! as unknown as Record<string, unknown>;
      delete tb['year'];
      delete tb['street'];
      delete tb['locality'];
    });
    act(() => m.store.getState().goTo('dossier'));
    openAllSheets();
    await click(q('line-question', line('general', 'f:street')));
    expect(m.store.getState().doubtId).toBe('identity');
    act(() => m.store.getState().goTo('dossier'));
    openAllSheets();
    await click(q('line-question', line('general', 'f:yearBuilt')));
    expect(m.store.getState().doubtId).toBe('year');
  });
});

// ───────────────────────────── Neuf ou existant ─────────────────────────────

describe('« Type de preuve » corrigeable', () => {
  it('neuf → existant : hypothèses retirées, questions vitrage, chauffage, ventilation de retour ; annuler revient au neuf', async () => {
    const m = await read('planche_A1_archicad');
    expect(selectAssumptionCards(m.store.getState()).map((d) => d.id).sort()).toEqual(['heating', 'ventilation', 'windows']);
    // La ligne reste en vue (jamais repliée parmi les données sûres).
    expect(field('occasion').closest('details')).toBeNull();
    await click(q('field-occasion', field('occasion')));
    const radio = document.querySelector<HTMLInputElement>('[data-testid="occasion-choice"][data-value="existing"] input')!;
    await act(async () => {
      radio.click();
    });
    await click('occasion-save');
    const s = m.store.getState();
    expect(selectProject(s).answers.occasion).toBe('existing');
    expect(selectAssumptionCards(s)).toEqual([]);
    expect(selectOpenDoubts(s).map((d) => d.id)).toEqual(expect.arrayContaining(['windows', 'heating', 'ventilation']));
    expect(document.querySelector('[data-assumed="new-build"]')).toBeNull();
    expect(trustOf(field('occasion'))).toBe('user');
    await click('undo');
    expect(selectProject(m.store.getState()).answers.occasion).toBe('new');
    expect(selectAssumptionCards(m.store.getState()).map((d) => d.id).sort()).toEqual(['heating', 'ventilation', 'windows']);
  });

  it('existant → neuf : les hypothèses s’appliquent, avec l’analyse de la planche (une contradiction reste une question)', async () => {
    const m = await read('planche_A1_archicad', (d) => {
      existing(d);
      writeOnPlan(d, { topic: 'ventilation', value: 'exhaust', raw: 'VMC simple flux' });
    });
    expect(selectAssumptionCards(m.store.getState())).toEqual([]);
    act(() => m.store.getState().changeOccasion('new'));
    const s = m.store.getState();
    expect(selectProject(s).answers.windowGeneration).toBe('triple');
    expect(selectAssumptionCards(s).map((d) => d.id).sort()).toEqual(['heating', 'windows']);
    expect(selectOpenDoubts(s).map((d) => d.id)).toContain('ventilation');
    expect(selectProject(s).answers.ventilation).toBe('exhaust');
  });
});

// ───────────────────────────── Parcours guidé ─────────────────────────────

/** Planche « sans titres » : parcours guidé ; plan accepté, toiture et plancher bas répondus. */
async function guided(patch?: (doc: PlanDocument) => void): Promise<Mounted> {
  const m = await mount();
  await drop(m, await plancheDoc('planche_sans_titres', patch));
  expect(m.store.getState().step).toBe('read');
  act(() => m.store.getState().setProposalMode('replace'));
  act(() => m.store.getState().acceptProposal());
  expect(selectProject(m.store.getState()).model.storeys.length).toBeGreaterThan(0);
  act(() => m.store.getState().setTop({ kind: 'flat-roof' }));
  act(() => m.store.getState().setBottom('slab-on-ground'));
  return m;
}

describe('parcours guidé, bâtiment neuf : la même règle', () => {
  it('« Bâtiment neuf » répondu : triple vitrage, PAC air/eau, eau chaude par la PAC, ballon dans le volume chauffé, double flux Zehnder ; montrés et modifiables', async () => {
    const m = await guided();
    act(() => m.store.getState().answer({ occasion: 'new' }));
    const a = selectProject(m.store.getState()).answers;
    expect(a).toMatchObject({ windowGeneration: 'triple', heatGenerator: 'heat-pump-air', hotWater: 'with-heating', hotWaterStorageInside: true, ventilation: 'balanced-hr' });
    expect(a.ventilationUnit).toMatch(/^Zehnder ComfoAir Q\d+$/);
    expect(a.ventilationFlow).toBeGreaterThan(0);
    for (const k of ['windowGeneration', 'heatGenerator', 'hotWater', 'ventilation', 'ventilationUnit']) expect(isNewBuildAssumed(a, k), k).toBe(true);
    // Note de visite « fenêtres » : l'hypothèse dite, avec « Modifier ».
    act(() => m.store.getState().openQuestion('windows'));
    expect(q('q-assumed').getAttribute('data-assumption')).toBe('windows');
    expect(q('trust', q('q-assumed')).getAttribute('data-assumed')).toBe('new-build');
    act(() => m.store.getState().openQuestion('ventilation'));
    expect(txt(q('q-assumed'))).toMatch(/Zehnder ComfoAir Q\d+ · \d+ m³\/h · 90 %/);
    // Résultat : le groupe des hypothèses, une ligne par donnée supposée, « Modifier » ouvre la carte.
    act(() => m.store.getState().goTo('result'));
    const rows = all('guided-assumption').map((r) => r.getAttribute('data-field'));
    expect(rows).toEqual(expect.arrayContaining(['glazing', 'heating', 'hotWater', 'ventilation']));
    await click(q('guided-assumption-edit', document.querySelector<HTMLElement>('[data-testid="guided-assumption"][data-field="ventilation"]')!));
    expect(has('assumption-dialog')).toBe(true);
    // Exports : les mêmes valeurs, marquées hypothèses de construction neuve.
    const dossier = dossierNow(m);
    expect(dossier.assumptions.some((x) => x.group === 'new-build' && x.key === 'proposed:ventilationUnit')).toBe(true);
  });

  it('choisir une autre réponse sur la note de visite la rend « vous »', async () => {
    const m = await guided();
    act(() => m.store.getState().answer({ occasion: 'new' }));
    act(() => m.store.getState().answer({ windowGeneration: 'double-lowe' }));
    const a = selectProject(m.store.getState()).answers;
    expect(a.windowGeneration).toBe('double-lowe');
    expect(isNewBuildAssumed(a, 'windowGeneration')).toBe(false);
    // Plus rien de supposé pour les fenêtres : ni note « hypothèse », ni ligne dans les hypothèses du résultat.
    act(() => m.store.getState().openQuestion('windows'));
    expect(has('q-assumed')).toBe(false);
    act(() => m.store.getState().goTo('result'));
    expect(document.querySelector('[data-testid="guided-assumption"][data-field="glazing"]')).toBeNull();
  });

  it('re-choisir « Double flux » sur la note : seul le système devient « vous » ; appareil, débit, rendement, puissance restent supposés, montrés, modifiables', async () => {
    const m = await guided();
    act(() => m.store.getState().answer({ occasion: 'new' }));
    act(() => m.store.getState().openQuestion('ventilation'));
    await click(q('q-ventilation').querySelector<HTMLElement>('[data-value="balanced-hr"]')!);
    const a = selectProject(m.store.getState()).answers;
    expect(a.ventilation).toBe('balanced-hr');
    expect(isNewBuildAssumed(a, 'ventilation')).toBe(false);
    for (const k of ['ventilationUnit', 'ventilationFlow', 'heatRecovery', 'fanPower', 'airtightness']) expect(isNewBuildAssumed(a, k), k).toBe(true);
    // La note de visite reste, avec l'appareil supposé et son « Modifier ».
    expect(q('q-assumed').getAttribute('data-assumption')).toBe('ventilation');
    expect(txt(q('q-assumed'))).toMatch(/Zehnder ComfoAir Q\d+ · \d+ m³\/h · 90 %/);
    await click('q-assumed-edit');
    expect(has('assumption-dialog')).toBe(true);
    act(() => m.store.getState().openAssumption(null));
    // Résultat : la ligne de ventilation reste dans les hypothèses, avec « Modifier ».
    act(() => m.store.getState().goTo('result'));
    const vent = document.querySelector<HTMLElement>('[data-testid="guided-assumption"][data-field="ventilation"]');
    expect(vent).not.toBeNull();
    expect(has('guided-assumption-edit', vent!)).toBe(true);
    // L'appareil, le débit, le rendement et la puissance restent supposés : la ligne n'est pas « vous » seule, elle dit
    // ses deux bases (« vous + hypothèse »).
    expect(trustOf(vent!)).toBe('user');
    expect(q('trust', vent!).getAttribute('data-also')).toBe('assumption');
  });

  it('autre générateur répondu sur la note : l’eau chaude et le ballon restent supposés, montrés et modifiables ; le générateur est « vous »', async () => {
    const m = await guided();
    act(() => m.store.getState().answer({ occasion: 'new' }));
    act(() => m.store.getState().openQuestion('heating'));
    await click(q('q-generator').querySelector<HTMLElement>('[data-value="gas-condensing"]')!);
    const a = selectProject(m.store.getState()).answers;
    expect(a.heatGenerator).toBe('gas-condensing');
    expect(a.proposed?.['heatGenerator']).toBeUndefined();
    expect(isNewBuildAssumed(a, 'hotWater')).toBe(true);
    expect(isNewBuildAssumed(a, 'hotWaterStorageInside')).toBe(true);
    // Émission et températures d'une pompe à chaleur : retirées (à choisir), pas laissées supposées pour un gaz.
    expect(a.heatEmission ?? null).toBeNull();
    expect(selectAssumptionCards(m.store.getState()).map((c) => c.id)).toContain('heating');
    // Note du chauffage : le générateur est le vôtre, plus rien n'y est supposé ; celle de l'eau chaude reste.
    expect(has('q-assumed')).toBe(false);
    act(() => m.store.getState().openQuestion('hotWater'));
    expect(q('q-assumed').getAttribute('data-assumption')).toBe('heating');
    act(() => m.store.getState().goTo('result'));
    const water = document.querySelector<HTMLElement>('[data-testid="guided-assumption"][data-field="hotWater"]');
    expect(water).not.toBeNull();
    expect(has('guided-assumption-edit', water!)).toBe(true);
    // Étiquettes : l'eau chaude supposée reste « hypothèse », le générateur répondu est « vous ».
    expect(trustOf(water!)).toBe('assumption');
    expect(trustOf(document.querySelector<HTMLElement>('[data-testid="guided-assumption"][data-field="heating"]')!)).toBe('user');
  });

  it('re-choisir la pompe à chaleur supposée : l’eau chaude n’est pas confirmée à la place de l’utilisateur', async () => {
    const m = await guided();
    act(() => m.store.getState().answer({ occasion: 'new' }));
    act(() => m.store.getState().answer({ heatGenerator: 'heat-pump-air' }));
    const a = selectProject(m.store.getState()).answers;
    expect(a.proposed?.['heatGenerator']).toBeUndefined();
    for (const k of ['hotWater', 'hotWaterStorageInside', 'heatEmission', 'emissionTemps']) expect(isNewBuildAssumed(a, k), k).toBe(true);
    expect(selectAssumptionCards(m.store.getState()).map((c) => c.id)).toContain('heating');
  });

  it('la question « neuf ou existant » vient avec la toiture et le plancher bas, avant le résultat', async () => {
    const m = await guided();
    act(() => m.store.getState().openQuestion('closure'));
    expect(has('q-closure-occasion')).toBe(true);
  });

  it('cartouche lu « neuf » (autorisation de bâtir) : le type de preuve est repris de la planche, comme proposition, et la règle s’applique', async () => {
    const m = await guided((d) => {
      d.reading!.titleBlock!.occasion = { value: 'new', confidence: 0.9, evidence: [{ source: 'title-block' }] };
    });
    const a = selectProject(m.store.getState()).answers;
    expect(a.occasion).toBe('new');
    expect(a.proposed?.['occasion']).toBeDefined();
    // UNE règle pour les deux parcours (engine `newBuildSettled`) : sur cette planche, le parcours automatique poserait
    // la question « neuf ou existant » ; le parcours guidé n'applique donc pas encore la règle, il montre la réponse
    // lue, à confirmer.
    const s = m.store.getState();
    expect(newBuildSettled(selectReading(s).reading, selectProject(s), selectProjectDocuments(s).flatMap((d) => d.doc.sheets), 'fr')).toBe(false);
    expect(a.windowGeneration ?? null).toBeNull();
    // Sur l'écran de la question indispensable, la réponse lue est montrée et se confirme d'un geste : elle devient la vôtre.
    act(() => m.store.getState().openQuestion('closure'));
    expect(q('q-closure-occasion').querySelector('[data-value="new"]')!.getAttribute('aria-pressed')).toBe('true');
    await click(q('q-closure-occasion').querySelector<HTMLElement>('[data-value="new"]')!);
    expect(selectProject(m.store.getState()).answers.proposed?.['occasion']).toBeUndefined();
    expect(isNewBuildAssumed(selectProject(m.store.getState()).answers, 'ventilation')).toBe(true);
  });

  it('bâtiment existant : parcours guidé inchangé (aucune hypothèse)', async () => {
    const m = await guided();
    act(() => m.store.getState().answer({ occasion: 'existing' }));
    const a = selectProject(m.store.getState()).answers;
    expect(a.windowGeneration).toBeNull();
    expect(a.heatGenerator).toBeNull();
    expect(a.ventilation).toBeNull();
    expect(selectAssumptionCards(m.store.getState())).toEqual([]);
    act(() => m.store.getState().goTo('result'));
    expect(has('guided-assumptions')).toBe(false);
  });
});

// ───────────────────────────── Raccords du parcours guidé (construction neuve) ─────────────────────────────

describe('parcours guidé, construction neuve : raccords avec le moteur', () => {
  const answersOf = (m: Mounted) => selectProject(m.store.getState()).answers;

  it('« Bâtiment neuf » répondu avant que An soit connue : appareil et débit supposés dès que An l’est', async () => {
    const m = await mount();
    await drop(m, await plancheDoc('planche_sans_titres'));
    act(() => m.store.getState().answer({ occasion: 'new' }));
    expect(answersOf(m).ventilationUnit ?? null).toBeNull();
    act(() => m.store.getState().setProposalMode('replace'));
    act(() => m.store.getState().acceptProposal());
    const p = selectProject(m.store.getState());
    expect(deriveSheets(p, 'fr').totals.an).toBeGreaterThan(0);
    const a = p.answers;
    expect(a.ventilation).toBe('balanced-hr');
    expect(a.ventilationUnit).toMatch(/^Zehnder ComfoAir Q\d+$/);
    expect(a.ventilationFlow).toBeGreaterThan(0);
    for (const k of ['ventilationUnit', 'ventilationFlow', 'heatRecovery', 'fanPower']) expect(isNewBuildAssumed(a, k), k).toBe(true);
  });

  it('les types de fenêtres reçoivent les valeurs d’usage du triple vitrage ; le guide ne dit plus « à traduire »', async () => {
    const m = await guided();
    act(() => m.store.getState().answer({ occasion: 'new' }));
    const p = selectProject(m.store.getState());
    expect(p.model.windowTypes.length).toBeGreaterThan(0);
    for (const w of p.model.windowTypes) {
      expect(w.ug).toMatchObject({ value: 0.5, from: 'default', assumption: 'new-build' });
      expect(w.uf).toMatchObject({ value: 1, from: 'default' });
      expect(w.g).toMatchObject({ value: 0.5, from: 'default' });
    }
    const guide = buildGuide(deriveSheets(p, 'fr'), p, 'fr');
    const gen = guide.flatMap((s) => s.items).find((i) => i.key === 'windows.generation')!;
    expect(gen.note).not.toMatch(/À traduire/);
    expect(gen.assumption).toBe('new-build');
  });

  it('neuf → existant : les valeurs posées par la règle quittent les fenêtres, la question du vitrage revient', async () => {
    const m = await guided();
    act(() => m.store.getState().answer({ occasion: 'new' }));
    act(() => m.store.getState().changeOccasion('existing'));
    const p = selectProject(m.store.getState());
    for (const w of p.model.windowTypes) {
      expect(w.ug ?? null).toBeNull();
      expect(w.g ?? null).toBeNull();
    }
    expect(selectOpenDoubts(m.store.getState()).some((d) => d.id === 'windows')).toBe(true);
  });

  it('résultat du parcours guidé : les hypothèses de construction neuve sont dites « hypothèse · construction neuve », jamais « défaut »', async () => {
    const m = await guided();
    act(() => m.store.getState().answer({ occasion: 'new' }));
    act(() => m.store.getState().goTo('result'));
    for (const key of ['remaining.heating', 'remaining.ventilationUnit', 'remaining.heatRecovery', 'remaining.hotWater']) {
      const it = document.querySelector<HTMLElement>(`[data-testid="guide-item"][data-key="${key}"]`);
      expect(it, key).not.toBeNull();
      expect(it!.querySelector('[data-testid="tag-newbuild"]'), key).not.toBeNull();
      expect(txt(it!)).toMatch(/hypothèse · construction neuve/);
      expect(txt(it!)).toMatch(/Hypothèse de construction neuve|certificat/);
    }
  });
});

describe('parcours guidé, bâtiment neuf : les valeurs du vitrage arrivent dans le guide et le relevé', () => {
  it('Ug saisi sur la note « Fenêtres » : Ug « vous », Uf et g supposés, dans le guide et le CSV ; la note garde son hypothèse', async () => {
    const m = await guided();
    act(() => m.store.getState().answer({ occasion: 'new' }));
    act(() => m.store.getState().openQuestion('windows'));
    await click('q-assumed-edit');
    // Types sans géométrie : aucune largeur de cadre n'y serait gardée, le champ n'est pas offert.
    expect(has('windows-frame')).toBe(false);
    const ug = q('windows-ug') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(ug, '0,7');
      ug.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('assumption-save');
    const p = selectProject(m.store.getState());
    const sheets = deriveSheets(p, 'fr');
    const windows = buildGuide(sheets, p, 'fr').find((s) => s.key === 'windows')!;
    const rows = windows.tables.flatMap((t) => t.rows);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.note).toContain('Ug 0,70 (vous)');
      expect(r.note).toMatch(/Uf 1,00 \(hypothèse\)/);
      expect(r.note).toMatch(/g 0,50 \(hypothèse\)/);
    }
    expect(sheetsToCsv(sheets, p, 'fr')).toContain('Ug 0,70 (vous)');
    // La note de visite garde son hypothèse (Uf, g, triple vitrage) et son « Modifier ».
    act(() => m.store.getState().openQuestion('windows'));
    expect(q('q-assumed').getAttribute('data-assumption')).toBe('windows');
  });
});
