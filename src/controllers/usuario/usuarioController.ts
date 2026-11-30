import { NextFunction, Request, Response } from "express";
import createHttpError from "http-errors";
import { usuarioService } from "../../services/usuario/usuarioService";
import iCriarUsuarioSchema from "../../@types/usuario/iCriarUsuario";
import iLogin from "../../@types/iLogin";
import { StatusCodes } from "http-status-codes";
import { Token } from "../../secure/authorization";
import iAtualizaUsuarioSchema from "../../@types/usuario/iAtualizaUsuario";
import iRedefinirSenhaComToken from "../../@types/usuario/iRedefinirSenhaComToken";
import iSolicitarResetSenha from "../../@types/usuario/iSolicitarResetSenha";
import iValidarEmail from "../../@types/usuario/iValidarEmail";
import authorization from "../../secure/authorization";
import { sendSuccess } from "../../http/response";
import {
  JANELA_LOGIN_MS,
  JANELA_RECUPERACAO_MS,
  LIMITE_LOGIN,
  LIMITE_RECUPERACAO,
  MENSAGEM_LIMITE,
  chaveDeLogin,
  chaveDeRecuperacao,
  tentativas,
} from "../../secure/tentativas";

class UsuarioController {
  async criarUsuario(req: Request, res: Response, next: NextFunction) {
    try {
      const data: iCriarUsuarioSchema = req.body;
      const usuarioCriado = await usuarioService.criarUsuario(data);
      return sendSuccess(res, StatusCodes.CREATED, usuarioCriado);
    } catch (error) {
      return next(error);
    }
  }

  async login(req: Request, res: Response, next: NextFunction) {
    try {
      const data: iLogin = req.body;
      const chave = chaveDeLogin(data.email ?? "", req.ip ?? "");

      if (tentativas.bloqueado(chave, LIMITE_LOGIN, JANELA_LOGIN_MS)) {
        return next(createHttpError(429, MENSAGEM_LIMITE, { code: "TOO_MANY_REQUESTS" }));
      }

      const usuarioLogado = await usuarioService.login(data);

      if (usuarioLogado) {
        tentativas.zerar(chave);
        req.log?.info(
          {
            requestId: req.id,
            authStatus: "issued",
            tokenPrefix: usuarioLogado.token ? usuarioLogado.token.slice(0, 24) : null,
            ...authorization.getJwtDiagnostics(),
          },
          "JWT issued during login",
        );
        return sendSuccess(res, StatusCodes.OK, {
          accessToken: usuarioLogado.token,
          tokenType: "Bearer",
          expiresIn: Number(process.env.JWT_EXPIRES ?? "3600"),
        });
      }

      tentativas.registrar(chave, JANELA_LOGIN_MS);
      return next(createHttpError(401, "Login ou senha incorretos"));
    } catch (error) {
      return next(error);
    }
  }

  async listarUsuarios(req: Request, res: Response, next: NextFunction) {
    try {
      const usuarios = await usuarioService.listarUsuarios();
      return sendSuccess(res, StatusCodes.OK, usuarios, {
        total: usuarios.length,
      });
    } catch (error) {
      return next(error);
    }
  }

  async listarUsuarioPorId(req: Request, res: Response, next: NextFunction) {
    try {
      const payload = res.locals.payload as Token;
      const usuario = await usuarioService.listarUsuarioPorId(payload.id);

      if (!usuario) {
        return next(createHttpError(404, "Usuário não encontrado"));
      }

      return sendSuccess(res, StatusCodes.OK, usuario);
    } catch (error) {
      return next(error);
    }
  }

  async atualizaUsuario(req: Request, res: Response, next: NextFunction) {
    try {
      const payload = res.locals.payload as Token;
      const dadosAtualizados: Partial<iAtualizaUsuarioSchema> = req.body;
      const usuarioAtualizado = await usuarioService.atualizaUsuario(payload.id, dadosAtualizados);

      if (!usuarioAtualizado) {
        return next(createHttpError(404, "Usuário não encontrado"));
      }

      return sendSuccess(res, StatusCodes.OK, usuarioAtualizado);
    } catch (error) {
      return next(error);
    }
  }

  async atualizaSenhaUsuario(req: Request, res: Response, next: NextFunction) {
    try {
      const payload = res.locals.payload as Token;
      const novaSenha: string = req.body.senha;
      const senhaAtualizada = await usuarioService.atualizaSenhaUsuario(payload.id, novaSenha);

      if (senhaAtualizada == false) {
        return next(createHttpError(404, "Usuário não encontrado"));
      }

      return sendSuccess(res, StatusCodes.OK, { message: "Senha atualizada com sucesso" });
    } catch (error) {
      return next(error);
    }
  }

  async solicitarRecuperacaoSenha(req: Request, res: Response, next: NextFunction) {
    try {
      const data: iSolicitarResetSenha = req.body;
      const chave = chaveDeRecuperacao(data.email ?? "");

      if (tentativas.bloqueado(chave, LIMITE_RECUPERACAO, JANELA_RECUPERACAO_MS)) {
        return next(createHttpError(429, MENSAGEM_LIMITE, { code: "TOO_MANY_REQUESTS" }));
      }

      tentativas.registrar(chave, JANELA_RECUPERACAO_MS);
      const resultado = await usuarioService.solicitarRecuperacaoSenha(data);
      return sendSuccess(res, StatusCodes.ACCEPTED, resultado);
    } catch (error) {
      return next(error);
    }
  }

  async validarTokenRecuperacaoSenha(req: Request, res: Response, next: NextFunction) {
    try {
      const token = `${req.query.token ?? ""}`.trim();

      if (!token) {
        return next(createHttpError(400, "Token de recuperacao obrigatorio."));
      }

      await usuarioService.validarTokenRecuperacaoSenha(token);

      const redirectBaseUrl = process.env.FRONTEND_RESET_PASSWORD_URL;

      if (!redirectBaseUrl) {
        return next(createHttpError(500, "URL de redefinicao de senha nao configurada."));
      }

      const redirectUrl = new URL(redirectBaseUrl);
      redirectUrl.searchParams.set("token", token);

      return res.redirect(302, redirectUrl.toString());
    } catch (error) {
      return next(error);
    }
  }

  async redefinirSenhaComToken(req: Request, res: Response, next: NextFunction) {
    try {
      const data: iRedefinirSenhaComToken = req.body;
      await usuarioService.redefinirSenhaComToken(data);
      return sendSuccess(res, StatusCodes.OK, { message: "Senha redefinida com sucesso" });
    } catch (error) {
      return next(error);
    }
  }

  async validarEmail(req: Request, res: Response, next: NextFunction) {
    try {
      const data: iValidarEmail = req.body;
      const resultado = await usuarioService.validarEmail(data.token);
      return sendSuccess(res, StatusCodes.OK, resultado);
    } catch (error) {
      return next(error);
    }
  }
}

export const usuarioControler = new UsuarioController();
