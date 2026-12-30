/**
 * Write Course Builder edits into a Moodle H5P activity (hvp.xml).
 * A page with questions is one H5P activity: everything above the questions is its
 * description (`intro`), the questions are its H5P content. Only what differs is changed.
 */
import { patchActivityXmlField } from "@workspace/mbz-parser";
import { componentKey, matchToOriginal, type ComponentLike } from "./mbzExportMatch";
import {
  H5P_NOTE,
  libraryBase,
  readH5pContent,
  stripHtml,
  type H5pContent,
  type H5pPart,
} from "./mbzHvpMap";
import { validateQuestionProps } from "./questionValidation";
import type { QuestionProps, QuestionType } from "./types";

type Json = Record<string, unknown>;

interface Answer {
  text: string;
  correct: boolean;
}

/** A question without ids and implementer notes, so two can be compared. */
interface Question {
  type: QuestionType;
  prompt: string;
  /** Empty for נכון / לא נכון. */
  answers: Answer[];
  /** נכון / לא נכון only: which one is right. */
  isTrue: boolean;
  explanation: string;
}

export interface HvpEditResult {
  xml: string;
  /** Components for the activity description, in page order. */
  intro: ComponentLike[];
  /** Hebrew, one line each, without the page name. */
  warnings: string[];
}

function readQuestion(component: ComponentLike): Question {
  const props = component.props as QuestionProps;
  const type = props.questionType ?? "single_choice";
  const correct = new Set((props.correctOptionId ?? "").split(",").filter(Boolean));
  return {
    type,
    prompt: (props.prompt ?? "").trim(),
    answers:
      type === "yes_no"
        ? []
        : (props.options ?? []).map((o) => ({ text: o.text.trim(), correct: correct.has(o.id) })),
    isTrue: type === "yes_no" && correct.has("__correct"),
    explanation: (props.explanation ?? "").trim(),
  };
}

// ── Text ────────────────────────────────────────────────────────────────────

