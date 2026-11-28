import { assertPasswordIsAcceptable, hashPassword } from "../auth/password/password.service.js";
import { recoverPlatformAdministrator } from "./platform-admin-recovery.repository.js";
import { platformAdminRecoverySchema } from "./platform-admin-recovery.schema.js";

export async function startPlatformAdministratorRecovery(input: unknown) {
  const { password: candidate, ...recovery } = platformAdminRecoverySchema.parse(input);
  const password = await assertPasswordIsAcceptable(candidate);
  const passwordHash = await hashPassword(password);
  return recoverPlatformAdministrator({ ...recovery, passwordHash });
}
