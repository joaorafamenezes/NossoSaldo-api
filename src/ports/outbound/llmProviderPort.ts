export type LlmRequest = {
  question: string;
  context: string;
  userFirstName?: string | null;
};

export type LlmFunctionTool = {
  type: "function";
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  strict: boolean;
};

export type LlmMensagemHistorico = {
  role: "user" | "assistant";
  content: string;
};

export type LlmFunctionRequest = {
  question: string;
  history?: LlmMensagemHistorico[];
  userFirstName?: string | null;
  tools: LlmFunctionTool[];
  execute: (name: string, argumentsJson: string) => Promise<unknown>;
};

export interface LlmProviderPort {
  responder(request: LlmRequest): Promise<string>;
  responderComFuncoes?(request: LlmFunctionRequest): Promise<string>;
}