/** 0–1: how much of the longer text the shared start and end cover; words added around a text count as an edit. */
function similarity(a: string, b: string): number {
  const max = Math.max(a.length, b.length);
  const min = Math.min(a.length, b.length);
  if (min === 0) return 0;
  let start = 0;
  while (start < min && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < min - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  const contained = min >= 3 && (a.includes(b) || b.includes(a));
  return Math.max((start + end) / max, contained ? 0.6 : 0);
}

const escapeText = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** New text inside the original's tags (`<p><strong>…</strong></p>`) when they wrap all of it. */
function retext(original: unknown, text: string, tag: "p" | "div"): string {
  const html = typeof original === "string" ? original : "";
  const lines = text.split("\n").filter((line) => line.trim()).map(escapeText);
  const wrapped = html.match(/^\s*((?:<\w[^>]*>\s*)+)(?:[^<]|<br\s*\/?>)*((?:<\/\w+>\s*)+)$/i);
  if (wrapped) return wrapped[1]! + lines.join("<br>") + wrapped[2]!;
  return lines.map((line) => `<${tag}>${line}</${tag}>`).join("");
}

// ── Questions ───────────────────────────────────────────────────────────────

const isTrueFalse = (type: QuestionType) => type === "yes_no";
const libraryFor = (type: QuestionType) => (isTrueFalse(type) ? "H5P.TrueFalse" : "H5P.MultiChoice");

const emptyFeedback = () => ({ tip: "", chosenFeedback: "", notChosenFeedback: "" });

function editAnswers(params: Json, before: Question, now: Question) {
  const originals = (Array.isArray(params.answers) ? params.answers : []).filter(
    (a): a is Json => !!a && typeof a === "object"
  );
  const free = new Set(originals.keys());
  const take = (fits: (text: string) => boolean) => {
    for (const i of free) {
      if (!fits(before.answers[i]?.text ?? "")) continue;
      free.delete(i);
      return i;
    }
    return -1;
  };
  const from = now.answers.map((a) => take((text) => text === a.text));
  now.answers.forEach((a, at) => {
    if (from[at] === -1) from[at] = take((text) => similarity(text, a.text) >= 0.5);
  });

  const sameCorrect =
    now.answers.every((a, at) => (before.answers[from[at]!]?.correct ?? false) === a.correct) &&
    ![...free].some((i) => before.answers[i]?.correct);

  params.answers = now.answers.map((answer, at) => {
    const original = originals[from[at]!];
    if (!original) {
      return {
        correct: answer.correct,
        tipsAndFeedback: emptyFeedback(),
        text: retext("", answer.text, "div"),
      };
    }
    const entry: Json = { ...original };
    if (before.answers[from[at]!]!.text !== answer.text) {
      entry.text = retext(original.text, answer.text, "div");
    }
    if (!sameCorrect) entry.correct = answer.correct;
    return entry;
  });

  if (!sameCorrect || before.type !== now.type) {
    const behaviour = { ...((params.behaviour ?? {}) as Json) };
    const multiple = now.type === "multiple_choice";
    // "auto" shows checkboxes only when several answers are right
    const autoFits = !multiple || now.answers.filter((a) => a.correct).length > 1;
    if (behaviour.type !== "auto" || !autoFits) behaviour.type = multiple ? "multi" : "single";
    params.behaviour = behaviour;
  }
}

/** Bring an H5P question's params from `before` to `now`, leaving everything else in place. */
function editQuestion(params: Json, before: Question, now: Question) {
  if (before.prompt !== now.prompt) params.question = retext(params.question, now.prompt, "p");

  if (isTrueFalse(now.type)) {
    if (before.isTrue !== now.isTrue) params.correct = now.isTrue ? "true" : "false";
  } else if (
    before.type !== now.type ||
    JSON.stringify(before.answers) !== JSON.stringify(now.answers)
  ) {
    editAnswers(params, before, now);
  }

  if (now.explanation && now.explanation !== before.explanation) {
    if (isTrueFalse(now.type)) {
      params.behaviour = { ...((params.behaviour ?? {}) as Json), feedbackOnCorrect: now.explanation };
    } else {
      params.answers = (params.answers as Json[]).map((answer, i) =>
        now.answers[i]?.correct
          ? {
              ...answer,
              tipsAndFeedback: {
                ...emptyFeedback(),
                ...((answer.tipsAndFeedback ?? {}) as Json),
                chosenFeedback: retext("", now.explanation, "div"),
              },
            }
          : answer
      );
    }
  }
}

// ── New questions ───────────────────────────────────────────────────────────

export interface QuestionTemplate {
  library: string;
  params: Json;
}

const noMedia = () => ({ disableImageZooming: false, type: { params: {} } });

/** Used when the backup has no question of this type to copy settings from. */
const BUILT_IN: Record<string, QuestionTemplate> = {
  "H5P.MultiChoice": {
    library: "H5P.MultiChoice 1.16",
    params: {
      behaviour: {
        enableRetry: true,
        enableSolutionsButton: true,
        enableCheckButton: true,
        type: "auto",
        singlePoint: false,
        randomAnswers: true,
        showSolutionsRequiresInput: true,
        confirmCheckDialog: false,
        confirmRetryDialog: false,
        autoCheck: false,
        passPercentage: 100,
        showScorePoints: true,
      },
      UI: {
        checkAnswerButton: "בדיקה",
        submitAnswerButton: "הגשה",
        showSolutionButton: "הצגת הפתרון",
        tryAgainButton: "ניסיון חוזר",
        tipsLabel: "הצגת רמז",
        scoreBarLabel: "התקבלו :num מתוך :total נקודות",
        tipAvailable: "יש רמז",
        feedbackAvailable: "יש משוב",
        readFeedback: "הקראת המשוב",
        wrongAnswer: "תשובה שגויה",
        correctAnswer: "תשובה נכונה",
        shouldCheck: "היה צריך לסמן",
        shouldNotCheck: "לא היה צריך לסמן",
        noInput: "יש לענות לפני הצגת הפתרון",
        a11yCheck: "בדיקת התשובות",
        a11yShowSolution: "הצגת הפתרון",
        a11yRetry: "ניסיון חוזר. התשובות יאופסו.",
      },
    },
  },
  "H5P.TrueFalse": {
    library: "H5P.TrueFalse 1.8",
    params: {
      behaviour: {
        enableRetry: true,
        enableSolutionsButton: true,
        enableCheckButton: true,
        confirmCheckDialog: false,
        confirmRetryDialog: false,
        autoCheck: false,
      },
      l10n: {
        trueText: "נכון",
        falseText: "לא נכון",
        score: "התקבלו @score מתוך @total נקודות",
        checkAnswer: "בדיקה",
        submitAnswer: "הגשה",
        showSolutionButton: "הצגת הפתרון",
        tryAgain: "ניסיון חוזר",
        wrongAnswerMessage: "תשובה שגויה",
        correctAnswerMessage: "תשובה נכונה",
        scoreBarLabel: "התקבלו :num מתוך :total נקודות",
        a11yCheck: "בדיקת התשובה",
        a11yShowSolution: "הצגת הפתרון",
        a11yRetry: "ניסיון חוזר. התשובה תאופס.",
      },
    },
  },
};

for (const template of Object.values(BUILT_IN)) {
  template.params.confirmCheck = {
    header: "לסיים?",
    body: "האם לסיים את הבדיקה?",
    cancelLabel: "ביטול",
    confirmLabel: "סיום",
  };
  template.params.confirmRetry = {
    header: "לנסות שוב?",
    body: "האם לבצע ניסיון חוזר?",
    cancelLabel: "ביטול",
    confirmLabel: "אישור",
  };
}

/**
 * A container accepts exact question versions only. The built-in versions are the ones
 * Column 1.18–1.22 lists; anything else must be copied from a question already in use there.
 */
function acceptsBuiltIn(container: string): boolean {
  const minor = Number(container.match(/^H5P\.Column 1\.(\d+)$/)?.[1]);
  return minor >= 18 && minor <= 22;
}

function templateFor(
  type: QuestionType,
  content: H5pContent,
  others: H5pContent[]
): QuestionTemplate | null {
  const base = libraryFor(type);
  const usable = [content, ...others.filter((o) => o.library === content.library)];
  for (const { parts } of usable) {
    const part = parts.find((p) => p.role === "question" && p.direct && libraryBase(p.library) === base);
    if (part) return part;
  }
  return acceptsBuiltIn(content.library) ? BUILT_IN[base]! : null;
}

const NEW_CONTAINER = "H5P.Column 1.22";

/**
 * The H5P type for a new activity: the newest Column already used in the course that can hold
 * these questions, otherwise the version the built-in questions were made for.
 */
export function pickContainer(current: ComponentLike[], others: H5pContent[]): string {
  const types = current.filter((c) => c.type === "question").map((c) => readQuestion(c).type);
  const minor = (library: string) => Number(library.split(".").pop());
  const used = [...new Set(others.map((o) => o.library))]
    .filter((library) => /^H5P\.Column 1\.\d+$/.test(library))
    .sort((a, b) => minor(b) - minor(a));
  return (
    used.find((library) => {
      const empty: H5pContent = { root: {}, library, entries: [], parts: [] };
      return types.every((type) => templateFor(type, empty, others));
    }) ?? NEW_CONTAINER
  );
}

function newEntry(question: Question, template: QuestionTemplate, inColumn: boolean): Json {
  const params = structuredClone(template.params);
  // Settings and button texts are copied; content of the other question is not
  params.media = noMedia();
  params.question = "";
  delete params.overallFeedback;
  const behaviour = { ...((params.behaviour ?? {}) as Json) };
  delete behaviour.feedbackOnCorrect;
  delete behaviour.feedbackOnWrong;
  if (isTrueFalse(question.type)) {
    params.correct = question.isTrue ? "true" : "false";
  } else {
    params.answers = [];
    params.overallFeedback = [{ from: 0, to: 100 }];
    behaviour.type = "auto";
    behaviour.singlePoint = false;
  }
  params.behaviour = behaviour;
  editQuestion(
    params,
    { type: question.type, prompt: "", answers: [], isTrue: question.isTrue, explanation: "" },
    question
  );

  const title = question.prompt.split("\n")[0]!.slice(0, 80) || "שאלה";
  const node = {
    params,
    library: template.library,
    metadata: {
      contentType: isTrueFalse(question.type) ? "True/False Question" : "Multiple Choice",
      license: "U",
      title,
      authors: [],
      changes: [],
      extraTitle: title,
    },
    subContentId: crypto.randomUUID(),
  };
  return inColumn ? { content: node, useSeparator: "auto" } : node;
}

// ── Matching ────────────────────────────────────────────────────────────────

/** For each current question, the original part it came from (null = new). */
function pairQuestions(parts: H5pPart[], current: Question[], forceSingle: boolean): (H5pPart | null)[] {
  const originals = parts.map((p) => readQuestion(p.component));
  const free = new Set(parts.keys());
  const result = current.map((now) => {
    const key = JSON.stringify(now);
    for (const i of free) {
      if (JSON.stringify(originals[i]) !== key) continue;
      free.delete(i);
      return parts[i]!;
    }
    return null;
  });

  current.forEach((now, at) => {
    if (result[at]) return;
    let best = -1;
    let bestScore = forceSingle ? -1 : 0.5;
    for (const i of free) {
      const before = originals[i]!;
      // Another H5P type cannot be turned into this one; the question is replaced instead
      if (isTrueFalse(before.type) !== isTrueFalse(now.type)) continue;
      const texts = new Set(before.answers.map((a) => a.text).filter(Boolean));
      const shared = now.answers.filter((a) => texts.has(a.text)).length;
      const answers = shared / Math.max(before.answers.length, now.answers.length, 1);
      const score = Math.max(similarity(before.prompt, now.prompt), answers);
      if (score > bestScore || (score === bestScore && best === -1)) {
        best = i;
        bestScore = score;
      }
    }
    if (best !== -1) {
      free.delete(best);
      result[at] = parts[best]!;
    }
  });
  return result;
}

const htmlOf = (c: ComponentLike) => (c.props as { html?: string }).html ?? "";
const isNote = (c: ComponentLike) => c.type === "text" && htmlOf(c).includes(H5P_NOTE);

/** Split what sits above the questions into description and texts inside the H5P content. */
function splitTexts(content: H5pContent, originalIntro: ComponentLike[], current: ComponentLike[]) {
  const inside = content.parts.filter((p) => p.role !== "question");
  const shown = current.filter((c) => !isNote(c));
  const candidates = inside.filter((p) => !isNote(p.component));
  const matches = matchToOriginal([...originalIntro, ...candidates.map((p) => p.component)], shown);

  const intro: ComponentLike[] = [];
  const texts = new Map<H5pPart, ComponentLike>();
  shown.forEach((component, at) => {
    const part = candidates[matches[at]! - originalIntro.length];
    if (part && similarity(stripHtml(htmlOf(part.component)), stripHtml(htmlOf(component))) >= 0.4) {
      texts.set(part, component);
    } else {
      intro.push(component);
    }
  });
  const missingNotes =
    inside.length - candidates.length > current.filter(isNote).length;
  return { intro, texts, candidates, missingNotes };
}

// ── The activity ────────────────────────────────────────────────────────────

/** Entry indexes in their new order; new questions are given by value. */
function arrange(
  entries: unknown[],
  removed: Set<number>,
  questions: ({ entry: number } | { created: Json })[]
): unknown[] {
  const isExisting = (q: (typeof questions)[number]): q is { entry: number } => "entry" in q;
  const moved = questions.filter(isExisting).map((q) => q.entry);
  const slots = new Set(moved);
  let next = 0;
  // Texts keep their place; questions take the question places in the new order
  const result: { entry: number; value: unknown }[] = [];
  entries.forEach((_value, i) => {
    if (removed.has(i)) return;
    const entry = slots.has(i) ? moved[next++]! : i;
    result.push({ entry, value: entries[entry] });
  });

  let after = -1;
  questions.forEach((question, at) => {
    if (isExisting(question)) {
      after = result.findIndex((r) => r.entry === question.entry);
      return;
    }
    if (after === -1) {
      const following = questions.slice(at).find(isExisting);
      const before = following ? result.findIndex((r) => r.entry === following.entry) : result.length;
      after = before - 1;
    }
    after += 1;
    result.splice(after, 0, { entry: -1, value: question.created });
  });
  return result.map((r) => r.value);
}

export function applyHvpEdits(input: {
  xml: string;
  /** Components the original description maps to. */
  originalIntro: ComponentLike[];
  current: ComponentLike[];
  /** The course's other H5P activities, to copy question settings from. */
  others: () => H5pContent[];
}): HvpEditResult {
  const { xml, originalIntro, current } = input;
  const isQuestion = (c: ComponentLike) => c.type === "question";
  const warnings: string[] = [];
  const warn = (text: string) => void (warnings.includes(text) || warnings.push(text));

  const content = readH5pContent(xml);
  if (!content) {
    if (current.some(isQuestion)) warn("לא ניתן היה לקרוא את תוכן ה-H5P, ולכן השאלות לא עודכנו.");
    return { xml, intro: current.filter((c) => !isQuestion(c)), warnings };
  }

  const { intro, texts, candidates, missingNotes } = splitTexts(
    content,
    originalIntro,
    current.filter((c) => !isQuestion(c))
  );
  const { entries } = content;
  let edited = false;
  const removed = new Set<number>();
  const KEPT = "תוכן H5P שנמחק או לא מוצג כאן נשאר ב-Moodle כמו שהיה.";

  // Texts inside the H5P content
  for (const part of candidates) {
    const now = texts.get(part);
    if (now && componentKey(now) === componentKey(part.component)) continue;
    if (now && part.role === "text") {
      part.params.text = htmlOf(now);
      edited = true;
    } else if (now) {
      warn(`שינוי בפעילות ${libraryBase(part.library)} לא נכלל בקובץ. התוכן המקורי נשמר.`);
    } else if (part.role === "text" && part.direct) {
      removed.add(part.entry);
    } else {
      warn(KEPT);
    }
  }
  if (missingNotes) warn(KEPT);

  // Questions
  const originals = content.parts.filter((p) => p.role === "question");
  const wanted = current.filter(isQuestion);
  const pairs = pairQuestions(originals, wanted.map(readQuestion), !entries);
  const kept = new Set(pairs);
  const order: ({ entry: number } | { created: Json })[] = [];
  let created = 0;

  for (const part of originals) {
    if (kept.has(part)) continue;
    if (part.direct) removed.add(part.entry);
    else warn(KEPT);
  }
  wanted.forEach((component, at) => {
    const now = readQuestion(component);
    const part = pairs[at];
    if (part) {
      const before = readQuestion(part.component);
      if (part.direct) order.push({ entry: part.entry });
      if (JSON.stringify(before) === JSON.stringify(now)) return;
      editQuestion(part.params, before, now);
      edited = true;
    } else {
      const template = entries ? templateFor(now.type, content, input.others()) : null;
      if (!template) {
        warn(
          entries
            ? `שאלה חדשה לא נכללת בקובץ, כי אין ב-H5P הזה סוג שאלה מתאים: "${now.prompt}"`
            : `פעילות H5P זו מכילה פריט אחד בלבד, ולכן שאלה נוספת לא נכללת בקובץ: "${now.prompt}"`
        );
        return;
      }
      order.push({ created: newEntry(now, template, libraryBase(content.library) !== "H5P.QuestionSet") });
      created += 1;
    }
    for (const issue of validateQuestionProps(component.props as QuestionProps)) {
      warn(`שאלה ${at + 1}: ${issue}. כך היא תופיע גם ב-Moodle.`);
    }
  });

  if (entries) {
    if (entries.length > 0 && removed.size === entries.length && created === 0) {
      warn("פעילות H5P לא יכולה להיות ריקה, ולכן השאלות המקוריות נשמרו. כדי להסיר אותה יש למחוק את העמוד.");
    } else {
      const next = arrange(entries, removed, order);
      if (next.length !== entries.length || next.some((entry, i) => entry !== entries[i])) {
        entries.splice(0, entries.length, ...next);
        edited = true;
      }
    }
  }

  return {
    xml: edited ? patchActivityXmlField(xml, "json_content", JSON.stringify(content.root)) : xml,
    intro,
    warnings,
  };
}
