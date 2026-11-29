/**
 * Mentions d'installations écrites sur une planche (vitrage, type de ventilation, appareil nommé, générateur, eau
 * chaude), qui confirment ou contredisent les hypothèses de construction neuve. Textes inventés, FR et DE.
 */
import { describe, expect, it } from 'vitest';
import { systemMentions, writtenGlazingValue } from '../../src/semantics/equipment';
import { box, lines, mk, view } from './lines';

const plan = view('plan', 'floor-plan', box(0, 0, 400, 400), { buildingBox: box(100, 100, 300, 300) });
const notes = view('notes', 'legend', box(500, 0, 900, 400));
const tb = view('tb', 'title-block', box(1500, 0, 1900, 400));
const views = [plan, notes, tb];
const found = (texts: string[]) =>
  systemMentions(lines(texts.map((t, i) => mk(t, 120, 120 + 12 * i, 4))), views).map((m) => `${m.topic}:${m.value}${m.number !== undefined ? `=${m.number}` : ''}`);

describe('systemMentions', () => {
  it('vitrage en français : triple, double, Ug et Uw écrits', () => {
    expect(found(['Triple vitrage'])).toEqual(['glazing:triple']);
    expect(found(['Menuiseries PVC double vitrage'])).toEqual(['glazing:double']);
    expect(found(['Ug = 1,1 W/m²K'])).toEqual(['glazing:ug=1.1']);
    expect(found(['Fenêtres Uw 0,80'])).toEqual(['glazing:uw=0.8']);
  });

  it('vitrage en allemand : Dreifach-, Zweifachverglasung, 3-fach', () => {
    expect(found(['Dreifachverglasung'])).toEqual(['glazing:triple']);
    expect(found(['Fenster 3-fach verglast'])).toEqual(['glazing:triple']);
    expect(found(['Zweifachverglasung'])).toEqual(['glazing:double']);
    expect(found(['Fenster: Uw ≤ 0,9'])).toEqual(['glazing:uw=0.9']);
  });

  it('ventilation : double flux, simple flux, naturelle (FR) ; KWL, Abluftanlage, Fensterlüftung (DE)', () => {
    expect(found(['VMC double flux'])).toEqual(['ventilation:balanced-hr']);
    expect(found(['VMC simple flux'])).toEqual(['ventilation:exhaust']);
    expect(found(['Ventilation naturelle'])).toEqual(['ventilation:windows']);
    // Règle de prudence P6 : « KWL » seul ne dit pas la double flux (elle reste une hypothèse) ; « mit WRG », si.
    expect(found(['Lüftungsgerät KWL'])).toEqual([]);
    expect(found(['KWL mit WRG'])).toEqual(['ventilation:balanced-hr']);
    expect(found(['Abluftanlage Bad/WC'])).toEqual(['ventilation:exhaust']);
    expect(found(['Fensterlüftung'])).toEqual(['ventilation:windows']);
  });

  it('appareil nommé : fabricant et chiffre sur la ligne ; un nom seul ne suffit pas', () => {
    expect(found(['Zehnder ComfoAir Q450'])).toEqual(['ventilation:unit']);
    expect(found(['Vallox MV 350'])).toEqual(['ventilation:unit']);
    // L'appareil est nommé ; « KWL » seul ne dit pas la double flux (P6).
    expect(found(['Helios KWL EC 370'])).toEqual(['ventilation:unit']);
    expect(found(['Zehnder'])).toEqual([]);
  });

  it('générateur et eau chaude : sondes géothermiques, poêle, chauffe-eau électrique ou thermodynamique', () => {
    expect(found(['Sondes géothermiques'])).toEqual(['heating:heat-pump-ground']);
    expect(found(['Erdwärmesonde 2 × 90 m'])).toEqual(['heating:heat-pump-ground']);
    expect(found(['Poêle à bois'])).toEqual(['heating:stove']);
    expect(found(['Kaminofen'])).toEqual(['heating:stove']);
    expect(found(['Chauffe-eau électrique 200 l'])).toEqual(['hot-water:electric']);
    expect(found(['Durchlauferhitzer'])).toEqual(['hot-water:electric']);
    expect(found(['Chauffe-eau thermodynamique'])).toEqual(['hot-water:heat-pump-water-heater']);
    expect(found(['Brauchwasser-Wärmepumpe'])).toEqual(['hot-water:heat-pump-water-heater']);
  });

  it('ignore le cartouche, les couches de paroi, une cheminée ; garde les notes', () => {
    const m = systemMentions(lines([mk('Double vitrage', 1600, 100, 4), mk('20cm Isolation type EPS', 120, 120, 4), mk('Cheminée', 120, 140, 4), mk('Triple vitrage', 600, 100, 4)]), views);
    expect(m.map((x) => [x.value, x.viewId])).toEqual([['triple', 'notes']]);
  });
});

describe('writtenGlazingValue', () => {
  it('lit Ug et Uw dans leur plage, rien d’autre', () => {
    expect(writtenGlazingValue('Ug = 0,6 W/(m²K)')).toEqual({ kind: 'ug', value: 0.6 });
    expect(writtenGlazingValue('U-w: 1.2')).toEqual({ kind: 'uw', value: 1.2 });
    expect(writtenGlazingValue('Ug 12')).toBeNull();
    expect(writtenGlazingValue('Uwe 1,2')).toBeNull();
    expect(writtenGlazingValue('Sous-sol')).toBeNull();
  });
});
