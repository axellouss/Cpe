// @vitest-environment jsdom
/**
 * Balayage des 15 feuilles du dossier après une modification par CHAQUE carte (ventilation, vitrage, chauffage),
 * sur une planche neuve et sur un bâtiment existant : chaque valeur porte sa vraie base. « vous » seulement pour ce
 * que l'utilisateur a touché ; ce qu'il n'a pas touché garde sa base (hypothèse, lu, outil). Le VRAI moteur et le
 * vrai magasin ; seuls les lecteurs sont simulés (vérité des planches synthétiques). Données inventées.
 */
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Dossier, DossierValue } from '../../../src/core/cpe';
import type { PlanDocument } from '../../../src/core/types';
import type { Doubt } from '../../../src/engine';
import { buildDossier } from '../../../src/export';
import { rowTrust } from '../../../src/ui/shell/components/DossierExtras';
import { selectAssumptionCards, selectOpenDoubts, selectProject, selectProjectDocuments, selectReading } from '../../../src/ui/shell/store';
import { documentFromTruth, writeTextsOnPlan } from '../../engine/auto-planche';
import type { Truth } from '../../engine/auto-planche';
import { testStore } from './helpers';
import type { TestStore } from './helpers';

const readers = vi.hoisted(() => ({ documents: new Map<string, unknown>() }));
vi.mock('../../../src/readers', () => ({
  UnsupportedFormatError: class extends Error {},
  readPlanFile: async (f: { name: string }) => structuredClone(readers.documents.get(f.name)),
}));

let current: TestStore | null = null;
afterEach(() => {
  current?.store.getState().dispose();
  current = null;
});

async function read(lang: 'fr' | 'de'): Promise<TestStore> {
  const t = testStore();
  current = t;
  if (lang === 'de') act(() => t.store.getState().setLang('de'));
  const truth = (await import('../../fixtures/pdf/planche/planche_A1_archicad.truth.json')).default as unknown as Truth;
  const doc: PlanDocument = documentFromTruth(structuredClone(truth));
  readers.documents.set(doc.fileName, doc);
  await act(async () => {
    await t.store.getState().ingestFiles([{ name: doc.fileName, arrayBuffer: async () => new ArrayBuffer(4) }]);
  });
  return t;
}

function dossierOf(t: TestStore): Dossier {
  const s = t.store.getState();
  const reading = selectReading(s).reading;
  return buildDossier(selectProject(s), selectProjectDocuments(s).flatMap((x) => x.doc.sheets), s.lang, reading ? { reading } : {});
}

/** Toutes les valeurs du dossier, nommées « feuille.champ » ou « feuille.tableau.ligne.colonne ». */
function values(d: Dossier): Map<string, DossierValue> {
  const out = new Map<string, DossierValue>();
  for (const sec of d.sections) {
    for (const f of sec.fields) out.set(`${sec.key}.${f.key}`, f.value);
    for (const table of sec.tables) for (const row of table.rows) row.cells.forEach((c, i) => out.set(`${sec.key}.${table.key}.${row.id}.${table.columns[i]!.key}`, c));
  }
  return out;
}

/** Saisi ou choisi par l'utilisateur dans les trois cartes (et « existant » quand il l'a répondu). */
// Le système de ventilation et (en neuf) la pompe à chaleur ne sont pas touchés : seuls l'appareil, l'émission, le Ug
// et (en existant) le générateur changé le sont.
const TOUCHED: readonly RegExp[] = [
  /^ventilation\.unit$/,
  /^zones\.zones\.[^.]+\.ventilation$/,
  /^windows\.windows\.[^.]+\.ug$/,
  /^heating\.emission$/,
];

type Answer = (t: TestStore, card: Doubt, value: string, ctx: Parameters<ReturnType<TestStore['store']['getState']>['saveAssumption']>[3]) => void;

async function sweep(lang: 'fr' | 'de', existing: boolean): Promise<Map<string, DossierValue>> {
  const t = await read(lang);
  if (existing) act(() => t.store.getState().changeOccasion('existing'));
  const find = (id: string): Doubt => {
    const s = t.store.getState();
    const d = (existing ? selectOpenDoubts(s) : selectAssumptionCards(s)).find((x) => x.id === id);
    if (!d) throw new Error(`carte introuvable : ${id}`);
    return d;
  };
  const answer: Answer = (st, card, value, ctx) => act(() => (existing ? st.store.getState().answerDoubt(card, value, undefined, ctx) : st.store.getState().saveAssumption(card, value, undefined, ctx)));
  answer(t, find('ventilation'), 'balanced-hr', { ventilation: { ventilationUnit: existing ? 'Centrale Exemple 200' : 'Zehnder ComfoAir Q450' } });
  answer(t, find('windows'), 'confirm', { windows: { ug: 0.6, uf: null } });
  answer(t, find('heating'), existing ? 'gas-condensing' : 'heat-pump-air', { heating: { heatEmission: 'radiators' } });
  const a = selectProject(t.store.getState()).answers;
  expect(a.heatEmission).toBe('radiators');
  return values(dossierOf(t));
}

