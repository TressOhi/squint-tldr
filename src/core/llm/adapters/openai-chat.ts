// The openai-chat protocol (the OpenAI Chat Completions API, which many providers and local
// servers implement), through OpenAI's SDK pointed at the provider's endpoint.
import OpenAI from "openai";
import { describeFailure, ScanError, type ApiFailure } from "../../errors";
import { parseJsonAnswer } from "../../analysis/answer";
import { baseUrlOf } from "../providers";
import { jsonInstructions, type LlmAdapter, type ModelOption } from "../types";

export const openAiChat: LlmAdapter = (provider, conn) => {
  const client = new OpenAI({
    // Local servers don't check the key, but the SDK requires one.
    apiKey: conn.apiKey || "not-needed",
    baseURL: baseUrlOf(provider, conn),
    dangerouslyAllowBrowser: true,
    maxRetries: 2,
  });
  const context = { providerName: provider.name, ...(provider.local && { local: true }) };
  const fail = (err: unknown, model?: string): ScanError =>
    err instanceof ScanError ? err : describeFailure(toFailure(err), { ...context, ...(model && { model }) });

  return {
    async analyze({ system, docText, docTitle, instruction, output, signal }) {
      const model = conn.model;
      const options = signal ? { signal } : {};
      const user = `<document title="${docTitle.replace(/"/g, "'")}">\n${docText}\n</document>\n\n${instruction}`;

      const request = (structured: boolean) =>
        client.chat.completions.create(
          {
            model,
            messages: [
              { role: "system", content: structured ? system : system + jsonInstructions(output.jsonSchema) },
              { role: "user", content: user },
            ],
            ...(structured && {
              response_format: { type: "json_schema", json_schema: { name: output.name, strict: true, schema: output.jsonSchema } },
            }),
          },
          options,
        );

      let completion: OpenAI.ChatCompletion;
      try {
        try {
          completion = await request(true);
        } catch (err) {
          // Not every provider or model supports JSON-schema output. Ask again with the schema
          // in the prompt instead; the answer is validated the same way either way.
          if (!(err instanceof OpenAI.BadRequestError || err instanceof OpenAI.UnprocessableEntityError)) throw err;
          completion = await request(false);
        }
      } catch (err) {
        throw fail(err, model);
      }

      const choice = completion.choices[0];
      if (!choice) throw new ScanError(`${provider.name} returned an empty answer. Try again.`);
      if (choice.message.refusal || choice.finish_reason === "content_filter") {
        throw new ScanError(`${provider.name} declined to analyse this document.`);
      }
      if (choice.finish_reason === "length") {
        throw new ScanError("The analysis ran out of room before it finished. Try a model with a larger output limit.");
      }
      return {
        result: parseJsonAnswer(choice.message.content ?? "", provider.name, output.schema),
        model: completion.model || model,
        usage: completion.usage ? { inputTokens: completion.usage.prompt_tokens, outputTokens: completion.usage.completion_tokens } : null,
      };
    },

    async listModels(signal) {
      try {
        const models = [];
        for await (const m of client.models.list(signal ? { signal } : {})) models.push(modelOption(m));
        return models.sort((a, b) => a.id.localeCompare(b.id));
      } catch (err) {
        throw fail(err);
      }
    },
  };
};

/**
 * Some providers add details to the standard model object: OpenRouter sends context_length and
 * architecture.output_modalities, Groq sends context_window. Use them when they're there.
 */
export function modelOption(m: OpenAI.Model): ModelOption {
  const extra = m as OpenAI.Model & {
    context_length?: unknown;
    context_window?: unknown;
    architecture?: { output_modalities?: unknown };
  };
  const context = [extra.context_length, extra.context_window].find((n): n is number => typeof n === "number" && n > 0);
  const outputs = extra.architecture?.output_modalities;
  return {
    id: m.id,
    label: m.id,
    ...(context !== undefined && { contextWindow: context }),
    ...(Array.isArray(outputs) && { textOutput: outputs.includes("text") }),
  };
}

function toFailure(err: unknown): ApiFailure {
  if (err instanceof OpenAI.APIUserAbortError) return { aborted: true, message: err.message };
  if (err instanceof OpenAI.APIConnectionError) return { unreachable: true, message: err.message };
  if (err instanceof OpenAI.APIError) {
    const status: unknown = err.status; // the SDK types this loosely
    return { status: typeof status === "number" ? status : undefined, message: err.message };
  }
  return { message: err instanceof Error ? err.message : String(err) };
}
