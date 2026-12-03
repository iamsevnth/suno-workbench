import { useEffect, useRef, useState } from "react";
import { ShowDialog } from "../components/Dialog.tsx";
import { copyToClipboard } from "../lib/browser/clipboard.ts";
import { downloadFile } from "../lib/browser/download.ts";
import {
  HISTORY_KEY,
  isRestorableResult,
  LEGACY_HISTORY_KEY,
  loadHistory,
  readRaw,
  removeKey,
  saveHistory,
  writeRaw,
} from "../lib/browser/storage.ts";
import { generateStylesPrompts } from "../lib/suno/generate.ts";
import { pickSuggestions, SURPRISE_BRIEF } from "../lib/suno/suggestions.ts";
import { historyFileStamp } from "../lib/suno/title-case.ts";
import { GenerateResult, HistoryEntry, PromptCandidate, PromptLength } from "../lib/suno/types.ts";
import { formatAllPromptsTxt } from "../lib/suno/v6.ts";
import { formatTitle, renderStyles } from "../lib/suno/render.ts";
import { rephraseAcceptable } from "../lib/suno/rephrase.ts";
import { checkAiRewrite } from "../lib/ai/check.ts";

/** Wording a result card shows instead of the engine's: a Rephrase, or a checked answer from the user's assistant. */
export interface ActiveWording {
  text: string;
  source: "rephrase" | "assistant";
  /** For a rephrase: the wording number the engine rendered it with, so a restored one can be rendered again. */
  wording?: number;
}

const STORAGE_KEY = "suno-styles-generator:v1";
const SUGGEST_KEY = "suno-styles-suggestions:v1";
export const DEFAULT_COUNT = 3;
export type CompilerMode = "create" | "fix";

type Parsed = GenerateResult["parsed"];

interface SessionSnapshot {
  input: string;
  compilerMode: CompilerMode;
  count: number;
  profileEnabled: boolean;
  instrumentalDefault: boolean;
  promptLength: PromptLength;
  variationMode: "precision" | "exploration" | "ab";
  generation: number;
  seedUsed: number;
  lastAction: string;
  prompts: PromptCandidate[];
  parsed: Parsed | null;
  wordings: Record<number, ActiveWording>;
}

type StorageArea = "session" | "local";

// Touching window.sessionStorage itself can throw in sandboxed frames, so resolve it inside try.
function storageFor(area: StorageArea): Storage | null {
  try {
    return area === "session" ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
}

/** Session data: a failed write only means the draft is not restored on reload. */
function writeJson(area: StorageArea, key: string, value: unknown): void {
  writeRaw(storageFor(area), key, value);
}

/** The stored session, keeping only fields of the expected type. */
function readSession(): StoredSession {
  const raw = readRaw(storageFor("session"), STORAGE_KEY);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const count = num(r.count);
  return {
    input: str(r.input),
    compilerMode: r.compilerMode === "fix" ? "fix" : "create",
    count: count != null && count >= 1 && count <= 12 ? Math.round(count) : undefined,
    profileEnabled: typeof r.profileEnabled === "boolean" ? r.profileEnabled : undefined,
    instrumentalDefault: r.instrumentalDefault === true,
    promptLength: r.promptLength === "tight" ? "tight" : "detailed",
    variationMode: r.variationMode === "exploration" || r.variationMode === "ab" ? r.variationMode : "precision",
    generation: num(r.generation),
    seedUsed: num(r.seedUsed),
    lastAction: str(r.lastAction),
    hasResults: r.hasResults === true && isRestorableResult(r.result),
    result: isRestorableResult(r.result) ? (r.result as StoredSession["result"]) : undefined,
    wordings: readWordings(r.wordings),
  };
}

/** Keeps only restored wordings that still pass the checks for the result at their position. */
export function recheckWordings(wordings: Record<number, ActiveWording>, prompts: PromptCandidate[]): Record<number, ActiveWording> {
  const out: Record<number, ActiveWording> = {};
  for (const [k, w] of Object.entries(wordings)) {
    const prompt = prompts[Number(k)];
    if (!prompt) continue;
    // A rephrase must be exactly what the engine renders for its wording number; an assistant answer must pass
    // the AI wording checks again.
    // An older or edited session can hold a plan the renderer can't read: that wording is dropped, never a crash.
    let ok = false;
    try {
      ok = w.source === "rephrase"
        ? w.wording != null && w.wording > 0 && renderStyles(prompt.plan, w.wording) === w.text && rephraseAcceptable(w.text, prompt)
        : (() => { const r = checkAiRewrite(w.text, prompt); return r.ok && r.text === w.text; })();
    } catch {
      ok = false;
    }
    if (ok) out[Number(k)] = w;
  }
  return out;
}

/** Stored card wordings (Rephrase or an assistant's answer), keeping only well-formed entries. */
export function readWordings(v: unknown): Record<number, ActiveWording> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  const out: Record<number, ActiveWording> = {};
  for (const [k, w] of Object.entries(v as Record<string, unknown>)) {
    const i = Number(k);
    if (!Number.isInteger(i) || i < 0 || typeof w !== "object" || w === null) continue;
    const { text, source } = w as Record<string, unknown>;
    const { wording } = w as Record<string, unknown>;
    if (typeof text === "string" && text && (source === "rephrase" || source === "assistant")) {
      // Only a rephrase keeps its counter, and only a small positive one: an edited huge value would stall Rephrase.
      const counter = source === "rephrase" && Number.isSafeInteger(wording) && (wording as number) > 0 && (wording as number) <= 100_000;
      out[i] = { text, source, ...(counter ? { wording: wording as number } : {}) };
    }
  }
  return out;
}

