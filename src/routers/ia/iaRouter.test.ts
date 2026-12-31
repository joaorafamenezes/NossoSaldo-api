import express from "express";
import request from "supertest";
import createHttpError from "http-errors";

describe("iaRouter", () => {
  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
  });

  async function createTestApp(perfil: "ADMIN" | "USUARIO" = "USUARIO", opcoes?: { consultarImpl?: (req: express.Request, res: express.Response) => Promise<any> }) {
    const consultasRegistradas: Date[] = [];
    const consumirConsulta = jest.fn(async (_usuarioId: string, limite: number, janelaMs: number, agora: Date = new Date()) => {
      const corte = agora.getTime() - janelaMs;
      const vigentes = consultasRegistradas.filter((d) => d.getTime() > corte);
      if (vigentes.length >= limite) {
        return {
          permitido: false,
          tentarNovamenteEm: new Date(vigentes[0].getTime() + janelaMs),
          totalNaJanela: vigentes.length,
        };
      }
      consultasRegistradas.push(agora);
      return {
        permitido: true,
        tentarNovamenteEm: null,
        totalNaJanela: vigentes.length + 1,
      };
    });
    const consultar = jest.fn(async (req, res) => {
      if (opcoes?.consultarImpl) return opcoes.consultarImpl(req, res);
      return res.status(200).json({ data: { resposta: "Consulta processada." } });
    });
    const historico = jest.fn(async (_req, res) => {
      return res.status(200).json({ data: [{ id: "history-1", pergunta: "Teste", resposta: "Resposta" }] });
    });
    const removerHistorico = jest.fn(async (_req, res) => {
      return res.status(200).json({ data: { removido: true } });
    });
    const status = jest.fn(async (_req, res) => {
      return res.status(200).json({ data: { configurada: true, provedor: "openai", modelo: "gpt-4.1-mini" } });
    });
    const configurar = jest.fn(async (req, res) => {
      return res.status(200).json({ data: { configurada: true, provedor: req.body.provedor ?? "openai", modelo: req.body.modelo ?? "gpt-4.1-mini" } });
    });
    const remover = jest.fn(async (_req, res) => {
      return res.status(200).json({ data: { configurada: false } });
    });
    const confirmarAcao = jest.fn(async (req, res) => {
      return res.status(200).json({ data: { previa: { id: req.params.previaId, status: "confirmada" } } });
    });
    const cancelarAcao = jest.fn(async (req, res) => {
      return res.status(200).json({ data: { previa: { id: req.params.previaId, status: "cancelada" } } });
    });

    jest.doMock("../middlewares/loginMiddleware", () => ({
      __esModule: true,
      default: (_req: express.Request, res: express.Response, next: express.NextFunction) => {
        res.locals.payload = { id: "user-1", perfil };
        next();
      },
      requireAdmin: (_req: express.Request, res: express.Response, next: express.NextFunction) => {
        if (!res.locals.payload || res.locals.payload.perfil !== "ADMIN") {
          return next(createHttpError(403, "Acesso negado: recurso restrito a administradores do sistema."));
        }
        return next();
      },
    }));
    jest.doMock("../../repositories/ia/iaConsultaLimiteRepository", () => ({
      iaConsultaLimiteRepository: { consumirConsulta },
    }));
    jest.doMock("../../controllers/ia/iaController", () => ({
      iaController: {
        status,
        configurar,
        remover,
        consultar,
        historico,
        removerHistorico,
        confirmarAcao,
        cancelarAcao,
      },
    }));

    const { iaRouter } = await import("./iaRouter");
    const app = express();
    app.use(express.json());
    app.use("/api/v1", iaRouter);
    app.use((error: { statusCode?: number; code?: string; message: string; details?: string[] }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      return res.status(error.statusCode ?? 500).json({
        error: {
          code: error.code,
          message: error.message,
          details: error.details,
        },
      });
    });

    return { app, consultar, historico, removerHistorico, status, configurar, remover, confirmarAcao, cancelarAcao, consumirConsulta, consultasRegistradas };
  }

  it("should validate and forward an authenticated AI consultation", async () => {
    const { app, consultar } = await createTestApp();

    const response = await request(app)
      .post("/api/v1/ia/consultas")
      .send({ pergunta: "Qual foi meu maior gasto?" });

    expect(response.status).toBe(200);
    expect(response.body.data.resposta).toBe("Consulta processada.");
    expect(consultar).toHaveBeenCalledTimes(1);
    expect(consultar.mock.calls[0][0].body).toEqual({ pergunta: "Qual foi meu maior gasto?" });
  });

  it("should reject an empty question", async () => {
    const { app, consultar } = await createTestApp();

    const response = await request(app)
      .post("/api/v1/ia/consultas")
      .send({ pergunta: "" });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(consultar).not.toHaveBeenCalled();
  });

  it("should expose the authenticated user's conversation history endpoints", async () => {
    const { app, historico, removerHistorico } = await createTestApp();

    const listResponse = await request(app).get("/api/v1/ia/consultas/historico");
    const deleteResponse = await request(app).delete("/api/v1/ia/consultas/historico");

    expect(listResponse.status).toBe(200);
    expect(listResponse.body.data[0]).toEqual(expect.objectContaining({ id: "history-1" }));
    expect(deleteResponse.status).toBe(200);
    expect(deleteResponse.body.data).toEqual({ removido: true });
    expect(historico).toHaveBeenCalledTimes(1);
    expect(removerHistorico).toHaveBeenCalledTimes(1);
  });

  it("E1-BDD-08: bloqueia PUT e DELETE /ia/configuracao com 403 para usuario comum, mantendo GET disponivel", async () => {
    const { app, configurar, remover, status } = await createTestApp("USUARIO");

    const getRes = await request(app).get("/api/v1/ia/configuracao");
    expect(getRes.status).toBe(200);
    expect(status).toHaveBeenCalledTimes(1);

    const putRes = await request(app)
      .put("/api/v1/ia/configuracao")
      .send({ apiKey: "sk-123456789012345", provedor: "openai", modelo: "gpt-4o" });
    expect(putRes.status).toBe(403);
    expect(configurar).not.toHaveBeenCalled();

    const delRes = await request(app).delete("/api/v1/ia/configuracao");
    expect(delRes.status).toBe(403);
    expect(remover).not.toHaveBeenCalled();
  });

  it("E1-BDD-09: permite ADMIN salvar e remover configuracao com modelo gpt-4o", async () => {
    const { app, configurar, remover } = await createTestApp("ADMIN");

    const putRes = await request(app)
      .put("/api/v1/ia/configuracao")
      .send({ apiKey: "sk-123456789012345", provedor: "openai", modelo: "gpt-4o" });
    expect(putRes.status).toBe(200);
    expect(configurar).toHaveBeenCalledTimes(1);

    const delRes = await request(app).delete("/api/v1/ia/configuracao");
    expect(delRes.status).toBe(200);
    expect(remover).toHaveBeenCalledTimes(1);
  });

  it("E1-BDD-10: rejeita provedor 'outro' ou modelo inexistente mesmo para ADMIN", async () => {
    const { app, configurar } = await createTestApp("ADMIN");

    const badProvider = await request(app)
      .put("/api/v1/ia/configuracao")
      .send({ apiKey: "sk-123456789012345", provedor: "outro", modelo: "gpt-4o" });
    expect(badProvider.status).toBe(422);

    const badModel = await request(app)
      .put("/api/v1/ia/configuracao")
      .send({ apiKey: "sk-123456789012345", provedor: "openai", modelo: "modelo-inexistente" });
    expect(badModel.status).toBe(422);
    expect(configurar).not.toHaveBeenCalled();
  });

  it("should stop the twenty-first consultation before the controller runs", async () => {
    const { app, consultar } = await createTestApp();

    for (let consulta = 0; consulta < 20; consulta += 1) {
      const response = await request(app)
        .post("/api/v1/ia/consultas")
        .send({ pergunta: "Qual foi meu maior gasto?" });
      expect(response.status).toBe(200);
    }

    const blocked = await request(app)
      .post("/api/v1/ia/consultas")
      .send({ pergunta: "Qual foi meu maior gasto?" });

    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toEqual(
      expect.objectContaining({
        code: "TOO_MANY_REQUESTS",
        message: expect.stringMatching(/limite de 20 consultas por hora.*tente novamente/i),
      }),
    );
    expect(consultar).toHaveBeenCalledTimes(20);
  });

  it("E2: expoe rotas autenticadas para confirmar e cancelar previa de acao da IA", async () => {
    const { app, confirmarAcao, cancelarAcao } = await createTestApp("USUARIO");

    const confRes = await request(app).post("/api/v1/ia/acoes/previa-123/confirmar").send({});
    expect(confRes.status).toBe(200);
    expect(confRes.body.data.previa).toEqual({ id: "previa-123", status: "confirmada" });
    expect(confirmarAcao).toHaveBeenCalledTimes(1);

    const cancRes = await request(app).post("/api/v1/ia/acoes/previa-456/cancelar").send({});
    expect(cancRes.status).toBe(200);
    expect(cancRes.body.data.previa).toEqual({ id: "previa-456", status: "cancelada" });
    expect(cancelarAcao).toHaveBeenCalledTimes(1);
  });

  it("E3-BDD-23: confirmar previa, cancelar previa e apagar historico nao consomem nem zeram o limite de consultas", async () => {
    const { app, consultasRegistradas } = await createTestApp("USUARIO");

    for (let i = 0; i < 5; i += 1) {
      const res = await request(app).post("/api/v1/ia/consultas").send({ pergunta: "Quanto gastei este mes?" });
      expect(res.status).toBe(200);
    }
    expect(consultasRegistradas).toHaveLength(5);

    expect((await request(app).post("/api/v1/ia/acoes/prev-1/confirmar").send({})).status).toBe(200);
    expect((await request(app).post("/api/v1/ia/acoes/prev-2/cancelar").send({})).status).toBe(200);
    expect((await request(app).delete("/api/v1/ia/consultas/historico")).status).toBe(200);

    expect(consultasRegistradas).toHaveLength(5);
  });

  it("E3-CA-05 (HTTP): segunda consulta simultanea do mesmo usuario retorna 409 sem contar no limite nem chamar o controller", async () => {
    let liberarPrimeira!: () => void;
    let sinalizarInicio!: () => void;
    const bloqueio = new Promise<void>((resolve) => {
      liberarPrimeira = resolve;
    });
    const iniciouPrimeira = new Promise<void>((resolve) => {
      sinalizarInicio = resolve;
    });

    const { app, consultar, consumirConsulta } = await createTestApp("USUARIO", {
      consultarImpl: async (_req, res) => {
        sinalizarInicio();
        await bloqueio;
        return res.status(200).json({ data: { resposta: "Concluida." } });
      },
    });

    const server = app.listen(0);
    try {
      const p1 = new Promise<request.Response>((resolve, reject) => {
        request(server)
          .post("/api/v1/ia/consultas")
          .send({ pergunta: "Primeira consulta" })
          .end((err, res) => (err ? reject(err) : resolve(res)));
      });
      await iniciouPrimeira;

      const p2 = await request(server)
        .post("/api/v1/ia/consultas")
        .send({ pergunta: "Segunda consulta simultanea" });
      expect(p2.status).toBe(409);
      expect(p2.body.error.code).toBe("CONCURRENT_AI_REQUEST");
      expect(consumirConsulta).toHaveBeenCalledTimes(1);
      expect(consultar).toHaveBeenCalledTimes(1);

      liberarPrimeira();
      const res1 = await p1;
      expect(res1.status).toBe(200);
    } finally {
      server.close();
    }
  });
});
