import { json, Router, type ErrorRequestHandler, type RequestHandler } from "express";
import { z } from "zod";

import { env } from "../../config/env.js";
import {
  BadRequestError,
  PayloadTooLargeError,
  UnauthorizedError,
} from "../../shared/errors/http-errors.js";
import { successResponse } from "../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth/auth-response.js";
import { auditBoundaryDenial, type BoundaryAuditor } from "../auth/security-audit/boundary-audit.js";
import {
  InvalidPostmarkWebhookRequestError,
  PostmarkWebhookAuthenticator,
} from "./postmark-webhook.auth.js";
import {
  postmarkWebhookService,
  type PostmarkWebhookService,
} from "./postmark-webhook.service.js";

interface PostmarkWebhookRouteDependencies {
  authenticator: PostmarkWebhookAuthenticator;
  service: Pick<PostmarkWebhookService, "process">;
}

function configuredDependencies(): PostmarkWebhookRouteDependencies | null {
  if (
    !env.POSTMARK_WEBHOOK_USERNAME ||
    !env.POSTMARK_WEBHOOK_PASSWORD ||
    !env.POSTMARK_WEBHOOK_ALLOWED_IPS
  ) {
    return null;
  }

  return {
    authenticator: new PostmarkWebhookAuthenticator({
      allowedIps: env.POSTMARK_WEBHOOK_ALLOWED_IPS,
      password: env.POSTMARK_WEBHOOK_PASSWORD,
      requireHttps: env.NODE_ENV === "production",
      username: env.POSTMARK_WEBHOOK_USERNAME,
    }),
    service: postmarkWebhookService,
  };
}

export function createPostmarkWebhookRouter(
  dependencies: PostmarkWebhookRouteDependencies | null =
    configuredDependencies(),
  audit?: BoundaryAuditor,
): Router {
  const router = Router();

  if (!dependencies) {
    return router;
  }

  const authenticate: RequestHandler = (request, response, next) => {
    protectAuthenticationResponse(response);
    dependencies.authenticator.authenticate({
      authorization: request.get("authorization"),
      clientIp: request.ip ?? request.socket.remoteAddress ?? "",
      secure: request.secure,
    });
    next();
  };
  const parse = json({ limit: "100kb", strict: true });
  const parsePayload: RequestHandler = (request, response, next) => {
    parse(request, response, (error?: unknown) => {
      if (!error) return next();
      if (error instanceof Error && "type" in error && error.type === "entity.too.large") {
        return next(new PayloadTooLargeError());
      }
      return next(new BadRequestError({ message: "The webhook payload is invalid." }));
    });
  };
  const receive: RequestHandler = async (request, response) => {
    const result = await dependencies.service.process(request.body);
    response.json(successResponse({ received: true, duplicate: result.duplicate }));
  };
  const auditRejection: ErrorRequestHandler = async (error: unknown, request, _response, next) => {
    if (error instanceof InvalidPostmarkWebhookRequestError) {
      await auditBoundaryDenial(audit, request, "postmark_authentication_rejected");
      return next(new UnauthorizedError({ message: "The webhook request could not be authenticated." }));
    }
    if (error instanceof z.ZodError || error instanceof BadRequestError || error instanceof PayloadTooLargeError) {
      await auditBoundaryDenial(audit, request, "postmark_payload_rejected");
      if (error instanceof z.ZodError) return next(new BadRequestError({ message: "The webhook payload is invalid." }));
    }
    return next(error);
  };

  router.post("/postmark", authenticate, parsePayload, receive, auditRejection);

  return router;
}
