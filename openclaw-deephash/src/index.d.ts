export declare const DEFAULT_API_BASE: string;

export interface DeepHashClientOptions {
  apiKey?: string;
  apiBase?: string;
  fetchImpl?: typeof fetch;
  /** Where pictures and files from the phone are saved (default ~/.deephash/files). */
  filesDir?: string;
}

export interface DeepHashAnswer {
  answered: boolean;
  /** The answer as the agent reads it, with the saved files' paths. */
  text: string;
  images: Array<{ type: "image"; data: string; mimeType: string }>;
}

/** A voicemail as an agent gets it: no link to the recording, the time in the person's own zone. */
export interface AgentVoicemail {
  id: number;
  from?: string;
  number: string;
  received: string | null;
  seconds: number;
  unread: boolean;
  words: string | null;
  language?: string;
  /** Why there are no words, and where the person can read or hear it. */
  no_words?: string;
}

export declare class DeepHashClient {
  constructor(opts?: DeepHashClientOptions);
  lookupBusiness(params: { query: string; city?: string; region?: string; country?: string; limit?: number }): Promise<unknown>;
  listVoicemails(params?: { limit?: number; unreadOnly?: boolean }): Promise<{ voicemails: AgentVoicemail[] }>;
  listMemories(): Promise<unknown>;
  saveMemory(params: {
    category?: "preference" | "fact" | "rule" | "contact" | "business";
    title: string;
    content: string;
    pinned?: boolean;
  }): Promise<unknown>;
  listSkills(): Promise<unknown>;
  importSkill(params: { markdown: string }): Promise<unknown>;
  sendPushAlert(params: { title: string; body: string; source?: string }): Promise<unknown>;
  askUser(params: { question: string; source?: string; cwd?: string; waitSeconds?: number; signal?: AbortSignal }): Promise<DeepHashAnswer>;
}

export declare function register(api: unknown): void;

declare const plugin: {
  id: string;
  name: string;
  register: typeof register;
};
export default plugin;
