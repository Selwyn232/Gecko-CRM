import type { FastifyReply, FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Config } from "../../config.js";
import type { Db } from "../../db/client.js";
import { requirePermission } from "../../http/auth-plugin.js";
import { forbidden } from "../../lib/errors.js";
import type { CodeSender } from "../auth/sms.js";
import type { EmailTransport } from "../email/transport.js";
import { CONTRACT_KINDS } from "./schema.js";
import {
  contractPdfFile,
  createAccountFromContract,
  createContract,
  declineAsCounterparty,
  deleteDraft,
  getContract,
  idCopyFile,
  listContracts,
  listTemplates,
  partnerContractStatus,
  pdfForSigner,
  requestSignCode,
  resendLink,
  revokeContract,
  saveTemplate,
  sendContract,
  signAsCounterparty,
  signAsGecko,
  signersAvailable,
  updateContract,
  viewForSigner,
  type ContractDeps,
} from "./service.js";

const IdParams = z.object({ id: z.string().uuid() });
const Token = z.object({ token: z.string().min(20).max(100) });
const Values = z.record(z.string(), z.string().max(4000));
/** Handtekening (PNG) en ID-kopie als data-URL; ruim boven 8 MB base64 wordt geweigerd. */
const DataUrl = z.string().min(50).max(12_000_000);

function send(reply: FastifyReply, f: { contentType: string; filename: string; data: Buffer | null }, download = false) {
  return reply
    .header("content-type", f.contentType)
    .header("cache-control", "private, no-store")
    .header("content-disposition", `${download ? "attachment" : "inline"}; filename="${f.filename.replace(/"/g, "")}"`)
    .header("x-content-type-options", "nosniff")
    .send(f.data);
}

/** Zonder contracts.manage: alleen arbeidsovereenkomsten (met contracts.hr). */
function assertKindAccess(req: FastifyRequest, kind: string) {
  const p = req.actor.permissions;
  if (kind === "employment" ? !p.has("contracts.hr") : !p.has("contracts.manage")) throw forbidden("missing_permission", "Recht ontbreekt voor deze soort contract");
}

