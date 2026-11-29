/**
 * Règle de prudence P4 : un nombre en m³/h n'est le débit de l'INSTALLATION que si la ligne le dit de l'installation
 * entière. Lignes inventées.
 */
import { describe, expect, it } from 'vitest';
import { writtenAirFlow } from '../../src/semantics/equipment';
import { plausibleWrittenFlow } from '../../src/engine/newbuild';

describe('débit écrit plausible (P5)', () => {
  it('du débit de dimensionnement arrondi à deux fois ce débit : pris sans question', () => {
    // 113 m³/h écrits pour 105 m³/h de dimensionnement : plausible.
    expect(plausibleWrittenFlow(113, 104.6)).toBe(true);
    expect(plausibleWrittenFlow(105, 104.6)).toBe(true);
    expect(plausibleWrittenFlow(209, 104.6)).toBe(true);
    expect(plausibleWrittenFlow(100, 104.6)).toBe(false);
    expect(plausibleWrittenFlow(210, 104.6)).toBe(false);
  });
});

describe('débit de l’installation écrit (P4)', () => {
  it.each([
    ['VMC double flux 1 200 m³/h', 1200],
    ['Débit total VMC 1 200 m³/h', 1200],
    ['Débit VMC 140 m³/h', 140],
    ['Nennvolumenstrom 60 m³/h', 60],
    ['Luftmenge gesamt 80 m³/h', 80],
    ['VMC double flux 140 m³/h', 140],
  ])('« %s » → %s m³/h', (text, value) => {
    expect(writtenAirFlow(text)).toBe(value);
  });

  it.each([
    'Bouche VMC 30 m³/h',
    'VMC : extraction cuisine 45 m³/h',
    'Lüftung Bad 40 m³/h',
    'KWL Zuluft Wohnen 30 m³/h',
    'Tellerventil 25 m³/h',
    'Hotte à recyclage, ventilation 400 m³/h',
    'Dunstabzug Umluft, Lüftung 400 m³/h',
    'Zehnder ComfoAir Q350 (350 m³/h)',
    'VMC Zehnder ComfoAir Q350 - 350 m3/h',
    'ComfoAir Q350, 350 m³/h max',
    'ComfoAir Q350 jusqu’à 350 m³/h',
    'Lüftungsgerät ComfoAir Q350 bis 350 m³/h',
  ])('« %s » : pas le débit de l’installation', (text) => {
    expect(writtenAirFlow(text)).toBeNull();
  });
});

describe('débit écrit, précisions P4 bis', () => {
  it.each([
    ['Débit VMC 139,5 m³/h', 139.5],
    ['Débit VMC 1 200,5 m³/h', 1200.5],
    ['Luftmenge 60,5 m³/h', 60.5],
    ['Débit nominal 145,0 m³/h', 145],
    ['VMC double flux 150 m3/h', 150],
    ['Abluft gesamt 90 m³/h', 90],
  ])('« %s » : lu exactement, %s m³/h', (text, value) => {
    expect(writtenAirFlow(text)).toBe(value);
  });

  it.each([
    'VMC DF 120-150 m³/h',
    'VMC double flux 120 - 150 m³/h',
    'Débit VMC 120 à 150 m³/h',
    'VMC double flux 2 x 150 m³/h',
    'VMC double flux 2×150 m³/h',
    'Débit VMC 150 m³/h, maxi 300 m³/h',
    'VMC Q350 m3/h',
    'VMC Q350m3/h',
  ])('« %s » : fourchette, multiplicateur, plusieurs débits ou code d’appareil : rien de lu', (text) => {
    expect(writtenAirFlow(text)).toBeNull();
  });
});
