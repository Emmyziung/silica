BEGIN;

ALTER TYPE public.email_outbox_kind ADD VALUE 'REPORT_CARD_ISSUED';
CREATE TYPE public.email_delivery_status AS ENUM ('DELIVERED', 'BOUNCED', 'SUPPRESSED');
ALTER TABLE public.email_outbox_messages ADD COLUMN delivery_status public.email_delivery_status;
CREATE UNIQUE INDEX email_outbox_messages_school_id_id_key ON public.email_outbox_messages (school_id, id);
CREATE INDEX email_outbox_messages_school_id_recipient_email_idx ON public.email_outbox_messages (school_id, recipient_email);

CREATE TABLE public.academic_report_card_notifications (
    school_id UUID NOT NULL,
    enrollment_id UUID NOT NULL,
    card_version INTEGER NOT NULL,
    recipient_user_id UUID NOT NULL,
    attempt INTEGER NOT NULL CHECK (attempt > 0),
    outbox_message_id UUID NOT NULL,
    CONSTRAINT academic_report_card_notifications_pkey
        PRIMARY KEY (school_id, enrollment_id, card_version, recipient_user_id, attempt),
    CONSTRAINT academic_report_card_notification_card_fkey
        FOREIGN KEY (school_id, enrollment_id, card_version)
        REFERENCES public.academic_report_cards (school_id, enrollment_id, version) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT academic_report_card_notification_recipient_fkey
        FOREIGN KEY (school_id, recipient_user_id)
        REFERENCES public.users (school_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT academic_report_card_notification_outbox_fkey
        FOREIGN KEY (school_id, outbox_message_id)
        REFERENCES public.email_outbox_messages (school_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX academic_report_card_notification_outbox_key
    ON public.academic_report_card_notifications (school_id, outbox_message_id);
ALTER TABLE public.academic_report_card_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_report_card_notifications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_access ON public.academic_report_card_notifications TO silica_tenant_runtime
    USING (school_id = public.current_silica_tenant_id())
    WITH CHECK (school_id = public.current_silica_tenant_id());
GRANT SELECT, INSERT ON public.academic_report_card_notifications TO silica_tenant_runtime;

COMMIT;
