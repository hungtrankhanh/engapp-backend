// The AI providers the backend can forward to, and where each provider's key is kept.
export const providers = ["gemini", "claude", "openai"] as const;
export type Provider = (typeof providers)[number];

export const isProvider = (name: string): name is Provider => (providers as readonly string[]).includes(name);
export const keyParameter = (provider: Provider) => `/engapp/keys/${provider}`;
