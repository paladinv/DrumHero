-- Allow members to share an opt-in score summary for a synchronized round.
-- Results use transient Realtime broadcasts; names, hit timing, and audio are not included.
drop policy if exists ear_training_classroom_live_write on realtime.messages;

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
      when extension = 'broadcast' and event = 'round-result' then public.is_drum_classroom_owner(split_part(realtime.topic(), ':', 2)::uuid)
        or public.is_drum_classroom_member(split_part(realtime.topic(), ':', 2)::uuid)
      else false
    end
    else false
  end
);
