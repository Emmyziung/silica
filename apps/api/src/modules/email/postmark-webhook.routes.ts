import { Router, type RequestHandler } from "express";
import { z } from "zod";

import { env } from "../../config/env.js";
import {
  BadRequestError,
  UnauthorizedError,
} from "../../shared/errors/http-errors.js";
import { successResponse } from "../../shared/http/api-response.js";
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
): Router {
  const router = Router();

  if (!dependencies) {
    return router;
  }

  const receivePostmarkWebhook: RequestHandler = async (
    request,
    response,
    next,
  ) => {
    try {
      dependencies.authenticator.authenticate({
        authorization: request.get("authorization"),
        clientIp: request.ip ?? request.socket.remoteAddress ?? "",
        secure: request.secure,
      });
      const result = await dependencies.service.process(request.body);

      response.status(200).json(
        successResponse({
          received: true,
          duplicate: result.duplicate,
        }),
      );
    } catch (error: unknown) {
      if (error instanceof InvalidPostmarkWebhookRequestError) {
        next(
          new UnauthorizedError({
            message: "The webhook request could not be authenticated.",
          }),
        );
        return;
      }

      if (error instanceof z.ZodError) {
        next(
          new BadRequestError({
            message: "The webhook payload is invalid.",
          }),
        );
        return;
      }

      next(error);
    }
  };

  router.post("/postmark", receivePostmarkWebhook);

  return router;
}
