-- Preserve teacher-authored course identity and measurable reading targets
-- on published classroom assignment rows. Existing assignments remain valid.
alter table public.drum_classroom_assignments
  add column if not exists course_id text,
  add column if not exists course_title text,
  add column if not exists course_revision integer,
  add column if not exists course_step integer,
  add column if not exists course_total integer,
  add column if not exists course_target jsonb;

alter table public.drum_classroom_submissions
  add column if not exists course_target_met boolean;

comment on column public.drum_classroom_assignments.course_target is
  'Optional structured goal for a course assignment. The app currently uses reviewed Sight Reading assignment codes.';
comment on column public.drum_classroom_submissions.course_target_met is
  'Whether a submitted Sight Reading result met its course target; null for assignments without a measurable course target.';
