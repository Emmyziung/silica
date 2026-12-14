import { createHash } from "node:crypto";
import sharp from "sharp";
import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { BadRequestError, ForbiddenError, PayloadTooLargeError, UnsupportedMediaTypeError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction } from "../academic-audit.js";
import { requireAcademicRecord, requireActiveAcademicAdmin, writeAcademicRecord } from "../academic-transaction.js";
import type { ResultActor } from "../results/academic-result-context.js";
import { defaultCardSettings } from "./report-card.schema.js";

export const reportLogoSize = 512 * 1024;
export const reportLogoTypes = ["image/png", "image/jpeg"];

async function normalizeLogo(bytes: unknown, mimeType: string) {
  if (!reportLogoTypes.includes(mimeType)) throw new UnsupportedMediaTypeError({ message: "Choose a PNG or JPEG image." });
  if (!Buffer.isBuffer(bytes) || !bytes.length) throw new BadRequestError({ message: "Choose a PNG or JPEG image." });
  if (bytes.length > reportLogoSize) throw new PayloadTooLargeError({ message: "Choose a logo smaller than 512 KB." });
  try {
    const image = sharp(bytes, { failOn: "warning", limitInputPixels: 2048 * 2048 });
    const metadata = await image.metadata();
    if (metadata.format !== (mimeType === "image/png" ? "png" : "jpeg") ||
        !metadata.width || !metadata.height || metadata.width > 2048 || metadata.height > 2048 || (metadata.pages ?? 1) !== 1) {
      throw new Error("Invalid dimensions or format");
    }
    return await image.autoOrient().resize(320, 320, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
  } catch {
    throw new BadRequestError({ message: "Choose a valid, single-frame PNG or JPEG no larger than 2048 × 2048 pixels." });
  }
}

export async function saveReportLogo(actor: ResultActor, bytes: unknown, mimeType: string) {
  if (actor.role !== "SCHOOL_ADMIN") throw new ForbiddenError();
  const png = await normalizeLogo(bytes, mimeType);
  const digest = createHash("sha256").update(png).digest("hex");
  const { schoolId } = actor;
  return writeAcademicRecord(schoolId, async (db) => {
    await requireActiveAcademicAdmin(db, actor);
    await db.academicReportCardLogo.createMany({ data: { schoolId, digest, png }, skipDuplicates: true });
    const { id: logoId } = await db.academicReportCardLogo.findUniqueOrThrow({ where: { schoolId_digest: { schoolId, digest } }, select: { id: true } });
    await db.academicReportCardSettings.upsert({ where: { schoolId }, create: { schoolId, definition: defaultCardSettings, logoId }, update: { logoId } });
    await auditAcademicAction(db, actor, "academic.report_card_branding_changed", "SCHOOL", schoolId, { logoId });
    return { logoId };
  });
}

export function removeReportLogo(actor: ResultActor) {
  if (actor.role !== "SCHOOL_ADMIN") throw new ForbiddenError();
  const { schoolId } = actor;
  return writeAcademicRecord(schoolId, async (db) => {
    await requireActiveAcademicAdmin(db, actor);
    const changed = await db.academicReportCardSettings.updateMany({ where: { schoolId, logoId: { not: null } }, data: { logoId: null } });
    if (changed.count) await auditAcademicAction(db, actor, "academic.report_card_branding_changed", "SCHOOL", schoolId, { logoId: null });
    return { logoId: null };
  });
}

export async function reportLogoImage(db: TenantTransaction, schoolId: string, id: string) {
  const logo = requireAcademicRecord(await db.academicReportCardLogo.findUnique({
    where: { schoolId_id: { schoolId, id } }, select: { png: true },
  }));
  return "data:image/png;base64," + Buffer.from(logo.png).toString("base64");
}

export function readReportLogo(schoolId: string, id: string) {
  return withTenantTransaction(schoolId, async (db) => ({ image: await reportLogoImage(db, schoolId, id) }));
}