export const contractRoutes: FastifyPluginAsyncZod<{ db: Db; config: Config; emailTransport: EmailTransport | null; codes: CodeSender | null }> = async (
  app,
  { db, config, emailTransport, codes },
) => {
  const deps: ContractDeps = { config, transport: emailTransport, codes };
  const any = async (req: FastifyRequest) => {
    const p = req.actor.permissions;
    if (!p.has("contracts.manage") && !p.has("contracts.hr")) throw forbidden("missing_permission", "Recht ontbreekt: contracts.manage");
  };
  const byId = async (req: FastifyRequest<{ Params: { id: string } }>) => {
    await any(req);
    const c = await getContract(db, req.actor, req.params.id);
    assertKindAccess(req, c.kind);
    return c;
  };

  app.get("/contracts/templates", { preValidation: any }, async (req) => listTemplates(db, req.actor));
  app.post(
    "/contracts/templates/:kind",
    { preValidation: any, schema: { params: z.object({ kind: z.enum(CONTRACT_KINDS) }), body: z.object({ name: z.string().min(2).max(200), body: z.string().min(20).max(100_000) }) } },
    async (req) => {
      assertKindAccess(req, req.params.kind);
      return saveTemplate(db, req.actor, req.params.kind, req.body);
    },
  );
  app.get("/contracts/signers", { preValidation: any }, async () => signersAvailable(db));

  app.get(
    "/contracts",
    {
      preValidation: any,
      schema: {
        querystring: z.object({
          kind: z.enum(CONTRACT_KINDS).optional(),
          status: z.string().max(30).optional(),
          organizationId: z.string().uuid().optional(),
          userId: z.string().uuid().optional(),
          q: z.string().max(100).optional(),
        }),
      },
    },
    async (req) => {
      const rows = await listContracts(db, req.actor, req.query);
      return req.actor.permissions.has("contracts.manage") ? rows : rows.filter((r) => r.kind === "employment");
    },
  );
  app.get("/contracts/:id", { schema: { params: IdParams } }, async (req) => byId(req));

  app.post(
    "/contracts",
    {
      preValidation: any,
      schema: {
        body: z.object({
          kind: z.enum(CONTRACT_KINDS),
          organizationId: z.string().uuid().nullish(),
          userId: z.string().uuid().nullish(),
          counterpartyName: z.string().max(200).nullish(),
          signerName: z.string().min(2).max(200),
          signerEmail: z.string().email().max(254),
          signerPhone: z.string().min(6).max(30),
          signerRole: z.string().max(200).nullish(),
          values: Values.optional(),
        }),
      },
    },
    async (req, reply) => {
      assertKindAccess(req, req.body.kind);
      const c = await createContract(db, req.actor, req.body);
      return reply.code(201).send(await getContract(db, req.actor, c.id));
    },
  );
  app.patch(
    "/contracts/:id",
    {
      schema: {
        params: IdParams,
        body: z.object({
          counterpartyName: z.string().min(2).max(200).optional(),
          signerName: z.string().min(2).max(200).optional(),
          signerEmail: z.string().email().max(254).optional(),
          signerPhone: z.string().min(6).max(30).optional(),
          signerRole: z.string().max(200).nullish(),
          values: Values.optional(),
        }),
      },
    },
    async (req) => {
      await byId(req);
      return updateContract(db, req.actor, req.params.id, req.body);
    },
  );
  app.delete("/contracts/:id", { schema: { params: IdParams } }, async (req) => {
    await byId(req);
    await deleteDraft(db, req.actor, req.params.id);
    return { ok: true };
  });
  app.post("/contracts/:id/send", { schema: { params: IdParams } }, async (req) => {
    await byId(req);
    return sendContract(db, deps, req.actor, req.params.id);
  });
  app.post("/contracts/:id/remind", { schema: { params: IdParams } }, async (req) => {
    await byId(req);
    return resendLink(db, deps, req.actor, req.params.id);
  });
  app.post("/contracts/:id/revoke", { schema: { params: IdParams, body: z.object({ reason: z.string().min(3).max(1000) }) } }, async (req) => {
    await byId(req);
    await revokeContract(db, req.actor, req.params.id, req.body.reason);
    return getContract(db, req.actor, req.params.id);
  });
  app.post(
    "/contracts/:id/sign",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } }, schema: { params: IdParams, body: z.object({ signature: DataUrl }) } },
    async (req) => {
      await byId(req);
      return signAsGecko(db, deps, req.actor, req.params.id, req.body, { ip: req.ip, userAgent: req.headers["user-agent"] });
    },
  );
  app.get("/contracts/:id/pdf", { schema: { params: IdParams } }, async (req, reply) => {
    await byId(req);
    return send(reply, await contractPdfFile(db, req.actor, req.params.id), true);
  });
  app.get("/contracts/:id/id-copy", { schema: { params: IdParams } }, async (req, reply) => {
    await byId(req);
    return send(reply, await idCopyFile(db, config, req.actor, req.params.id));
  });
  app.post(
    "/contracts/:id/create-account",
    { schema: { params: IdParams, body: z.object({ roleIds: z.array(z.string().uuid()).min(1).max(10) }) } },
    async (req) => {
      await byId(req);
      if (!req.actor.permissions.has("users.manage")) throw forbidden("missing_permission", "Recht ontbreekt: users.manage");
      return createAccountFromContract(db, deps, req.actor, req.params.id, req.body);
    },
  );
  app.get(
    "/organizations/:id/contract-status",
    { preValidation: requirePermission("organizations.read"), schema: { params: IdParams } },
    async (req) => partnerContractStatus(db, req.params.id),
  );

  /** Openbaar: ondertekenen door de wederpartij, beveiligd met het persoonlijke token + code op de telefoon. */
  app.get("/public/contracts/:token", { config: { auth: "public", rateLimit: { max: 60, timeWindow: "1 minute" } }, schema: { params: Token } }, async (req) =>
    viewForSigner(db, req.params.token),
  );
  app.post(
    "/public/contracts/:token/code",
    { config: { auth: "public", rateLimit: { max: 5, timeWindow: "1 minute" } }, schema: { params: Token } },
    async (req) => requestSignCode(db, deps, req.params.token),
  );
  app.post(
    "/public/contracts/:token/sign",
    {
      config: { auth: "public", rateLimit: { max: 10, timeWindow: "1 minute" } },
      bodyLimit: 16 * 1024 * 1024,
      schema: {
        params: Token,
        body: z.object({ code: z.string().min(4).max(10), signature: DataUrl, agree: z.boolean(), idCopy: DataUrl.nullish() }),
      },
    },
    async (req) => signAsCounterparty(db, deps, req.params.token, req.body, { ip: req.ip, userAgent: req.headers["user-agent"] }),
  );
  app.post(
    "/public/contracts/:token/decline",
    { config: { auth: "public", rateLimit: { max: 5, timeWindow: "1 minute" } }, schema: { params: Token, body: z.object({ reason: z.string().min(3).max(2000) }) } },
    async (req) => {
      await declineAsCounterparty(db, deps, req.params.token, req.body.reason, { ip: req.ip });
      return { ok: true };
    },
  );
  app.get("/public/contracts/:token/pdf", { config: { auth: "public", rateLimit: { max: 20, timeWindow: "1 minute" } }, schema: { params: Token } }, async (req, reply) =>
    send(reply, await pdfForSigner(db, req.params.token), true),
  );
};
