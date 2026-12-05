import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Config } from "../../config.js";
import type { Db } from "../../db/client.js";
import { forbidden } from "../../lib/errors.js";
import { lookupContact } from "./lookup.js";

/** Bird Lookup: hint bij het invoeren van een telefoonnummer of e-mailadres (medewerkers en verkooppartners). */
export const birdRoutes: FastifyPluginAsyncZod<{ db: Db; config: Config }> = async (app, { db, config }) => {
  app.post(
    "/lookup",
    {
      config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
      schema: { body: z.object({ kind: z.enum(["phone", "email"]), value: z.string().min(3).max(254) }) },
    },
    async (req) => {
      const p = req.actor.permissions;
      if (!p.has("customers.manage") && !p.has("sales.portal")) throw forbidden("missing_permission", "Recht ontbreekt: customers.manage");
      return lookupContact(db, config.BIRD_API_KEY, req.body.kind, req.body.value);
    },
  );
};
