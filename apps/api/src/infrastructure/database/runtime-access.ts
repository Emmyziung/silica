import { Prisma, type PrismaClient } from "../../generated/prisma/client.js";

export const tenantScopedTables = [
  "academic_assessment_schemes",
  "academic_audit_details",
  "academic_classes",
  "academic_credit_activations",
  "academic_credit_grants",
  "academic_enrollments",
  "academic_grading_schemes",
  "academic_guardian_links",
  "academic_offering_exclusions",
  "academic_offering_grading",
  "academic_report_card_batches",
  "academic_report_card_cohorts",
  "academic_report_card_comments",
  "academic_report_card_logos",
  "academic_report_card_settings",
  "academic_report_cards",
  "academic_report_reviews",
  "academic_result_corrections",
  "academic_result_publications",
  "academic_results",
  "academic_review_policies",
  "academic_sessions",
  "academic_staff",
  "academic_students",
  "academic_subject_offerings",
  "academic_subjects",
  "academic_teaching_assignments",
  "academic_term_grading",
  "academic_terms",
  "authentication_challenges",
  "authentication_flows",
  "billing_attempts",
  "billing_orders",
  "email_outbox_messages",
  "passkey_credentials",
  "rate_limit_buckets",
  "recovery_codes",
  "school_application_rejections",
  "security_events",
  "sessions",
  "totp_credentials",
  "users",
] as const;

type RuntimeRole = "tenant" | "management";
type RuntimeClient = Pick<PrismaClient, "$queryRaw">;

interface RuntimeAccess {
  databaseName: string;
  tenantMembership: boolean;
  managementMembership: boolean;
  tenantAccess: boolean;
  managementAccess: boolean;
  isRestricted: boolean;
}

class DatabaseRuntimeAccessError extends Error {
  override readonly name = "DatabaseRuntimeAccessError";

  constructor(readonly code:
    | "DB_TENANT_ACCESS_INVALID"
    | "DB_MANAGEMENT_ACCESS_INVALID"
    | "DB_RUNTIME_DATABASE_MISMATCH",
  ) {
    super("Production database access does not match the configured runtime role.");
  }
}