interface StoredSession {
  input?: string;
  compilerMode?: CompilerMode;
  count?: number;
  profileEnabled?: boolean;
  instrumentalDefault?: boolean;
  promptLength?: PromptLength;
  variationMode?: "precision" | "exploration" | "ab";
  generation?: number;
  seedUsed?: number;
  lastAction?: string;
  hasResults?: boolean;
  result?: { prompts: PromptCandidate[]; parsed: Parsed };
  wordings?: Record<number, ActiveWording>;
}

function saveSession(s: SessionSnapshot): void {
  const stored: StoredSession = {
    input: s.input,
    compilerMode: s.compilerMode,
    count: s.count,
    profileEnabled: s.profileEnabled,
    instrumentalDefault: s.instrumentalDefault,
    promptLength: s.promptLength,
    variationMode: s.variationMode,
    generation: s.generation,
    seedUsed: s.seedUsed,
    lastAction: s.lastAction,
    hasResults: s.prompts.length > 0,
    result: s.prompts.length && s.parsed ? { prompts: s.prompts, parsed: s.parsed } : undefined,
    wordings: s.prompts.length ? s.wordings : undefined,
  };
  writeJson("session", STORAGE_KEY, stored);
}

function initialSuggestions(): string[] {
  const raw = readRaw(storageFor("session"), SUGGEST_KEY);
  const chips = Array.isArray(raw) ? raw.filter((c): c is string => typeof c === "string" && c.length > 0) : [];
  if (chips.length) {
    return chips[0] === SURPRISE_BRIEF ? chips : [SURPRISE_BRIEF, ...chips];
  }
  const fresh = pickSuggestions(Date.now() >>> 0);
  writeJson("session", SUGGEST_KEY, fresh);
  return fresh;
}

function toHistoryEntry(brief: string, seed: number, profileEnabled: boolean, instrumentalDefault: boolean, promptLength: PromptLength, prompts: PromptCandidate[]): HistoryEntry {
  return {
    id: `${Date.now()}-${seed}`,
    createdAt: new Date().toISOString(),
    brief,
    seed,
    profileEnabled,
    instrumentalDefault,
    promptLength,
    prompts: prompts.map((p) => ({
      title: p.title,
      seed: p.seed,
      key: p.key,
      styles: p.styles,
      characters: p.characters,
      bpm: p.bpm,
      score: p.score,
      primaryGenre: p.plan.primaryGenre,
      secondaryGenre: p.plan.secondaryGenre,
      accentGenre: p.plan.accentGenre,
      recipeId: p.plan.recipeId,
    })),
  };
}

