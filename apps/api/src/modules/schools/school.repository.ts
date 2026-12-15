import { SchoolStatus } from "../../generated/prisma/enums.js";
import { database } from "../../infrastructure/database/client.js";
import type { ResolvableSchool } from "./school.types.js";

export interface SchoolRepository {
  findActiveBySlug(slug: string): Promise<ResolvableSchool | null>;
}

export class PrismaSchoolRepository implements SchoolRepository {
  async availabilityBySlug(slug: string) {
    const school = await database.school.findFirst({ where: { slug, status: { in: ["ACTIVE", "SUSPENDED"] } }, select: { status: true } });
    return school?.status === "ACTIVE" || school?.status === "SUSPENDED" ? school.status : null;
  }

  async findActiveBySlug(slug: string): Promise<ResolvableSchool | null> {
    return database.school.findFirst({
      where: {
        slug,
        status: SchoolStatus.ACTIVE,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        timezone: true,
      },
    });
  }
}

export const schoolRepository = new PrismaSchoolRepository();
