import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { SchoolStatus } from "../../generated/prisma/enums.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import { PrismaSchoolRepository } from "./school.repository.js";

const schoolIds: string[] = [];
const repository = new PrismaSchoolRepository();

afterAll(async () => {
  if (schoolIds.length > 0) {
    await managementDatabase.school.deleteMany({
      where: {
        id: { in: schoolIds },
      },
    });
  }

  await disconnectDatabase();
});

describe("school repository tenant boundary", () => {
  it("resolves only the matching active school", async () => {
    const suffix = randomUUID().slice(0, 8);
    const activeSchool = await managementDatabase.school.create({
      data: {
        name: "Greenfield School",
        slug: `greenfield-${suffix}`,
        status: SchoolStatus.ACTIVE,
        timezone: "Africa/Lagos",
      },
    });
    const otherSchool = await managementDatabase.school.create({
      data: {
        name: "Bright Future School",
        slug: `bright-future-${suffix}`,
        status: SchoolStatus.ACTIVE,
        timezone: "Africa/Lagos",
      },
    });
    const suspendedSchool = await managementDatabase.school.create({
      data: {
        name: "Suspended School",
        slug: `suspended-${suffix}`,
        status: SchoolStatus.SUSPENDED,
        timezone: "Africa/Lagos",
      },
    });

    schoolIds.push(activeSchool.id, otherSchool.id, suspendedSchool.id);

    await expect(repository.findActiveBySlug(activeSchool.slug)).resolves.toEqual(
      {
        id: activeSchool.id,
        name: activeSchool.name,
        slug: activeSchool.slug,
        timezone: activeSchool.timezone,
      },
    );
    await expect(repository.findActiveBySlug(otherSchool.slug)).resolves.toEqual(
      {
        id: otherSchool.id,
        name: otherSchool.name,
        slug: otherSchool.slug,
        timezone: otherSchool.timezone,
      },
    );
    await expect(
      repository.findActiveBySlug(suspendedSchool.slug),
    ).resolves.toBeNull();
  });

  it("enforces canonical tenant slugs in PostgreSQL", async () => {
    await expect(
      managementDatabase.school.create({
        data: {
          name: "Invalid Slug School",
          slug: `Invalid Slug ${randomUUID()}`,
          status: SchoolStatus.ACTIVE,
          timezone: "Africa/Lagos",
        },
      }),
    ).rejects.toThrow();
  });
});
