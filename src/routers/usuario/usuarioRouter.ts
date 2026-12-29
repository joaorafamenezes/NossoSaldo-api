import express, { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import createHttpError from "http-errors";
import { validateUser } from "../middlewares/usuarioMiddleware";
import validarToken from "../middlewares/loginMiddleware";
import { usuarioControler } from "../../controllers/usuario/usuarioController";
import { fotoPerfilController } from "../../controllers/usuario/fotoPerfilController";
import { createUsuarioSchema } from "../../schemas/usuario/createUsuarioSchema";
import { loginSchema } from "../../schemas/login/loginSchema";
import { atualizaUsuarioSchema } from "../../schemas/usuario/atualizaUsuarioSchema";
import { atualizaSenhaUsuarioSchema } from "../../schemas/usuario/atualizaSenhaUsuarioSchema";
import { solicitarResetSenhaSchema } from "../../schemas/usuario/solicitarResetSenhaSchema";
import { redefinirSenhaComTokenSchema } from "../../schemas/usuario/redefinirSenhaComTokenSchema";
import { validarEmailSchema } from "../../schemas/usuario/validarEmailSchema";

const usuarioRouter = Router();

const rawFotoPerfilParser = express.raw({
    type: (req) => {
        const ct = (req.headers["content-type"] ?? "").toLowerCase();
        return ct.includes("multipart/form-data") || ct.startsWith("image/") || ct.includes("application/octet-stream");
    },
    limit: "6mb",
});

function handleFotoPerfilUploadBody(req: Request, res: Response, next: NextFunction) {
    rawFotoPerfilParser(req, res, (err: unknown) => {
        if (err) {
            const status = typeof err === "object" && err !== null && "status" in err ? (err as { status?: unknown }).status : undefined;
            const type = typeof err === "object" && err !== null && "type" in err ? (err as { type?: unknown }).type : undefined;
            if (status === 413 || type === "entity.too.large") {
                return next(createHttpError(413, "O tamanho maximo permitido para envio e 5 MB."));
            }
            return next(err);
        }
        return next();
    });
}

usuarioRouter.get("/usuarios", validarToken, (req: Request, res: Response, next: NextFunction) => {
    usuarioControler.listarUsuarios(req, res, next).catch(next);
});

usuarioRouter.get("/usuarios/listarUsuarioPorId", validarToken, (req: Request, res: Response, next: NextFunction) => {
    usuarioControler.listarUsuarioPorId(req, res, next).catch(next);
});

usuarioRouter.get("/usuarios/foto-perfil", validarToken, (req: Request, res: Response, next: NextFunction) => {
    fotoPerfilController.obterFotoPerfil(req, res, next).catch(next);
});

usuarioRouter.put("/usuarios/foto-perfil", validarToken, handleFotoPerfilUploadBody, (req: Request, res: Response, next: NextFunction) => {
    fotoPerfilController.salvarFotoPerfil(req, res, next).catch(next);
});

usuarioRouter.delete("/usuarios/foto-perfil", validarToken, (req: Request, res: Response, next: NextFunction) => {
    fotoPerfilController.excluirFotoPerfil(req, res, next).catch(next);
});

usuarioRouter.get("/usuarios/:id/foto-perfil", validarToken, (req: Request, res: Response, next: NextFunction) => {
    fotoPerfilController.obterFotoPerfil(req, res, next).catch(next);
});

usuarioRouter.put("/usuarios/:id/foto-perfil", validarToken, handleFotoPerfilUploadBody, (req: Request, res: Response, next: NextFunction) => {
    fotoPerfilController.salvarFotoPerfil(req, res, next).catch(next);
});

usuarioRouter.delete("/usuarios/:id/foto-perfil", validarToken, (req: Request, res: Response, next: NextFunction) => {
    fotoPerfilController.excluirFotoPerfil(req, res, next).catch(next);
});

usuarioRouter.post("/usuarios", validateUser(createUsuarioSchema), (req: Request, res: Response, next: NextFunction) => {
    usuarioControler.criarUsuario(req, res, next).catch(next);
});

usuarioRouter.post("/login", validateUser(loginSchema), usuarioControler.login.bind(usuarioControler));

usuarioRouter.post("/usuarios/esqueci-senha", validateUser(solicitarResetSenhaSchema), (req: Request, res: Response, next: NextFunction) => {
    usuarioControler.solicitarRecuperacaoSenha(req, res, next).catch(next);
});

usuarioRouter.post("/usuarios/solicitarRedefinicaoSenha", validateUser(solicitarResetSenhaSchema), (req: Request, res: Response, next: NextFunction) => {
    usuarioControler.solicitarRecuperacaoSenha(req, res, next).catch(next);
});

usuarioRouter.get("/usuarios/redefinir-senha/validar", (req: Request, res: Response, next: NextFunction) => {
    usuarioControler.validarTokenRecuperacaoSenha(req, res, next).catch(next);
});

usuarioRouter.patch("/usuarios/redefinir-senha", validateUser(redefinirSenhaComTokenSchema), (req: Request, res: Response, next: NextFunction) => {
    usuarioControler.redefinirSenhaComToken(req, res, next).catch(next);
});

usuarioRouter.patch("/usuarios/validar-email", validateUser(validarEmailSchema), (req: Request, res: Response, next: NextFunction) => {
    usuarioControler.validarEmail(req, res, next).catch(next);
});

usuarioRouter.patch("/usuarios", validarToken, validateUser(atualizaUsuarioSchema), (req: Request, res: Response, next: NextFunction) => {
    usuarioControler.atualizaUsuario(req, res, next).catch(next);
});

usuarioRouter.patch("/usuarios/atualizaSenha", validarToken, validateUser(atualizaSenhaUsuarioSchema), (req: Request, res: Response, next: NextFunction) => {
    usuarioControler.atualizaSenhaUsuario(req, res, next).catch(next);
});

export { usuarioRouter };
