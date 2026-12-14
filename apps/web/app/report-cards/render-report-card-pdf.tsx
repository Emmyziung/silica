import "server-only";

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFDocument, PDFHexString, PDFName } from "pdf-lib";
import puppeteer from "puppeteer-core";
import { PortalError } from "../server/express";
import type { IssuedCard } from "./card-api";
import { ReportCardDocument } from "./report-card-document";
import styles from "./report-card.module.css";

export type PrintableCard = IssuedCard & { logo?: string | undefined };

const latin = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+2074,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const latinExtended = "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0300-036F,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";
const requireAsset = process.getBuiltinModule("node:module").createRequire(join(process.cwd(), "package.json"));

async function pdfStyle() {
  const base = await readFile(join(process.cwd(), "app/report-cards/report-card.module.css"), "utf8");
  const scoped = base.replace(/\.([a-zA-Z][\w-]*)/gu, (match, name: string) => Object.hasOwn(styles, name) ? "." + styles[name] : match);
  const fontFiles = [400, 700].flatMap((weight) => [
    { weight, subset: "latin", range: latin },
    { weight, subset: "latin-ext", range: latinExtended },
  ]);
  const faces = await Promise.all(fontFiles.map(async ({ weight, subset, range }) => {
    const file = requireAsset.resolve(`@fontsource/arimo/files/arimo-${subset}-${weight}-normal.woff2`);
    const base64 = (await readFile(file)).toString("base64");
    return `@font-face{font-family:"Report Arimo";font-weight:${weight};src:url(data:font/woff2;base64,${base64}) format("woff2");unicode-range:${range};}`;
  }));
  return faces.join("\n") + "\n" + scoped + `
    html,body{margin:0;padding:0;}
    *,*::before,*::after{box-sizing:border-box;}
    .${styles.document}{font-family:"Report Arimo",Arial,sans-serif;}
  `;
}

async function reportHtml(cards: PrintableCard[]) {
  const css = await pdfStyle();
  const { renderToStaticMarkup } = requireAsset("react-dom/server") as typeof import("react-dom/server");
  return "<!doctype html>" + renderToStaticMarkup(<html lang="en">
    <head>
      <meta charSet="utf-8" />
      <meta httpEquiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'" />
      <style dangerouslySetInnerHTML={{ __html: css }} />
    </head>
    <body><div className={styles.sheet}>
      {cards.map((card) => <ReportCardDocument key={card.enrollmentId} snapshot={card.snapshot} issue={card} logo={card.logo} />)}
    </div></body>
  </html>);
}

function browserConfiguration() {
  const executablePath = process.env.SILICA_PDF_BROWSER_PATH;
  const version = process.env.SILICA_PDF_BROWSER_VERSION;
  if (!executablePath || !version || !/^\d+\.\d+\.\d+\.\d+$/u.test(version)) {
    throw new PortalError(503, "REPORT_CARD_PDF_UNAVAILABLE", "PDF downloads are unavailable. You can still print the report card from the browser.");
  }
  return { executablePath, version };
}

async function stablePdf(raw: Uint8Array, cards: PrintableCard[], date: Date) {
  const pdf = await PDFDocument.load(raw, { updateMetadata: false });
  pdf.setTitle(cards.length === 1 ? "Student report card" : "Class report cards");
  pdf.setCreator("Silica");
  pdf.setProducer("Silica");
  pdf.setCreationDate(date);
  pdf.setModificationDate(date);
  pdf.catalog.delete(PDFName.of("Metadata"));
  const id = PDFHexString.of(createHash("sha256").update(JSON.stringify(cards)).digest("hex").slice(0, 32));
  pdf.context.trailerInfo.ID = pdf.context.obj([id, id]);
  return new Uint8Array(await pdf.save({ addDefaultPage: false, updateFieldAppearances: false }));
}

export async function renderReportCardPdf(cards: PrintableCard[]) {
  const first = cards[0];
  if (!first) throw new PortalError(404, "REPORT_CARD_NOT_FOUND", "There are no issued report cards in this selection.");
  const { executablePath, version } = browserConfiguration();
  const html = await reportHtml(cards);
  const browser = await puppeteer.launch({
    executablePath, headless: true, timeout: 15_000, protocolTimeout: 45_000,
    args: ["--disable-background-networking", "--no-first-run"],
  });
  try {
    const actualVersion = (await browser.version()).split("/").at(-1);
    if (actualVersion !== version) throw new PortalError(503, "REPORT_CARD_PDF_UNAVAILABLE", "The configured PDF browser does not match the required version.");
    const page = await browser.newPage();
    await page.setOfflineMode(true);
    await page.setContent(html, { waitUntil: "load", timeout: 30_000 });
    const bytes = await page.pdf({ format: "A4", preferCSSPageSize: true, printBackground: true, waitForFonts: true, timeout: 40_000 });
    return stablePdf(bytes, cards, new Date(first.issuedAt));
  } finally {
    await browser.close();
  }
}
