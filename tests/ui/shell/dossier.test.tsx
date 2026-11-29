// @vitest-environment jsdom
/**
 * Dossier en UN seul parcours, avec le vrai moteur sur les planches synthétiques (données inventées) :
 * chiffres clés avec leur confiance (la même que sur l'écran « lu »), questions et hypothèses repliées avec un seul
 * total, feuilles de LuxEeB-Tool repliées dans leur ordre avec résumé, compteurs, lignes à saisir, coches et blocs à
 * coller ; plus de second inventaire « tableaux à copier » ; le dossier imprimable laisse toujours un fichier.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHEETS_625 } from '../../../src/core/cpe';
import type { PlanDocument } from '../../../src/core/types';
import { App } from '../../../src/ui/shell';
import { lineTrust } from '../../../src/ui/shell/components/DossierExtras';
import { DOSSIER_MESSAGES } from '../../../src/ui/shell/messages-dossier';
import { selectMarks } from '../../../src/ui/shell/store';
import { documentFromTruth } from '../../engine/auto-planche';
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
  const PlanEditor = () => React.createElement('div', { 'data-testid': 'stub-editor' });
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

const q = (testId: string, scope: ParentNode = document): HTMLElement => {
  const el = scope.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`élément introuvable : ${testId}`);
  return el;
};
const all = (testId: string, scope: ParentNode = document): HTMLElement[] => Array.from(scope.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`));
const has = (testId: string): boolean => document.querySelector(`[data-testid="${testId}"]`) !== null;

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

async function toOverview(name: PlancheName = 'planche_A1_archicad'): Promise<Mounted> {
  const doc = documentFromTruth(structuredClone((await TRUTHS[name]()).default) as Truth) as PlanDocument;
  readers.documents.set(doc.fileName, doc);
  const m = await mount();
  await act(async () => {
    await m.store.getState().ingestFiles([{ name: doc.fileName, arrayBuffer: async () => new ArrayBuffer(4) }]);
  });
  expect(m.store.getState().step).toBe('overview');
  return m;
}

async function toDossier(name?: PlancheName): Promise<Mounted> {
  const m = await toOverview(name);
  act(() => m.store.getState().goTo('dossier'));
  expect(has('dossier-sheets')).toBe(true);
  return m;
}

const pillCount = (sheet: HTMLElement): number => {
  const pill = sheet.querySelector('.pill--assumption');
  return pill ? Number((pill.textContent ?? '').replace(/\D+/g, '')) : 0;
};

beforeEach(() => {
  readers.documents.clear();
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

/**
 * Classe de performance ESTIMÉE par l'outil dans un texte (« Classe de performance énergétique : B », « classe
 * d'isolation thermique B », « Energieeffizienzklasse A »). Le libellé de l'option d'étanchéité de LuxEeB-Tool
 * (« classe A+ ou A avec ventilation », « Klasse A+ oder A mit Lüftung ») n'est pas une classe estimée : il est
 * retiré avant la recherche.
 */
