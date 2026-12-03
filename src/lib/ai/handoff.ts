/**
 * "Use your own AI assistant": for browsers without on-device AI (Brave, Edge, Firefox, Safari, phones).
 * Websites cannot call Brave Leo, Microsoft Copilot or other assistants directly, so the user copies a
 * ready-made request, pastes it into the assistant they choose, and pastes the answer back. The Workbench
 * sends nothing itself; the answer is shown only if it passes the same checks as on-device AI wording.
 */
import type { PromptCandidate } from "../suno/types.ts";
import { checkAiRewrite, rewordInstruction, type AiCheck } from "./check.ts";

/** The text the user copies into their assistant: the instruction, then the prompt to reword. */
export function assistantRequest(prompt: PromptCandidate, styles = prompt.styles): string {
  return `${rewordInstruction(prompt)}\n\nPrompt to rewrite:\n${styles}`;
}

/**
 * Checks an answer pasted back from an assistant: against the wording on the card (`prompt`) and, when that
 * is not the engine's own wording, against the engine's prompt too (`engine`). Passing both means a chain of
 * rewordings never drifts from the result, and the same check holds when the answer is restored later.
 */
export function checkAssistantAnswer(answer: string, prompt: PromptCandidate, engine: PromptCandidate = prompt): AiCheck {
  const shown = checkAiRewrite(answer, prompt);
  if (engine === prompt || engine.styles === prompt.styles) return shown;
  const base = checkAiRewrite(answer, engine);
  const problems = [...new Set([...shown.problems, ...base.problems.filter((p) => !/same as the original/.test(p))])];
  return { ok: problems.length === 0, text: shown.text, problems };
}
