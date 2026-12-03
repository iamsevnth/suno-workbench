import { dropMismatchedCompiled } from "./affinity.ts";
import { inferBlendBand } from "./genre-atlas.ts";
import { bpmNotes, resolveGenreBlend, stripTemplateBoilerplate, stripVocalLeadIn } from "./blend.ts";
import { genreNamesLongestFirst, matchGenre } from "./ontology.ts";
import { extractBriefPhrases } from "./brief.ts";
import { GENERAL_SUB, NATIVE_SUBS } from "./native/catalog.ts";
import { labelOf, nativeCovers, nativeHits } from "./native/compose.ts";
import { NativeRoute, ParsedInput, PromptLength, VocalPreferences } from "./types.ts";
import { extractConstraintIntent, parseTempoIntent, parseKeyIntent, parseMeterIntent, parseArrangementCues } from "./intent.ts";
import { briefTempoGenreTargets, inTempoWindow, namesTempoGenre, parseFormTempoGenres } from "./tempo-genre.ts";

const COUNT_RE = /(?:generate|make|create|variants?|prompts?)\s*[:=]?\s*(\d{1,2})\b/i;
const N_FLAG_RE = /(?:^|\s)(?:-n|--count)\s*(\d{1,2})\b/i;

export const MOOD_WORDS = [
  "dark",
  "brooding",
  "menacing",
  "sinister",
  "ominous",
  "nocturnal",
  "shadowy",
  "gritty",
  "dystopian",
  "dangerous",
  "predatory",
  "aggressive",
  "apocalyptic",
  "emotional",
  "melancholic",
  "bittersweet",
  "vulnerable",
  "intimate",
  "yearning",
  "reflective",
  "soulful",
  "heartbroken",
  "nostalgic",
  "cathartic",
  "euphoric",
  "soaring",
  "uplifting",
  "triumphant",
  "anthemic",
  "explosive",
  "liberating",
  "cinematic",
  "epic",
  "monumental",
  "dramatic",
  "tense",
  "suspenseful",
  "immersive",
  "expansive",
  "atmospheric",
  "ritualistic",
  "ceremonial",
  "occult",
  "hypnotic",
  "ancient",
  "mystical",
  "tribal",
  "primal",
  "spiritual",
  "entrancing",
  "processional",
  "futuristic",
  "cybernetic",
  "mechanical",
  "digital",
  "neon",
  "synthetic",
  "kinetic",
  "energetic",
  "high energy",
  "high-energy",
  "hype",
  "heavy",
  "bouncy",
  "swaggering",
  "luxurious",
  "sleek",
  "seductive",
  "polished",
  "moody",
  "expensive",
  "controlled",
  "minimal",
  "raw",
  "organic",
  "warm",
  "cold",
  "restrained",
];

export const ATMOSPHERE_WORDS = [
  "ritual",
  "club",
  "festival",
  "late-night",
  "late night",
  "underground",
  "trailer",
  "horror",
  "cavernous",
  "neon",
  "industrial",
  "smoke",
  "haze",
  "occult",
  "ceremonial",
];

export const INSTRUMENT_PATTERNS: [RegExp, string][] = [
  [/\b(?:acoustic|nylon[- ]string|nylon|classical|steel[- ]string|fingerpicked|fingerstyle)\s+guitars?\b/i, "acoustic guitar"],
  [/(?<!acoustic |nylon |nylon-string |classical |steel-string |steel string |fingerpicked |fingerstyle )\b(?:r&b|rnb|clean electric|melodic)?\s*guitars?\b/i, "clean electric guitar"],
  [/\b(?<!electric )piano\b/i, "sparse piano"],
  [/\brhodes\b/i, "Rhodes electric piano"],
  [/\bpads?\b/i, "atmospheric pads"],
  [/\bplucks?\b/i, "synth plucks"],
  [/\b808s?\b/i, "sliding 808"],
  [/\bsubs?\b/i, "deep mono sub"],
  [/\bwubs?\b|\bwobble\b|\bwubby\b/i, "rounded wobble bass"],
  [/\bgrowls?\b/i, "bass growls"],
  [/\breese\b/i, "Reese bass"],
  [/\bhand drums?\b|\bceremonial percussion\b|\bglobal percussion\b/i, "ceremonial hand percussion"],
  [/\bcowbell\b/i, "cowbell accents"],
  [/\bsynths?\b/i, "synths"],
  [/\bvocal chops?\b/i, "vocal chops"],
  [/\bsoul samples?\b|\bchopped soul\b/i, "warm chopped soul-inspired fragments"],
];

/**
 * Whether a brief mentions vocals in any form: singers, rap, a voice, vocal chops, a choir, lyrics, or
 * a male/female lead. Exclusions ("no vocals") are removed before this runs, so they don't count.
 */
const VOCAL_REFERENCE = /\b(?:vocals?|vocalists?|vocali[sz]\w*|singers?|singing|sings?|sung|songbird|voices?|voiced|rap|raps|rapper|rappers|rapping|rapped|mcs?|emcees?|choirs?|choral|chants?|chanting|lyrics?|lyrical|topline|harmon(?:y|ies) vocals?|ad[- ]?libs?|falsetto|croon\w*|spoken[- ]word|a[- ]?capp?ella|duets?|male|female|feat\.?|featuring|hums?|humming|whisper\w*|scat\w*|yodel\w*)\b/i;