const LUXEEB_AIRTIGHTNESS_OPTION = /classe A\+ ou A avec ventilation|Klasse A\+ oder A mit Lüftung/gi;
// Mot « classe » / « Klasse » (aussi en capitales, aussi au bout d'un composé : « Energieeffizienzklasse »), jusqu'à
// quatre mots ou une parenthèse (« (estimée) »), un séparateur facultatif (« : », « = », tiret), puis une lettre de
// classe EN CAPITALE A à I, seule (« A+ » compris) : « classe de vitrage à choisir » ne compte pas.
const ESTIMATED_CLASS = /(?:\b[Cc]lasse|CLASSE|[Kk]lasse|KLASSE)(?:[\s'’]+[\p{L}-]+|\s*\([^)]{0,30}\)){0,4}\s*[:=—–-]?\s*[A-I](?:\+|(?![\p{L}\d]))/u;
function estimatedClassIn(text: string): string | null {
  return ESTIMATED_CLASS.exec(text.replace(LUXEEB_AIRTIGHTNESS_OPTION, ''))?.[0] ?? null;
}

describe('règle « aucune classe estimée à l’écran »', () => {
  it.each([
    'Classe de performance énergétique : B',
    'classe d’isolation thermique B',
    "classe d'isolation thermique : C",
    'classe énergétique A+',
    'Classe A',
    'Energieeffizienzklasse A',
    'Wärmeschutzklasse B',
    'Klasse C',
    'Effizienzklasse: D',
    'Classe de Performance Énergétique : B',
    'Classe énergétique (estimée) : B',
    'Classe énergétique — B',
    'CLASSE B',
    'Effizienzklasse = C',
    'Gesamtenergieeffizienzklasse (geschätzt): B',
  ])('attrape « %s »', (text) => {
    expect(estimatedClassIn(`Résultat. ${text}. Fin`)).not.toBeNull();
  });

  it.each([
    'Classe A+ ou A avec ventilation (n50 = 0,6)',
    'Option « classe A+ ou A avec ventilation » (n50 = 0,6)',
    'Option „Klasse A+ oder A mit Lüftung“ (n50 = 0,6)',
    'Le passeport officiel et ses classes sortent de LuxEeB-Tool',
    'Plan2CPE n’estime aucune classe.',
    'classe de vitrage à choisir dans l’outil',
    'classe de vitrage a choisir',
    'Klasse für die Dämmung wählen',
    'Les classes sortent de LuxEeB-Tool',
    'Classe du local : Habitation',
  ])('laisse passer « %s »', (text) => {
    expect(estimatedClassIn(text)).toBeNull();
  });

  it('le libellé d’option retiré, une vraie classe à côté est encore attrapée', () => {
    expect(estimatedClassIn('Classe A+ ou A avec ventilation (n50 = 0,6) · Classe de performance énergétique : B')).not.toBeNull();
  });
});

describe('confiance d’une ligne', () => {
  it('mesurée avec une part supposée : « lu · dont n valeur supposée », jamais « hypothèse » pour toute la ligne', () => {
    expect(lineTrust([{ text: '1,20', from: 'plan', confidence: 0.7 }, { text: '0,50', from: 'default', confidence: 0 }])).toEqual({ trust: 'read', assumed: 1 });
    expect(lineTrust([{ text: '0,50', from: 'default', confidence: 0 }, { text: '1,0', from: 'estimate', confidence: 0 }])).toEqual({ trust: 'assumption', assumed: 0 });
    expect(lineTrust([{ text: 'x', from: 'plan', confidence: 0.9 }])).toEqual({ trust: 'crossChecked', assumed: 0 });
    expect(lineTrust([{ text: '', from: null, confidence: null }])).toEqual({ trust: 'missing', assumed: 0 });
  });
});

describe.each(['planche_A1_archicad', 'planche_A2_de_titres_dessus', 'planche_2pages'] as const)('%s — dossier en un seul parcours', (name) => {
  it('chiffres clés, plis, feuilles repliées dans l’ordre de l’outil, un seul total d’hypothèses, aucun doublon', async () => {
    await toDossier(name);
    // Chiffres clés : An, Ve, A, fenêtres, A/Ve, chacun avec sa confiance.
    expect(all('dossier-figure').map((f) => f.getAttribute('data-key'))).toEqual(['an', 've', 'envelope', 'windows', 'aOverVe']);
    for (const f of all('dossier-figure')) expect(f.querySelector('[data-testid="trust"]')).not.toBeNull();

    // Feuilles dans l'ordre de LuxEeB-Tool, toutes repliées, chacune avec son résumé en une ligne.
    const order = SHEETS_625.map((s) => s.key as string);
    const sheets = all('dossier-sheet');
    const shown = sheets.map((s) => order.indexOf(s.getAttribute('data-sheet')!));
    expect(shown.length).toBeGreaterThan(8);
    expect([...shown].sort((a, b) => a - b)).toEqual(shown);
    for (const s of sheets) {
      expect((s as HTMLDetailsElement).open, s.getAttribute('data-sheet')!).toBe(false);
      expect(q('sheet-summary', s).textContent!.trim().length).toBeGreaterThan(0);
    }

    // Un seul total : la somme des pastilles « hypothèses » des feuilles = le titre du pli « à vérifier ».
    const total = sheets.reduce((sum, s) => sum + pillCount(s), 0);
    if (has('dossier-assumptions')) {
      const title = q('dossier-assumptions').querySelector('summary')!.textContent!;
      expect(Number(title.replace(/\D+/g, ''))).toBe(total);
      expect(q('dossier-assumptions').textContent).toContain('Valeurs d’usage ou lectures peu sûres : vérifiez-les avant de signer.');
      expect((q('dossier-assumptions') as HTMLDetailsElement).open).toBe(false);
    } else {
      expect(total).toBe(0);
    }

    // Plus de second inventaire : l'ancien guide (tableaux « Feuille par feuille » + « Tableaux à copier ») a disparu.
    expect(has('guide-table')).toBe(false);
    expect(has('guide-section')).toBe(false);
    // Couches et fenêtres sont dans leurs feuilles ; le bloc à coller de l'enveloppe aussi.
    expect(document.querySelector('[data-sheet="opaque"] [data-table="layers"]')).not.toBeNull();
    expect(document.querySelector('[data-sheet="windows"] [data-table="windows"]')).not.toBeNull();
    expect(document.querySelector('[data-sheet="envelope"] [data-testid="copy-block"]')).not.toBeNull();
    // Le pied : ce qui reste à faire, jamais de classe.
    expect(q('still-in-luxeeb').textContent).toContain('signés par vous');
    // Jamais de classe de performance estimée (le libellé de l'option d'étanchéité de l'outil n'en est pas une).
    expect(estimatedClassIn(document.body.textContent ?? '')).toBeNull();
  });
});

describe('dossier — confiance cohérente avec l’écran « lu »', () => {
  it('An, Ve et A portent la même confiance dans le dossier que sur l’écran « lu »', async () => {
    const m = await toOverview();
    const onRead = (id: string): string | null => document.querySelector(`[data-testid="field"][data-field="${id}"]`)?.getAttribute('data-trust') ?? null;
    const read = { an: onRead('an'), ve: onRead('ve'), envelope: onRead('envelopeArea') };
    expect(read.envelope).not.toBeNull();
    act(() => m.store.getState().goTo('dossier'));
    const figure = (key: string): string | null => document.querySelector(`[data-testid="dossier-figure"][data-key="${key}"]`)?.getAttribute('data-trust') ?? null;
    expect(figure('envelope')).toBe(read.envelope);
    if (read.an) expect(figure('an')).toBe(read.an);
    if (read.ve) expect(figure('ve')).toBe(read.ve);
  });

  it('une fenêtre mesurée sur le plan avec un vitrage d’usage se dit « lu · dont n valeurs supposées »', async () => {
    await toDossier();
    const row = document.querySelector<HTMLElement>('[data-sheet="windows"] [data-testid="dossier-row"]')!;
    const badge = row.querySelector<HTMLElement>('[data-testid="trust"]')!;
    expect(badge.getAttribute('data-trust')).not.toBe('assumption');
    expect(Number(badge.getAttribute('data-assumed'))).toBeGreaterThan(0);
    // Espaces insécables autour du point : il ne commence ni ne finit une ligne.
    expect(badge.textContent).toMatch(/\u00a0·\u00a0dont \d+ valeurs? supposées?$/);
    expect(badge.textContent).not.toContain('(s)');
  });
});

describe('dossier — saisie, copie, questions ouvertes', () => {
  it('cocher une ligne la marque saisie et fait avancer le compteur de la feuille ; les questions ouvertes restent atteignables', async () => {
    const m = await toDossier();
    const general = document.querySelector<HTMLElement>('[data-sheet="general"]')!;
    const counter = (): string => general.querySelector('.dsheet__state')!.textContent!;
    expect(counter()).toMatch(/saisies : 0\/\d+/);
    await click(q('line-entered', general));
    expect(counter()).toMatch(/saisies : 1\/\d+/);
    expect(Object.keys(selectMarks(m.store.getState()).entered).some((k) => k.startsWith('dossier/general/'))).toBe(true);
    // Chaque ligne remplie se copie.
    expect(all('copy-item', general).length).toBeGreaterThan(3);
    // Questions ouvertes : repliées si nombreuses, mais chacune a son « Répondre ».
    if (has('open-doubts')) {
      await click(q('open-doubt-answer'));
      expect(m.store.getState().step).toBe('doubts');
    }
  });

  it('en allemand : aucun texte du dossier n’a de « (s) » ni de ponctuation française', async () => {
    const m = await toDossier();
    act(() => m.store.getState().setLang('de'));
    const summaries = all('sheet-summary').map((s) => s.textContent ?? '');
    for (const s of summaries) expect(s).not.toMatch(/ : /);
    expect(q('dossier-sheets').textContent).toContain('Tabellen zum Kopieren');
  });
});

describe('dossier imprimable', () => {
  it('ouvre la fenêtre d’impression ET enregistre le fichier : il reste toujours un fichier', async () => {
    await toDossier();
    const created: Blob[] = [];
    const clicks: string[] = [];
    const urlApi = URL as unknown as { createObjectURL: (b: Blob) => string; revokeObjectURL: (u: string) => void };
    const original = { create: urlApi.createObjectURL, revoke: urlApi.revokeObjectURL, open: window.open, click: HTMLAnchorElement.prototype.click };
    urlApi.createObjectURL = (blob: Blob) => {
      created.push(blob);
      return `blob:test-${created.length}`;
    };
    urlApi.revokeObjectURL = () => undefined;
    HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) {
      clicks.push(this.download);
    };
    const opened: string[] = [];
    window.open = ((url: string) => {
      opened.push(url);
      return { addEventListener() {}, focus() {}, print() {} };
    }) as unknown as typeof window.open;
    try {
      await click('download-report');
    } finally {
      urlApi.createObjectURL = original.create;
      urlApi.revokeObjectURL = original.revoke;
      window.open = original.open;
      HTMLAnchorElement.prototype.click = original.click;
    }
    expect(opened).toHaveLength(1);
    expect(clicks).toHaveLength(1);
    expect(clicks[0]).toMatch(/-dossier\.html$/);
    expect(created.every((b) => b.type.startsWith('text/html'))).toBe(true);
    expect(q('toast').textContent).toContain('enregistré');
  });
});

describe('textes du dossier, de l’accueil et de la lecture guidée', () => {
  const fr = DOSSIER_MESSAGES.fr;
  const de = DOSSIER_MESSAGES.de;
  const RAW = import.meta.glob(['../../../src/ui/shell/**/*.ts', '../../../src/ui/shell/**/*.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const code = Object.entries(RAW)
    .filter(([path]) => !path.endsWith('/messages-dossier.ts'))
    .map(([, text]) => text)
    .join('\n');

  it('mêmes clés et mêmes variables en français et en allemand, toutes préfixées « ui. »', () => {
    expect(Object.keys(de).sort()).toEqual(Object.keys(fr).sort());
    const vars = (t: string): string[] => [...t.matchAll(/\{(\w+)\}/g)].map((x) => x[1]!).sort();
    for (const key of Object.keys(fr)) {
      expect(key.startsWith('ui.'), key).toBe(true);
      expect(vars(de[key]!), key).toEqual(vars(fr[key]!));
    }
  });

  it('chaque clé écrite dans le code existe, et chaque clé sert', () => {
    const used = [...code.matchAll(/'(ui\.[A-Za-z0-9_.-]+)'/g)].map((x) => x[1]!);
    for (const key of used) expect(fr, key).toHaveProperty([key]);
    for (const key of Object.keys(fr)) expect(code.includes(`'${key}'`) || code.includes(`'${key.replace(/\.[^.]+$/, '')}`), key).toBe(true);
  });

  it('pas de « (s) », pas de mot français dans l’allemand, pas de classe ni de saisie automatique', () => {
    for (const dict of [fr, de]) for (const [key, text] of Object.entries(dict)) {
      expect(text, key).not.toMatch(/\((s|n|en|e)\)/);
      expect(text.toLowerCase(), key).not.toMatch(/classe énergétique|energieklasse|saisie automatique|automatisch eingetragen/);
    }
    for (const [key, text] of Object.entries(de)) expect(text, key).not.toMatch(/\b(dont|valeur|feuille|planche|vous|à saisir)\b/);
  });
});
