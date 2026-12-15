BEGIN;

CREATE TYPE public.billing_attempt_status AS ENUM ('INITIALIZING', 'PENDING', 'FAILED', 'SUCCEEDED', 'REVIEW', 'REVERSED');

CREATE TABLE public.billing_environment (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    mode varchar(4) NOT NULL CHECK (mode IN ('test', 'live'))
);
CREATE UNIQUE INDEX billing_environment_mode_key ON public.billing_environment(mode);
GRANT SELECT ON public.billing_environment TO silica_tenant_runtime, silica_management_runtime;
GRANT INSERT (mode) ON public.billing_environment TO silica_tenant_runtime;

CREATE TABLE public.billing_orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    intent_id uuid NOT NULL,
    mode varchar(4) NOT NULL REFERENCES public.billing_environment(mode) ON DELETE RESTRICT ON UPDATE CASCADE,
    school_name varchar(160) NOT NULL,
    seller_name varchar(160) NOT NULL,
    seller_address varchar(300),
    seller_tax_id varchar(64),
    quantity integer NOT NULL CHECK (quantity > 0),
    currency char(3) NOT NULL DEFAULT 'NGN' CHECK (currency = 'NGN'),
    unit_price_kobo integer NOT NULL CHECK (unit_price_kobo > 0),
    total_kobo integer NOT NULL CHECK (total_kobo::bigint = quantity::bigint * unit_price_kobo),
    tax_rate_bps integer NOT NULL CHECK (tax_rate_bps BETWEEN 0 AND 10000),
    tax_kobo integer NOT NULL CHECK (tax_kobo BETWEEN 0 AND total_kobo),
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    credited_at timestamptz(3),
    credited_reference varchar(80),
    CHECK ((credited_at IS NULL) = (credited_reference IS NULL))
);
CREATE UNIQUE INDEX billing_orders_credited_reference_key ON public.billing_orders(credited_reference);
CREATE UNIQUE INDEX billing_orders_school_id_id_mode_key ON public.billing_orders(school_id, id, mode);
CREATE UNIQUE INDEX billing_orders_school_id_intent_id_mode_key ON public.billing_orders(school_id, intent_id, mode);
CREATE INDEX billing_orders_school_id_mode_created_at_id_idx ON public.billing_orders(school_id, mode, created_at, id);
ALTER TABLE public.billing_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_orders FORCE ROW LEVEL SECURITY;
CREATE POLICY billing_orders_scope ON public.billing_orders TO silica_tenant_runtime, silica_management_runtime
    USING (school_id = public.current_silica_tenant_id())
    WITH CHECK (school_id = public.current_silica_tenant_id());
GRANT SELECT ON public.billing_orders TO silica_tenant_runtime, silica_management_runtime;
GRANT INSERT (school_id, intent_id, mode, school_name, seller_name, seller_address, seller_tax_id,
    quantity, currency, unit_price_kobo, total_kobo, tax_rate_bps, tax_kobo) ON public.billing_orders TO silica_tenant_runtime;
GRANT UPDATE (credited_at, credited_reference) ON public.billing_orders TO silica_management_runtime;

CREATE TABLE public.billing_attempts (
    reference varchar(80) PRIMARY KEY,
    order_id uuid NOT NULL,
    school_id uuid NOT NULL,
    mode varchar(4) NOT NULL,
    number integer NOT NULL CHECK (number > 0),
    status public.billing_attempt_status NOT NULL DEFAULT 'INITIALIZING',
    checkout_url varchar(320),
    amount_received integer CHECK (amount_received >= 0),
    received_currency char(3),
    paid_at timestamptz(3),
    review_reason varchar(40),
    dispute_status varchar(16),
    refund_status varchar(20),
    refund_reported_at timestamptz(3),
    refunded_kobo integer CHECK (refunded_kobo >= 0),
    decision varchar(24),
    decision_reason varchar(1000),
    next_check_at timestamptz(3),
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz(3) NOT NULL,
    FOREIGN KEY (school_id, order_id, mode) REFERENCES public.billing_orders(school_id, id, mode)
        ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX billing_attempts_order_id_number_key ON public.billing_attempts(order_id, number);
CREATE INDEX billing_attempts_mode_next_check_at_idx ON public.billing_attempts(mode, next_check_at);
CREATE INDEX billing_attempts_mode_updated_at_reference_idx ON public.billing_attempts(mode, updated_at, reference);
CREATE INDEX billing_attempts_school_id_updated_at_idx ON public.billing_attempts(school_id, updated_at);
ALTER TABLE public.billing_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_attempts FORCE ROW LEVEL SECURITY;
CREATE POLICY billing_attempts_operator ON public.billing_attempts TO silica_management_runtime USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON public.billing_attempts TO silica_management_runtime;
GRANT UPDATE (status, checkout_url, amount_received, received_currency, paid_at, review_reason, dispute_status,
    refund_status, refund_reported_at, refunded_kobo, decision, decision_reason, next_check_at, updated_at)
    ON public.billing_attempts TO silica_management_runtime;

CREATE TABLE public.billing_webhook_events (
    id varchar(64) PRIMARY KEY,
    reference varchar(80) NOT NULL REFERENCES public.billing_attempts(reference) ON DELETE RESTRICT ON UPDATE CASCADE,
    kind varchar(32) NOT NULL,
    amount integer CHECK (amount >= 0),
    occurred_at timestamptz(3) NOT NULL,
    next_run_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    processed_at timestamptz(3),
    attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX billing_webhook_events_processed_at_next_run_at_idx ON public.billing_webhook_events(processed_at, next_run_at);
ALTER TABLE public.billing_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_webhook_events FORCE ROW LEVEL SECURITY;
CREATE POLICY billing_webhook_events_operator ON public.billing_webhook_events TO silica_management_runtime
    USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON public.billing_webhook_events TO silica_management_runtime;
GRANT UPDATE (next_run_at, processed_at, attempts) ON public.billing_webhook_events TO silica_management_runtime;

COMMIT;