/** State and actions for the Styles Compiler, persisted per session; history persists across visits. */
export function useStylesWorkbench(showDialog: ShowDialog) {
  const [stored] = useState(readSession);
  const restored = stored.hasResults ? stored.result : undefined;

  const [input, setInput] = useState(stored.input ?? "");
  const [compilerMode, setCompilerMode] = useState<CompilerMode>(stored.compilerMode ?? "create");
  const [count, setCount] = useState(stored.count ?? DEFAULT_COUNT);
  const [profileEnabled, setProfileEnabled] = useState(stored.profileEnabled ?? true);
  const [instrumentalDefault, setInstrumentalDefault] = useState(stored.instrumentalDefault ?? false);
  const [promptLength, setPromptLength] = useState<PromptLength>(stored.promptLength ?? "detailed");
  const [variationMode, setVariationMode] = useState<"precision" | "exploration" | "ab">(stored.variationMode ?? "precision");
  const [generation, setGeneration] = useState(stored.generation ?? 0);
  const [seedUsed, setSeedUsed] = useState(stored.seedUsed ?? 0);
  const [prompts, setPrompts] = useState<PromptCandidate[]>(restored?.prompts ?? []);
  const [parsed, setParsed] = useState<Parsed | null>(restored?.parsed ?? null);
  const [lastAction, setLastAction] = useState(stored.lastAction ?? "");
  const [suggestions, setSuggestions] = useState<string[]>(initialSuggestions);
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory(storageFor("local")));
  const [isGenerating, setIsGenerating] = useState(false);
  // Per result (by position): the wording on the card when it isn't the engine's. Cleared with new results.
  // Restored wordings are checked again against their results: a stale or edited saved session can't put
  // unchecked text on a card labeled "passed the checks".
  const [wordings, setWordings] = useState<Record<number, ActiveWording>>(() =>
    restored && stored.result ? recheckWordings(stored.wordings ?? {}, stored.result.prompts) : {});
  const briefRef = useRef<HTMLTextAreaElement>(null);

  // Persist the whole session on every change so switching pages never loses a draft brief.
  useEffect(() => {
    saveSession({ input, compilerMode, count, profileEnabled, instrumentalDefault, promptLength, variationMode, generation, seedUsed, lastAction, prompts, parsed, wordings });
  }, [input, compilerMode, count, profileEnabled, instrumentalDefault, promptLength, variationMode, generation, seedUsed, lastAction, prompts, parsed, wordings]);

  const generate = () => {
    const brief = input.trim();
    if (!brief) {
      setLastAction(
        compilerMode === "fix"
          ? "Paste an existing Suno Styles prompt first — nothing was generated."
          : "Enter a creative brief first — nothing was generated."
      );
      return;
    }

    setIsGenerating(true);
    try {
      const seed = (Math.floor(Math.random() * 1e9) ^ Date.now()) >>> 0;
      const avoidFingerprints = history
        .filter((e) => e.brief.trim() === brief)
        .flatMap((e) => (e.prompts || []).map((p) => p.recipeId).filter(Boolean))
        .slice(-80) as string[];
      const out = generateStylesPrompts(brief, {
        count,
        profileEnabled,
        // Fix mode rewrites an existing prompt, so the toggle doesn't apply there.
        instrumentalDefault: compilerMode === "fix" ? false : instrumentalDefault,
        // Fix mode keeps the pasted prompt's own Detailed window.
        length: compilerMode === "fix" ? "detailed" : promptLength,
        seed,
        avoidFingerprints,
        mode: compilerMode === "fix" ? "rewrite" : undefined,
        variationMode: compilerMode === "fix" ? "precision" : variationMode,
      });
      const nextGeneration = generation + 1;

      setSeedUsed(seed);
      setWordings({});
      setPrompts(out.prompts);
      setParsed(out.parsed);
      setGeneration(nextGeneration);

      const saved = saveHistory(storageFor("local"), [...history, toHistoryEntry(brief, seed, profileEnabled, compilerMode !== "fix" && instrumentalDefault, compilerMode === "fix" ? "detailed" : promptLength, out.prompts)]);
      setHistory(saved.kept);

      const head = out.prompts[0]?.styles.slice(0, 48).replace(/\s+/g, " ") ?? "";
      const bpmNote = out.parsed.bpm != null ? `${out.parsed.bpm} BPM` : "BPM inferred";
      setLastAction(
        `${compilerMode === "fix" ? "fixed" : "created"} · seed ${seed} · ${bpmNote} · ${out.prompts.length} styles · "${head}..."`
      );
      if (saved.reason === "quota") {
        showDialog(
          "error",
          "History Not Saved",
          "This browser's storage is full, so this run was not added to your saved history. Export History to keep a copy, then Clear History to free space."
        );
      } else if (saved.trimmed > 0) {
        setLastAction(
          `seed ${seed} · ${out.prompts.length} styles · history full, so the ${saved.trimmed} oldest ${
            saved.trimmed === 1 ? "entry was" : "entries were"
          } removed. Export History to keep everything.`
        );
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "unknown error";
      setLastAction(`Generate failed: ${message}. Try again.`);
    } finally {
      setIsGenerating(false);
    }
  };

  const reset = () => {
    setInput("");
    setCompilerMode("create");
    setCount(DEFAULT_COUNT);
    setProfileEnabled(true);
    setVariationMode("precision");
    setGeneration(0);
    setSeedUsed(0);
    setPrompts([]);
    setWordings({});
    setParsed(null);
    setLastAction("Reset — input, mode and current variations cleared. History kept.");
    briefRef.current?.focus();
  };

  const clearResults = () => {
    setPrompts([]);
    setWordings({});
    setLastAction("Current results cleared. Brief and history kept.");
  };

  const refreshSuggestions = () => {
    const next = pickSuggestions((Math.random() * 1e9) >>> 0);
    setSuggestions(next);
    writeJson("session", SUGGEST_KEY, next);
    setLastAction("Example briefs refreshed — click one to fill the brief box.");
  };

  const applySuggestion = (text: string) => {
    setCompilerMode("create");
    setInput(text);
    setLastAction("Brief filled from an example — press Generate Styles to compile.");
    briefRef.current?.focus();
  };

  const toggleProfile = (enabled: boolean) => {
    setProfileEnabled(enabled);
    setLastAction(
      enabled
        ? "Hybrid bass profile on — used on the next Generate Styles."
        : "Hybrid bass profile off — used on the next Generate Styles."
    );
  };

  const toggleInstrumental = (enabled: boolean) => {
    setInstrumentalDefault(enabled);
    setLastAction(
      enabled
        ? "Instrumental on — briefs that don't mention vocals stay instrumental on the next Generate Styles."
        : "Instrumental off — used on the next Generate Styles."
    );
  };

  /** A card reports the wording it shows; null means it is back to the engine's. */
  const setWording = (index: number, wording: ActiveWording | null) => {
    setWordings((current) => {
      const next = { ...current };
      if (wording) next[index] = wording;
      else delete next[index];
      return next;
    });
  };

  /** The results as the cards show them. */
  const shownPrompts = (): PromptCandidate[] =>
    prompts.map((p, i) => {
      const w = wordings[i];
      return w ? { ...p, styles: w.text, characters: w.text.length, title: formatTitle(p.seed, p.bpm, p.key, w.text.length) } : p;
    });

  const changeLength = (length: PromptLength) => {
    setPromptLength(length);
    setLastAction(
      length === "tight"
        ? "Length: Tight (600–850 characters) — used on the next Generate Styles."
        : "Length: Detailed (800–975 characters) — used on the next Generate Styles."
    );
  };

  const copyStyle = async (styles: string) => {
    const ok = await copyToClipboard(styles);
    showDialog(
      ok ? "ok" : "error",
      ok ? "Copied" : "Clipboard Blocked",
      ok
        ? "This style is on your clipboard. Paste it into Suno's Styles field."
        : "This browser blocked clipboard access. Allow clipboard access for this site, or select the style text and copy it manually (Ctrl+C / Cmd+C)."
    );
  };

  const downloadAllPrompts = async () => {
    if (!prompts.length) return;
    // The pack carries what each card shows: a Rephrase or an assistant's wording where one is in use.
    const text = formatAllPromptsTxt(shownPrompts());
    const filename = `suno-styles-${historyFileStamp()}.txt`;
    downloadFile(filename, text, "text/plain;charset=utf-8");
    const ok = await copyToClipboard(text);
    showDialog(
      "ok",
      ok ? "Copied All Prompts" : "Prompts Downloaded",
      ok
        ? `${filename} was downloaded. The same pack is on your clipboard.`
        : `${filename} was saved. Clipboard access is blocked — open the text file if you need to paste.`
    );
    setLastAction(`Downloaded ${filename}`);
  };

  const exportHistory = () => {
    if (!history.length) return;
    const filename = `suno-history-${historyFileStamp()}.json`;
    const payload = { exportedAt: new Date().toISOString(), count: history.length, entries: history };
    downloadFile(filename, JSON.stringify(payload, null, 2), "application/json");
    setLastAction(`Exported ${filename}`);
  };

  const clearHistory = () => {
    setHistory([]);
    removeKey(storageFor("local"), HISTORY_KEY);
    removeKey(storageFor("local"), LEGACY_HISTORY_KEY);
    setLastAction("History cleared.");
  };

  return {
    briefRef,
    input,
    compilerMode,
    setCompilerMode,
    setInput,
    count,
    setCount,
    profileEnabled,
    toggleProfile,
    instrumentalDefault,
    toggleInstrumental,
    promptLength,
    changeLength,
    wordings,
    setWording,
    variationMode,
    setVariationMode,
    generation,
    seedUsed,
    prompts,
    parsed,
    lastAction,
    suggestions,
    history,
    isGenerating,
    generate,
    reset,
    clearResults,
    refreshSuggestions,
    applySuggestion,
    copyStyle,
    downloadAllPrompts,
    exportHistory,
    clearHistory,
  };
}

export type StylesWorkbench = ReturnType<typeof useStylesWorkbench>;
