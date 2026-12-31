import request from "supertest";
import { app } from "./app";
import auth from "./secure/authorization";
import { iaService } from "./services/ia/iaService";
import { iaConfiguracaoRepository } from "./repositories/ia/iaConfiguracaoRepository";
import { iaConversaRepository } from "./repositories/ia/iaConversaRepository";
import { iaConsultaLimiteRepository } from "./repositories/ia/iaConsultaLimiteRepository";
import { usuarioRepository } from "./repositories/usuario/usuarioRepository";
import { secretCipher } from "./adapters/outbound/secrets/secretCipher";
import { gastoService } from "./services/gasto/gastoService";
import { OpenAiProvider } from "./adapters/outbound/openai/openAiProvider";
import { API_PREFIX, LEGACY_API_PREFIX } from "./config/apiVersion";

describe("POST /ia/consultas — timeout ponta a ponta (BUG-01 / E1-BDD-17)", () => {
  const internals = iaService as unknown as { providerFactory: (apiKey: string, model: string) => unknown };
  const originalFactory = internals.providerFactory;
  let savedHistory: jest.SpyInstance;
  let writes: jest.SpyInstance[];
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.spyOn(auth, "verifyToken").mockResolvedValue({ payload: { id: "ana-id", perfil: "USUARIO" } } as any);
    jest.spyOn(auth, "getJwtDiagnostics").mockReturnValue({} as any);
    jest.spyOn(iaConfiguracaoRepository, "buscarConfiguracaoAtiva").mockResolvedValue({
      provedor: "openai",
      modelo: "gpt-4.1-mini",
      chaveCriptografada: "enc",
      iv: "iv",
      authTag: "tag",
    } as any);
    jest.spyOn(secretCipher, "decrypt").mockReturnValue("chave-ficticia-local");
    jest.spyOn(iaConsultaLimiteRepository, "consumirConsulta").mockResolvedValue({ permitido: true, tentarNovamenteEm: null, totalNaJanela: 1 });
    jest.spyOn(usuarioRepository, "listarUsuarioPorId").mockResolvedValue({ id: "ana-id", nome: "Ana Silva" } as any);
    jest.spyOn(iaConversaRepository, "listarPorUsuarioId").mockResolvedValue([]);
    savedHistory = jest.spyOn(iaConversaRepository, "criar").mockResolvedValue({} as any);
    jest.spyOn(gastoService, "listarGastosPorResponsavelId").mockResolvedValue([] as any);
    writes = [
      jest.spyOn(gastoService, "criarGastoUsuarioLogado").mockResolvedValue({} as any),
      jest.spyOn(gastoService, "atualizarGasto").mockResolvedValue({} as any),
      jest.spyOn(gastoService, "pagarGasto").mockResolvedValue({} as any),
      jest.spyOn(gastoService, "reabrirGasto").mockResolvedValue({} as any),
      jest.spyOn(gastoService, "deletarGasto").mockResolvedValue({} as any),
    ];
  });

  afterEach(() => {
    internals.providerFactory = originalFactory;
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it.each([API_PREFIX, LEGACY_API_PREFIX])(
    "retorna 504 com mensagem clara em %s quando o provedor excede o tempo",
    async (prefix) => {
      let signal: AbortSignal | null | undefined;
      const fetcher = jest.fn().mockImplementation((_url: string, init?: RequestInit) => {
        signal = init?.signal;
        return new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            const error = new Error("detalhe interno do provedor");
            error.name = "AbortError";
            reject(error);
          });
        });
      });
      global.fetch = jest.fn().mockRejectedValue(new Error("Rede externa bloqueada no teste")) as any;
      internals.providerFactory = (apiKey, model) => new OpenAiProvider(apiKey, model, fetcher, 1024, 40);

      const response = await request(app)
        .post(`${prefix}/ia/consultas`)
        .set("x-access-token", "token-ficticio")
        .send({ pergunta: "Resumo lento para teste de timeout" });

      expect(response.status).toBe(504);
      expect(response.body.error).toEqual({
        code: "GATEWAY_TIMEOUT",
        message: "A consulta excedeu o tempo maximo permitido. Tente novamente em instantes.",
      });
      expect(response.body.requestId).toEqual(expect.any(String));
      expect(JSON.stringify(response.body)).not.toContain("detalhe interno");
      expect(JSON.stringify(response.body)).not.toContain("chave-ficticia-local");
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(signal?.aborted).toBe(true);
      expect(savedHistory).not.toHaveBeenCalled();
      for (const write of writes) expect(write).not.toHaveBeenCalled();
      expect(global.fetch).not.toHaveBeenCalled();
    },
  );

  it("retorna 504 sem executar a escrita quando o tempo se esgota depois de uma consulta", async () => {
    const fetcher = jest.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          output: [{ type: "function_call", name: "listar_gastos", call_id: "call-1", arguments: "{}" }],
        }),
      })
      .mockImplementationOnce(() => new Promise(() => undefined));
    internals.providerFactory = (apiKey, model) => new OpenAiProvider(apiKey, model, fetcher, 1024, 60);

    const response = await request(app)
      .post(`${API_PREFIX}/ia/consultas`)
      .set("x-access-token", "token-ficticio")
      .send({ pergunta: "Liste meus gastos e depois crie um gasto" });

    expect(response.status).toBe(504);
    expect(response.body.error.code).toBe("GATEWAY_TIMEOUT");
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(savedHistory).not.toHaveBeenCalled();
    for (const write of writes) expect(write).not.toHaveBeenCalled();
  });

  it("continua respondendo normalmente quando o provedor simulado responde a tempo", async () => {
    const fetcher = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ output_text: "Seu resumo esta em dia." }) });
    internals.providerFactory = (apiKey, model) => new OpenAiProvider(apiKey, model, fetcher, 1024, 1000);
    savedHistory.mockResolvedValue({ id: "hist-1", createdAt: new Date() });

    const response = await request(app)
      .post(`${API_PREFIX}/ia/consultas`)
      .set("x-access-token", "token-ficticio")
      .send({ pergunta: "Qual meu resumo financeiro?" });

    expect(response.status).toBe(200);
    expect(response.body.data.resposta).toBe("Seu resumo esta em dia.");
  });
});
