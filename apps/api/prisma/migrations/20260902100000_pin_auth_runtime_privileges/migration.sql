BEGIN;

-- Migrations own the runtime grants. Provisioning only creates the roles and
-- allows their logins to connect to and use the appropriate database/schema.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    REVOKE ALL ON TABLES FROM silica_tenant_runtime, silica_management_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    REVOKE ALL ON SEQUENCES FROM silica_tenant_runtime, silica_management_runtime;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.users,
    public.sessions,
    public.authentication_flows,
    public.authentication_challenges,
    public.passkey_credentials,
    public.totp_credentials,
    public.recovery_codes,
    public.rate_limit_buckets
TO silica_tenant_runtime, silica_management_runtime;

REVOKE ALL ON TABLE public.schools FROM silica_tenant_runtime;
GRANT SELECT ON TABLE public.schools TO silica_tenant_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.schools TO silica_management_runtime;

REVOKE ALL ON TABLE public.email_webhook_events FROM silica_tenant_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.email_webhook_events TO silica_management_runtime;

REVOKE ALL ON TABLE public.email_outbox_messages FROM silica_tenant_runtime;
GRANT SELECT, INSERT ON TABLE public.email_outbox_messages TO silica_tenant_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.email_outbox_messages TO silica_management_runtime;

REVOKE ALL ON TABLE public.security_events FROM silica_tenant_runtime, silica_management_runtime;
GRANT SELECT, INSERT ON TABLE public.security_events TO silica_tenant_runtime, silica_management_runtime;

-- Prisma creates its bookkeeping table outside the migration SQL. Shadow
-- replay can run without that table.
DO $$
BEGIN
    IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
        REVOKE ALL ON TABLE public._prisma_migrations FROM silica_tenant_runtime, silica_management_runtime;
    END IF;
END;
$$;

COMMIT;