export function mentionsVocals(brief: string): boolean {
  return VOCAL_REFERENCE.test(extractConstraintIntent(brief).positiveText);
}

export function parseUserInput(
  raw: string,
  options?: {
    count?: number;
    profileEnabled?: boolean;
    mode?: "minimal" | "standard" | "advanced" | "reference" | "rewrite" | "variants";
    variationMode?: "precision" | "exploration" | "ab";
    /** The Instrumental toggle: a brief that never mentions vocals stays instrumental. */
    instrumentalDefault?: boolean;
    /** Detailed (800–975) or Tight (600–850) prompts. */
    length?: PromptLength;
  }
): ParsedInput {
  // Fix mode re-reads the compiler's own output; its filler sentences are not user intent.
  const constraintIntent = extractConstraintIntent(stripTemplateBoilerplate(raw.trim()));
  const sourceText = constraintIntent.positiveText;
  // Tempo-named genres in any spelling ("138 Bass", "Deep 138", "Dubstep UKG") are read as the genre the library
  // knows; their number is read as the tempo below, from the brief as written.
  const text = parseFormTempoGenres(sourceText);
  const lower = text.toLowerCase();
  const looksLikeDraft =
    text.length > 400 ||
    /primary instrumentation:/i.test(text) ||
    (/bpm\b/i.test(text) &&
      /mix priorities|form uses|textures? use|low-end hierarchy|drive the low end/i.test(text));

  let count = options?.count ?? 3;
  const countMatch = text.match(COUNT_RE) || text.match(N_FLAG_RE);
  if (countMatch) count = Math.min(12, Math.max(1, parseInt(countMatch[1], 10)));

  const tempoIntent = parseTempoIntent(sourceText);
  // "138 UKG dubstep" with no target BPM asks for 138; the genre's own "140" sets nothing (tempo-genre.ts).
  // Only a target or range BPM outranks genre-name tempos: a reference loop's or feel BPM is context, and two
  // conflicting genre tempos are not settled by it.
  const explicitTarget = tempoIntent.mentions.some((m) => m.role === "target" || m.role === "range");
  const genreTargets = briefTempoGenreTargets(sourceText);
  const bpm = explicitTarget ? tempoIntent.bpm
    : genreTargets.length === 1 ? genreTargets[0]
    : genreTargets.length > 1 ? undefined
    : tempoIntent.bpm;

  const wantsVariety =
    /\b(variety|various|diverse|surprise|random|wild|explore|anything|something new|mix it up|different genres?|full library)\b/i.test(
      text
    );

  // "Garage band" is a kind of band, not UK garage.
  const genres = extractGenresInOrder(text.replace(/\bgarage[- ]band\b/gi, "band"));
  // "UKG" on its own means UKG dubstep, never UK garage.
  if (/\bukg\b/i.test(text) && !genres.some((g) => /\bukg\b/i.test(g))) {
    genres.push("UKG Dubstep");
  }
  if (/\britual\s+bass\b/i.test(text) && !genres.some((g) => /ritual/i.test(g))) {
    genres.push("Ritual Bass");
  }

  // One primary plus at most two supporting genres: repeats and a broad genre named beside its own
  // sub-genre ("Trap" beside "Aggressive Trap", "Dubstep" beside "Deep Dubstep") collapse here.
  const blend = resolveGenreBlend(genres);
  genres.splice(0, genres.length, ...blend.genres);

  // Moods in the order the brief used them, so the first-named mood leads.
  const moods = MOOD_WORDS.filter((m) => includesPhrase(lower, m)).sort(
    (a, b) => moodPosition(lower, a) - moodPosition(lower, b)
  );
  const atmospheres = ATMOSPHERE_WORDS.filter((a) => lower.includes(a));

  const instrumentText = dropMismatchedCompiled(text, genres);
  const instruments: string[] = [];
  for (const [re, label] of INSTRUMENT_PATTERNS) {
    if (re.test(instrumentText) && !instruments.includes(label)) instruments.push(label);
  }
  const explicitInstruments = extractExplicitInstruments(instrumentText);

  const namedVoice = /\b(?:male|female)\b[^.!?\n]{0,55}\b(?:singer|vocal|voice|rapper|rapping|singing)\b|\b(?:singer|vocalist|rapper|rapping|sung[- ]?rap)\b/i.test(text);
  const explicitInstrumental = /^\s*(?:an?\s+)?instrumental\b/i.test(text) ||
    /\b(?:strictly|purely|fully|mostly)\s+instrumental\b|\binstrumental[- ]only\b|\binstrumental\s+(?:track|song|piece|cut|version|remix)\b/i.test(text);
  // In source-prompt rewrites, vocal chops are an effect, not consent to
  // invent a lead singer. An explicitly named singer still takes precedence.
  const vocalFxOnly = /\bvocal[- ]chops?(?:[- ]style)?\b|\bchopped vocal samples?\b/i.test(text) && !namedVoice &&
    !/\b(?:lead vocals?|sung vocals?|melodic rap|singing voice)\b/i.test(text);
  let instrumental = explicitInstrumental || (options?.mode === "rewrite" && vocalFxOnly) || (!namedVoice && /\binstrumental\b/i.test(text)) ||
    constraintIntent.exclusions.some((x) => /^(?:lead\s+)?vocals?$|^singing$|^rapping$/i.test(x));
  // The Instrumental toggle applies only when the brief says nothing about vocals; any mention wins.
  const instrumentalByToggle = !instrumental && options?.instrumentalDefault === true && !mentionsVocals(text);
  if (instrumentalByToggle) instrumental = true;
  const vocals: VocalPreferences = extractVocalDetails(text, lower, instrumental);

  // If a rap vocal style was detected but no genre was explicitly given, seed with authentic hip-hop/trap genres
  // A brief that raps with no genre at all is a rap record: the native modern-rap and sung-rap banks take it,
  // and the seeded library genres below stay only for draft and rewrite modes.
  let seedText = "";
  const seeded = new Set<string>();
  if (genres.length === 0 && vocals.style && vocals.style !== "sung" && vocals.style !== "chops") {
    if (nativeHits(text).length === 0) {
      seedText = vocals.style === "melodic-rap" || vocals.style === "autotuned-rap" ? "autotuned sung-rap" : vocals.style === "mumble-rap" ? "trap rap" : "modern rap";
    }
    const before = genres.length;
    if (vocals.style === "mumble-rap") {
      genres.push("SoundCloud Trap", "Minimal Dark Trap");
    } else if (vocals.style === "autotuned-rap") {
      genres.push("Melodic Trap", "Rage Trap");
    } else if (vocals.style === "melodic-rap") {
      genres.push("Melodic Trap", "Southern Trap");
    } else if (vocals.style === "lyrical-rap") {
      genres.push("Boom Bap", "Conscious Hip Hop");
    } else if (vocals.style === "talk-rap") {
      genres.push("West Coast Hip Hop", "Minimal Dark Trap");
    } else {
      genres.push("Southern Trap", "Aggressive Trap");
    }
    genres.slice(before).forEach((g) => seeded.add(g));
  }

  const grooveHints: string[] = [];
  if (/\bswing|swung|shuffle\b/i.test(text)) grooveHints.push("swung");
  if (/\bhalf[- ]?time\b/i.test(text)) grooveHints.push("half-time");
  if (/\b2[- ]?step\b/i.test(text)) grooveHints.push("2-step");
  if (/\bsyncopat/i.test(text)) grooveHints.push("syncopated");
  if (/\bfour[- ]on[- ]the[- ]floor|4\/4 club\b/i.test(text)) grooveHints.push("four-on-the-floor");
  if (/\bhead-nod|head nod\b/i.test(text)) grooveHints.push("head-nod");
  if (/\bkinetic\b/i.test(text)) grooveHints.push("kinetic physical pocket");

  const bassHints: string[] = [];
  if (/\b808\b/i.test(text)) bassHints.push("sliding 808");
  if (/\bwub|wobble|wubby\b/i.test(text)) bassHints.push("rounded wobble bass");
  if (/\bgrowl\b/i.test(text)) bassHints.push("bass growls");
  if (/\breese\b/i.test(text)) bassHints.push("Reese bass");
  if (/\bneuro\b/i.test(text)) bassHints.push("modulated neuro mid-bass");
  if (/\bsub\b/i.test(text)) bassHints.push("deep mono sub");
  if (/\blfo|oscillat/i.test(text)) bassHints.push("LFO-routed wobble movement");
  if (/\bportamento\b/i.test(text)) bassHints.push("portamento bass slides");
  if (/\bfm\s+(?:growl|bass|mid[- ]?bass)/i.test(text)) bassHints.push("FM growl pulses");
  if (/\bcall[- ]and[- ]response\b/i.test(text)) bassHints.push("bass call-and-response");
  if (/\blong (?:sub|808) (?:tail|sustain)/i.test(text)) bassHints.push("long mono sub sustain");

  const drumHints: string[] = [];
  if (/\btrap hats?|hi[- ]?hats?\b/i.test(text)) drumHints.push("rapid trap hats");
  if (/\bskippy\b/i.test(text)) drumHints.push("skippy rims");
  if (/\bpunchy kicks?\b/i.test(text)) drumHints.push("punchy kicks");
  if (/\bspacious snare\b/i.test(text)) drumHints.push("spacious snare placement");
  if (/\bhard downbeat\b/i.test(text)) drumHints.push("hard downbeat kicks");
  if (/\bsnare rolls?\b/i.test(text)) drumHints.push("accelerating snare rolls");
  if (/\brim (?:ticks?|clicks?)\b/i.test(text)) drumHints.push("rim ticks between snare gaps");
  if (/\bghost percussion\b/i.test(text)) drumHints.push("pocketed ghost percussion");
  if (/\bmetallic percussion\b/i.test(text)) drumHints.push("metallic percussion flicks");
  if (/\btom (?:fills?|accents?)\b/i.test(text)) drumHints.push("evolving tom fills");

  const harmonyHints: string[] = [];
  if (/\bphrygian\b/i.test(text)) harmonyHints.push("Phrygian tension around the flat second");
  if (/\bminor\s+(?:add9|9th|ninth)\b|\bminor9\b/i.test(text)) harmonyHints.push("minor add9 voicings");
  if (/\badd11\b|\b11th\b/i.test(text)) harmonyHints.push("add11 extensions");
  if (/\bsuspended\b|\bsus2\b|\bsus4\b/i.test(text)) harmonyHints.push("suspended chord voicings");
  if (/\b(?:mpc[- ]style|chopped)\s+(?:soul|gospel|r&b)?\s*sample/i.test(text)) {
    harmonyHints.push("chopped sample harmony fragments");
  }

  const arrangementHints: string[] = [];
  if (/\bbuild\b/i.test(text)) arrangementHints.push("gradual build");
  if (/\bdrop\b/i.test(text)) arrangementHints.push("towering drop");
  if (/\bbreakdown\b/i.test(text)) arrangementHints.push("stripped breakdown");
  if (/\bcontrast\b/i.test(text)) arrangementHints.push("intimate-to-massive contrast");
  if (/\bkinetic\b/i.test(text)) arrangementHints.push("groove-forward momentum", "drop-focused payoff");
  if (/\bpre[- ]?drop\b.*\bchoke|\bchoke stops?\b|\bhard cuts?\b/i.test(text)) {
    arrangementHints.push("pre-drop choke stop");
  }
  if (/\bsecond drop\b|\bdrop ?2\b/i.test(text)) {
    arrangementHints.push("second drop with denser automation and wider mids");
  }
  if (/\bnegative space\b|\bselective silence\b|\bdrum dropouts?\b|\bdropouts? for tension\b/i.test(text)) {
    arrangementHints.push("negative space and selective drum dropouts");
  }
  if (/\breload\b|\bfakeout\b/i.test(text)) arrangementHints.push("reload pause and fakeout silence");

  const mixHints: string[] = [];
  if (/\bwide\b/i.test(text)) mixHints.push("wide harmonic field");
  if (/\bmono\b/i.test(text)) mixHints.push("centered mono low end");
  if (/\bcrisp\b/i.test(text)) mixHints.push("crisp drum transients");
  if (/\breverb\b/i.test(text)) mixHints.push(/\b(?:short|dry|tight)\b[^.\n,;]{0,35}\breverb\b|\breverb\b[^.\n,;]{0,35}\b(?:short|dry|tight)\b/i.test(text) ? "short dry reverb" : "reverb space that fits the arrangement");
  if (/\bsidechain|side[- ]chained\b/i.test(text)) mixHints.push("sidechain pump with transient space");
  if (/\bheadroom\b/i.test(text)) mixHints.push("limiter loudness with stable headroom");
  if (/\blow[- ]?mids?\b/i.test(text)) mixHints.push("controlled low mids");
  if (/\bstereo width|stereo widening\b/i.test(text)) mixHints.push("controlled stereo width");
  if (/\bparallel comp(?:ression)?\b/i.test(text)) mixHints.push("parallel compression for weight");

  const soundDesignHints: string[] = [];
  if (/\bglitch\b/i.test(text)) soundDesignHints.push("digital glitches");
  if (/\bdrone\b/i.test(text)) soundDesignHints.push("deep drones");
  if (/\bgranular\b/i.test(text)) soundDesignHints.push("granular textures");
  if (/\bmetallic\b/i.test(text)) soundDesignHints.push("metallic modulation");
  if (/\briser|impacts?\b/i.test(text)) soundDesignHints.push("cinematic risers and impacts");
  if (/\bwhite[- ]noise\b/i.test(text)) soundDesignHints.push("white-noise lifts");
  if (/\btape[- ]?stop\b/i.test(text)) soundDesignHints.push("tape-stop turns");
  if (/\breverse (?:swell|cymbal|texture)/i.test(text)) soundDesignHints.push("reverse swells");
  if (/\b(?:sample|chop).*(?:stutter|retrigger)|\bretrigger/i.test(text)) soundDesignHints.push("sample retrigger stutters");

  const drafts: string[] = [];
  if (looksLikeDraft) drafts.push(text);
  const draftBlocks = text.match(/```[\s\S]*?```/g) || [];
  for (const b of draftBlocks) {
    drafts.push(b.replace(/```\w*\n?|\n?```/g, "").trim());
  }

  const references: string[] = [];
  const refMatches = text.matchAll(
    /(?:like|ref(?:erence)?s?|inspired by|in the style of)\s+([A-Z][\w\s.&'-]{1,40})/g
  );
  for (const m of refMatches) references.push(m[1].trim());

  const mandatory: string[] = [];
  const mandMatches = text.matchAll(/mandatory\s*[:=]\s*([^;\n]+)/gi);
  for (const m of mandMatches) mandatory.push(m[1].trim());
  if (wantsVariety) mandatory.push("__variety__");

  let mode = options?.mode ?? "minimal";
  if (looksLikeDraft || drafts.length) mode = "rewrite";
  else if (references.length) mode = "reference";
  else if (wantsVariety || (count > 1 && options?.mode !== "minimal")) {
    mode = options?.mode ?? "variants";
  } else if (genres.length || bpm || moods.length) {
    const detail =
      instruments.length + grooveHints.length + bassHints.length + (vocals.present ? 1 : 0);
    mode = detail >= 3 ? "advanced" : genres.length || bpm ? "standard" : "minimal";
  }

  const key = parseKeyIntent(text);
  const meter = parseMeterIntent(text);
  const arrangementCues = parseArrangementCues(text);

  // Scenes, textures, described instruments and genre words the library lacks travel into the prompt as written.
  const phrases = extractBriefPhrases(text, (chunk) => {
    const c = chunk.toLowerCase();
    return !!matchGenre(c) || nativeHits(c).length > 0 || MOOD_WORDS.some((m) => includesPhrase(c, m));
  });
  const nativeNotes: string[] = [];
  const hits = nativeHits(seedText ? `${text}, ${seedText}` : text);
  const uncovered = genres.filter((g) => {
    if (seeded.has(g) && (seedText || hits.length)) return false;
    const def = matchGenre(g);
    return !(def && nativeCovers(hits, def));
  });
  let native: NativeRoute | undefined;
  let finalGenres = genres.slice(0, 3);
  const isDraftLike = mode === "rewrite" || mode === "reference" || looksLikeDraft || references.length > 0 || drafts.length > 0;
  if (!isDraftLike && !wantsVariety) {
    if (hits.length && uncovered.length === 0) {
      native = {
        primary: hits[0].sub.id,
        secondary: hits[1] && hits[1].sub.id !== hits[0].sub.id ? hits[1].sub.id : undefined,
        tertiary: hits[2] && hits[2].sub.id !== hits[0].sub.id && hits[2].sub.id !== hits[1]?.sub.id ? hits[2].sub.id : undefined,
        verbatim: phrases.unknownGenres[0],
        labels: {
          tertiary: hits[2] && hits[2].sub.id !== hits[0].sub.id && hits[2].sub.id !== hits[1]?.sub.id ? labelOf(hits[2]) : undefined,
          primary: labelOf(hits[0]),
          secondary: hits[1] && hits[1].sub.id !== hits[0].sub.id ? labelOf(hits[1]) : undefined,
        },
      };
    } else if (!hits.length && genres.length === 0) {
      native = { primary: GENERAL_SUB.id, verbatim: phrases.unknownGenres[0] };
    }
  }
  if (native) {
    const primary = NATIVE_SUBS.find((sub) => sub.id === native.primary) ?? GENERAL_SUB;
    finalGenres = native.verbatim ? [native.verbatim] : native.primary === "general" ? [] : [primary.name];
    if (native.secondary) finalGenres.push(NATIVE_SUBS.find((sub) => sub.id === native.secondary)?.name ?? "");
    if (native.tertiary) finalGenres.push(NATIVE_SUBS.find((sub) => sub.id === native.tertiary)?.name ?? "");
    finalGenres = finalGenres.filter(Boolean);
    if (native.verbatim) {
      nativeNotes.push(
        `"${native.verbatim}" is not in the genre library, so it is used exactly as written${primary.id === "general" ? " with general-purpose sounds" : ` over ${primary.name.toLowerCase()} sounds`}.`
      );
    } else if (native.primary === "general") {
      nativeNotes.push("No genre was named, so the prompt uses general-purpose sounds built from your mood, scene and instruments.");
    }
    if (bpm != null && primary.id !== "general" && (bpm < primary.bpm[0] - 8 || bpm > primary.bpm[1] + 8)) {
      nativeNotes.push(`${bpm} BPM is outside the usual ${primary.bpm[0]}-${primary.bpm[1]} BPM for ${primary.name}; kept as requested.`);
    }
  } else if (phrases.unknownGenres.length) {
    nativeNotes.push(
      `"${phrases.unknownGenres[0]}" is not in the genre library; it is kept in the prompt as written and the closest known genres supply the sounds.`
    );
  }

  return {
    // The brief as written (genre spellings included), for the Fidelity Inspector and the brief-word checks.
    raw: sourceText === text ? instrumentText : dropMismatchedCompiled(sourceText, finalGenres),
    count,
    genres: finalGenres,
    genreNotes: [
      ...blend.notes,
      ...(bpm != null && !native ? bpmNotes(genres, bpm) : []),
      ...nativeNotes,
      ...(!explicitTarget && genreTargets.length > 1
        ? [`The brief names two tempos through genre names (${genreTargets.join(" and ")}), so neither is assumed; add a BPM to choose one.`]
        : []),
      ...(bpm != null && !inTempoWindow(bpm) && namesTempoGenre([...finalGenres, text].join(" "))
        ? [`Tempo-named genres ("140 UKG Dubstep", "140 Bass") carry their number only at 135–145 BPM, so at ${bpm} BPM they are written without it ("UKG", "UK bass").`]
        : []),
    ],
    length: options?.length,
    scenes: phrases.scenes,
    textures: phrases.textures,
    instrumentPhrases: phrases.instrumentPhrases,
    unknownGenres: phrases.unknownGenres,
    native,
    bpm,
    key,
    meter,
    tempoMentions: tempoIntent.mentions,
    exclusions: constraintIntent.exclusions,
    arrangementCues,
    variationMode: options?.variationMode ?? "precision",
    moods,
    atmospheres,
    instruments,
    explicitInstruments: explicitInstruments.length ? explicitInstruments : undefined,
    vocals: Object.keys(vocals).length ? vocals : undefined,
    grooveHints,
    bassHints,
    drumHints,
    harmonyHints,
    arrangementHints,
    mixHints,
    soundDesignHints,
    drafts,
    references,
    mandatory,
    instrumental,
    instrumentalByToggle,
    profileEnabled: options?.profileEnabled ?? true,
    blendBand: inferBlendBand(text, genres, wantsVariety, options?.profileEnabled ?? true),
    mode,
  };
}

function extractGenresInOrder(text: string): string[] {
  const lower = text.toLowerCase();
  const names = genreNamesLongestFirst();
  const hits: { name: string; index: number; len: number }[] = [];

  for (const name of names) {
    const needle = name.toLowerCase();
    let from = 0;
    while (from < lower.length) {
      const idx = lower.indexOf(needle, from);
      if (idx < 0) break;
      const before = idx === 0 || /[\s,+/|&(x×-]/.test(lower[idx - 1]);
      const after =
        idx + needle.length >= lower.length ||
        /[\s,+/|&).;x×-]/.test(lower[idx + needle.length]);
      if (before && after) {
        const covered = hits.some(
          (h) => idx >= h.index && idx + needle.length <= h.index + h.len && h.len > needle.length
        );
        if (!covered) {
          for (let i = hits.length - 1; i >= 0; i--) {
            const h = hits[i];
            if (h.index >= idx && h.index + h.len <= idx + needle.length && h.len < needle.length) {
              hits.splice(i, 1);
            }
          }
          if (!hits.some((h) => h.name === name)) {
            hits.push({ name, index: idx, len: needle.length });
          }
        }
        break;
      }
      from = idx + 1;
    }
  }

  // A bare "&" stays inside names such as "R&B" or "D&B"; only a spaced " & " separates genres.
  const chunks = text
    .split(/\s*(?:\+|\/|,|\s&\s| x | × |\band\b)\s*/i)
    .map((c) => c.trim())
    .filter(Boolean);
  for (const chunk of chunks) {
    const cleaned = chunk.replace(/\b\d{2,3}\s*bpm\b/gi, "").trim();
    const found = matchGenre(cleaned);
    if (found && !hits.some((h) => h.name === found.name)) {
      // Locate the longest spelling the brief used ("ukg-dubstep" for UKG Dubstep), and let it
      // replace shorter names found inside it ("dubstep"), as the name scan above does.
      const spelling = [found.name.toLowerCase(), ...found.aliases]
        .filter((s) => lower.includes(s))
        .sort((a, b) => b.length - a.length)[0];
      const idx = spelling ? lower.indexOf(spelling) : -1;
      const len = spelling ? spelling.length : found.name.length;
      if (idx >= 0) {
        for (let i = hits.length - 1; i >= 0; i--) {
          const h = hits[i];
          if (h.index >= idx && h.index + h.len <= idx + len && h.len < len) hits.splice(i, 1);
        }
      }
      hits.push({ name: found.name, index: idx >= 0 ? idx : lower.length, len });
    }
  }

  // A "UKG" not already inside a longer genre name ("UKG Trap", "140 UKG") is UKG dubstep.
  const ukg = lower.search(/\bukg\b/);
  if (ukg >= 0 && !hits.some((h) => /\bukg\b/i.test(h.name))) {
    hits.push({ name: "UKG Dubstep", index: ukg, len: 3 });
  }

  hits.sort((a, b) => a.index - b.index);
  return hits.map((h) => h.name);
}

function moodPosition(hay: string, mood: string): number {
  const escaped = mood.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, "i").exec(hay);
  return m ? m.index : Number.MAX_SAFE_INTEGER;
}

/** Whole-word match that tolerates punctuation, so "uplifting," and "dark." both count. */
function includesPhrase(hay: string, needle: string): boolean {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, "i").test(hay);
}

