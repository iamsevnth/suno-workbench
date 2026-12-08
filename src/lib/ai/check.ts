/**
 * Gate for on-device AI rewording. The AI only proposes new wording for a prompt the deterministic
 * engine already built; this check decides whether that wording may be shown. It never repairs
 * the text: anything that fails is discarded, with the reasons.
 */
import type { PromptCandidate } from "../suno/types.ts";
import { briefFaithfulness, criticalGatesPass, validatePrompt } from "../suno/validate.ts";
import { lengthWindow } from "../suno/limits.ts";
import { engineVocalText, vocalClauses, vocalPortion } from "../suno/render.ts";
import { allStyles } from "../suno/ontology.ts";
import { applyTempoGenres } from "../suno/tempo-genre.ts";
import { tempoGenreNumbers } from "../suno/tempo-genre.ts";

export interface AiCheck {
  ok: boolean;
  /** The cleaned text (fences, quotes and labels removed). */
  text: string;
  /** Plain-language reasons the text was rejected; empty when ok. */
  problems: string[];
}

/** Removes the wrapping a chat model tends to add: code fences, quotes, "Styles:" labels. */
export function cleanAiText(raw: string): string {
  let t = raw.trim();
  t = t.replace(/^```[a-z]*\s*/i, "").replace(/\s*```$/, "");
  t = t.replace(/^(?:here(?:'s| is)[^:\n]*:|styles?(?: prompt)?:|rewritten(?: prompt)?:)\s*/i, "");
  t = t.replace(/^["“”']+|["“”']+$/g, "");
  return t.replace(/\s+/g, " ").trim();
}

const GATE_TEXT: Record<string, string> = {
  integerBpm: "the tempo (BPM) is missing or changed",
  protectedReferences: "it names an artist or says \"in the style of\"",
  positivePrompting: "it uses negative wording (no, avoid, without)",
  stylesOnly: "it contains lyrics or section tags",
  noContradictions: "it contradicts itself (tempo, vocals or mood)",
  noGenreBleed: "it adds wording from outside the genre",
  noExcludedConcepts: "it mentions something the brief excludes",
};

/**
 * Sentence-frame words the renderers use ("Instrumentation features", "The arrangement moves through"). A
 * rewording may change these freely; every other word carries a musical detail.
 */
// Plurals fold to the singular, four-letter ones included ("pads", "hats", "toms"); "keys" stays, since "key" is
// also the musical key.
const stem = (w: string) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && w !== "keys" ? w.slice(0, -1) : w);

const FRAME_WORDS = new Set(
  ("with into that then from over each every while through moves moving unfolds runs form record arrangement arranged " +
    "instrumentation built around palette sound balance finish finished features feature deliver delivers showcases " +
    "center centers centered uses sits rides leads replies answering answers answer gaps between settles carries " +
    "rhythm section production priorities front role goes design plus also they their this which where when " +
    "throughout mood delivered performance")
    .split(" ")
    .map(stem)
);

function detailWords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z0-9][a-z0-9'-]{3,}/g) ?? [];
  return new Set(words.map(stem).filter((w) => !FRAME_WORDS.has(w)));
}

/** Share of the original's musical detail words that a rewording kept, the share it must keep, and what it dropped. */
export const DETAIL_RETENTION = 0.8;
export function detailRetention(text: string, original: string): { share: number; missing: string[] } {
  const want = detailWords(original);
  if (!want.size) return { share: 1, missing: [] };
  const have = detailWords(text);
  const missing = [...want].filter((w) => !have.has(w));
  return { share: 1 - missing.length / want.size, missing };
}

/**
 * Words that name a sound, instrument or effect. A rewording may not bring in one the original never had
 * ("Phaser sweeps"): that changes the music, not the wording. Generic words (drums, percussion, bass, beat)
 * are not listed, so ordinary rewording passes.
 */
const SOUND_WORDS = new Set(
  ("synth synths pad pads piano keys rhodes wurlitzer organ guitar guitars strings violin cello viola harp flute " +
    "sax saxophone brass horn horns trumpet trombone choir bell bells pluck plucks marimba kalimba vibraphone " +
    "mallet mallets sitar tabla conga congas bongo bongos djembe cowbell timbale tambourine shaker shakers clap " +
    "claps snare snares kick kicks hat hats hi-hat cymbal cymbals tom toms rimshot rim rims 808 909 sub reese " +
    "wobble wub wubs growl growls supersaw supersaws arp arpeggio arpeggios sample samples chop chops riser risers " +
    "impact impacts sweep sweeps glitch stutter stutters gate gated tape vinyl crackle phaser flanger chorus vocoder " +
    "talkbox autotune auto-tune delay delays reverb distortion bitcrush bitcrushed sidechain saturation fuzz " +
    "harmonica banjo mandolin ukulele accordion bagpipes steel pedal-steel stab stabs drone drones " +
    "whistle whistles siren sirens airhorn air-horn gong timpani glockenspiel celesta clavinet theremin " +
    "oboe clarinet bassoon piccolo tuba cornet flugelhorn euphonium recorder ocarina xylophone harpsichord " +
    "melodica mellotron moog keyboard keyboards synthesizer synthesizers fiddle lute oud bouzouki balalaika " +
    "dulcimer zither koto shamisen erhu guzheng pipa didgeridoo steelpan steel-drum handpan cajon taiko " +
    "darbuka doumbek castanets triangle woodblock guiro maracas cabasa bodhran kazoo contrabass double-bass")
    .split(" ")
    .map(stem)
);

/** Sound, instrument and effect words the rewording has and the original doesn't. */
export function addedSounds(text: string, original: string): string[] {
  const words = (t: string) => new Set((t.toLowerCase().match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) ?? [])
    .flatMap((w) => [w, ...w.split("-")]).map(stem));
  const before = words(original);
  return [...words(text)].filter((w) => SOUND_WORDS.has(w) && !before.has(w));
}

/**
 * Arrangement and harmony changes: a new section ("a halftime breakdown"), a key or mode change ("shifts into
 * major") or a tempo feel changes the music, not the wording. Words that are also ordinary prose ("builds
 * around", "drops out", "a major role", "solo piano") count only in their musical sense; the engine's original
 * only needs the word itself.
 */
const SECTION = "(?:a|an|the|one|short|long|brief|extended|big|huge|tense|rising|slow|steady|first|second|third|final|last|new|another|sudden|quiet|stripped|main)";
const ARRANGEMENT: [string, RegExp, RegExp][] = [
  ["breakdown", /\bbreak-?downs?\b/, /\bbreak-?downs?\b/],
  ["bridge", new RegExp(`\\b${SECTION}\\s+bridges?\\b|\\bbridge\\s+section`), /\bbridges?\b/],
  ["halftime", /\bhalf[- ]?time\b/, /\bhalf[- ]?time\b/],
  ["double-time", /\bdouble[- ]?time\b/, /\bdouble[- ]?time\b/],
  ["intro", /\bintros?\b/, /\bintros?\b/],
  ["outro", /\boutros?\b/, /\boutros?\b/],
  ["verse", /\bverses?\b/, /\bverses?\b/],
  ["pre-chorus", /\bpre-?chorus\b/, /\bpre-?chorus\b/],
  ["interlude", /\binterludes?\b/, /\binterludes?\b/],
  ["build", new RegExp(`\\bbuild-?ups?\\b|\\b${SECTION}\\s+builds?\\b|\\bbuilds?\\s+(?:section|into|to|toward)\\b`), /\bbuild/],
  ["drop", new RegExp(`\\b${SECTION}\\s+drops?\\b|\\bdrops?\\s+(?:section|hits|lands)\\b`), /\bdrops?\b/],
  ["switch-up", /\bswitch-?ups?\b|\bbeat[- ]switch/, /\bswitch-?ups?\b|\bbeat[- ]switch/],
  ["key change", /\bkey[- ]changes?\b|\bmodulat\w*/, /\bkey[- ]changes?\b|\bmodulat\w*/],
  ["major", /\bmajor[- ](?:key|chords?|mode|scale|tonality|progressions?|harmony|feel|mood|lift|third|seventh)\b|\b(?:in|into|to)\s+(?:a\s+)?(?:bright\s+)?major\b/, /\bmajor\b/],
  ["minor", /\bminor[- ](?:key|chords?|mode|scale|tonality|progressions?|harmony|feel|mood|third|seventh)\b|\b(?:in|into|to)\s+(?:a\s+)?(?:dark\s+)?minor\b/, /\bminor\b/],
  ["fade-out", /\bfade-?outs?\b|\bfades?\s+out\b/, /\bfade/],
  ["a cappella", /\ba[- ]?capp?ella\b/, /\ba[- ]?capp?ella\b/],
  ["crescendo", /\bcrescendos?\b/, /\bcrescendo/],
  ["climax", /\bclimax\w*/, /\bclimax/],
  ["tempo change", /\btempo[- ](?:change|shift|drop)s?\b|\britardando\b/, /\btempo[- ](?:change|shift|drop)|\britardando/],
];

/** Arrangement and harmony changes the rewording has and the original doesn't. */
export function addedArrangement(text: string, original: string): string[] {
  const norm = (t: string) => t.toLowerCase().replace(/[\u2010-\u2015\u2212]/g, "-");
  const after = norm(text);
  const before = norm(original);
  return ARRANGEMENT.filter(([, inAnswer, inOriginal]) => inAnswer.test(after) && !inOriginal.test(before)).map(([label]) => label);
}

/** Common genre words beyond the library's names ("Techno", "Jazz"), so an added style is caught however it is named. */
const COMMON_GENRES = (
  "techno|house|trance|jazz|rock|metal|punk|reggae|reggaeton|dancehall|afrobeat|afrobeats|amapiano|country|folk|blues|gospel|" +
  "r&b|rnb|hip hop|rap|disco|funk|soul|ambient|synthwave|vaporwave|drum and bass|dnb|jungle|garage|grime|drill|phonk|" +
  "trap|dubstep|riddim|edm|k-pop|j-pop|pop|latin|salsa|bossa nova|samba|cumbia|ska|emo|grunge|shoegaze|lo-fi|lofi|" +
  "hardstyle|breakbeat|electro|idm|glitch hop|trip hop|orchestral|cinematic score|classical|opera|bluegrass|flamenco|tango"
).split("|");

/**
 * Genre names that are also ordinary words ("full of soul", "a drone under the pads", "breaks", "worship").
 * These count as an added genre only when a genre word follows them ("soul influence", "rock edge").
 */
const AMBIGUOUS_GENRES = new Set(
  ("ambient baile bassline breaks crossbreed drill drone garage gospel grime jersey jungle neuro opium orchestra " +
    "orchestral pop purple rage soul trailer trap wave wonky worship country folk emo latin opera classical rock " +
    "metal punk funk disco blues electro glitch tango cinematic score house rap").split(" ")
);
const GENRE_CONTEXT = "(?:\\s+(?:music|style|styled|tinged|inspired|infused|driven|leaning|flavou?red|laced|genre|influence|influences|influenced|elements?|flavou?r|feel|vibes?|fusion|edge|bounce|energy|track|sound|groove|beats?|rhythms?|production|record|song|cut))";

/**
 * A musical part named after a genre ("House drums:", "trap hats", "rock guitars") also marks it as a genre.
 * Words whose pairing with a part is ordinary sound-design language ("drone pads", "slap-pop bass") are left out.
 */
const PART_CONTEXT = "(?:\\s+(?:drums?|kicks?|snares?|hats|hi hats|claps|percussion|groove|chords?|stabs?|bass|basslines?|synths?|keys|piano|organ|guitars?|horns|brass|strings|loops?|breaks?))";
const NO_PART_CONTEXT = new Set(["pop", "drone", "wave", "wonky", "purple", "score", "rage", "trailer", "breaks", "opium"]);

const GENRE_PREFIX ="\\b(?:inspired by|influenced by|influences? (?:of|from)|elements? of|touch(?:es)? of|hints? of|shades? of|traces? of|nods? to|flavou?rs? of|in the style of|borrowing from|borrows from|a bit of|dose of|splash of|leaning toward|leans toward)\\s+(?:a |an |the |classic |modern |old-school |old school )?";

/** Genre names the rewording has and the original doesn't ("Techno influence."). Tempo numbers are ignored. */
export function addedGenres(text: string, original: string): string[] {
  const neutral = (t: string) => applyTempoGenres(t, 0, false).toLowerCase().replace(/[-\u2010-\u2015\u2212]/g, " ").replace(/\s*&\s*/g, " and ");
  const before = neutral(original);
  const after = neutral(text);
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // The answer needs genre context for an ambiguous word; the engine's original only needs the word itself
  // ("House at 124 BPM" already has house, so "House production" adds nothing).
  const has = (t: string, name: string, needContext: boolean) => {
    if (!needContext || !AMBIGUOUS_GENRES.has(name)) return new RegExp(`(?<![a-z0-9&])${esc(name)}(?![a-z0-9&])`).test(t);
    // Context after the name ("house production", "trap infused") or before it ("inspired by house").
    const after = NO_PART_CONTEXT.has(name) ? GENRE_CONTEXT : `(?:${GENRE_CONTEXT}|${PART_CONTEXT})`;
    return new RegExp(`(?<![a-z0-9&])${esc(name)}${after}(?![a-z0-9&])`).test(t) ||
      new RegExp(`${GENRE_PREFIX}${esc(name)}(?![a-z0-9&])`).test(t);
  };
  // Canonical names and every alias the library recognizes ("ghouse", "drum & bass"), plus common genre words.
  const vocabulary = [...allStyles().flatMap((g) => [g.name, ...(g.aliases ?? [])]), ...COMMON_GENRES]
    .filter((n) => !/\d/.test(n) && n.trim().length > 2)
    .map((n) => n.toLowerCase().replace(/-/g, " ").replace(/\s*&\s*/g, " and ").trim())
    .sort((a, b) => b.length - a.length);
  const found: string[] = [];
  for (const name of new Set(vocabulary)) {
    if (found.some((f) => f.includes(name))) continue;
    if (has(after, name, true) && !has(before, name, false)) found.push(name);
  }
  return found;
}

const DELIVERY = /\b(?:deliver(?:y|ies|ed|s)?|cadence|phrasing|phrases|intonation|diction|enunciat\w*|timbre|topline|flow)\b/i;
const VOICE_OWNER = /\b(?:female|male|feminine|masculine|androgynous|her|his|she|he|mc|emcee|frontwoman|frontman|diva|harmon(?:y|ies|ized|izing)|chant(?:s|ed|ing)?|humm(?:ed|ing))\b/i;

/**
 * Characters of the clauses that talk about the voice, including those with no vocal keyword: delivery words
 * tied to a singer ("female lead delivery", "her phrasing", "cadence ... his").
 */
function rewordedVocal(text: string): number {
  return text
    .split(/(?<=[.;])\s+/)
    .filter((clause) => vocalClauses(clause) > 0 || (DELIVERY.test(clause) && VOICE_OWNER.test(clause)))
    .reduce((n, clause) => n + clause.length, 0);
}

export function checkAiRewrite(raw: string, original: PromptCandidate): AiCheck {
  const text = cleanAiText(raw);
  const problems: string[] = [];
  if (!text) return { ok: false, text, problems: ["the model returned nothing"] };
  const result = validatePrompt(text, original.plan);
  if (!criticalGatesPass(result.hardGates)) {
    for (const [gate, pass] of Object.entries(result.hardGates)) {
      if (pass !== false) continue;
      if (gate === "characterRange") continue;
      if (GATE_TEXT[gate]) problems.push(GATE_TEXT[gate]);
    }
  }
  // The chosen length's own window (800–975 Detailed, 600–850 Tight), as the request asks, not the field limit.
  const window = lengthWindow(original.plan.length);
  if (text.length < window.min || text.length > window.max) problems.push(`length ${text.length} is outside ${window.min}–${window.max} characters`);
  // It must keep at least as many of the brief's own words (scenes, textures, instruments) as the original.
  if (briefFaithfulness(text, original.plan) < briefFaithfulness(original.styles, original.plan)) {
    problems.push("it dropped words from your brief that the original kept");
  }
  // A rewording keeps the result's own details too (drums, bass, vocals, arrangement, mix), not just the brief's.
  const kept = detailRetention(text, original.styles);
  if (kept.share < DETAIL_RETENTION) {
    problems.push(`it dropped details the original had (${kept.missing.slice(0, 6).join(", ")}${kept.missing.length > 6 ? ", …" : ""})`);
  }
  // A rewording changes words, not the music: no sound, instrument or effect the original didn't have.
  const added = addedSounds(text, original.styles);
  if (added.length) problems.push(`it added sounds the original didn't have (${added.slice(0, 6).join(", ")})`);
  const arrangement = addedArrangement(text, original.styles);
  if (arrangement.length) problems.push(`it added arrangement or harmony changes the original didn't have (${arrangement.slice(0, 4).join(", ")})`);
  const addedStyles = addedGenres(text, original.styles);
  if (addedStyles.length) problems.push(`it added genres the original didn't have (${addedStyles.slice(0, 4).join(", ")})`);
  // The vocal share cap (25% Detailed, 15% Tight) holds for AI wording too, measured exactly as the card shows it.
  if (original.plan.vocals?.present !== false) {
    const cap = window.vocalShare;
    // As the card measures it, plus any vocal clause the original didn't have beside the engine's own vocal sentence.
    // The engine's vocal sentence is already counted once, even when its wording changed, so it is left out here.
    // Outside the engine's vocal sentence, the vocal clauses may not grow beyond the original's (a few characters
    // of slack for reordered lists), so a second vocal sentence counts but a reordered one does not.
    // Only the engine's own vocal text is taken out (for native prompts that is a fragment of the lead sentence),
    // so vocal wording added around it in the same sentence still counts.
    // Delivery wording without a vocal keyword counts too ("a falling cadence and soft delivery"): beside the
    // engine's vocal text the singer is already named, elsewhere the clause must name one itself.
    const outside = (t: string) => {
      const engine = engineVocalText(t, original.plan);
      const marked = engine ? t.replace(engine, "\u0000") : t;
      return marked.split(/(?<=[.;])\s+/).reduce((n, clause) => {
        const owned = clause.includes("\u0000");
        const rest = clause.replace("\u0000", " ");
        const vocal = vocalClauses(rest) > 0 || (DELIVERY.test(rest) && (owned || VOICE_OWNER.test(rest)));
        return vocal ? n + rest.length : n;
      }, 0);
    };
    const engineKept = engineVocalText(text, original.plan);
    const added = engineKept ? Math.max(0, outside(text) - outside(original.styles) - 15) : 0;
    // When the engine's vocal wording is gone, the voice may be described without any vocal keyword
    // ("female lead delivery", "cadence falling"), so those clauses are found by what they describe.
    const measured = engineKept ? vocalPortion(text, original.plan) : Math.max(vocalPortion(text, original.plan), rewordedVocal(text));
    const share = (measured + added) / Math.max(1, text.length);
    if (share > cap) problems.push(`its vocal description takes ${Math.round(share * 100)}% of the characters (cap ${Math.round(cap * 100)}%)`);
  }
  if (text.toLowerCase() === original.styles.toLowerCase()) problems.push("it is the same as the original");
  return { ok: problems.length === 0, text, problems };
}

/** How the prompt states its tempo: "140 BPM", or a genre name that carries it ("138 UKG Dubstep"). */
function tempoRule(original: PromptCandidate): string {
  const named = tempoGenreNumbers(original.styles).includes(original.bpm);
  if (!named) return `the tempo written exactly as "${original.bpm} BPM"`;
  const label = /\b(?:deep[ -])?1[34]\d(?: UKG Dubstep| Bass| Grime| Halftime)?\b|\b(?:deep|wubby|wobble)[ -]1[34]\d\b/i.exec(original.styles)?.[0] ?? String(original.bpm);
  return `the genre name "${label}" written exactly like that, which already states the tempo (never add a separate BPM)`;
}

/** The instruction given to an AI model, on this device or in the assistant the user pastes it into. */
export function rewordInstruction(original: PromptCandidate): string {
  const window = lengthWindow(original.plan.length);
  return [
    "You rewrite music-style prompts for Suno. Rewrite the prompt below with new wording and sentence order.",
    `Keep every musical fact: ${tempoRule(original)}, every genre name, instrument, vocal detail, mood and production detail.`,
    "Do not add new instruments, genres or effects.",
    `Write between ${window.min} and ${window.max} characters.`,
    "Describe only what to hear: never write no, avoid, without or don't.",
    "No artist names, no lyrics, no section tags in brackets.",
    "Return only the rewritten prompt, with no title, quotes or explanation.",
  ].join(" ");
}
