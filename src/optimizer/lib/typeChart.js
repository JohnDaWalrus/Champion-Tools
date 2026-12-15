// Port of backend/analysis/type_chart.py
export const TYPES = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug',
  'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel', 'Fairy'];

export const TYPE_CHART = {
  Normal: { Rock: 0.5, Ghost: 0.0, Steel: 0.5 },
  Fire: { Fire: 0.5, Water: 0.5, Grass: 2.0, Ice: 2.0, Bug: 2.0, Rock: 0.5, Dragon: 0.5, Steel: 2.0 },
  Water: { Fire: 2.0, Water: 0.5, Grass: 0.5, Ground: 2.0, Rock: 2.0, Dragon: 0.5 },
  Electric: { Water: 2.0, Electric: 0.5, Grass: 0.5, Ground: 0.0, Flying: 2.0, Dragon: 0.5 },
  Grass: { Fire: 0.5, Water: 2.0, Grass: 0.5, Poison: 0.5, Ground: 2.0, Flying: 0.5, Bug: 0.5, Rock: 2.0, Dragon: 0.5, Steel: 0.5 },
  Ice: { Fire: 0.5, Water: 0.5, Grass: 2.0, Ice: 0.5, Ground: 2.0, Flying: 2.0, Dragon: 2.0, Steel: 0.5 },
  Fighting: { Normal: 2.0, Ice: 2.0, Poison: 0.5, Flying: 0.5, Psychic: 0.5, Bug: 0.5, Rock: 2.0, Ghost: 0.0, Dark: 2.0, Steel: 2.0, Fairy: 0.5 },
  Poison: { Grass: 2.0, Poison: 0.5, Ground: 0.5, Rock: 0.5, Ghost: 0.5, Steel: 0.0, Fairy: 2.0 },
  Ground: { Fire: 2.0, Electric: 2.0, Grass: 0.5, Poison: 2.0, Flying: 0.0, Bug: 0.5, Rock: 2.0, Steel: 2.0 },
  Flying: { Electric: 0.5, Grass: 2.0, Fighting: 2.0, Bug: 2.0, Rock: 0.5, Steel: 0.5 },
  Psychic: { Fighting: 2.0, Poison: 2.0, Psychic: 0.5, Dark: 0.0, Steel: 0.5 },
  Bug: { Fire: 0.5, Grass: 2.0, Fighting: 0.5, Poison: 0.5, Flying: 0.5, Psychic: 2.0, Ghost: 0.5, Dark: 2.0, Steel: 0.5, Fairy: 0.5 },
  Rock: { Fire: 2.0, Ice: 2.0, Fighting: 0.5, Ground: 0.5, Flying: 2.0, Bug: 2.0, Steel: 0.5 },
  Ghost: { Normal: 0.0, Psychic: 2.0, Ghost: 2.0, Dark: 0.5 },
  Dragon: { Dragon: 2.0, Steel: 0.5, Fairy: 0.0 },
  Dark: { Fighting: 0.5, Psychic: 2.0, Ghost: 2.0, Dark: 0.5, Fairy: 0.5 },
  Steel: { Fire: 0.5, Water: 0.5, Electric: 0.5, Ice: 2.0, Rock: 2.0, Steel: 0.5, Fairy: 2.0 },
  Fairy: { Fire: 0.5, Fighting: 2.0, Poison: 0.5, Dragon: 2.0, Dark: 2.0, Steel: 0.5 },
};

export function typeEffectiveness(atk, defTypes) {
  if (atk === 'Stellar') return 1.0;
  const chart = TYPE_CHART[atk] || {};
  let m = 1.0;
  for (const t of defTypes || []) m *= chart[t] ?? 1.0;
  return m;
}

export function defensiveProfile(defTypes, ability = '') {
  const prof = {};
  const ab = String(ability || '').toLowerCase().replace(/ /g, '');
  for (const t of TYPES) {
    let m = typeEffectiveness(t, defTypes);
    if (t === 'Ground' && (ab === 'levitate' || ab === 'eartheater')) m = 0.0;
    else if (t === 'Water' && ['waterabsorb', 'stormdrain', 'dryskin'].includes(ab)) m = 0.0;
    else if (t === 'Fire' && ['flashfire', 'wellbakedbody'].includes(ab)) m = 0.0;
    else if (t === 'Electric' && ['lightningrod', 'motordrive', 'voltabsorb'].includes(ab)) m = 0.0;
    else if (t === 'Grass' && ab === 'sapsipper') m = 0.0;
    else if (ab === 'thickfat' && (t === 'Fire' || t === 'Ice')) m *= 0.5;
    else if (ab === 'heatproof' && t === 'Fire') m *= 0.5;
    else if (ab === 'purifyingsalt' && t === 'Ghost') m *= 0.5;
    prof[t] = m;
  }
  return prof;
}
