# Documentation Reconciliation — Workbench v5.3 and Historical Manuscript

This Guide preserves the author's long-form **157-page source manuscript** as an archive of production practices, examples, charts and lexicon material. Chapters marked **Source manuscript** are not independently re-certified to describe the current Workbench code or current Suno controls.

**Current baseline:** Suno Workbench **v5.8.1**, checked December 3, 2026. The primary current chapters are **Workbench v5.3 — Start Here**, **Prompt Fidelity Inspector — v5.3**, **Lyrics Studio Arranger — v5.2+**, and the officially sourced **Create Mode — Suno v6 Controls**.

## Changes Reconciled Through v5.3

1. **Retired Skills Studio and old Lyrics Remixer UI:** The dedicated Skills Studio chapter is excluded. Old Lyrics Remixer descriptions remain historical only. The shipped v5.2 **source-preserving Lyrics Arranger** replaces the generic lyric-generation UI, and preserves the American Phonetics Converter.
2. **Current song-structure workflow:** Users can paste whole lyrics or separate sections and manually/suggestedly map existing words to destination bar slots. Source spans, repetition, approximate rhyme and BPM warnings, explicit save/export and phonetics are present. The historical claim that a complete automatic arranger is only a plan is now obsolete.
3. **v5.3 Prompt Fidelity Inspector:** New text-level source-versus-output comparison covers selected BPM, key, meter, genres, instruments, voice, arrangements, source phrases and Exclude-field instructions. It reports matched, different, undetected or review-needed findings. The optional Original Intent / Brief in Fix Mode enables a common source baseline for pre-Fix and fixed comparisons. No measured audio-quality rating is provided.
4. **v5.1 / v5.1.1:** Negative instructions are separated into Exclude; Fix Mode uses preservation-first editing and fallback recompilation warnings. Legitimate Dancehall *riddim* and reggae *one-drop* terms have genre-scoped exceptions without exempting unrelated bass-music language.
5. **Candidate titles and IDs:** The live version uses the real ten-digit unsigned planning seed alongside BPM, key or `--`, and character count. Decorative generated track names and old hex IDs in the manuscript are superseded.
6. **Current source code:** The compiler lives in `src/lib/suno/`, Lyrics Arranger in `src/lib/lyrics/arranger.ts`, fidelity analysis in `src/lib/suno/fidelity.ts` and Guide content in `src/content/guide/`. Historical paths should not be treated as current.
7. **Suno v6 models:** Suno's official [v6 FAQ](https://help.suno.com/en/articles/13924481) says the v6/v6-wild/v6-mini family is current and older models are retired for new creation. Suno may change plan availability and features; use live official documentation.
8. **Controls and percentages:** Weirdness, Style Influence, Audio Influence and Variety refer to Suno controls, not Workbench sliders. The 800–975-character compiler target and the old manuscript's suggested slider percentages are not empirically certified performance optima. Set Variety to zero **for controlled exact-tag experiments**, not as a universal musical recommendation.
9. **Historical prompt examples:** Some examples labeled 925–975 characters exceed that window. They remain instructive archival text but are **not validated paste-ready Styles output**.
10. **Browser-only privacy:** Workbench's current app operates without its own analytics or remote generation API; the optional On-Device AI (v5.5.0) uses Chrome's built-in model on the device. Its persistent project save and exported files are user-directed. See the dedicated [/privacy-policy](https://sunoworkbench.com/privacy-policy) for hosting and data handling.
11. **Official offline release:** A self-contained HTML build is distributed with the official tag `v5.8.1` as `suno-workbench-sevnthlabs-v5.8.1.html` (superseding the immutable v5.8.0, v5.7.1, v5.7.0, v5.6.0, v5.5.0, v5.4.x and v5.3.x assets for current downloads); the release is built from the validated commit and accompanied by a SHA-256 checksum.
12. **v5.3.1 Guide Title Case:** Guide page hero, search label, and verified chapter section headers use Title Case consistent with the rest of the site; no compiler or Lyrics Studio behavior changed.
13. **v5.3.2 maintenance:** accessibility fixes (Home list markup, Studio badge contrast, Guide headings and controls) and accurate Lyrics Studio descriptions; Experiment Project schema groundwork for v5.4 without UI. No compiler or Lyrics Studio behavior changed.
14. **v5.4.0 Brief Check:** deterministic brief notes from the 11/23/2026 prompt-engine research, role owners in the Sonic Plan, and named variation changes per result. Generation is unchanged.
15. **v5.4.1 Brief Check accuracy:** six notes made more precise after review (genre-named roles, per-source bass sections, hook check only for electronic genres, any hat request, "melodic" not a hook, bare UKG not 2-step). Generation is unchanged.
16. **v5.5.0 On-Device AI (experimental):** optional rewording by desktop Chrome's built-in model, off by default and absent in other browsers; every AI wording must pass the Workbench's prompt checks or it is discarded. The Workbench sends nothing to an AI service.
17. **v5.6.0 Instrumental toggle:** briefs that never mention vocals stay instrumental when it's on; any vocal mention in the brief wins.
18. **v5.7.0 Visible AI:** always-visible AI Assist with status, a permission dialog before AI turns on, a prompt before the model download, and labels for engine prompts and AI wording.
19. **v5.7.1 AI permission fixes:** no carried-over AI setting from v5.5/v5.6, one download question, focus kept in the dialog, AI Assist in Fix mode.
20. **v5.8.0 Tempo-named genres, length and rewording:** "140 UKG Dubstep" is one phrase whose number is the tempo (135–145) with no separate BPM, and "140 Bass" and "Deep 140" follow the same rule; Prompt Length (Detailed 800–975 or Tight 600–850, vocals capped at 25% / 15%); research wording (hook and bass as call and response, the final-drop change, two or three mix priorities); Rephrase · no AI; and Reword with your own AI assistant (copy and paste, checked before use).
21. **v5.8.1 Stricter checks on AI wording:** AI wording must fit the chosen length window, may not add a genre and stays under the vocal share cap; conflicting tempos named through genre names are flagged; restored wordings are checked again.

## Evidentiary Labels

**Current Workbench:** Checked against the active repository implementation and release commit.

**Suno official:** Verified vendor Help Center, Terms or Release Notes; authoritative for platform-specific product controls, not for Workbench's algorithm correctness.

**Source manuscript:** Archival writing and illustrations, potentially describing retired UI and source layout.

**Producer guidance:** Practical musical judgment or experiment starting point, not a guaranteed audible result.

## Reading the Guide Safely

Search the full manuscript and appendices for conceptual and production vocabulary, but rely on the **current v5.3 chapters** for user-facing controls and supported features. Earlier descriptions of “lock,” provenance, source preservation, role rotation and blend bands do not establish that those exact historical components still exist.

The included illustrations of vocal character budgeting and genre-family coverage remain historical or illustrative where not matched against current code. No static visual diagram proves an external audio outcome.

## Maintenance Rule

When Workbench changes, first update the current chapters, Guide manifest/index, source-status notes, source-backed references, release documentation and README. Keep historical manuscripts intact and separately labeled; do not erase the source record to conceal disagreement.

## Relevant References

- [Workbench repository](https://github.com/iamsevnth/suno-workbench)
- [v5.8.1 Release Notes](https://github.com/iamsevnth/suno-workbench/blob/main/docs/releases/v5.8.1.md)
- [v5.8.0 Release Notes](https://github.com/iamsevnth/suno-workbench/blob/main/docs/releases/v5.8.0.md)
- [v5.7.1 Release Notes](https://github.com/iamsevnth/suno-workbench/blob/main/docs/releases/v5.7.1.md)
- [v5.7.0 Release Notes](https://github.com/iamsevnth/suno-workbench/blob/main/docs/releases/v5.7.0.md)
- [v5.6.0 Release Notes](https://github.com/iamsevnth/suno-workbench/blob/main/docs/releases/v5.6.0.md)
- [v5.5.0 Release Notes](https://github.com/iamsevnth/suno-workbench/blob/main/docs/releases/v5.5.0.md)
- [v5.4.1 Release Notes](https://github.com/iamsevnth/suno-workbench/blob/main/docs/releases/v5.4.1.md)
- [v5.4.0 Release Notes](https://github.com/iamsevnth/suno-workbench/blob/main/docs/releases/v5.4.0.md)
- [v5.3.2 Release Notes](https://github.com/iamsevnth/suno-workbench/blob/main/docs/releases/v5.3.2.md)
- [v5.3.1 Release Notes](https://github.com/iamsevnth/suno-workbench/blob/main/docs/releases/v5.3.1.md)
- [v5.3.0 Release Notes](https://github.com/iamsevnth/suno-workbench/blob/main/docs/releases/v5.3.0.md)
- [Prompt Fidelity Methodology](https://github.com/iamsevnth/suno-workbench/blob/main/docs/PROMPT_FIDELITY_METHODOLOGY.md)
- [Suno v6 FAQ](https://help.suno.com/en/articles/13924481)
- [Exclude](https://help.suno.com/en/articles/3161921)
- [Creative Sliders](https://help.suno.com/en/articles/6141377)
- [Suno Release Notes](https://suno.com/release-notes)
