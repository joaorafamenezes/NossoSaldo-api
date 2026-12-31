import request from "supertest";
import createHttpError from "http-errors";

describe("app error middleware — 504", () => {
  async function enviar(error: unknown) {
    jest.resetModules();
    jest.doMock("./routers/mainrouter", () => {
      const express = require("express");
      const router = express.Router();
      router.get("/erro", (_req: unknown, _res: unknown, next: (error: unknown) => void) => next(error));
      return { router };
    });
    const { app } = await import("./app");
    return request(app).get("/api/v2/erro");
  }

  it("preserva a mensagem e retorna GATEWAY_TIMEOUT para 504 controlado", async () => {
    const error = createHttpError(504, "A consulta excedeu o tempo maximo permitido. Tente novamente em instantes.", {
      details: ["detalhe interno"],
      cause: new Error("falha interna do banco"),
    } as any);
    const response = await enviar(error);

    expect(response.status).toBe(504);
    expect(response.body.error).toEqual({
      code: "GATEWAY_TIMEOUT",
      message: "A consulta excedeu o tempo maximo permitido. Tente novamente em instantes.",
    });
    const body = JSON.stringify(response.body);
    expect(body).not.toContain("detalhe interno");
    expect(body).not.toContain("falha interna do banco");
    expect(body).not.toContain("stack");
  });

  it("nao expoe erro generico mesmo quando ele possui status 504", async () => {
    const error = Object.assign(new Error("stack interno secreto"), { statusCode: 504 });
    const response = await enviar(error);

    expect(response.status).toBe(500);
    expect(response.body.error).toEqual({
      code: "INTERNAL_SERVER_ERROR",
      message: "Erro interno no servidor.",
    });
  });

  it("mantem mascarados os demais erros 5xx", async () => {
    const response = await enviar(createHttpError(500, "detalhe interno do servidor"));
    expect(response.status).toBe(500);
    expect(response.body.error).toEqual({
      code: "INTERNAL_SERVER_ERROR",
      message: "Erro interno no servidor.",
    });
  });

  it.each([502, 503])("mantem a mensagem operacional para %i", async (status) => {
    const response = await enviar(createHttpError(status, "Servico indisponivel no momento."));
    expect(response.status).toBe(status);
    expect(response.body.error.message).toBe("Servico indisponivel no momento.");
  });
});
