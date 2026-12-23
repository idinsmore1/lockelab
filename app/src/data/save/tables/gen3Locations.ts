import { lazyRecord, unpackSlugTable } from "./idTables";
// Indices 132/133 (Rocket Hideout, Silph Co.) and 183..189 (Tanoby Chambers) match pret pokefirered
// `include/constants/region_map_sections.h` and `data/games/firered/routes.toml`.
export const GEN3_MET_LOCATION_TO_SLUG: Readonly<Record<number, string>> = lazyRecord(() => ({
  ...unpackSlugTable("0|littleroot-town|oldale-town|dewford-town|lavaridge-town|fallarbor-town|verdanturf-town|pacifidlog-town|petalburg-city|slateport-city|mauville-city|rustboro-city|fortree-city|lilycove-city|mossdeep-city|sootopolis-city|ever-grande-city|hoennH101|hoennH102|hoennH103|hoennH104|hoennH105|hoennH106|hoennH107|hoennH108|hoennH109|hoennH110|hoennH111|hoennH112|hoennH113|hoennH114|hoennH115|hoennH116|hoennH117|hoennH118|hoennH119|hoennH120|hoennH121|hoennH122|hoennH123|hoennH124|hoennH125|hoennH126|hoennH127|hoennH128|hoennH129|hoennH130|hoennH131|hoennH132|hoennH133|hoennH134|hoennH124|hoennH126|hoennH127|hoennH128|sootopolis-city|granite-cave|mt-chimney|Nsafari-zone|Nbattle-frontier|petalburg-woods|rusturf-tunnel|abandoned-ship|new-mauville|meteor-falls*2|mt-pyre|team-aqua-hideout|shoal-cave|seafloor-cavern*2|Nvictory-road|mirage-island|cave-of-origin|southern-island|fiery-path*2|jagged-pass*2|sealed-chamber|hoennH134|scorched-slab|island-cave|desert-ruins|ancient-tomb|1:sky-pillar|1:ss-tidal|pallet-town|viridian-city|pewter-city|cerulean-city|lavender-town|vermilion-city|celadon-city|fuchsia-city|cinnabar-island|indigoGau|saffron-city|2:kantoH1|kantoH2|kantoH3|kantoH4|kantoH5|kantoH6|kantoH7|kantoH8|kantoH9|kantoH10|kantoH11|kantoH12|kantoH13|kantoH14|kantoH15|kantoH16|kantoH17|kantoH18|IseaH19|IseaH20|IseaH21|kantoH22|kantoH23|kantoH24|kantoH25|viridian-forest|mt-moon|ss-anne|1:digletts-cave|Ivictory-road-2|2:pokemon-mansion|Isafari-zone|1:rock-tunnel|seafoam-islands|pokemon-tower|cerulean-cave|power-plant|one-island|two-island|three-island|four-island|five-island|seven-island|six-island|kindle-road|treasure-beach|cape-brink|bond-bridge|three-isle-port|4:resort-gorgeous|water-labyrinth|five-isle-meadow|memorial-pillar|outcast-island|green-path|water-path|ruin-valley|trainer-tower|canyon-entrance|sevault-canyon|tanoby-ruins|5:mt-ember|berry-forest|icefall-cave|1:lost-cave|1:pattern-bush|altering-cave|14:aqua-hideout|magma-hideout|mirage-tower|birth-island|faraway-island|artisan-cave|marine-cave*2|terra-cave|hoennH105|hoennH125|hoennH129|desert-underpass|altering-cave|navel-rock|trainer-hill"),
  132: "rocket-hideout",
  133: "silph-co",
  183: "monean-chamber",
  184: "liptoo-chamber",
  185: "weepth-chamber",
  186: "dilford-chamber",
  187: "scufib-chamber",
  188: "rixy-chamber",
  189: "viapos-chamber",
}));