describe('balayage : après les trois cartes, chaque valeur des 15 feuilles porte sa vraie base', () => {
  for (const lang of ['fr', 'de'] as const) {
    for (const existing of [false, true]) {
      it(`${existing ? 'bâtiment existant' : 'construction neuve'} (${lang}) : « vous » seulement pour ce qui a été touché`, async () => {
        const all = await sweep(lang, existing);
        const touched = (path: string): boolean => TOUCHED.some((r) => r.test(path)) || (existing && (path === 'general.occasion' || path === 'heating.generator'));
        const mine = [...all].filter(([, v]) => v.text !== '' && v.basis === 'user').map(([k]) => k);
        // Rien d'autre n'est « vous » : ni l'eau chaude, ni les températures, ni le ballon, ni Uf/g/cadre, ni 24 h, ni le débit.
        expect(mine.filter((k) => !touched(k))).toEqual([]);
        // Ce qui a été touché est « vous ».
        for (const k of ['ventilation.unit', 'heating.emission', ...(existing ? ['heating.generator'] : [])]) expect(all.get(k)?.basis, k).toBe('user');
        // Non touchés : le système de ventilation et, en neuf, la pompe à chaleur gardent leur base (lu ou hypothèse).
        for (const k of ['ventilation.kind', ...(existing ? [] : ['heating.generator'])]) expect(all.get(k)?.basis, k).not.toBe('user');
        const ug = [...all].filter(([k]) => /^windows\.windows\.[^.]+\.ug$/.test(k));
        expect(ug.length).toBeGreaterThan(0);
        for (const [k, v] of ug) expect(v.basis, k).toBe('user');
        // Uf vidé : vide ; le Uw, qui ne peut plus être pré-calculé, aussi.
        for (const [k, v] of [...all].filter(([k]) => /^windows\.windows\.[^.]+\.(uf|uw)$/.test(k))) expect(v.text, k).toBe('');
        // Constantes et options de l'outil : « outil ».
        expect(all.get('ventilation.hours')?.basis).toBe('tool');
        expect(all.get('other.regulation')?.basis).toBe('tool');
        if (!existing) {
          // Construction neuve : ce qui n'a pas été touché reste une hypothèse.
          for (const k of ['ventilation.flow', 'ventilation.recovery', 'ventilation.power', 'hotWater.hotWater', 'hotWater.storageInside']) expect(all.get(k)?.basis, k).toBe('usage');
          // Émission changée en radiateurs : le régime 35/28 d'un plancher chauffant n'est plus supposé (à saisir).
          expect(all.get('heating.temps')?.text ?? '').toBe('');
          for (const [k, v] of [...all].filter(([k]) => /^windows\.windows\.[^.]+\.(g|frame|psi)$/.test(k))) expect(v.basis, k).toBe('usage');
        }
      });
    }
  }

  it('feuille 4 : chaque ligne dit ses bases réelles (dimensions lues, Ug « vous », valeurs supposées comptées)', async () => {
    const t = await read('fr');
    const card = selectAssumptionCards(t.store.getState()).find((x) => x.id === 'windows')!;
    act(() => t.store.getState().saveAssumption(card, 'confirm', undefined, { windows: { ug: 0.6, uf: null } }));
    const table = dossierOf(t).sections.find((s) => s.key === 'windows')!.tables[0]!;
    expect(table.rows.length).toBeGreaterThan(0);
    for (const row of table.rows) {
      const trust = rowTrust(table, row.cells);
      expect(trust.trust).toBe('read');
      expect(trust.also).toEqual(['user']);
      expect(trust.assumed).toBeGreaterThan(0);
    }
  });
});

describe('feuille 4, vitrage contredit par la planche : rien d’inventé', () => {
  for (const [lang, text] of [['fr', 'Double vitrage'], ['de', 'Zweifachverglasung']] as const) {
    it(`« ${text} » écrit (${lang}) : ni type de fenêtre ni nombre de champs vitrés supposés, le reste dit dans la langue`, async () => {
      const t = testStore();
      current = t;
      if (lang === 'de') act(() => t.store.getState().setLang('de'));
      const truth = (await import('../../fixtures/pdf/planche/planche_A1_archicad.truth.json')).default as unknown as Truth;
      const doc: PlanDocument = writeTextsOnPlan(documentFromTruth(structuredClone(truth)), [{ text }], lang);
      readers.documents.set(doc.fileName, doc);
      await act(async () => {
        await t.store.getState().ingestFiles([{ name: doc.fileName, arrayBuffer: async () => new ArrayBuffer(4) }]);
      });
      expect(selectOpenDoubts(t.store.getState()).some((d) => d.id === 'windows')).toBe(true);
      const all = values(dossierOf(t));
      const cells = (col: string) => [...all].filter(([k]) => new RegExp(`^windows\\.windows\\.[^.]+\\.${col}$`).test(k)).map(([, v]) => v);
      expect(cells('panes').length).toBeGreaterThan(0);
      for (const v of [...cells('type'), ...cells('panes')]) expect(v.text).toBe('');
      expect(cells('type')[0]!.doubt).toBe(lang === 'de' ? 'Fenstertyp und Scheibenzahl einzutragen (je nach Fenster)' : 'Type de fenêtre et nombre de champs vitrés à saisir (selon la fenêtre)');
      for (const v of cells('ug')) expect(v.text).toBe('');
      // Aucun texte français dans un dossier allemand (l'ancienne raison « Déduit de la largeur seule »).
      if (lang === 'de') expect(JSON.stringify([...all.values()])).not.toContain('Déduit');
    });
  }
});
