import express from "express";
import request from "supertest";
import { gastoRouter } from "./gastoRouter";
import { gastoController } from "../../controllers/gasto/gastoController";

jest.mock("../middlewares/loginMiddleware", () => ({
  __esModule: true,
  default: (req: any, res: any, next: any) => {
    if (!req.headers["x-access-token"]) return res.status(401).json({ error: "nao autenticado" });
    res.locals.payload = { id: "ana" };
    return next();
  },
}));
jest.mock("../../controllers/gasto/gastoController", () => ({
  gastoController: new Proxy({}, {
    get: (target: Record<string, any>, key: string) => {
      if (!target[key]) target[key] = jest.fn(async () => undefined);
      return target[key];
    },
  }),
}));

const controller = gastoController as unknown as Record<string, jest.Mock>;
const app = express();
app.use(express.json());
app.use(gastoRouter);
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(err.statusCode ?? 500).json({ message: err.message });
});

describe("gastoRouter — exclusão com escopo", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    controller.obterContextoExclusao.mockImplementation(async () => undefined);
    controller.deletarGasto.mockImplementation(async () => undefined);
  });

  it.each([
    ["get", "/gastos/g1/exclusao-contexto"],
    ["delete", "/gastos/g1"],
  ] as const)("exige autenticação em %s %s", async (method, url) => {
    const response = await request(app)[method](url);
    expect(response.status).toBe(401);
    expect(controller.obterContextoExclusao).not.toHaveBeenCalled();
    expect(controller.deletarGasto).not.toHaveBeenCalled();
  });

  it("encaminha a consulta de contexto para o usuário autenticado", async () => {
    controller.obterContextoExclusao.mockImplementation(async (req: any, res: any) => {
      res.status(200).json({ id: req.params.id, user: res.locals.payload.id, mes: req.query.targetCompetencia });
    });
    const response = await request(app)
      .get("/gastos/g1/exclusao-contexto?targetCompetencia=2027-03")
      .set("x-access-token", "teste");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ id: "g1", user: "ana", mes: "2027-03" });
  });

  it("encaminha falhas dos dois endpoints ao middleware de erros", async () => {
    const erro = Object.assign(new Error("sem permissao"), { statusCode: 403 });
    controller.obterContextoExclusao.mockRejectedValue(erro);
    controller.deletarGasto.mockRejectedValue(erro);
    const a = await request(app).get("/gastos/g1/exclusao-contexto").set("x-access-token", "teste");
    const b = await request(app).delete("/gastos/g1").set("x-access-token", "teste");
    expect(a.status).toBe(403);
    expect(b.status).toBe(403);
  });
});
