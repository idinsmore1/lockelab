# Synthetic save verification

Use these files only in a disposable LockeLab run. They contain synthetic trainer and Pokémon records and incomplete game state. Never replace an emulator save with a fixture. No ROM, real player save or account data is included.

From `app` after [building the game bundles](sync-verification.md#automated-release-gate), run

```sh
bun scripts/synthetic_saves.ts
bun scripts/synthetic_saves.ts --export
```

The first command checks one sample at a time in memory. The second also creates a fresh directory under the worktree's top-level `dist`, separate from the deployed app. Its README lists each relative path, expected money, National Dex numbers, levels and SHA-256 digest.

## Reproduce the Staravia regression

1. Create a disposable Platinum run and import `platinum/platinum.dsv`. Staravia should be in the party at level 21.
2. Import `platinum/platinum-after-deposit.dsv` in the same run. Staravia should be in Box 1 at level 21, with the same encounter history and no duplicate.
3. Try the first file again. Check the rollback warning before applying anything.

The second file advances playtime and the save counter. It is generated independently from the editor move. The suite also uses the actual editor to deposit Staravia in the DS samples, then reopens them and checks 6,458 EXP and level 21. For every sample it checks tracker levels and placement, trainer money, byte-exact backup recovery, and a money edit that must preserve the Pokémon and footer.

## Layout references and limits

- **Red/Blue and Yellow** use international [Gen I SRAM](https://bulbapedia.bulbagarden.net/wiki/Save_data_structure_%28Generation_I%29), inverted sums and BCD money. **Gold/Silver and Crystal** use [Gen II SRAM](https://bulbapedia.bulbagarden.net/wiki/Save_data_structure_%28Generation_II%29), mirrored regions and [big-endian currency](https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/SAV2.cs#L423-L436). Gold and Crystal include raw and [44/48-byte RTC](https://bgb.bircd.org/rtcsave.html) variants.
- **Ruby/Sapphire, Emerald and FireRed/LeafGreen** use [rotated sectors](https://bulbapedia.bulbagarden.net/wiki/Save_data_structure_%28Generation_III%29) and two save slots. The [FireRed source layout](https://github.com/pret/pokefirered/blob/master/include/global.h#L334) places the encryption key at 0xF20. An Emerald variant adds 16 sentinel bytes to verify trailer preservation. Tests damage the latest slot and then both slots to check fallback and rejection.
- **Diamond/Pearl, Platinum and HeartGold/SoulSilver** use [separate general and storage checksums](https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/SAV4.cs). **Black/White and Black 2/White 2** use [individual blocks](https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/SAV5.cs) with mirrored checksums. Each family has raw and [DeSmuME footer](https://github.com/TASEmulators/desmume/blob/master/desmume/src/mc.cpp#L904-L912) versions.
- **3DS** samples target decrypted `main` layouts for [XY](https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/Access/SaveBlockAccessor6XY.cs), [ORAS](https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/Access/SaveBlockAccessor6AO.cs), [Sun/Moon](https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/Access/SaveBlockAccessor7SM.cs) and [Ultra Sun/Ultra Moon](https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/Access/SaveBlockAccessor7USUM.cs). Gen 7 has an [additional signing step](https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/SAV7.cs#L78-L93). The money check explicitly requests an unsigned Gen 7 copy and verifies the result flag. Reopening it in LockeLab checks the edit and block checksums only. The editor adds `.lockelab-unsigned` to Gen 7 downloads. Keep the original save and re-export edited copies in PKHeX before playing.

One representative game covers each shared layout. These fixtures do not cover all languages, hacks, flashcart padding, encrypted console containers or emulator save states. Some generators share low-level routines with the app. Sparse synthetic saves compress unusually well. Use real, consented files for compatibility and capacity measurements, and verify restored copies in the emulator before recommending write-back.
