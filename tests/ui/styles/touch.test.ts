/**
 * Cibles tactiles du parcours automatique : 44 px au doigt ET sur écran étroit, posées dans la DERNIÈRE feuille
 * chargée pour l'emporter sur les tailles « small » des écrans (boutons des cartes, liens d'action, étapes de la
 * barre, pastille des questions, langue, annuler / rétablir).
 */
import { describe, expect, it } from 'vitest';

interface FsLike {
  readFileSync(path: string | URL): Uint8Array;
}
const fsModule = 'node:fs';
const fs = (await import(/* @vite-ignore */ fsModule)) as FsLike;
const read = (path: string): string =>
  new TextDecoder().decode(fs.readFileSync(new URL(`../../../${path}`, import.meta.url))).replace(/\/\*[\s\S]*?\*\//g, '');

describe('cibles tactiles de 44 px', () => {
  const index = read('src/styles/index.css');
  const imports = [...index.matchAll(/@import '\.\/([\w-]+\.css)'/g)].map((m) => m[1]!);
  const last = imports[imports.length - 1]!;
  const css = read(`src/styles/${last}`);
  const at = css.lastIndexOf('@media (pointer: coarse), (max-width: 720px)');

  it('sont posées au doigt et sur écran étroit, dans la dernière feuille chargée', () => {
    expect(at).toBeGreaterThan(0);
  });

  it('couvrent les cartes, les liens d’action, la barre du haut et le dossier', () => {
    const block = css.slice(at);
    for (const sel of ['.dcard .btn', '.doubts .btn--small', '.link-btn', '.doubt-chip', '.lang__btn', '.topbar .btn--icon', '.steps--auto .steps__button', '.dossier .btn--small', '.overview .btn--small']) {
      expect(block, sel).toContain(sel);
    }
    expect(block).toContain('min-height: 44px');
    expect(block).toContain('min-width: 44px');
  });
});
