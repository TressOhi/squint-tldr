// Narrows a provider's model list to the ones that can do a scan: read a long document as text
// and answer in text. Providers list everything their key can reach, including embedding,
// speech, image and moderation models, and dated snapshots of the same model.
import type { ModelOption } from "./types";
import type { ProviderInfo } from "./providers";

/** A whole policy plus the answer needs room; smaller models fail or truncate. */
export const MIN_CONTEXT = 32_000;

// Matched as whole words in the id (separated by - _ . / : or the ends).
const NOT_CHAT_WORDS = [
  "embed", "embedding", "embeddings", "tts", "whisper", "transcribe", "transcription", "audio", "realtime", "speech",
  "dall-e", "image", "imagen", "sora", "veo", "lyria", "moderation", "guard", "rerank", "search", "aqa", "ocr",
  "computer-use", "babbage", "davinci",
];
const NOT_CHAT = new RegExp(`(^|[-_./:])(${NOT_CHAT_WORDS.join("|")})(?=$|[-_./:\\d])`, "i");
const NOT_CHAT_IDS = /^gpt-3\.5-turbo-instruct/i;

/** "gpt-4o-2024-08-06" → "gpt-4o"; null when the id has no date suffix. */
const SNAPSHOT = /^(.+?)-(\d{4}-\d{2}-\d{2}|\d{8})$/;

export interface ModelChoice {
  /** Models to offer, the provider's recommended one first. */
  suitable: ModelOption[];
  /** Everything else, for "Show all models". */
  hidden: ModelOption[];
}

export function isSuitable(m: ModelOption): boolean {
  if (NOT_CHAT.test(m.id) || NOT_CHAT_IDS.test(m.id)) return false;
  if (m.textOutput === false) return false;
  if (m.contextWindow !== undefined && m.contextWindow < MIN_CONTEXT) return false;
  return true;
}

export function chooseModels(models: readonly ModelOption[], provider: Pick<ProviderInfo, "defaultModel">): ModelChoice {
  const ids = new Set(models.map((m) => m.id));
  const suitable: ModelOption[] = [];
  const hidden: ModelOption[] = [];
  for (const m of models) {
    const base = SNAPSHOT.exec(m.id)?.[1];
    const duplicate = base !== undefined && ids.has(base);
    (isSuitable(m) && !duplicate ? suitable : hidden).push(m);
  }
  const recommended = suitable.findIndex((m) => m.id === provider.defaultModel);
  if (recommended > 0) suitable.unshift(...suitable.splice(recommended, 1));
  return { suitable, hidden };
}
