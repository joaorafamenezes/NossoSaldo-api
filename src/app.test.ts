import { gzipSync } from "zlib";
import request from "supertest";
import createHttpError from "http-errors";
import { API_PREFIX } from "./config/apiVersion";

describe("app error middleware", () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it("should expose root health check for platform probes", async () => {
    const { app } = await import("./app");
    const response = await request(app).get("/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        message: expect.stringContaining("API 'NossoSaldo'"),
      }),
    );
  });

  it("should return the http error status and message for operational errors", async () => {
    jest.doMock("./routers/mainrouter", () => {
      const express = require("express");
      const router = express.Router();

      router.get("/boom", (_req: unknown, _res: unknown, next: (error: Error) => void) => {
        next(createHttpError(400, "Falha controlada"));
      });

      return { router };
    });

    const { app } = await import("./app");
    const response = await request(app).get(`${API_PREFIX}/boom`);

    expect(response.status).toBe(400);
    expect(response.body).toEqual(
      expect.objectContaining({
        error: {
          code: "BAD_REQUEST",
          message: "Falha controlada",
        },
      }),
    );
    expect(response.body.requestId).toEqual(expect.any(String));
  });

  it("should return validation details for 422 errors", async () => {
    jest.doMock("./routers/mainrouter", () => {
      const express = require("express");
      const router = express.Router();

      router.get("/validation", (_req: unknown, _res: unknown, next: (error: Error) => void) => {
        next(createHttpError(422, "Dados de entrada invalidos.", { code: "VALIDATION_ERROR", details: ["campo obrigatorio"] }));
      });

      return { router };
    });

    const { app } = await import("./app");
    const response = await request(app).get(`${API_PREFIX}/validation`);

    expect(response.status).toBe(422);
    expect(response.body).toEqual(
      expect.objectContaining({
        error: {
          code: "VALIDATION_ERROR",
          message: "Dados de entrada invalidos.",
          details: ["campo obrigatorio"],
        },
      }),
    );
  });

  it("should return 500 when route passes a generic Error to next", async () => {
    jest.doMock("./routers/mainrouter", () => {
      const express = require("express");
      const router = express.Router();

      router.get("/non-http-error", (_req: unknown, _res: unknown, next: (error: Error) => void) => {
        next(new Error("falha"));
      });

      return { router };
    });

    const { app } = await import("./app");
    const response = await request(app).get(`${API_PREFIX}/non-http-error`);

    expect(response.status).toBe(500);
    expect(response.body).toEqual(
      expect.objectContaining({
        error: {
          code: "INTERNAL_SERVER_ERROR",
          message: "Erro interno no servidor.",
        },
      }),
    );
    expect(response.body.requestId).toEqual(expect.any(String));
  });

  it("should preserve the safe operational message for 503 errors", async () => {
    jest.doMock("./routers/mainrouter", () => {
      const express = require("express");
      const router = express.Router();

      router.get("/service-unavailable", (_req: unknown, _res: unknown, next: (error: Error) => void) => {
        next(createHttpError(503, "A criptografia das configuracoes de IA nao esta configurada."));
      });

      return { router };
    });

    const { app } = await import("./app");
    const response = await request(app).get(`${API_PREFIX}/service-unavailable`);

    expect(response.status).toBe(503);
    expect(response.body).toEqual(
      expect.objectContaining({
        error: {
          code: "SERVICE_UNAVAILABLE",
          message: "A criptografia das configuracoes de IA nao esta configurada.",
        },
      }),
    );
  });

  it("should keep serving after a compressed body with trailing bytes", async () => {
    jest.doMock("./routers/mainrouter", () => {
      const express = require("express");
      const router = express.Router();

      router.post("/eco", (req: { body: unknown }, res: { status: (code: number) => { json: (body: unknown) => void } }) => {
        res.status(200).json({ recebido: req.body });
      });

      return { router };
    });

    const { app } = await import("./app");
    const json = Buffer.from(JSON.stringify({ ok: true }));
    const comprimidoComSobra = Buffer.concat([gzipSync(json), Buffer.from([0x00])]);

    const valido = await request(app)
      .post(`${API_PREFIX}/eco`)
      .set("Content-Type", "application/json")
      .send({ ok: true });

    expect(valido.status).toBe(200);
    expect(valido.body).toEqual({ recebido: { ok: true } });

    const abusivo = await request(app)
      .post(`${API_PREFIX}/eco`)
      .set("Content-Type", "application/json")
      .set("Content-Encoding", "gzip")
      .send(comprimidoComSobra);

    expect(abusivo.status).toBeGreaterThanOrEqual(400);
    expect(abusivo.status).toBeLessThan(500);

    const health = await request(app).get("/health");
    expect(health.status).toBe(200);
  });
});
