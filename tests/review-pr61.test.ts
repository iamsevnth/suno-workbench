/** Regression tests for the Codex review of PR #61 (v5.8.1). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateStylesPrompts } from "../src/lib/suno/generate.ts";
import { addedArrangement, addedGenres, addedSounds, checkAiRewrite } from "../src/lib/ai/check.ts";
import { checkAssistantAnswer } from "../src/lib/ai/handoff.ts";
import { rephrase } from "../src/lib/suno/rephrase.ts";
import { vocalPortion } from "../src/lib/suno/render.ts";
import { briefTempoGenreTargets } from "../src/lib/suno/tempo-genre.ts";
import { readWordings, recheckWordings } from "../src/hooks/useStylesWorkbench.ts";

const reorder = (t: string) => t.split(/(?<=\.)\s+/).reverse().join(" ");

describe("PR #61 review", () => {
  it("a reworded engine vocal sentence is counted once, not twice", () => {
    for (const length of ["detailed", "tight"] as const) {
      for (const p of generateStylesPrompts("melodic dubstep, emotional, female vocals", { count: 3, seed: 7, length }).prompts) {
        if (p.plan.native) continue;
        // Keep the engine's opener but change a word inside the vocal sentence.
        const changed = p.styles.replace(/((?:Vocal performance features|Lead vocals deliver|Vocals center on|Vocal delivery showcases|Topline features) [^.]*?)\b(airy|breathy|soft|intimate|clear|warm)\b/i, "$1gentle");
        if (changed === p.styles) continue;
        const r = checkAiRewrite(reorder(changed), p);
        assert.ok(!r.problems.some((x) => /vocal description/.test(x)), `${length}: ${r.problems.join("; ")}`);
      }
    }
  });

  it("faithful rewordings and Rephrase outputs pass the vocal check, native prompts included", () => {
    for (const b of ["house, uplifting, piano", "UKG dubstep, dark", "neo soul, smoky female vocals", "Trap + UKG Dubstep, dark, female vocals"]) {
      for (const length of ["detailed", "tight"] as const) {
        for (const p of generateStylesPrompts(b, { count: 3, seed: 7, length }).prompts) {
          for (const t of [reorder(p.styles), rephrase(p)?.text]) {
            if (!t) continue;
            const r = checkAiRewrite(t, p);
            assert.equal(r.ok, true, `${b} ${length}: ${r.problems.join("; ")}`);
          }
        }
      }
    }
  });

  it("an added genre written as a library alias is caught", () => {
    const p = generateStylesPrompts("melodic dubstep, emotional, female vocals", { count: 1, seed: 7 }).prompts[0];
    assert.ok(addedGenres(`${p.styles} With a ghouse bounce.`, p.styles).length > 0);
    assert.ok(addedGenres(`${p.styles} With drum & bass energy.`, p.styles).includes("drum and bass"));
  });

  it("a restored rephrase must be exactly what the engine renders for its wording number", () => {
    const prompts = generateStylesPrompts("house, uplifting, piano", { count: 1, seed: 7 }).prompts;
    const good = rephrase(prompts[0]);
    assert.ok(good);
    assert.deepEqual(Object.keys(recheckWordings({ 0: { text: good.text, source: "rephrase", wording: good.wording } }, prompts)), ["0"]);
    // Edited but still within the length and anchor checks: dropped, because the engine never wrote it.
    const edited = good.text.replace(/\bwarm\b/, "cold");
    assert.notEqual(edited, good.text);
    assert.deepEqual(recheckWordings({ 0: { text: edited, source: "rephrase", wording: good.wording } }, prompts), {});
    // No wording number (an older saved session): dropped.
    assert.deepEqual(recheckWordings({ 0: { text: good.text, source: "rephrase" } }, prompts), {});
  });

  it("a reference or feel BPM does not settle conflicting genre tempos", () => {
    const brief = "Reference loop at 100 BPM; 138 UKG Dubstep with 142 Bass, dark";
    const r = generateStylesPrompts(brief, { count: 1, seed: 7 });
    assert.ok(r.parsed.genreNotes?.some((n) => /two tempos through genre names \(138 and 142\)/.test(n)), JSON.stringify(r.parsed.genreNotes));
    assert.notEqual(r.parsed.bpm, 100);
    // A target BPM still wins and needs no note.
    const t = generateStylesPrompts("138 UKG Dubstep with 142 Bass, dark, 140 BPM", { count: 1, seed: 7 });
    assert.equal(t.parsed.bpm, 140);
    assert.ok(!t.parsed.genreNotes?.some((n) => /two tempos/.test(n)));
  });

  it("a genre name used as an ordinary word is not an added genre; with genre context it is", () => {
    const p = generateStylesPrompts("melodic dubstep, emotional, female vocals", { count: 1, seed: 7 }).prompts[0];
    assert.deepEqual(addedGenres(`${p.styles} Vocals full of soul over a low drone.`, p.styles), []);
    assert.deepEqual(addedGenres(`${p.styles} A soul influence in the chords.`, p.styles), ["soul"]);
    assert.deepEqual(addedGenres(`${p.styles} Rock-tinged guitars.`, p.styles), ["rock"]);
    assert.deepEqual(addedGenres(`${p.styles} Techno pulse.`, p.styles), ["techno"]);
  });

  it("vocal wording added inside a native lead sentence counts toward the cap", () => {
    const p = generateStylesPrompts("UKG dubstep, dark, female vocals", { count: 1, seed: 7, length: "tight" }).prompts[0];
    assert.ok(p.plan.native);
    const vocal = p.plan.native.sections.vocal[0];
    const extra = " and extended falsetto ad-libs, whispered doubles, breathy harmonies and stacked vocal runs on every hook";
    const answer = reorder(p.styles.replace(vocal, vocal + extra)).slice(0, 845).replace(/\s+\S*$/, ".");
    const r = checkAiRewrite(answer, p);
    assert.ok(r.problems.some((x) => /vocal description takes/.test(x)), r.problems.join("; "));
  });

  it("a chained answer must pass against the engine's wording too, so it restores after a reload", () => {
    const [engine] = generateStylesPrompts("house, uplifting, piano", { count: 1, seed: 7 }).prompts;
    const shownText = rephrase(engine)?.text;
    assert.ok(shownText);
    const shown = { ...engine, styles: shownText };
    // Accepted against the shown wording and the engine's: it restores.
    const good = reorder(shownText);
    const ok = checkAssistantAnswer(good, shown, engine);
    assert.equal(ok.ok, true, ok.problems.join("; "));
    assert.deepEqual(Object.keys(recheckWordings({ 0: { text: ok.text, source: "assistant" } }, [engine])), ["0"]);
    // Drifted from the engine's wording (details dropped): rejected up front, not lost later.
    const drifted = good.replace(/Textures?:[^.]*\./, "").replace(/Production[^:]*:[^.]*\./, "");
    const bad = checkAssistantAnswer(drifted, shown, engine);
    assert.equal(bad.ok, false);
  });

  it("adjective forms of ambiguous genre names count as added genres", () => {
    const p = generateStylesPrompts("melodic dubstep, emotional, female vocals", { count: 1, seed: 7 }).prompts[0];
    for (const [phrase, genre] of [["house-inspired chords", "house"], ["trap-infused drums", "trap"], ["soul-inspired keys", "soul"]] as const) {
      assert.ok(addedGenres(`${p.styles} With ${phrase}.`, p.styles).includes(genre), phrase);
    }
  });

  it("a saved wording whose result the renderer can't read is dropped, not a crash", () => {
    const [prompt] = generateStylesPrompts("house, uplifting, piano", { count: 1, seed: 7 }).prompts;
    const good = rephrase(prompt);
    assert.ok(good);
    const broken = { ...prompt, plan: { ...prompt.plan, groove: undefined, anchors: undefined, native: undefined } } as unknown as typeof prompt;
    assert.doesNotThrow(() => recheckWordings({ 0: { text: good.text, source: "rephrase", wording: good.wording }, 1: { text: reorder(prompt.styles), source: "assistant" } }, [broken, broken]));
    assert.deepEqual(recheckWordings({ 0: { text: good.text, source: "rephrase", wording: good.wording } }, [broken]), {});
  });

  it("a genre the engine's original names plainly is not \"added\" when the answer adds context to it", () => {
    const [p] = generateStylesPrompts("house, uplifting, piano", { count: 1, seed: 7 }).prompts;
    assert.match(p.styles, /^House at /);
    assert.deepEqual(addedGenres(p.styles.replace(/^House at/, "House production at"), p.styles), []);
  });

  it("genre context before an ambiguous name counts; bare \"rap\" as a verb does not; singular Afrobeat counts", () => {
    const [p] = generateStylesPrompts("melodic dubstep, emotional, female vocals", { count: 1, seed: 7 }).prompts;
    assert.ok(addedGenres(`${p.styles} Chords inspired by house.`, p.styles).includes("house"));
    assert.ok(addedGenres(`${p.styles} Elements of trap shape the drums.`, p.styles).includes("trap"));
    assert.deepEqual(addedGenres(`${p.styles} The vocals rap with sharp cadence.`, p.styles), []);
    assert.ok(addedGenres(`${p.styles} Rap production on the hook.`, p.styles).includes("rap"));
    assert.ok(addedGenres(`${p.styles} An Afrobeat groove.`, p.styles).includes("afrobeat"));
  });

  it("a tempo genre named as context is not a target", () => {
    const brief = "Reference loop: 138 UKG Dubstep. Target: 142 Bass, dark";
    const r = generateStylesPrompts(brief, { count: 1, seed: 7 });
    assert.equal(r.parsed.bpm, 142);
    assert.ok(!r.parsed.genreNotes?.some((n) => /two tempos/.test(n)), JSON.stringify(r.parsed.genreNotes));
  });

  it("a stored wording counter must be a small positive integer, and only on a rephrase", () => {
    const read = readWordings({
      0: { text: "x", source: "assistant", wording: 7 },
      1: { text: "y", source: "rephrase", wording: 1e20 },
      2: { text: "z", source: "rephrase", wording: 3 },
      3: { text: "w", source: "rephrase", wording: -2 },
    });
    assert.deepEqual(read, {
      0: { text: "x", source: "assistant" },
      1: { text: "y", source: "rephrase" },
      2: { text: "z", source: "rephrase", wording: 3 },
      3: { text: "w", source: "rephrase" },
    });
  });
  it("a vocal line reworded without vocal keywords still counts toward the cap (native route)", () => {
    const p = generateStylesPrompts("melodic dubstep, emotional, female vocals", { count: 1, seed: 7, length: "tight" }).prompts[0];
    assert.ok(p.plan.native);
    const v = p.plan.native!.sections.vocal![0];
    assert.ok(p.styles.includes(v));
    const long = "female lead delivery, pitched and formant-shifted, close and intimate in tone, phrasing stretched across each bar, cadence falling, cut between the bass hits";
    const answer = p.styles.replace(v, long);
    assert.ok(answer.length <= 850);
    const r = checkAiRewrite(answer, p);
    assert.ok(r.problems.some((x) => /vocal description/.test(x)), r.problems.join("; "));
  });

  it("a genre named on a musical part is an added genre", () => {
    assert.deepEqual(addedGenres("House drums: punchy kick.", "Drums: punchy kick."), ["house"]);
    assert.ok(addedGenres("Trap hats roll over rock guitars.", "Hats roll over guitars.").includes("trap"));
    assert.ok(addedGenres("Trap hats roll over rock guitars.", "Hats roll over guitars.").includes("rock"));
    // Ordinary sound-design pairings are not genres.
    assert.deepEqual(addedGenres("Slap-pop bass under drone pads.", "Slapped bass under droning pads."), []);
  });
  it("typographic dashes do not hide an added genre", () => {
    for (const dash of ["\u2013", "\u2014", "\u2010"]) {
      assert.deepEqual(addedGenres(`Warm house${dash}inspired chords.`, "Warm chords."), ["house"], JSON.stringify(dash));
    }
  });

  it("Tight rap prompts keep the brief's own vocal effect within the cap", () => {
    for (const seed of [1, 2, 3]) {
      for (const p of generateStylesPrompts("Emotional Rap Trap, autotune", { count: 3, seed, length: "tight" }).prompts) {
        assert.ok(p.plan.vocals.processingFromBrief);
        assert.match(p.styles, /autotun/i, `seed ${seed}: ${p.styles}`);
        assert.ok(vocalPortion(p.styles, p.plan) / p.styles.length <= 0.15, `seed ${seed}`);
      }
    }
  });
  it("delivery wording added beside a kept native vocal line counts toward the cap", () => {
    const p = generateStylesPrompts("melodic dubstep, emotional, female vocals", { count: 1, seed: 7, length: "tight" }).prompts[0];
    const v = p.plan.native!.sections.vocal![0];
    const answer = p.styles.replace(v, `${v}, intimate phrasing stretches across every bar with a falling cadence and soft delivery`);
    assert.ok(answer.length <= 850);
    const r = checkAiRewrite(answer, p);
    assert.ok(r.problems.some((x) => /vocal description/.test(x)), r.problems.join("; "));
  });

  it("a target marker after reference wording still sets the tempo", () => {
    assert.deepEqual(briefTempoGenreTargets("Reference loop for texture, but target 138 UKG Dubstep"), [138]);
    assert.deepEqual(briefTempoGenreTargets("Reference loop: 138 UKG Dubstep. Target: 142 Bass"), [142]);
    assert.deepEqual(briefTempoGenreTargets("Sampled from 138 Bass"), []);
    const p = generateStylesPrompts("Reference loop for texture, but target 138 UKG Dubstep, dark", { count: 1, seed: 3 }).prompts[0];
    assert.equal(p.bpm, 138);
  });
  it("an explicitly targeted 140 is a tempo, and a marked target outranks a named one", () => {
    assert.deepEqual(briefTempoGenreTargets("target 140 UKG Dubstep"), [140]);
    assert.deepEqual(briefTempoGenreTargets("138 UKG Dubstep with target 140 Bass"), [140]);
    assert.deepEqual(briefTempoGenreTargets("140 UKG Dubstep, dark"), []);
    for (const p of generateStylesPrompts("target 140 UKG Dubstep, dark", { count: 3, seed: 2 }).prompts) assert.equal(p.bpm, 140);
  });

  it("four-letter plurals and their singulars are the same sound", () => {
    assert.deepEqual(addedSounds("a wide pad, a hat, a tom and a rim", "wide pads, hats, toms and rims"), []);
  });

  it("common orchestral and world instruments count as added sounds", () => {
    for (const w of ["oboe", "clarinet", "bassoon", "xylophone"]) assert.deepEqual(addedSounds(`${w} lines`, "string lines"), [w]);
  });

  it("an invented section or key change is rejected", () => {
    const p = generateStylesPrompts("house, uplifting, piano", { count: 1, seed: 7, length: "tight" }).prompts[0];
    for (const extra of [" A sudden halftime breakdown enters.", " The last part shifts into major."]) {
      const r = checkAiRewrite(p.styles + extra, p);
      assert.ok(r.problems.some((x) => /arrangement or harmony/.test(x)), `${extra}: ${r.problems.join("; ")}`);
    }
  });
  it("prose uses of build, drop, major and solo are not arrangement changes", () => {
    assert.deepEqual(addedArrangement("The production builds around warm chords.", "Instrumentation is built around warm chords."), []);
    assert.deepEqual(addedArrangement("Pads play a major role; the kick drops out under a solo piano.", "Warm chords and piano."), []);
    assert.deepEqual(addedArrangement("A long build into the drop.", "Warm chords."), ["build", "drop"]);
  });

  it("a loop the brief asks for keeps its genre tempo", () => {
    assert.deepEqual(briefTempoGenreTargets("Build a loop at 138 UKG Dubstep"), [138]);
    assert.deepEqual(briefTempoGenreTargets("Reference loop: 138 UKG Dubstep"), []);
    assert.deepEqual(briefTempoGenreTargets("My loop at 142 Bass, darker"), []);
  });
});
