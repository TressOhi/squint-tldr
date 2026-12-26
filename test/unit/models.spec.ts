// Which models the settings page offers for scans (src/core/llm/models.ts).
import { expect, test } from "@playwright/test";
import { chooseModels, isSuitable, MIN_CONTEXT } from "../../src/core/llm/models";

const m = (id: string, extra = {}) => ({ id, label: id, ...extra });

const SUITABLE = [
  "gpt-5", "gpt-4o", "o3", "claude-opus-5-5", "gemini-2.5-pro", "llama-3.3-70b-versatile", "mistral-large-latest",
  "deepseek-chat", "grok-4", "llama3.1:8b", "qwen2.5:14b-instruct", "meta-llama/llama-3.1-8b-instruct",
];
const NOT_SUITABLE = [
  "text-embedding-3-small", "nomic-embed-text:latest", "mistral-embed", "gemini-embedding-001", "whisper-1",
  "distil-whisper-large-v3-en", "tts-1-hd", "gpt-4o-mini-tts", "gpt-4o-transcribe", "gpt-4o-audio-preview",
  "gpt-realtime", "dall-e-3", "gpt-image-1", "imagen-4.0-generate-001", "omni-moderation-latest",
  "meta-llama/llama-guard-4-12b", "gpt-4o-search-preview", "davinci-002", "gpt-3.5-turbo-instruct", "sora-2",
  "gemini-2.5-flash-preview-tts", "computer-use-preview",
];

for (const id of SUITABLE) test(`offers ${id}`, () => { expect(isSuitable(m(id))).toBe(true); });
for (const id of NOT_SUITABLE) test(`hides ${id}`, () => { expect(isSuitable(m(id))).toBe(false); });

test("uses the provider's own details when it gives them", () => {
  expect(isSuitable(m("llama3-8b-8192", { contextWindow: 8192 }))).toBe(false);
  expect(isSuitable(m("big", { contextWindow: MIN_CONTEXT }))).toBe(true);
  expect(isSuitable(m("painter", { textOutput: false }))).toBe(false);
});

test("hides dated snapshots of a model that's listed by name, and puts the recommended one first", () => {
  const models = ["gpt-4o-2024-08-06", "gpt-4o", "gpt-5", "claude-opus-4-1-20250805", "whisper-1"].map((id) => m(id));
  const { suitable, hidden } = chooseModels(models, { defaultModel: "gpt-5" });
  expect(suitable.map((x) => x.id)).toEqual(["gpt-5", "gpt-4o", "claude-opus-4-1-20250805"]);
  expect(hidden.map((x) => x.id)).toEqual(["gpt-4o-2024-08-06", "whisper-1"]);
});
