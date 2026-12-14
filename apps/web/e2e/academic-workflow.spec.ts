import { createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";

import { expect, test, type Page } from "@playwright/test";

const schoolOrigin = "http://silica-staff-demo.localhost:3101";
const secondSchoolOrigin = "http://silica-staff-demo-two.localhost:3101";
const password = "Silica-E2E-Only-Password-2026!";
const accounts = {
  admin: "school-admin@staff-demo.example.test",
  subjectTeacher: "subject-teacher@staff-demo.example.test",
  classTeacher: "class-teacher@staff-demo.example.test",
  parent: "parent@staff-demo.example.test",
} as const;

function base32Bytes(value: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const character of value.toUpperCase().replaceAll("=", "").replaceAll(" ", "")) {
    const index = alphabet.indexOf(character);
    if (index < 0) throw new Error("The authenticator setup key is not valid Base32.");
    bits += index.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let offset = 0; offset + 8 <= bits.length; offset += 8) bytes.push(Number.parseInt(bits.slice(offset, offset + 8), 2));
  return Buffer.from(bytes);
}

function totp(secret: string, at = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const digest = createHmac("sha1", base32Bytes(secret)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary = ((digest[offset]! & 0x7f) << 24) | (digest[offset + 1]! << 16) |
    (digest[offset + 2]! << 8) | digest[offset + 3]!;
  return String(binary % 1_000_000).padStart(6, "0");
}

function futureLocalDateTime(hours = 4) {
  const date = new Date(Date.now() + hours * 60 * 60_000);
  const part = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}T${part(date.getHours())}:${part(date.getMinutes())}`;
}

async function signInStaff(page: Page, email: string) {
  await page.goto(`${schoolOrigin}/staff/sign-in`);
  await page.getByLabel("School email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();

  const setupHeading = page.getByRole("heading", { name: "Set up your authenticator" });
  const requiresSetup = await Promise.race([
    setupHeading.waitFor({ state: "visible" }).then(() => true),
    page.waitForURL(/\/staff(?:\?.*)?$/u).then(() => false),
  ]);
  if (requiresSetup) {
    const secret = (await page.getByLabel("Authenticator setup key").textContent())?.trim();
    if (!secret) throw new Error("The admin authenticator setup key was not shown.");
    await page.getByLabel("Authenticator code").fill(totp(secret));
    await page.getByRole("button", { name: "Verify code" }).click();
    await expect(page.getByRole("heading", { name: "Save your recovery codes" })).toBeVisible();
    await page.getByRole("button", { name: "I’ve saved my codes" }).click();
  }
  await expect(page).toHaveURL(/\/staff(?:\?.*)?$/u);
}

async function signInParent(page: Page) {
  await page.goto(`${schoolOrigin}/parent/sign-in`);
  await page.getByLabel("Parent email").fill(accounts.parent);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/parent(?:\?.*)?$/u);
}

test("the result workflow works from staff entry through the parent portal", async ({ browser }) => {
  const adminContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const admin = await adminContext.newPage();

  await test.step("admin signs in, sees the responsive class grid, and sets the cutoff", async () => {
    await signInStaff(admin, accounts.admin);
    await expect(admin.getByRole("heading", { name: "Classes" })).toBeVisible();

    const gridItems = admin.locator(".class-grid > li");
    await expect(gridItems.last().getByRole("button", { name: "Add class" })).toBeVisible();
    await admin.setViewportSize({ width: 390, height: 844 });
    const tile = admin.getByRole("button", { name: "Add class" });
    await expect(tile).toBeVisible();
    const box = await tile.boundingBox();
    expect(box, "The Add class tile should have a visible mobile layout.").not.toBeNull();
    expect(box!.x + box!.width, "The Add class tile should fit the mobile viewport.").toBeLessThanOrEqual(391);
    await admin.setViewportSize({ width: 1440, height: 900 });

    await admin.getByRole("link", { name: "Results" }).click();
    await admin.getByRole("link", { name: "Class subjects" }).click();
    await admin.getByLabel("Cutoff date and time (your device time)").fill(futureLocalDateTime());
    await admin.getByRole("button", { name: "Save cutoff" }).click();
    await expect(admin.getByText("Cutoff saved.")).toBeVisible();
  });

  const teacherContext = await browser.newContext();
  const teacher = await teacherContext.newPage();
  await test.step("subject teacher saves and submits complete marks", async () => {
    await signInStaff(teacher, accounts.subjectTeacher);
    await teacher.getByRole("link", { name: "Class subjects" }).click();
    await teacher.getByRole("link", { name: "Open JSS 1A Mathematics" }).click();
    await teacher.getByRole("link", { name: "Open result for Demo Student" }).click();
    await teacher.getByLabel(/^Classwork/u).fill("32");
    await teacher.getByLabel(/^Exam/u).fill("50");
    await teacher.getByRole("button", { name: "Save marks" }).click();
    await expect(teacher.getByText("Marks saved.")).toBeVisible();
    await expect(teacher.getByRole("button", { name: "Submit marks" })).toBeVisible();
    await teacher.getByRole("button", { name: "Submit marks" }).click();
    await expect(teacher.getByText("Marks submitted.")).toBeVisible();
  });

  await test.step("the first school session is not accepted by the second school", async () => {
    await teacher.goto(`${secondSchoolOrigin}/staff`);
    await expect(teacher).toHaveURL(/silica-staff-demo-two\.localhost:3101\/staff\/sign-in/u);
    await expect(teacher.getByRole("heading", { name: "Sign in to your school" })).toBeVisible();
  });
  await teacherContext.close();

  const classTeacherContext = await browser.newContext();
  const classTeacher = await classTeacherContext.newPage();
  await test.step("class teacher sends the complete report to the admin", async () => {
    await signInStaff(classTeacher, accounts.classTeacher);
    await classTeacher.getByRole("link", { name: "Class reports" }).click();
    await classTeacher.getByRole("link", { name: "Open reports for JSS 1A" }).click();
    await classTeacher.getByRole("link", { name: "View result for Demo Student" }).click();
    await classTeacher.getByRole("button", { name: "Send to admin" }).click();
    await expect(classTeacher.getByText("Sent for approval", { exact: true })).toBeVisible();
  });
  await classTeacherContext.close();

  await test.step("admin approves, closes the test cutoff, and publishes", async () => {
    await admin.goto(`${schoolOrigin}/staff/classes`);
    await admin.getByRole("link", { name: /JSS 1A/u }).click();
    await admin.getByRole("link", { name: "View result for Demo Student" }).click();
    await admin.getByRole("button", { name: "Approve report" }).click();
    await expect(admin.getByText("Approved", { exact: true })).toBeVisible();

    execFileSync("corepack", ["pnpm", "--dir", "../api", "e2e:close-cutoff"], { cwd: process.cwd(), stdio: "inherit" });
    await admin.reload();
    await admin.getByRole("link", { name: "Publish subject" }).click();
    await admin.getByRole("button", { name: "Publish result" }).click();
    await admin.getByRole("button", { name: "Confirm publication" }).click();
    await expect(admin.getByRole("heading", { name: "Official result" })).toBeVisible();
    await expect(admin.getByText("82", { exact: true })).toBeVisible();
  });
  await adminContext.close();

  const parentContext = await browser.newContext();
  const parent = await parentContext.newPage();
  await test.step("parent can view the published result", async () => {
    await signInParent(parent);
    await expect(parent.getByRole("heading", { name: "Parent results" })).toBeVisible();
    await expect(parent.getByText("Mathematics", { exact: true })).toBeVisible();
    await expect(parent.getByText("82 / 100 · A", { exact: true })).toBeVisible();
  });
  await parentContext.close();
});
