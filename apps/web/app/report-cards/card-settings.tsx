import { read } from "../server/express";
import { removeReportCardLogo, saveReportCardLogo, saveReportCardSettings } from "../server/report-card-actions";
import { pageData } from "../server/session";
import { cardApi, type CardSettings } from "./card-api";
import { CardEditForm } from "./card-edit-form";
import { ActionButton } from "../staff/action-button";
import { readStaffCardLogo } from "./report-card-logo";

export async function ReportCardSettings() {
  const settings = await pageData("staff", () => read<CardSettings>(cardApi + "/settings"));
  const logo = await readStaffCardLogo(settings.logoId);
  return <details className="staff-panel staff-stack">
    <summary>Report card settings</summary>
    <CardEditForm invoke={saveReportCardSettings} label="Save settings">
      <div className="staff-form-grid">
        <label>School address<textarea name="address" rows={2} maxLength={250} defaultValue={settings.address} /></label>
        <label>School contact details<textarea name="contact" rows={2} maxLength={180} defaultValue={settings.contact} /></label>
      </div>
      <label className="staff-checkbox"><input type="checkbox" name="showTeacherComment" defaultChecked={settings.showTeacherComment} />Show class teacher comments</label>
      <label className="staff-checkbox"><input type="checkbox" name="showPrincipalComment" defaultChecked={settings.showPrincipalComment} />Show school head comments</label>
      <label className="staff-checkbox"><input type="checkbox" name="showPosition" defaultChecked={settings.showPosition} />Use class position when issuing a new cohort</label>
      <div className="staff-form-grid">
        <SignatoryFields role="teacher" label="Class teacher" signatory={settings.teacherSignatory} />
        <SignatoryFields role="principal" label="School head" signatory={settings.principalSignatory} />
      </div>
    </CardEditForm>
    <section className="staff-stack" aria-label="School logo">
      {logo && <img src={logo} alt="Current school logo" width={64} height={64} style={{ objectFit: "contain" }} />}
      <CardEditForm invoke={saveReportCardLogo} label="Save logo">
        <label>School logo<input name="logo" type="file" accept="image/png,image/jpeg" required /></label>
        <p>PNG or JPEG up to 512 KB and 2048 × 2048 pixels.</p>
      </CardEditForm>
      {logo && <ActionButton invoke={removeReportCardLogo} label="Remove logo" className="staff-button staff-button-secondary" />}
    </section>
  </details>;
}

function SignatoryFields({ role, label, signatory }: {
  role: string; label: string; signatory: CardSettings["teacherSignatory"];
}) {
  return <fieldset className="staff-stack">
    <legend>{label} signature</legend>
    <label>Name<input name={role + "Name"} maxLength={100} defaultValue={signatory.name} /></label>
    <label>Title<input name={role + "Title"} maxLength={100} defaultValue={signatory.title} /></label>
    <label className="staff-checkbox"><input type="checkbox" name={role + "Line"} defaultChecked={signatory.signatureLine} />Show signature line</label>
  </fieldset>;
}
