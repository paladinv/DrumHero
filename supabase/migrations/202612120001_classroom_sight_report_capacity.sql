alter table public.drum_classroom_submissions
  drop constraint if exists drum_classroom_submissions_note_check;

alter table public.drum_classroom_submissions
  add constraint drum_classroom_submissions_note_size_check
  check (char_length(note) <= 70000);