function clampBpm(n: number): number {
  return Math.min(200, Math.max(60, n));
}

function extractExplicitInstruments(text: string): string[] {
  const explicit: string[] = [];
  const map: [RegExp, string][] = [
    [/\b(?:acoustic|electric|clean|nylon|12-string)?\s*guitars?\b/i, "guitar"],
    [/\brhodes(?:\s+piano|\s+electric piano)?\b/i, "Rhodes electric piano"],
    [/\b(?:acoustic|upright|grand|felt)?\s*(?<!electric )pianos?\b/i, "piano"],
    [/\b808s?\b/i, "808 bass"],
    [/\bsynths?\b|\bsynthesizers?\b/i, "synth"],
    [/\bpads?\b/i, "pads"],
    [/\bstrings?|violins?|cellos?\b/i, "strings"],
    [/\bbrass|horns?|trumpets?|trombones?\b/i, "brass"],
    [/\bflutes?\b/i, "flute"],
    [/\bsax(?:ophone)?s?\b/i, "saxophone"],
    [/\bbells?\b/i, "bells"],
    [/\bplucks?\b/i, "synth plucks"],
    [/\bkalimba|marimba|mallets?\b/i, "mallets"],
    [/\bharp\b/i, "harp"],
    [/\borgans?\b/i, "organ"],
    [/\bhand drums?|percussion|congas?|bongos?|djembe|cajon\b/i, "hand percussion"],
    [/\bvocal chops?\b/i, "vocal chops"],
    [/\b(?:mpc[- ]style|chopped|pitched[- ]?up)\s+(?:soul|gospel|r&b)?\s*sample(?:s|d)?\b/i, "chopped sample"],
  ];

  for (const [re, name] of map) {
    if (re.test(text) && !explicit.includes(name)) {
      explicit.push(name);
    }
  }
  return explicit;
}

