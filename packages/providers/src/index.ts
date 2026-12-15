// Model adapters live here (AI SDK adapters arrive with the rest of Phase 2). FakeModel
// is defined in @team/core because core's own tests need it; it is re-exported here so
// every consumer still gets its models from @team/providers.
export type {
  FakeModel,
  FakeModelOptions,
  FakeResponse,
  FakeScript,
  FakeUsage,
  Model,
  ModelBilling,
  ModelCallTags,
  ModelError,
  ModelErrorKind,
  ModelRequest,
  ModelResponse,
  RecordedCall,
} from '@team/core';
export { createFakeModel } from '@team/core';

export type { AiSdkModelOptions } from './ai-sdk-model';
export { createAiSdkModel, describeWarning, usageFromSdk } from './ai-sdk-model';
export type {
  AnthropicModelOptions,
  AnthropicStructuredOutputMode,
  AnthropicThinkingOption,
} from './anthropic';
export {
  ANTHROPIC_CHARS_PER_TOKEN,
  ANTHROPIC_TIMEOUT_MS,
  anthropicThinking,
  createAnthropicModel,
} from './anthropic';
export { classifyProviderError } from './errors';
export type {
  CharsPerTokenLookup,
  FactoryError,
  ModelFactory,
  ModelFactoryOptions,
} from './factory';
export { composeModel, createModelFactory, describeFactoryError } from './factory';
export type { OllamaModelOptions } from './ollama';
export {
  createOllamaModel,
  OLLAMA_CHARS_PER_TOKEN,
  OLLAMA_NUM_CTX,
  OLLAMA_THINK_TOKENS,
  OLLAMA_TIMEOUT_MS,
  ollamaApiUrl,
} from './ollama';
export type { OllamaEmbedding, OllamaEmbedError, OllamaEmbedOptions } from './ollama-embed';
export {
  describeOllamaEmbedError,
  embedWithOllama,
  OLLAMA_EMBED_BATCH,
  OLLAMA_EMBED_TIMEOUT_MS,
} from './ollama-embed';
export type {
  Fetch,
  OllamaFormatProbeOptions,
  OllamaFormatProbeResult,
  OllamaInstalledModel,
  OllamaListing,
  OllamaModelFacts,
  OllamaPreflightError,
  OllamaPreflightOptions,
  OllamaPreflightReport,
  OllamaThinkingProbe,
} from './ollama-preflight';
export {
  describeOllamaModel,
  describeOllamaPreflightError,
  FORMAT_PROBE,
  listLoadedOllamaModels,
  listOllamaModels,
  PARAGRAPH_PROBE,
  preflightOllama,
  probeOllamaFormat,
  probeOllamaThinking,
  THINKING_PROBE_PROMPT,
  unloadOllamaModel,
} from './ollama-preflight';
export { patientFetch } from './patient-fetch';
export { PRICE_TABLE, pricingFor } from './pricing';
export type {
  PreflightOverrides,
  ProfileModels,
  ProfileModelsError,
  ProfileModelsOptions,
} from './profile-models';
export { createProfileModels, describeProfileModelsError, localTags } from './profile-models';
export type { RetryPolicy } from './retry';
export { backoffDelayMs, DEFAULT_RETRY_POLICY, withRetry } from './retry';
export type { ModelCallTrace, TraceSink } from './trace';
export { traceModel } from './trace';
