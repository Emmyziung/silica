-- PostgreSQL requires new enum values to commit before a later transaction can
-- use them as a column default.
ALTER TYPE "school_status" ADD VALUE 'PENDING_EMAIL_VERIFICATION';
ALTER TYPE "school_status" ADD VALUE 'PENDING_PLATFORM_APPROVAL';