const VOCAL_CLAUSE_RE =
  /vocal|voice|tone|cadence|flow|deliver|phras|rap|sung|sing|croon|falsetto|harmon|auto[- ]?tune|tuned|gloss|reverb|delay|double|ad-?lib|breath|rasp|smooth|airy|sultry|grit|silky|velvet|honey|soulful|tenor|baritone|soprano|alto|register|belt|whisper|chop/i;

/**
 * The vocal segment runs to the end of the sentence, so "female vocals, high energy"
 * would carry the mood into the vocal line. Keep the first clause and every later
 * comma clause that still describes the voice.
 */
function dropNonVocalClauses(segment: string): string {
  const [first, ...rest] = segment.split(/\s*,\s*/);
  // A clause that opens another section of a compiled prompt ("Instrumentation is built around ...") ends
  // the vocal description; "harmonic" in it must not read as a vocal word.
  const end = rest.findIndex((clause) => OTHER_SECTION_RE.test(clause));
  const own = end < 0 ? rest : rest.slice(0, end);
  return [first, ...own.filter((clause) => VOCAL_CLAUSE_RE.test(clause))].join(", ");
}

const OTHER_SECTION_RE =
  /^(?:instrumentation|palette|the sound palette|arranged with|textures? use|texture design|fx bed|transitions lean|scene changes|ear-candy|mix\b|the mix|balance leans|finish the mix|arrangement|the arrangement|form uses|structure|the record|sections? (?:move|run)|the harmonic bed|melodic hooks|low end|the low end|bass is|drums sit|the rhythm settles)/i;

