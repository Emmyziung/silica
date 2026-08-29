import { randomUUID } from "node:crypto";

import { hash } from "@node-rs/argon2";
import { afterAll, describe, expect, it } from "vitest";

import {
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { PasswordAuthenticationService } from "./password-authentication.service.js";
import { verifyPassword } from "./password.service.js";

const schoolIds: string[] = [];
const userIds: string[] = [];

afterAll(async () => {
  await managementDatabase.user.deleteMany({ where: { id: { in: userIds } } });
  await managementDatabase.school.deleteMany({
    where: { id: { in: schoolIds } },
  });
  await disconnectDatabase();
});

describe("password authentication persistence", () => {
  it("rehashes a valid outdated credential without changing password time", async () => {
    const suffix = randomUUID().slice(0, 8);
    const password = "a valid password for conditional rehashing";
    const outdatedHash = await hash(password, {
      algorithm: 2,
      version: 1,
      memoryCost: 8_192,
      timeCost: 1,
      parallelism: 1,
      outputLen: 32,
    });
    const passwordChangedAt = new Date("2026-08-01T00:00:00.000Z");
    const school = await managementDatabase.school.create({
      data: {
        name: "Password Rehash School",
        slug: `password-rehash-${suffix}`,
        status: SchoolStatus.ACTIVE,
        timezone: "Africa/Lagos",
      },
    });
    const email = `password-rehash-${suffix}@example.test`;
    const user = await managementDatabase.user.create({
      data: {
        schoolId: school.id,
        role: UserRole.TEACHER,
        status: UserStatus.ACTIVE,
        email,
        normalizedEmail: email,
        passwordHash: outdatedHash,
        passwordChangedAt,
        emailVerifiedAt: new Date(),
      },
    });
    schoolIds.push(school.id);
    userIds.push(user.id);

    const service = new PasswordAuthenticationService();
    await expect(
      service.verify(
        {
          userId: user.id,
          schoolId: school.id,
          passwordHash: outdatedHash,
        },
        password,
      ),
    ).resolves.toBe(true);

    const updated = await managementDatabase.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(updated.passwordHash).not.toBe(outdatedHash);
    expect(updated.passwordHash).toMatch(
      /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/u,
    );
    expect(updated.passwordChangedAt).toEqual(passwordChangedAt);
    await expect(
      verifyPassword(updated.passwordHash ?? "", password),
    ).resolves.toBe(true);
  });
});
