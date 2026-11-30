import { Request, Response, NextFunction } from "express";
import { usuarioControler } from "./usuarioController";
import { usuarioService } from "../../services/usuario/usuarioService";
import iCriarUsuarioSchema from "../../@types/usuario/iCriarUsuario";
import { StatusCodes } from "http-status-codes";
import { MENSAGEM_LIMITE, tentativas } from "../../secure/tentativas";

jest.mock("../../services/usuario/usuarioService");

describe("UsuarioController", () => {
  let mockRequest: Partial<Request>;
  let mockResponse: Partial<Response>;
  let mockNext: jest.Mock;

  const mockUsuarioCriado = {
    id: "1",
    nome: "Joao Silva",
    email: "joao@example.com",
    senha: "senha-criptografada",
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockLoginPayload = {
    email: "joao@example.com",
    senha: "senha123",
  };

  const mockUsuarioListagem = {
    id: "1",
    nome: "Joao Silva",
    email: "joao@example.com",
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(() => {
    tentativas.limpar();

    mockRequest = {
      body: {
        nome: "Joao Silva",
        email: "joao@example.com",
        senha: "senha123",
      } as iCriarUsuarioSchema,
      query: {},
      ip: "203.0.113.10",
    };

    mockResponse = {
      locals: {
        payload: { id: "1" },
      },
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
      redirect: jest.fn().mockReturnThis(),
    };

    mockNext = jest.fn();

    jest.clearAllMocks();
  });

  it("should create a user successfully and return 201", async () => {
    (usuarioService.criarUsuario as jest.Mock).mockResolvedValue(mockUsuarioCriado);

    await usuarioControler.criarUsuario(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockResponse.status).toHaveBeenCalledWith(StatusCodes.CREATED);
    expect(mockResponse.json).toHaveBeenCalledWith({ data: mockUsuarioCriado });
  });

  it("should call next with error when create service throws", async () => {
    const error = new Error("Email ja existe");
    (usuarioService.criarUsuario as jest.Mock).mockRejectedValue(error);

    await usuarioControler.criarUsuario(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockNext).toHaveBeenCalledWith(error);
  });

  it("should return 200 with access token metadata when login succeeds", async () => {
    mockRequest.body = mockLoginPayload;
    (usuarioService.login as jest.Mock).mockResolvedValue({ token: "jwt-token-valido" });

    await usuarioControler.login(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockResponse.status).toHaveBeenCalledWith(StatusCodes.OK);
    expect(mockResponse.json).toHaveBeenCalledWith({
      data: {
        accessToken: "jwt-token-valido",
        tokenType: "Bearer",
        expiresIn: 3600,
      },
    });
  });

  it("should forward 401 when login fails", async () => {
    mockRequest.body = mockLoginPayload;
    (usuarioService.login as jest.Mock).mockResolvedValue(null);

    await usuarioControler.login(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockNext).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 401,
        message: "Login ou senha incorretos",
      }),
    );
  });

  it("should keep the fifth failed login as invalid credentials and block the next one", async () => {
    mockRequest.body = mockLoginPayload;
    (usuarioService.login as jest.Mock).mockResolvedValue(null);

    for (let falha = 0; falha < 5; falha += 1) {
      mockNext.mockClear();
      await usuarioControler.login(
        mockRequest as Request,
        mockResponse as Response,
        mockNext as NextFunction,
      );
      expect(mockNext).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 401,
          message: "Login ou senha incorretos",
        }),
      );
    }

    mockNext.mockClear();
    await usuarioControler.login(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(usuarioService.login).toHaveBeenCalledTimes(5);
    expect(mockNext).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 429,
        code: "TOO_MANY_REQUESTS",
        message: MENSAGEM_LIMITE,
      }),
    );
  });

  it("should clear login failures after a successful sign in", async () => {
    mockRequest.body = mockLoginPayload;
    (usuarioService.login as jest.Mock)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ token: "jwt-token-valido" })
      .mockResolvedValue(null);

    await usuarioControler.login(mockRequest as Request, mockResponse as Response, mockNext as NextFunction);
    await usuarioControler.login(mockRequest as Request, mockResponse as Response, mockNext as NextFunction);

    for (let falha = 0; falha < 5; falha += 1) {
      mockNext.mockClear();
      await usuarioControler.login(mockRequest as Request, mockResponse as Response, mockNext as NextFunction);
      expect(mockNext).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 401 }));
    }
  });

  it("should not count an unverified email as a failed password", async () => {
    mockRequest.body = mockLoginPayload;
    (usuarioService.login as jest.Mock).mockRejectedValue(Object.assign(new Error("Confirme seu email antes de acessar sua conta."), { statusCode: 403 }));

    for (let tentativa = 0; tentativa < 6; tentativa += 1) {
      mockNext.mockClear();
      await usuarioControler.login(mockRequest as Request, mockResponse as Response, mockNext as NextFunction);
      expect(mockNext).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
    }
  });

  it("should call next when login service throws", async () => {
    mockRequest.body = mockLoginPayload;
    const error = new Error("falha no login");
    (usuarioService.login as jest.Mock).mockRejectedValue(error);

    await usuarioControler.login(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockNext).toHaveBeenCalledWith(error);
  });

  it("should return 200 with users list", async () => {
    (usuarioService.listarUsuarios as jest.Mock).mockResolvedValue([mockUsuarioListagem]);

    await usuarioControler.listarUsuarios(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockResponse.status).toHaveBeenCalledWith(StatusCodes.OK);
    expect(mockResponse.json).toHaveBeenCalledWith({
      data: [mockUsuarioListagem],
      meta: { total: 1 },
    });
  });

  it("should call next when users list service throws", async () => {
    const error = new Error("falha ao listar usuarios");
    (usuarioService.listarUsuarios as jest.Mock).mockRejectedValue(error);

    await usuarioControler.listarUsuarios(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockNext).toHaveBeenCalledWith(error);
  });

  it("should forward 404 when user is not found", async () => {
    (usuarioService.listarUsuarioPorId as jest.Mock).mockResolvedValue(null);

    await usuarioControler.listarUsuarioPorId(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockNext).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 404,
        message: "Usuário não encontrado",
      }),
    );
  });

  it("should return 200 with user when service finds it", async () => {
    (usuarioService.listarUsuarioPorId as jest.Mock).mockResolvedValue(mockUsuarioListagem);

    await usuarioControler.listarUsuarioPorId(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockResponse.status).toHaveBeenCalledWith(StatusCodes.OK);
    expect(mockResponse.json).toHaveBeenCalledWith({ data: mockUsuarioListagem });
  });

  it("should update user and return 200", async () => {
    mockRequest.body = { nome: "Joao Atualizado" };
    const usuarioAtualizado = { ...mockUsuarioListagem, nome: "Joao Atualizado" };
    (usuarioService.atualizaUsuario as jest.Mock).mockResolvedValue(usuarioAtualizado);

    await usuarioControler.atualizaUsuario(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(usuarioService.atualizaUsuario).toHaveBeenCalledWith("1", { nome: "Joao Atualizado" });
    expect(mockResponse.status).toHaveBeenCalledWith(StatusCodes.OK);
    expect(mockResponse.json).toHaveBeenCalledWith({ data: usuarioAtualizado });
  });

  it("should forward 404 when updated user is not found", async () => {
    mockRequest.body = { nome: "Joao Atualizado" };
    (usuarioService.atualizaUsuario as jest.Mock).mockResolvedValue(null);

    await usuarioControler.atualizaUsuario(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockNext).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 404,
        message: "Usuário não encontrado",
      }),
    );
  });

  it("should call next when update user service throws", async () => {
    mockRequest.body = { nome: "Joao Atualizado" };
    const error = new Error("falha ao atualizar usuario");
    (usuarioService.atualizaUsuario as jest.Mock).mockRejectedValue(error);

    await usuarioControler.atualizaUsuario(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockNext).toHaveBeenCalledWith(error);
  });

  it("should update password and return 200", async () => {
    mockRequest.body = { senha: "novaSenha123" };
    (usuarioService.atualizaSenhaUsuario as jest.Mock).mockResolvedValue(true);

    await usuarioControler.atualizaSenhaUsuario(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(usuarioService.atualizaSenhaUsuario).toHaveBeenCalledWith("1", "novaSenha123");
    expect(mockResponse.status).toHaveBeenCalledWith(StatusCodes.OK);
    expect(mockResponse.json).toHaveBeenCalledWith({ data: { message: "Senha atualizada com sucesso" } });
  });

  it("should forward 404 when password update returns false", async () => {
    mockRequest.body = { senha: "novaSenha123" };
    (usuarioService.atualizaSenhaUsuario as jest.Mock).mockResolvedValue(false);

    await usuarioControler.atualizaSenhaUsuario(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockNext).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 404,
        message: "Usuário não encontrado",
      }),
    );
  });

  it("should call next when update password service throws", async () => {
    mockRequest.body = { senha: "novaSenha123" };
    const error = new Error("falha ao atualizar senha");
    (usuarioService.atualizaSenhaUsuario as jest.Mock).mockRejectedValue(error);

    await usuarioControler.atualizaSenhaUsuario(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockNext).toHaveBeenCalledWith(error);
  });

  it("should request password reset and return 202", async () => {
    mockRequest.body = { email: "joao@example.com" };
    (usuarioService.solicitarRecuperacaoSenha as jest.Mock).mockResolvedValue({
      message: "Se o email informado existir, enviaremos um link para redefinicao de senha.",
    });

    await usuarioControler.solicitarRecuperacaoSenha(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockResponse.status).toHaveBeenCalledWith(StatusCodes.ACCEPTED);
    expect(mockResponse.json).toHaveBeenCalledWith({
      data: {
        message: "Se o email informado existir, enviaremos um link para redefinicao de senha.",
      },
    });
  });

  it("should block the fourth password reset request without calling the service", async () => {
    mockRequest.body = { email: "joao@example.com" };
    (usuarioService.solicitarRecuperacaoSenha as jest.Mock).mockResolvedValue({
      message: "Se o email informado existir, enviaremos um link para redefinicao de senha.",
    });

    for (let pedido = 0; pedido < 3; pedido += 1) {
      await usuarioControler.solicitarRecuperacaoSenha(
        mockRequest as Request,
        mockResponse as Response,
        mockNext as NextFunction,
      );
    }

    mockNext.mockClear();
    await usuarioControler.solicitarRecuperacaoSenha(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(usuarioService.solicitarRecuperacaoSenha).toHaveBeenCalledTimes(3);
    expect(mockNext).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 429,
        message: MENSAGEM_LIMITE,
      }),
    );
    expect(mockNext.mock.calls[0][0].message).not.toMatch(/exist/i);
  });

  it("should redirect to the frontend when password reset token is valid", async () => {
    process.env.FRONTEND_RESET_PASSWORD_URL = "http://localhost:5173/redefinir-senha";
    mockRequest.query = { token: "token-valido" };
    (usuarioService.validarTokenRecuperacaoSenha as jest.Mock).mockResolvedValue(true);

    await usuarioControler.validarTokenRecuperacaoSenha(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockResponse.redirect).toHaveBeenCalledWith(
      302,
      "http://localhost:5173/redefinir-senha?token=token-valido",
    );
  });

  it("should forward 400 when password reset token is missing", async () => {
    mockRequest.query = {};

    await usuarioControler.validarTokenRecuperacaoSenha(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockNext).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 400,
        message: "Token de recuperacao obrigatorio.",
      }),
    );
  });

  it("should forward 500 when frontend reset URL is not configured", async () => {
    const originalUrl = process.env.FRONTEND_RESET_PASSWORD_URL;
    delete process.env.FRONTEND_RESET_PASSWORD_URL;
    mockRequest.query = { token: "token-valido" };
    (usuarioService.validarTokenRecuperacaoSenha as jest.Mock).mockResolvedValue(true);

    await usuarioControler.validarTokenRecuperacaoSenha(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockNext).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 500,
        message: "URL de redefinicao de senha nao configurada.",
      }),
    );

    if (originalUrl === undefined) {
      delete process.env.FRONTEND_RESET_PASSWORD_URL;
    } else {
      process.env.FRONTEND_RESET_PASSWORD_URL = originalUrl;
    }
  });

  it("should reset password with token and return 200", async () => {
    mockRequest.body = { token: "token-valido", senha: "novaSenha123" };
    (usuarioService.redefinirSenhaComToken as jest.Mock).mockResolvedValue(true);

    await usuarioControler.redefinirSenhaComToken(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(mockResponse.status).toHaveBeenCalledWith(StatusCodes.OK);
    expect(mockResponse.json).toHaveBeenCalledWith({ data: { message: "Senha redefinida com sucesso" } });
  });

  it("should validate email and return 200", async () => {
    const resultado = { message: "Email verificado com sucesso." };
    mockRequest.body = { token: "email-token" };
    (usuarioService.validarEmail as jest.Mock).mockResolvedValue(resultado);

    await usuarioControler.validarEmail(
      mockRequest as Request,
      mockResponse as Response,
      mockNext as NextFunction,
    );

    expect(usuarioService.validarEmail).toHaveBeenCalledWith("email-token");
    expect(mockResponse.status).toHaveBeenCalledWith(StatusCodes.OK);
    expect(mockResponse.json).toHaveBeenCalledWith({ data: resultado });
  });
});
