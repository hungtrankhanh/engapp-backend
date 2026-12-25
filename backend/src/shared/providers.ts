// The AI providers the backend can forward to, and where each provider's key is kept.
export const providers = ["gemini", "claude", "openai"] as const;
export type Provider = (typeof providers)[number];

export const isProvider = (name: string): name is Provider => (providers as readonly string[]).includes(name);
export const keyParameter = (provider: Provider) => `/engapp/keys/${provider}`;

/** What a tester without a choice may use. */
export const defaultProviders: readonly Provider[] = ["gemini"];

/** The AIs in a `{providers: [...]}` body, each once and in the fixed order; undefined when it isn't such a list. */
export function parseProviders(body: unknown): Provider[] | undefined {
  const list = (body as { providers?: unknown } | undefined)?.providers;
  if (!Array.isArray(list) || !list.every((name) => typeof name === "string" && isProvider(name))) return undefined;
  return providers.filter((provider) => list.includes(provider));
}
