import type { Prisma } from "../../../generated/prisma/client.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { NotFoundError } from "../../../shared/errors/http-errors.js";
import type { AuthenticatedRequestContext } from "../../auth/sessions/session.types.js";
import { assertPlatformAdministrator } from "../../school-approvals/school-application.service.js";
import { pageWindow, type AcademicPage } from "../academic.schema.js";
import { AcademicCreditRepository } from "./academic-credit.repository.js";

const termFields = { id: true, name: true, status: true, startsOn: true, endsOn: true } as const;

function readPlatformCredits<T>(actor: AuthenticatedRequestContext, schoolId: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>) {
  assertPlatformAdministrator(actor);
  return managementDatabase.$transaction(async (transaction) => {
    if (!await transaction.school.findUnique({ where: { id: schoolId }, select: { id: true } })) throw new NotFoundError();
    await transaction.$queryRaw`SELECT set_config('app.current_tenant_id', ${schoolId}, true)`;
    return operation(transaction);
  }, { isolationLevel: "RepeatableRead" });
}

export function listPlatformCreditTerms(actor: AuthenticatedRequestContext, schoolId: string, page: AcademicPage) {
  return readPlatformCredits(actor, schoolId, async (transaction) => {
    const where = { schoolId };
    const records = await transaction.academicTerm.findMany({ where, select: termFields, ...pageWindow(page),
      orderBy: [{ startsOn: "desc" }, { id: "asc" }] });
    return { records, total: await transaction.academicTerm.count({ where }) };
  });
}

export function platformCreditLedger(actor: AuthenticatedRequestContext, schoolId: string, termId: string | null,
  page: AcademicPage, reference?: string) {
  return readPlatformCredits(actor, schoolId, async (transaction) => {
    const term = termId ? await transaction.academicTerm.findFirst({ where: { schoolId, id: termId }, select: termFields }) : null;
    if (termId && !term) throw new NotFoundError();
    const credits = new AcademicCreditRepository(transaction, schoolId, termId);
    const balance = await credits.balance();
    const { records, total } = await credits.listGrants(page, reference);
    return { term, balance, records, total };
  });
}
