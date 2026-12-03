/** Regression tests for the Codex review of the v5.8.0 merge head (9683a06). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateStylesPrompts } from "../src/lib/suno/generate.ts";
import { addedGenres, checkAiRewrite } from "../src/lib/ai/check.ts";
import { lengthWindow, LENGTH_WINDOWS } from "../src/lib/suno/limits.ts";
import { briefTempoFromGenre, briefTempoGenreTargets } from "../src/lib/suno/tempo-genre.ts";
import { analyzePromptFidelity } from "../src/lib/suno/fidelity.ts";
import { rephrase } from "../src/lib/suno/rephrase.ts";
import { recheckWordings } from "../src/hooks/useStylesWorkbench.ts";
import type { PromptLength } from "../src/lib/suno/types.ts";

const detailed = generateStylesPrompts("Dark melodic dubstep at 150 BPM, female lead vocal, cinematic strings", { count: 1, seed: 7 }).prompts[0];
const reorder = (t: string) => t.split(/(?<=\.)\s+/).reverse().join(" ");

describe("AI and assistant wording: the chosen window, genres and vocal cap", () => {
  it("rejects a Detailed rewording of 976–1,000 characters", () => {
    let text = reorder(detailed.styles);
    const pad = " Wide stereo pads.";
    while (text.length < 980) text = text.replace(/\.$/, `,${pad.slice(0, -1).toLowerCase()}.`);
    const long = text.slice(0, 990);
    assert.ok(long.length > 975 && long.length <= 1000, String(long.length));
    const r = checkAiRewrite(long.replace(/\s+\S*$/, "."), detailed);
    assert.equal(r.ok, false);
    assert.ok(r.problems.some((x) => /outside 800–975/.test(x)), r.problems.join("; "));
  });

  it("rejects an answer that adds a genre", () => {
    assert.deepEqual(addedGenres(`${detailed.styles} Techno influence.`, detailed.styles), ["techno"]);
    const r = checkAiRewrite(reorder(detailed.styles).replace(/\.$/, ", with a techno influence."), detailed);
    assert.ok(r.problems.some((x) => /added genres/.test(x)), r.problems.join("; "));
  });

  it("holds the vocal share to the cap itself, with no allowance", () => {
    const tight = generateStylesPrompts("melodic dubstep, emotional, female vocals", { count: 1, seed: 7, length: "tight" }).prompts[0];
    const sentences = tight.styles.split(/(?<=\.)\s+/);
    const body = sentences.filter((s) => !/vocal|voice|singer/i.test(s)).join(" ");
    let vocal = " Breathy female vocal with soft doubles.";
    // Grow the vocal clause until it sits just above 15% of the whole.
    while ((vocal.length) / (body.length + vocal.length) <= 0.16) vocal = vocal.replace(/\.$/, " and airy harmonies.");
    const r = checkAiRewrite(body + vocal, tight);
    assert.ok(r.problems.some((x) => /vocal description takes 1[6-9]% .*cap 15%/.test(x)), r.problems.join("; "));
  });

  it("still accepts faithful rewordings across briefs and both lengths", () => {
    for (const b of ["Trap + UKG Dubstep, dark, female vocals", "indie folk ballad, warm acoustic guitar, breathy female alto vocals", "house, uplifting, piano", "neo soul, smoky female vocals"]) {
      for (const length of ["detailed", "tight"] as const) {
        for (const p of generateStylesPrompts(b, { count: 2, seed: 7, length }).prompts) {
          const r = checkAiRewrite(reorder(p.styles), p);
          assert.equal(r.ok, true, `${b} ${length}: ${r.problems.join("; ")}`);
        }
      }
    }
  });
});

describe("conflicting tempo-genre numbers in a brief", () => {
  const brief = "138 UKG Dubstep with 142 Bass, dark";
  it("assumes neither tempo and says so", () => {
    assert.deepEqual(briefTempoGenreTargets(brief), [138, 142]);
    assert.equal(briefTempoFromGenre(brief), undefined);
    const r = generateStylesPrompts(brief, { count: 1, seed: 7 });
    assert.ok(r.parsed.genreNotes?.some((n) => /two tempos through genre names \(138 and 142\)/.test(n)), JSON.stringify(r.parsed.genreNotes));
  });
  it("the Fidelity Inspector reports the conflict instead of picking one", () => {
    const out = generateStylesPrompts(brief, { count: 1, seed: 7 }).prompts[0];
    const tempo = analyzePromptFidelity(brief, out.styles).findings.find((f) => f.id === "target-tempo");
    assert.equal(tempo?.status, "review", JSON.stringify(tempo));
  });
});

describe("saved sessions", () => {
  it("an unknown stored length is read as Detailed instead of crashing", () => {
    assert.equal(lengthWindow("compact" as unknown as PromptLength), LENGTH_WINDOWS.detailed);
    assert.equal(lengthWindow(undefined), LENGTH_WINDOWS.detailed);
  });

  it("restored card wordings are checked again; tampered or misplaced ones are dropped", () => {
    const prompts = generateStylesPrompts("UKG dubstep, dark", { count: 2, seed: 7 }).prompts;
    const good = rephrase(prompts[0]);
    assert.ok(good);
    const answer = reorder(prompts[1].styles);
    const kept = recheckWordings({
      0: { text: good.text, source: "rephrase", wording: good.wording },
      1: { text: answer, source: "assistant" },
      2: { text: good.text, source: "rephrase", wording: good.wording },
    }, prompts);
    assert.deepEqual(Object.keys(kept), ["0", "1"]);
    const tampered = recheckWordings({
      0: { text: `${good.text} Techno influence with 140 BPM.`, source: "rephrase", wording: good.wording },
      1: { text: "No drums.", source: "assistant" },
    }, prompts);
    assert.deepEqual(tampered, {});
  });
});
