ALTER TABLE public.academic_students ADD COLUMN import_key uuid;
CREATE UNIQUE INDEX academic_students_school_id_import_key_key ON public.academic_students (school_id, import_key);
