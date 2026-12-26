// Asks the user's model what to do with a cookie banner the content script couldn't handle.
// The adapters are imported statically: a service worker can't load code on demand.
import { BANNER_OUTPUT, BANNER_SYSTEM_PROMPT, bannerInstruction, type BannerPlan, type BannerSnapshot } from "../core/consent/banner-help";
import { anthropicMessages } from "../core/llm/adapters/anthropic-messages";
import { openAiChat } from "../core/llm/adapters/openai-chat";
import type { LlmAdapter } from "../core/llm/types";
import { activeConnection, getSettings } from "../platform/storage";

const ADAPTERS: Record<string, LlmAdapter> = { "anthropic-messages": anthropicMessages, "openai-chat": openAiChat };
const TIMEOUT_MS = 30_000;

/** The model's plan, or null if the helper is off, no model is set up, or the call failed. */
export async function askBannerHelp(snapshot: BannerSnapshot): Promise<BannerPlan | null> {
  const settings = await getSettings();
  const active = activeConnection(settings);
  if (!settings.aiBanners || !active) return null;
  const adapter = ADAPTERS[active.provider.protocol];
  if (!adapter) return null;
  try {
    const client = adapter(active.provider, active.connection);
    const answer = await client.analyze({
      system: BANNER_SYSTEM_PROMPT,
      docText: snapshot.text.slice(0, 4000),
      docTitle: `Cookie banner on ${snapshot.site}`,
      instruction: bannerInstruction(snapshot),
      output: BANNER_OUTPUT,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return answer.result;
  } catch (err) {
    console.warn("Scrutic: the AI banner helper failed", err);
    return null;
  }
}
