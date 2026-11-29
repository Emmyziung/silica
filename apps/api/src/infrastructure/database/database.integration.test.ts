import { afterAll, describe, expect, it } from "vitest";

import { database, managementDatabase } from "./client.js";
import { disconnectDatabase } from "./lifecycle.js";
import { tenantScopedTables, verifyRuntimeDatabaseAccess } from "./runtime-access.js";

type ConnectionDetails = {
  canBypassRowLevelSecurity: boolean;
  canCreateDatabase: boolean;
  canCreateInPublicSchema: boolean;
  canUsePublicSchema: boolean;
  databaseName: string;
  roleName: string;
};

const runtimeConnections = [
  { role: "tenant", client: database, canManageDelivery: false },
  { role: "management", client: managementDatabase, canManageDelivery: true },
];

afterAll(async () => {
  await disconnectDatabase();
});

describe("database connection", () => {
  it("verifies both restricted roles before production startup", async () => {
    await expect(verifyRuntimeDatabaseAccess(database, managementDatabase)).resolves.toBeUndefined();
  });

  it("rejects management access on the tenant connection", async () => {
    await expect(verifyRuntimeDatabaseAccess(managementDatabase, database)).rejects.toMatchObject({
      code: "DB_TENANT_ACCESS_INVALID",
    });
  });

  it("rejects reusing the tenant account for the management connection", async () => {
    await expect(verifyRuntimeDatabaseAccess(database, database)).rejects.toMatchObject({
      code: "DB_MANAGEMENT_ACCESS_INVALID",
    });
  });

  it.each(runtimeConnections)("uses UTC timestamps on the $role connection", async ({ client }) => {
    const [settings] = await client.$queryRaw<{ timezone: string }[]>`
      SELECT current_setting('TimeZone') AS timezone
    `;
    expect(settings?.timezone).toBe("UTC");
  });

  it("uses the restricted test runtime account", async () => {
    const [connection] = await database.$queryRaw<ConnectionDetails[]>`
      SELECT
        current_database() AS "databaseName",
        current_user AS "roleName",
        (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user)
          AS "canBypassRowLevelSecurity",
        has_database_privilege(
          current_user,
          current_database(),
          'CREATE'
        ) AS "canCreateDatabase",
        has_schema_privilege(
          current_user,
          'public',
          'USAGE'
        ) AS "canUsePublicSchema",
        has_schema_privilege(
          current_user,
          'public',
          'CREATE'
        ) AS "canCreateInPublicSchema"
    `;

    expect(connection).toEqual({
      canBypassRowLevelSecurity: false,
      canCreateDatabase: false,
      canCreateInPublicSchema: false,
      canUsePublicSchema: true,
      databaseName: "silica_test",
      roleName: "silica_test_app",
    });
  });

  it("uses a separate restricted management account", async () => {
    const [connection] = await managementDatabase.$queryRaw<ConnectionDetails[]>`
      SELECT
        current_database() AS "databaseName",
        current_user AS "roleName",
        (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user)
          AS "canBypassRowLevelSecurity",
        has_database_privilege(
          current_user,
          current_database(),
          'CREATE'
        ) AS "canCreateDatabase",
        has_schema_privilege(
          current_user,
          'public',
          'USAGE'
        ) AS "canUsePublicSchema",
        has_schema_privilege(
          current_user,
          'public',
          'CREATE'
        ) AS "canCreateInPublicSchema"
    `;

    expect(connection).toEqual({
      canBypassRowLevelSecurity: false,
      canCreateDatabase: false,
      canCreateInPublicSchema: false,
      canUsePublicSchema: true,
      databaseName: "silica_test",
      roleName: "silica_test_management",
    });
  });

  it.each(runtimeConnections)("enforces forced row security for the $role account", async ({ client }) => {
    const tables = await client.$queryRaw<{
      tableName: string;
      isEnabled: boolean;
      isForced: boolean;
      isActive: boolean;
    }[]>`
      SELECT relation.relname::text AS "tableName",
        relation.relrowsecurity AS "isEnabled",
        relation.relforcerowsecurity AS "isForced",
        pg_catalog.row_security_active(relation.oid) AS "isActive"
      FROM pg_catalog.pg_class AS relation
      JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
      JOIN pg_catalog.pg_attribute AS column_info ON column_info.attrelid = relation.oid
      WHERE namespace.nspname = 'public' AND relation.relkind = 'r'
        AND column_info.attname = 'school_id' AND NOT column_info.attisdropped
      ORDER BY relation.relname
    `;

    expect(tables).toEqual(tenantScopedTables.map((tableName) => ({
      tableName,
      isEnabled: true,
      isForced: true,
      isActive: true,
    })));
  });

  it.each(runtimeConnections)("keeps the $role account out of migration bookkeeping and audit mutations", async ({
    client, canManageDelivery,
  }) => {
    const [privileges] = await client.$queryRaw<{
      canAccessMigrations: boolean;
      canRewriteAudit: boolean;
      canInsertAudit: boolean;
      canChangeOutbox: boolean;
      canAccessWebhooks: boolean;
    }[]>`
      SELECT
        has_table_privilege(current_user, 'public._prisma_migrations', 'SELECT, INSERT, UPDATE, DELETE') AS "canAccessMigrations",
        has_table_privilege(current_user, 'public.security_events', 'UPDATE, DELETE, TRUNCATE') AS "canRewriteAudit",
        has_table_privilege(current_user, 'public.security_events', 'INSERT') AS "canInsertAudit",
        has_table_privilege(current_user, 'public.email_outbox_messages', 'UPDATE, DELETE') AS "canChangeOutbox",
        has_table_privilege(current_user, 'public.email_webhook_events', 'SELECT, INSERT, UPDATE, DELETE') AS "canAccessWebhooks"
    `;

    expect(privileges).toEqual({
      canAccessMigrations: false,
      canRewriteAudit: false,
      canInsertAudit: true,
      canChangeOutbox: canManageDelivery,
      canAccessWebhooks: canManageDelivery,
    });
  });
});
