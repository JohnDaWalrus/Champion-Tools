// In-battle forme changes (non-Mega). Shared by the simulator glue, Live/replay parsers, the state editor and the UI.
// Sets and usage are always keyed by the BASE species ("Mimikyu"); the current battle forme lives on the Pokémon's
// state as `forme` ("Mimikyu-Busted") and is re-applied when the simulator rebuilds a position.
//
// kind:
//   'persist' — stays for the rest of the battle, also after switching out (applied to benched Pokémon too)
//   'active'  — only while on the field; reverts on switch-out (applied to active Pokémon only)
//   'auto'    — recomputed by Showdown itself from weather / HP / items, so never injected (tracked for display only)

/** forme -> { base, kind, label (plain words for the UI), ability } */
export const BATTLE_FORMES = {
  'Mimikyu-Busted': { base: 'Mimikyu', kind: 'persist', label: 'Disguise broken', ability: 'Disguise' },
  'Palafin-Hero': { base: 'Palafin', kind: 'persist', label: 'Hero Form', ability: 'Zero to Hero' },
  'Greninja-Ash': { base: 'Greninja-Bond', kind: 'persist', label: 'Ash-Greninja', ability: 'Battle Bond' },
  'Eiscue-Noice': { base: 'Eiscue', kind: 'persist', label: 'Ice Face broken', ability: 'Ice Face' },
  'Zygarde-Complete': { base: 'Zygarde', kind: 'persist', label: 'Complete Forme', ability: 'Power Construct' },
  'Aegislash-Blade': { base: 'Aegislash', kind: 'active', label: 'Blade Forme', ability: 'Stance Change' },
  'Morpeko-Hangry': { base: 'Morpeko', kind: 'active', label: 'Hangry Mode', ability: 'Hunger Switch' },
  'Darmanitan-Zen': { base: 'Darmanitan', kind: 'active', label: 'Zen Mode', ability: 'Zen Mode' },
  'Darmanitan-Galar-Zen': { base: 'Darmanitan-Galar', kind: 'active', label: 'Zen Mode', ability: 'Zen Mode' },
  'Meloetta-Pirouette': { base: 'Meloetta', kind: 'active', label: 'Pirouette Forme', ability: 'Serene Grace' },
  'Cramorant-Gulping': { base: 'Cramorant', kind: 'active', label: 'Gulping', ability: 'Gulp Missile' },
  'Cramorant-Gorging': { base: 'Cramorant', kind: 'active', label: 'Gorging', ability: 'Gulp Missile' },
  'Castform-Sunny': { base: 'Castform', kind: 'auto', label: 'Sunny Form', ability: 'Forecast' },
  'Castform-Rainy': { base: 'Castform', kind: 'auto', label: 'Rainy Form', ability: 'Forecast' },
  'Castform-Snowy': { base: 'Castform', kind: 'auto', label: 'Snowy Form', ability: 'Forecast' },
  'Cherrim-Sunshine': { base: 'Cherrim', kind: 'auto', label: 'Sunshine Form', ability: 'Flower Gift' },
  'Wishiwashi-School': { base: 'Wishiwashi', kind: 'auto', label: 'School Form', ability: 'Schooling' },
  'Minior-Meteor': { base: 'Minior', kind: 'auto', label: 'Meteor Form', ability: 'Shields Down' },
  'Zacian-Crowned': { base: 'Zacian', kind: 'auto', label: 'Crowned', ability: 'Intrepid Sword' },
  'Zamazenta-Crowned': { base: 'Zamazenta', kind: 'auto', label: 'Crowned', ability: 'Dauntless Shield' },
  'Necrozma-Ultra': { base: 'Necrozma', kind: 'auto', label: 'Ultra Burst', ability: 'Neuroforce' },
  'Ogerpon-Teal-Tera': { base: 'Ogerpon', kind: 'auto', label: 'Terastal', ability: 'Embody Aspect (Teal)' },
  'Ogerpon-Wellspring-Tera': { base: 'Ogerpon-Wellspring', kind: 'auto', label: 'Terastal', ability: 'Embody Aspect (Wellspring)' },
  'Ogerpon-Hearthflame-Tera': { base: 'Ogerpon-Hearthflame', kind: 'auto', label: 'Terastal', ability: 'Embody Aspect (Hearthflame)' },
  'Ogerpon-Cornerstone-Tera': { base: 'Ogerpon-Cornerstone', kind: 'auto', label: 'Terastal', ability: 'Embody Aspect (Cornerstone)' },
  'Terapagos-Terastal': { base: 'Terapagos', kind: 'auto', label: 'Terastal Form', ability: 'Tera Shell' },
  'Terapagos-Stellar': { base: 'Terapagos', kind: 'auto', label: 'Stellar Form', ability: 'Teraform Zero' },
};

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const BY_ID = Object.fromEntries(Object.entries(BATTLE_FORMES).map(([k, v]) => [norm(k), { name: k, ...v }]));

/** The battle forme entry for a species name/id, or null if it isn't an in-battle forme. */
export function battleForme(species) { return BY_ID[norm(species)] || null; }
/** "Mimikyu-Busted" -> "Mimikyu"; anything else unchanged. */
export function formeBase(species) { const f = battleForme(species); return f ? f.base : species; }
/** True if `forme` is an in-battle forme of the base species `species`. */
export function isFormeOf(forme, species) { const f = battleForme(forme); return !!f && norm(f.base) === norm(formeBase(species)); }
/** The formes a base species can switch into during battle (for state-editor toggles). */
export function formesOf(species) {
  const b = norm(formeBase(species));
  return Object.entries(BATTLE_FORMES).filter(([, v]) => norm(v.base) === b).map(([k, v]) => ({ name: k, ...v }));
}
/** Formes the user should be able to toggle by hand (persistent or field-only, not the automatic ones). */
export function toggleFormesOf(species) { return formesOf(species).filter(f => f.kind !== 'auto'); }
