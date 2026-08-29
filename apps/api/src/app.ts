import express, { type Express, type Request, type Response } from "express";

import { env } from "./config/env.js";
import { errorHandler } from "./middleware/error-handler.js";
import { notFoundHandler } from "./middleware/not-found.js";
import { requestLogger } from "./middleware/request-logger.js";
import { createTenantResolver } from "./middleware/resolve-tenant.js";
import { createPostmarkWebhookRouter } from "./modules/email/postmark-webhook.routes.js";
import {
  schoolRepository,
  type SchoolRepository,
} from "./modules/schools/school.repository.js";
import { schoolRouter } from "./modules/schools/school.routes.js";
import { successResponse } from "./shared/http/api-response.js";

interface AppOptions {
  allowDevelopmentTenantHeader?: boolean;
  schoolRepository?: SchoolRepository;
  tenantBaseDomain?: string;
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();
  const tenantResolver = createTenantResolver({
    allowDevelopmentHeader:
      options.allowDevelopmentTenantHeader ?? env.NODE_ENV === "development",
    schoolRepository: options.schoolRepository ?? schoolRepository,
    tenantBaseDomain: options.tenantBaseDomain ?? env.TENANT_BASE_DOMAIN,
  });

  app.disable("x-powered-by");
  app.use(requestLogger);
  app.use(express.json({ limit: "100kb", strict: true }));

  app.get("/health", (_request: Request, response: Response) => {
    response.status(200).json(
      successResponse({
        status: "ok",
      }),
    );
  });

  // Public and platform namespaces are deliberately terminated before tenant
  // middleware. Their concrete auth routes are added in later auth modules.
  app.use(
    "/api/v1/webhooks",
    createPostmarkWebhookRouter(),
    notFoundHandler,
  );
  app.use("/api/v1/public", express.Router(), notFoundHandler);
  app.use("/api/v1/platform", express.Router(), notFoundHandler);
  app.use("/api/v1", tenantResolver, schoolRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
