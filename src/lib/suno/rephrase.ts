/**
 * Rephrase: new wording for a prompt the Workbench wrote, with no AI. The same sonic plan is rendered again
 * with the same musical choices and the same phrases, in different sentence frames, connectors and order,
 * so every musical fact stays. A rewording is offered only when it passes every check the original passed.
 */
import { renderStyles, vocalPortion } from "./render.ts";
import { lengthWindow } from "./limits.ts";
import type { PromptCandidate } from "./types.ts";
import { briefFaithfulness, criticalGatesPass, validatePrompt } from "./validate.ts";

export interface Rephrased {
  text: string;
  /** The wording number used; pass it back to get the next one. */
  wording: number;
}

/** How many wordings to try before reporting that no other wording passes the checks. */
const ATTEMPTS = 24;

/** Rephrase applies to prompts the engine wrote; a pasted prompt kept by Fix mode has no plan to re-render. */
export function canRephrase(candidate: PromptCandidate): boolean {
  // An A/B pair differs only in bass articulation; rewording one side would break that, so A/B is left as is.
  if (candidate.plan.variationMode === "ab") return false;
  return !candidate.fixStrategy || candidate.fixStrategy === "recompiled";
}

/**
 * The next wording after `after` (0 is the prompt as generated) that differs from every text in `seen` and
 * passes the checks: length window, tempo, no artists, positive wording, no contradictions, nothing excluded,
 * and at least as many of the brief's own words as the original kept.
 */
export function rephrase(candidate: PromptCandidate, after = 0, seen: string[] = []): Rephrased | null {
  if (!canRephrase(candidate)) return null;
  const plan = candidate.plan;
  const keep = briefFaithfulness(candidate.styles, plan);
  const known = new Set([candidate.styles, ...seen].map((t) => t.toLowerCase()));
  for (let wording = after + 1; wording <= after + ATTEMPTS; wording++) {
    const text = renderStyles(plan, wording);
    if (known.has(text.toLowerCase())) continue;
    if (!rephraseAcceptable(text, candidate, keep)) continue;
    return { text, wording };
  }
  return null;
}

/**
 * The checks a rephrasing must pass: inside the chosen window (975 Detailed, 850 Tight, not only the
 * 1,000-character field limit), every critical gate, the brief's words kept, and the vocal share cap.
 * Also used to re-check a rephrasing restored from a saved session.
 */
export function rephraseAcceptable(text: string, candidate: PromptCandidate, keep = briefFaithfulness(candidate.styles, candidate.plan)): boolean {
  const plan = candidate.plan;
  const window = lengthWindow(plan.length);
  if (!canRephrase(candidate) || text.length < window.min || text.length > window.max) return false;
  if (!criticalGatesPass(validatePrompt(text, plan).hardGates)) return false;
  if (briefFaithfulness(text, plan) < keep) return false;
  return vocalPortion(text, plan) <= window.vocalShare * text.length;
}
