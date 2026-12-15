// Browser replacement for battle-coach/sim-service/src/ps.js: the single place that loads Pokémon Showdown
// (the shared browser bundle in src/engine) and the regulation table. Hand-written (not auto-converted).
import SD from '../../engine/showdown.bundle.js';
import regulationsData from './regulations.json';
import calcPkg from '@smogon/calc/package.json';

/*
 * The shared Showdown bundle is minified without esbuild's keepNames, so classes are called e.g. "t"/"Ba".
 * Showdown's State.serializeBattle writes references as `[${obj.constructor.name}:id]` and deserializeBattle
 * resolves them by the real names ("Pokemon", "Side", ...). The rollout battle cache (deserialize ~1 ms instead
 * of a ~4 ms rebuild) depends on that, so restore the 9 class names State uses, once, in-process.
 * (Proper fix: keepNames: true in tools/build-showdown.mjs; this is then a no-op.)
 */
function restoreClassNames() {
  const named = (cls, name) => { if (cls && cls.name !== name) Object.defineProperty(cls, 'name', { value: name, configurable: true }); };
  named(SD.Battle, 'Battle');
  named(SD.Dex.Condition, 'Condition'); named(SD.Dex.Ability, 'Ability'); named(SD.Dex.Item, 'Item');
  named(SD.Dex.Move, 'Move'); named(SD.Dex.Species, 'Species');
  const b = new SD.Battle({ formatid: 'gen9customgame' });
  b.setPlayer('p1', { name: 'a', team: 'pikachu||||thunderbolt|||||||' });
  named(b.field.constructor, 'Field'); named(b.p1.constructor, 'Side'); named(b.p1.pokemon[0].constructor, 'Pokemon');
  b.destroy && b.destroy();
}
restoreClassNames();

export const PS = SD;
export const Dex = SD.Dex;
export const Battle = SD.Battle;
export const Teams = SD.Teams;
export const TeamValidator = SD.TeamValidator;
export const PRNG = SD.PRNG;
export const State = SD.State;
export const toID = SD.toID;

export const DESKTOP_ENGINE_COMMIT = '4931dcd8a3ad677a7e94700ce39414f79ffcbd7f';

export function loadRegulations() { return regulationsData; }

export function getRegulation(id) {
  const regs = loadRegulations();
  const reg = regs.regulations.find(r => r.id === (id || regs.default));
  if (!reg) {
    const err = new Error(`Unknown regulation '${id}'`);
    err.status = 400;
    throw err;
  }
  const fmt = SD.Dex.formats.get(reg.showdownFormat);
  if (!fmt.exists) {
    const err = new Error(`Regulation '${id}' maps to Showdown format '${reg.showdownFormat}', which this engine build does not have.`);
    err.status = 400;
    throw err;
  }
  return reg;
}

const dexCache = new Map();
export function dexFor(reg) {
  const fmt = SD.Dex.formats.get(reg.showdownFormat);
  const mod = fmt.mod || reg.dexMod || 'champions';
  if (!dexCache.has(mod)) dexCache.set(mod, SD.Dex.mod(mod).includeData());
  return dexCache.get(mod);
}

export function engineInfo() {
  return {
    simulator: 'pokemon-showdown',
    simulatorCommit: SD.VERSION || 'unknown',
    damageCalc: '@smogon/calc',
    damageCalcVersion: calcPkg.version || 'unknown',
    serviceVersion: 'browser-1.0.0',
    runtime: 'browser (Web Workers)',
  };
}
