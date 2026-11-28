import { z } from "zod";

import { UserRole } from "../../generated/prisma/enums.js";
import { ForbiddenError } from "../../shared/errors/http-errors.js";
import { accountSessionRepository, type AccountSessionRepository } from "../auth/credentials/account-session.repository.js";
import { assertRecentAuthentication } from "../auth/mfa/mfa-completion.js";
import type { AuthenticatedRequestContext } from "../auth/sessions/session.types.js";
import { suspendSchool } from "./school-suspension.repository.js";

export class SchoolSuspensionService {
  constructor(private readonly accounts: Pick<AccountSessionRepository, "withActiveAccount"> = accountSessionRepository) {}

  async suspend(targetId: unknown, context: AuthenticatedRequestContext) {
    if (context.role !== UserRole.PLATFORM_ADMIN || context.schoolId !== null) throw new ForbiddenError();
    const schoolId = z.uuid().parse(targetId);
    return this.accounts.withActiveAccount(context, (actor, transaction) => {
      assertRecentAuthentication(actor.context, actor.checkedAt);
      return suspendSchool(transaction, schoolId, actor.context);
    });
  }
}

export const schoolSuspensionService = new SchoolSuspensionService();
