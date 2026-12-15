export const academicAuditActions = [
  "academic.import_started", "academic.import_retried", "academic.import_cancelled",
  "academic.result_saved", "academic.result_transferred", "academic.result_submitted", "academic.result_signed_off",
  "academic.result_approved", "academic.result_published", "academic.result_correction_requested",
  "academic.report_sent", "academic.report_approved", "academic.report_rejected",
  "academic.report_cards_issued", "academic.report_cards_prepared",
  "academic.report_card_branding_changed", "academic.report_card_data_exported",
  "academic.report_card_pdf_requested", "academic.report_card_notification_resent", "academic.report_card_notification_cancelled",
  "academic.result_review_policy_changed", "academic.result_cutoff_changed",
  "academic.credit_granted", "academic.credit_activated", "academic.credit_released",
  "academic.scheme_created", "academic.scheme_changed", "academic.scheme_published", "academic.grading_configured",
  "academic.class_subjects_added_in_bulk", "academic.teacher_assigned", "academic.teacher_replaced", "academic.enrollment_transferred",
  "academic.enrollment_withdrawn", "academic.record_archived",
  "academic.student_account_linked", "academic.student_account_unlinked",
  "academic.parent_email_changed", "academic.guardian_linked", "academic.guardian_unlinked", "academic.elective_participation_changed",
] as const;

export const academicAuditEntityTypes = [
  "IMPORT_JOB", "RESULT", "ENROLLMENT", "TERM", "SCHOOL", "CREDIT_GRANT", "STUDENT",
  "ASSESSMENT_SCHEME", "GRADING_SCHEME", "GRADING_CONFIGURATION", "TEACHING_ASSIGNMENT", "CLASS", "SUBJECT",
] as const;

export type AcademicAuditAction = (typeof academicAuditActions)[number];
export type AcademicAuditEntityType = (typeof academicAuditEntityTypes)[number];
