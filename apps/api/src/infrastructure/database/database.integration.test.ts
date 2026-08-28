import { afterAll, describe, expect, it } from "vitest";

import { database, managementDatabase } from "./client.js";
import { disconnectDatabase } from "./lifecycle.js";

type ConnectionDetails = {
  canBypassRowLevelSecurity: boolean;
  canCreateDatabase: boolean;
  canCreateInPublicSchema: boolean;
  canUsePublicSchema: boolean;
  databaseName: string;
  roleName: string;
};

afterAll(async () => {
  await disconnectDatabase();
});

describe("database connection", () => {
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
});