function extractVocalDetails(text: string, lower: string, instrumental: boolean): VocalPreferences {
  const vocals: VocalPreferences = {};
  if (instrumental) {
    vocals.present = false;
    return vocals;
  }

  const hasVocalMention =
    /\b(vocal|vocals|voice|singing|singer|rapper|rapping|rap|bars|sung-rap|melodic-rap|sing-rap|talk-rap|mumble|cadence|croon|falsetto|soprano|mezzo|contralto|alto|tenor|baritone)\b/i.test(
      text
    );

  if (!hasVocalMention && !/\bfemale\b|\bmale\b/i.test(text)) {
    return vocals;
  }

  if (/\bfemale\b/i.test(text)) vocals.presentation = "female";
  if (/\bmale\b/i.test(text) && !/\bfemale\b/i.test(text)) vocals.presentation = "male";

  // Registers
  const regMatch = text.match(
    /\b(soprano|mezzo-soprano|mezzo|contralto|alto|tenor|baritone|bass-baritone|countertenor)\b/i
  );
  if (regMatch) vocals.register = regMatch[1].toLowerCase();

  // Timbres & Cultural Tone
  const descriptors: string[] = [];
  if (/\bblack male vocal tone\b/i.test(text)) {
    descriptors.push("Black male vocal tone");
    vocals.presentation = "male";
  } else if (/\bmale vocal tone\b/i.test(text)) {
    descriptors.push("male vocal tone");
  } else if (/\bfemale vocal tone\b/i.test(text)) {
    descriptors.push("female vocal tone");
  }

  const timbreMatches: [RegExp, string][] = [
    [/\bsmooth(?:\s+tone)?\b/i, "smooth tone"],
    [/\bsmoky\b/i, "smoky tone"],
    [/\bbreathy\b/i, "breathy"],
    [/\bairy\b/i, "airy"],
    [/\bsultry\b/i, "sultry"],
    [/\bgritty\b/i, "gritty"],
    [/\braspy\b/i, "raspy"],
    [/\bsilky\b/i, "silky"],
    [/\bwarm\b/i, "warm"],
    [/\bdeep\b/i, "deep resonant tone"],
    [/\bresonant\b/i, "resonant tone"],
    [/\bintimate\b/i, "intimate"],
    [/\braw\b/i, "raw"],
    [/\bcrisp\b/i, "crisp"],
    [/\bvelvety\b/i, "velvety"],
    [/\bhoneyed\b/i, "honeyed"],
    [/\bsoulful\b/i, "soulful"],
  ];

  for (const [re, label] of timbreMatches) {
    if (re.test(text) && !descriptors.includes(label)) {
      descriptors.push(label);
      if (!vocals.timbre && !label.includes("Black male")) vocals.timbre = label;
    }
  }

  // Delivery & Cadence
  const deliveryMatches: [RegExp, string][] = [
    [/\blaid[- ]?back cadence\b/i, "laid-back cadence"],
    [/\brelaxed cadence\b/i, "relaxed cadence"],
    [/\bmelodic sung[- ]?rap phrases\b/i, "melodic sung-rap phrases"],
    [/\bconversational cadence\b/i, "conversational cadence"],
    [/\brhythmic spoken[- ]?flow\b/i, "rhythmic spoken-flow"],
    [/\btriplet flow\b/i, "triplet flow"],
    [/\brapid cadence\b/i, "rapid cadence"],
    [/\bdouble[- ]?time\b/i, "double-time cadence"],
    [/\bpunchy delivery\b/i, "punchy delivery"],
    [/\beffortless pocket\b/i, "effortless pocket"],
    [/\bconfident swagger\b/i, "confident swagger"],
  ];

  for (const [re, label] of deliveryMatches) {
    if (re.test(text) && !descriptors.includes(label)) {
      descriptors.push(label);
      if (!vocals.delivery) vocals.delivery = label;
    }
  }

  // Effects & Processing
  const procList: string[] = [];
  if (/\bprominent auto[- ]?tune gloss\b/i.test(text)) {
    procList.push("prominent autotune gloss");
    descriptors.push("prominent autotune gloss");
  } else if (/\bauto[- ]?tune gloss\b/i.test(text)) {
    procList.push("autotune gloss");
    descriptors.push("autotune gloss");
  } else if (/\bhard auto[- ]?tune\b/i.test(text)) {
    procList.push("hard autotune");
    descriptors.push("hard autotune");
  } else if (/\bauto[- ]?tuned?\b/i.test(text)) {
    procList.push("autotuned pitch correction");
    descriptors.push("autotuned pitch correction");
  }

  if (/\bplate reverb\b/i.test(text)) procList.push("vintage plate reverb");
  if (/\bslapback(?: delay)?\b/i.test(text)) procList.push("slapback delay");
  if (/\btape saturation\b|\btape warmth\b/i.test(text)) procList.push("tape saturation");
  if (/\bstereo doubles\b|\bdoubled vocals\b/i.test(text)) procList.push("stereo doubles");
  if (/\bvocal chops?\b/i.test(text)) procList.push("vocal chops");

  // Style detection
  if (/\bmumble[- ]?(rap|flow|vocal|rapper)?\b|\bsoundcloud[- ]?(rap|rapper|trap)?\b|\bcloud[- ]?rap\b/i.test(text)) {
    vocals.style = "mumble-rap";
    procList.push("slurred mumble delivery", "heavy autotune saturation");
  } else if (/\bauto[- ]?tuned? rap\b|\bauto[- ]?tune rap\b|\bhard auto[- ]?tune\b|\brobotic rap\b|\brage[- ]?trap\b/i.test(text)) {
    vocals.style = "autotuned-rap";
    procList.push("hard auto-tune retune speed", "pitch-snapped precision");
  } else if (
    /\blyrical[- ]?(bars?|rap|flow)?\b|\b(complex|technical|dense) (bars?|rhymes?)\b|\bfast[- ]?(rap|flow)\b|\bchopper (rap|flow)\b|\bboom[- ]?bap (rap|flow|bars)\b|\bbars\b|\bmulti[- ]syllab/i.test(
      text
    )
  ) {
    vocals.style = "lyrical-rap";
    procList.push("crisp consonant articulation", "breath control");
  } else if (/\btalk[- ]?rap\b|\bspoken[- ]word\b|\btalk[- ]sing\b|\bconversational rap\b|\bspoken rap\b|\bdeadpan rap\b|\bdetroit (flow|rap)\b/i.test(text)) {
    vocals.style = "talk-rap";
    procList.push("dry conversational cadence", "rhythmic spoken-flow");
  } else if (/\bsung[- ]?rap\b|\bmelodic[- ]?rap\b|\bsing[- ]?rap\b|\brap & singer\b|\bsinger & rap\b/i.test(text)) {
    vocals.style = "melodic-rap";
    procList.push("melodic sung-rap cadence", "autotuned pitch correction");
  } else if (/\brapping\b|\brap\b|\brappers?\b|\bspitting bars\b|\bdrill\b/i.test(text)) {
    vocals.style = "rap";
  } else if (/\b(pure |traditional |clean pop )?singing\b|\bsinger(?! & rap)\b|\bsung(?!\s*[- ]?rap)\b|\benglish (singing|vocal)/i.test(text)) {
    vocals.style = "sung";
  } else if (/\bvocal chops?\b/i.test(text)) {
    vocals.style = "chops";
  }

  // Extract rawDescription segment
  const vocalSegmentRegex =
    /(?:(?:[a-z-]+\s+){0,2}(?:black\s+|white\s+|african\s+)?\b(?:male|female|lead)\s+(?:[a-z-]+\s+){0,2}vocal[^.!?\n;]*|(?:melodic\s+)?sung[- ]?rap[^.!?\n;]*|vocal[^.!?\n;]*|rap\s+vocal[^.!?\n;]*)/i;
  const match = text.match(vocalSegmentRegex);
  if (match && match[0].trim().length > 10) {
    vocals.rawDescription = stripVocalLeadIn(dropNonVocalClauses(match[0].trim()));
  } else if (hasVocalMention) {
    // Comma and "+" separate genres from the vocal in one-line briefs ("Melodic Trap, male rap"),
    // so only the part that names the vocal is quoted, never the genre list.
    const clauses = text.split(/(?<=[.!?;])\s+|\n+|\s*[,+]\s*/);
    const vc = clauses.find((c) =>
      /\b(vocal|vocals|voice|singer|singing|rapper|rap|sung-rap|melodic-rap)\b/i.test(c)
    );
    if (vc) vocals.rawDescription = stripVocalLeadIn(vc.trim());
  }

  if (procList.length) {
    vocals.processing = [...new Set([...(vocals.processing ?? []), ...procList])];
  }
  if (descriptors.length) {
    vocals.descriptors = [...new Set(descriptors)];
  }

  if (/\benglish\b/i.test(text)) vocals.language = "English";
  if (/\bportuguese\b|\bbrazilian portuguese\b/i.test(text)) vocals.language = "Brazilian Portuguese";

  vocals.present = true;
  return vocals;
}
