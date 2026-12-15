# Silica report cards

Open **Results → Report cards**, then choose a term and class. The class list counts issued cards, complete published results, and students still waiting for marks. Select **Review card** to see the planned document and its issued history.

## Issue and print cards

1. Publish the student's applicable subjects through the regular Results workflow. Optional subjects explicitly excluded for the student are left off the card.
2. Review the card and save any comments. Select **Issue report card** to create the official version, or **Issue ready cards** to issue the eligible class cards together.
3. Select **View print layout** on an issued version and choose **Print report card** or **Download PDF**. On the class page, select **Prepare class printout** to print or download the same ordered batch. Each card begins on a new A4 page and may continue onto additional pages.

Parents can open the current issued card for a linked child from their Results page. Assigned class teachers can print issued cards for their classes. These roles use the school's issued version. School administrators handle settings, comments, issuance, and data exports.

After a correction, publish the corrected subject result and issue the replacement card. Earlier versions keep their own marks, student and school details, comments, layout version, and logo. A prepared class printout also keeps the same ordered versions when opened again.

Reissues for a former enrollment keep the subjects already issued or published for that placement. Subjects the class adds later apply to current enrollments and do not block a ranked class reissue for former students.

## School settings

The card always includes the school and student names, admission number, class, session and term, published subject and component marks, grades, overall average, grading legend, issue date, and version. The marks grid uses one row per subject, with separate score and obtainable-mark cells for each assessment, followed by total and grade. A dash fills a subject’s cells for assessments it does not use. Wider grids print in landscape. When there are more than five assessment columns, the printout and PDF group them into sections that repeat the subject, total, and grade. Use **Report card settings** to set the school contacts, logo, comment sections, signatories, and signature lines.

Class positions are off by default. When enabled, Silica establishes a cohort from the active placements when it issues the first ranked class batch for that term. All members need complete published results. Ties share a position. An established cohort retains its membership and is reissued together when ranks change. Previous enrollments outside that cohort can have individual cards without positions. Older terms without a ranked release can still have unranked cards.

Upload a single-frame PNG or JPEG no larger than 512 KB or 2048 × 2048 pixels. Silica decodes and normalizes it, removing image metadata. Removing a logo updates future cards and preserves the logos on earlier versions.

## Class data exports

In **Export class data**, choose CSV or XLSX for **Published results** or **Class roster**. Published results include the current official version of each published subject. The roster includes student names, admission numbers, class, session, term, and enrollment status. The XLSX format stores admission numbers as text, including leading zeroes.

Academic audit history records cards issued, class printouts prepared, branding changes, data exports, and authorized PDF requests.

## PDF renderer setup

Set `SILICA_PDF_BROWSER_PATH` and `SILICA_PDF_BROWSER_VERSION` on the web process. Use the absolute path to the sandboxed Chromium executable and its full version, such as `138.0.7204.184`. Keep the browser version and bundled print assets fixed for the deployed renderer. The application checks the executable's version before rendering.

PDFs use the approved HTML grid, embedded fonts, and dates from the issued card. The renderer generates downloads from frozen versions on demand. Logos are stored in PostgreSQL. Browser printing remains available when the PDF renderer is unavailable.
