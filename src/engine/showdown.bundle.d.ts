// Types for the browser bundle of Pokémon Showdown (built by tools/build-showdown.mjs). Kept loose on purpose.
declare const SD: {
  BattleStream: any; getPlayerStreams: any; BattlePlayer: any; Dex: any; toID: (s: any) => string;
  Teams: any; PRNG: any; Battle: any; RandomPlayerAI: any; TeamValidator: any; State: any; VERSION: string;
};
export default SD;
