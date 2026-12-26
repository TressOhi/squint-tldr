import type * as z from "zod/v4";
import type { Connection, ProviderInfo, TokenUsage } from "./providers";

/** The shape a request wants back, given both ways providers accept it. */
export interface OutputFormat<T> {
  /** Short identifier, sent to providers that name their schemas. */
  name: string;
  /** Validates the answer (and, for Anthropic, is sent as the schema). */
  schema: z.ZodType<T>;
  /** The same shape as plain JSON Schema, for OpenAI-style APIs and prompts. */
  jsonSchema: Record<string, unknown>;
}

export interface LlmRequest<T> {
  system: string;
  docText: string;
  docTitle: string;
  /** The user turn after the document. */
  instruction: string;
  output: OutputFormat<T>;
  signal?: AbortSignal | undefined;
}

export interface LlmAnswer<T> {
  result: T;
  /** The model that actually answered (it can differ from the one asked for, e.g. after a fallback). */
  model: string;
  /** Null when the provider didn't report it. */
  usage: TokenUsage | null;
}

export interface ModelOption {
  id: string;
  label: string;
  /** Tokens the model can read, when the provider says. */
  contextWindow?: number;
  /** False when the provider says the model doesn't answer in text (image, audio). */
  textOutput?: boolean;
}

export interface LlmClient {
  analyze<T>(req: LlmRequest<T>): Promise<LlmAnswer<T>>;
  /** Lists the models this key can use. Free on every provider, so it doubles as a key check. */
  listModels(signal?: AbortSignal): Promise<ModelOption[]>;
}

/** An adapter: builds a client for any provider that speaks its protocol. */
export type LlmAdapter = (provider: ProviderInfo, conn: Connection) => LlmClient;

/** Appended to the system prompt when the provider can't enforce the schema itself. */
export const jsonInstructions = (schema: unknown): string =>
  `\n\nReply with only a JSON object and no other text. It must match this JSON Schema exactly:\n${JSON.stringify(schema)}`;
