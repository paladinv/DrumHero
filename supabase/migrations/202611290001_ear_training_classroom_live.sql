-- Realtime classroom practice exposes presence and short notation cues to existing class members only.
-- No personal hit events, microphone input, or audio are written to tables.
create policy ear_training_classroom_live_read
on realtime.messages
for select
to authenticated
using (
  extension in ('broadcast', 'presence')
  and case
    when realtime.topic() ~ '^drum-ear-classroom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then public.is_drum_classroom_owner(split_part(realtime.topic(), ':', 2)::uuid)
      or public.is_drum_classroom_member(split_part(realtime.topic(), ':', 2)::uuid)
    else false
  end
);

create policy ear_training_classroom_live_write
on realtime.messages
for insert
to authenticated
with check (
  extension in ('broadcast', 'presence')
  and case
    when realtime.topic() ~ '^drum-ear-classroom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then case
      when extension = 'presence' then public.is_drum_classroom_owner(split_part(realtime.topic(), ':', 2)::uuid)
        or public.is_drum_classroom_member(split_part(realtime.topic(), ':', 2)::uuid)
      when extension = 'broadcast' and event in ('lesson-cue', 'round-start') then public.is_drum_classroom_owner(split_part(realtime.topic(), ':', 2)::uuid)
      else false
    end
    else false
  end
);