async function verifyRuntimeRole(client: RuntimeClient, expected: RuntimeRole): Promise<RuntimeAccess> {
  const [access] = await client.$queryRaw<RuntimeAccess[]>`
    SELECT current_database()::text AS "databaseName",
      pg_catalog.pg_has_role('silica_tenant_runtime', 'MEMBER') AS "tenantMembership",
      pg_catalog.pg_has_role('silica_management_runtime', 'MEMBER') AS "managementMembership",
      pg_catalog.pg_has_role('silica_tenant_runtime', 'USAGE') AS "tenantAccess",
      pg_catalog.pg_has_role('silica_management_runtime', 'USAGE') AS "managementAccess",
      (
        current_user = session_user
        AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_roles AS privileged
          WHERE (privileged.rolsuper OR privileged.rolbypassrls OR privileged.rolcreaterole
            OR privileged.rolcreatedb OR privileged.rolreplication)
            AND pg_catalog.pg_has_role(privileged.oid, 'SET')
        )
        AND NOT pg_catalog.has_database_privilege(current_database(), 'CREATE')
        AND NOT pg_catalog.has_schema_privilege('public', 'CREATE')
        AND NOT pg_catalog.has_any_column_privilege('public._prisma_migrations', 'SELECT, INSERT, UPDATE')
        AND NOT pg_catalog.has_table_privilege('public._prisma_migrations', 'DELETE, TRUNCATE')
        AND NOT pg_catalog.has_any_column_privilege('public.security_events', 'UPDATE')
        AND NOT pg_catalog.has_table_privilege('public.security_events', 'DELETE, TRUNCATE')
        AND pg_catalog.has_table_privilege('public.security_events', 'INSERT')
        AND NOT pg_catalog.has_any_column_privilege('public.academic_audit_details', 'UPDATE')
        AND NOT pg_catalog.has_table_privilege('public.academic_audit_details', 'DELETE, TRUNCATE')
        AND pg_catalog.has_table_privilege('public.academic_audit_details', 'INSERT')
        AND pg_catalog.has_any_column_privilege('public.academic_audit_details', 'SELECT') = ${expected === "management"}
        AND NOT pg_catalog.has_any_column_privilege('public.academic_result_publications', 'UPDATE')
        AND NOT pg_catalog.has_table_privilege('public.academic_result_publications', 'DELETE, TRUNCATE')
        AND NOT pg_catalog.has_any_column_privilege('public.academic_offering_grading', 'UPDATE')
        AND NOT pg_catalog.has_table_privilege('public.academic_offering_grading', 'DELETE, TRUNCATE')
        AND NOT pg_catalog.has_any_column_privilege('public.billing_environment', 'UPDATE')
        AND NOT pg_catalog.has_table_privilege('public.billing_environment', 'DELETE, TRUNCATE')
        AND CASE WHEN ${expected === "tenant"}::boolean THEN
          NOT pg_catalog.has_any_column_privilege('public.schools', 'INSERT, UPDATE')
          AND NOT pg_catalog.has_table_privilege('public.schools', 'DELETE, TRUNCATE')
          AND NOT pg_catalog.has_table_privilege('public.email_outbox_messages', 'UPDATE, DELETE, TRUNCATE')
          AND NOT pg_catalog.has_table_privilege('public.email_webhook_events', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
          AND NOT pg_catalog.has_any_column_privilege('public.billing_orders', 'UPDATE')
          AND NOT pg_catalog.has_table_privilege('public.billing_attempts', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
          AND NOT pg_catalog.has_table_privilege('public.billing_webhook_events', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
          AND NOT pg_catalog.has_any_column_privilege('public.school_application_rejections', 'SELECT, INSERT, UPDATE')
          AND NOT pg_catalog.has_table_privilege('public.school_application_rejections', 'DELETE, TRUNCATE')
        ELSE
          pg_catalog.has_table_privilege('public.email_outbox_messages', 'UPDATE')
          AND pg_catalog.has_table_privilege('public.email_webhook_events', 'INSERT')
          AND NOT pg_catalog.has_any_column_privilege('public.academic_results', 'SELECT, INSERT, UPDATE')
          AND NOT pg_catalog.has_any_column_privilege('public.academic_result_publications', 'SELECT, INSERT')
          AND NOT pg_catalog.has_any_column_privilege('public.billing_orders', 'INSERT')
          AND NOT pg_catalog.has_column_privilege('public.academic_credit_activations', 'student_id', 'SELECT')
          AND NOT pg_catalog.has_table_privilege('public.school_application_rejections', 'DELETE, TRUNCATE')
        END
        AND (
          SELECT count(*) = ${tenantScopedTables.length}
            AND bool_and(relation.relrowsecurity AND relation.relforcerowsecurity
              AND pg_catalog.row_security_active(relation.oid)
              AND NOT pg_catalog.pg_has_role(relation.relowner, 'USAGE')
              AND NOT pg_catalog.pg_has_role(relation.relowner, 'SET'))
          FROM pg_catalog.pg_class AS relation
          JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
          WHERE namespace.nspname = 'public' AND relation.relkind = 'r'
            AND relation.relname::text IN (${Prisma.join(tenantScopedTables)})
        )
      ) AS "isRestricted"
  `;

  const belongsToExpectedGroup = expected === "tenant"
    ? access?.tenantAccess && !access.managementMembership
    : access?.managementAccess && !access.tenantMembership;
  if (!access?.isRestricted || !belongsToExpectedGroup) {
    throw new DatabaseRuntimeAccessError(expected === "tenant"
      ? "DB_TENANT_ACCESS_INVALID"
      : "DB_MANAGEMENT_ACCESS_INVALID");
  }
  return access;
}

export async function verifyRuntimeDatabaseAccess(tenant: RuntimeClient, management: RuntimeClient): Promise<void> {
  const tenantAccess = await verifyRuntimeRole(tenant, "tenant");
  const managementAccess = await verifyRuntimeRole(management, "management");
  if (tenantAccess.databaseName !== managementAccess.databaseName) {
    throw new DatabaseRuntimeAccessError("DB_RUNTIME_DATABASE_MISMATCH");
  }
}
