# Academic audit and archived records

## School admin audit summary

`GET /api/v1/academic/audit-events` returns one school's academic audit events in newest-first order. A school admin can filter by `action`, `entityType`, `entityId`, and the date range `from` (inclusive) to `to` (exclusive). Date filters take ISO timestamps with a timezone. Use `page` and `pageSize` to navigate. Each item exposes the event ID, actor user ID, action, record type and ID, and occurrence time. The event ID can be passed to authorized internal operators for investigation.

Academic changes and their audit events commit together. Result events identify the affected revision or publication. The private record captures only the exact marks that changed, using `null` when a component was first entered or was cleared. Grading and assignment events identify the before-and-after rules or placement. Older events retain the details captured at the time. Legacy correction notes are stored in the private table under their original event IDs.

## Internal investigation

The tenant database connection can append private details. Only authorized internal operators using the restricted management connection can read them. Record the investigation purpose, event ID, and authorized school in the applicable incident record. Use a read-only transaction and keep the output in the restricted incident workspace.

In `psql`, supply an authorized `school_id` and the `event_id` from the admin summary.

```sql
BEGIN READ ONLY;
SELECT set_config('app.current_tenant_id', :'school_id'::uuid::text, true);
SELECT e.id, e.actor_user_id, e.request_id, e.event_type, e.created_at,
       e.entity_type, e.entity_id, coalesce(d.details, e.metadata) AS details
FROM public.security_events e
LEFT JOIN public.academic_audit_details d
  ON d.school_id = e.school_id AND d.event_id = e.id
WHERE e.school_id = :'school_id'::uuid AND e.id = :'event_id'::uuid
  AND e.event_type LIKE 'academic.%';
COMMIT;
```

Treat mark changes, private notes, and backup copies as restricted academic data. The database operator owns encrypted backups and restore checks. The service owner reviews access and coordinates approved retention and disposal with the school's data owner. Before production, record retention periods for live data, incident copies, and backups, along with the approver and deletion procedure. Any approved purge belongs in a separate maintenance process with an audit trail.

## Student withdrawal and archive

- A school admin uses `POST /api/v1/academic/terms/:termId/enrollments/:id/withdraw` with `{}` and session CSRF proof. The server ends the enrollment and records the actor, time, and withdrawal reason code. The student leaves the roster. Unpublished marks become read-only, and published versions and their correction window stay available. An unused credit can be released through the existing credit action. Used credits remain spent.
- Use `POST /api/v1/academic/students/:id/archive` with `{}` once the student has no current enrollment in a draft or active term. The student is removed from default lists and is blocked from new enrollments. School admins can open the profile by ID or use `GET /api/v1/academic/students?includeArchived=true`. Historical records remain available. Sign-in access is managed through the account controls.
- Class and subject archives are audited. Schools continue to use teaching assignment replacement when staff change.

Run `bash scripts/test-result-entry.sh` for the paid result, lifecycle, audit, and withdrawal workflows on disposable local PostgreSQL.
