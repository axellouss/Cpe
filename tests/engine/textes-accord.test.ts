/**
 * Textes du moteur et des exports : vrai accord singulier / pluriel (jamais « (s) », « (en) », « ligne(s) »), et une
 * seule fois la même demande pour un « béton » de mur. Données SYNTHÉTIQUES.
 */
import { describe, expect, it } from 'vitest';
import type { ReadComposition } from '../../src/core/reading';
import type { Finding } from '../../src/core/types';
import { countedText, findingText } from '../../src/engine';
import { constructionFromComposition } from '../../src/engine/materials';
import '../../src/export';
import { knownKeys, t } from '../../src/i18n';

const WRITTEN_PLURAL = /[A-Za-zÀ-ÿ]\((?:s|e|es|en|n|r|nt|x)\)|Raum\/Räume/;
const OWN_PREFIXES = ['finding.', 'doubt.', 'auto.', 'engine.', 'export.'];

describe('accord singulier / pluriel', () => {
  for (const lang of ['fr', 'de'] as const) {
    it(`${lang} : aucun pluriel écrit entre parenthèses dans les textes du moteur et des exports`, () => {
      const bad = knownKeys(lang)
        .filter((k) => OWN_PREFIXES.some((p) => k.startsWith(p)))
        .filter((k) => WRITTEN_PLURAL.test(t(lang, k)));
      expect(bad).toEqual([]);
    });

    it(`${lang} : chaque forme au singulier a sa forme au pluriel, avec les mêmes variables`, () => {
      const keys = new Set(knownKeys(lang));
      for (const k of keys) {
        if (!k.endsWith('.one')) continue;
        const base = k.slice(0, -4);
        expect(keys.has(base), base).toBe(true);
        const vars = (x: string): string[] => [...x.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
        expect(vars(t(lang, k)), k).toEqual(vars(t(lang, base)));
      }
    });
  }

  it('contrôle : singulier pour 1, pluriel au-delà, en français et en allemand', () => {
    const f = (count: number): Finding => ({ code: 'rooms.needReview', severity: 'warn', params: { count } });
    expect(findingText(f(1), 'fr')).toBe('1 pièce à trancher : comptée dans An ou non ? Touchez-la sur le plan.');
    expect(findingText(f(3), 'fr')).toBe('3 pièces à trancher : comptées dans An ou non ? Touchez-les sur le plan.');
    expect(findingText(f(1), 'de')).toMatch(/^1 Raum noch/);
    expect(findingText(f(2), 'de')).toMatch(/^2 Räume noch/);
  });

  it('question des menuiseries et note du sous-sol : accord du nombre', () => {
    expect(countedText('fr', 'doubt.windows.question', { count: 1 })).toMatch(/^Menuiseries \(1 type\)/);
    expect(countedText('fr', 'doubt.windows.question', { count: 6 })).toMatch(/^Menuiseries \(6 types\)/);
    expect(countedText('de', 'doubt.windows.question', { count: 1 })).toMatch(/^Fenster \(1 Typ\)/);
    expect(countedText('de', 'doubt.windows.question', { count: 6 })).toMatch(/^Fenster \(6 Typen\)/);
    expect(countedText('fr', 'auto.note.basementRooms', { name: 'Sous-sol', count: 1 })).toContain('1 pièce chauffée lue');
    expect(countedText('de', 'auto.note.basementRooms', { name: 'Keller', count: 2 })).toContain('2 beheizte Räume gelesen');
  });
});

describe('« béton » dans un mur : une seule demande', () => {
  const wall = (doubt: string | null): ReadComposition => ({
    id: 'w',
    element: 'external-wall',
    layers: [
      { raw: '24cm Béton', label: 'Béton', material: 'beton', thicknessCm: 24, counted: true, doubt },
      { raw: '20cm Isolation type EPS', label: 'Isolation type EPS', material: 'eps', thicknessCm: 20, counted: true },
    ],
    occurrences: [],
    confidence: 0.8,
  });

  it('le lecteur a déjà posé la question : le moteur ne la répète pas', () => {
    const c = constructionFromComposition(wall('« Béton » : blocs de béton ou béton armé coulé ?'), { id: 'c', lang: 'fr' });
    const doubt = c.layers![0]!.doubt ?? '';
    expect(doubt).toBe('« Béton » : blocs de béton ou béton armé coulé ?');
    expect(doubt.match(/coulé/g)).toHaveLength(1);
  });

  it('lecture sans doute (autre lecteur) : le moteur pose la question, une fois', () => {
    const c = constructionFromComposition(wall(null), { id: 'c', lang: 'de' });
    expect(c.layers![0]!.doubt).toBe('„Beton“ in einer Wand: Ortbeton oder Steine?');
  });
});
