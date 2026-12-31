import express from "express";
import request from "supertest";
import createHttpError from "http-errors";

describe("iaRouter", () => {
  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
  });

  async function createTestApp(perfil: "ADMIN" | "USUARIO" = "USUARIO") {
    const consultar = jest.fn(async (_req, res) => {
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

    return { app, consultar, historico, removerHistorico, status, configurar, remover, confirmarAcao, cancelarAcao };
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
        message: "Muitas tentativas. Tente novamente mais tarde.",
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
});
