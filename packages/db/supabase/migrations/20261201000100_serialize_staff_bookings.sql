-- Serialize booking writes per staff member.
--
-- Under heavy contention for one slot, concurrent inserts checking the
-- exclusion constraint can wait on each other and deadlock. Postgres still
-- prevents the double booking, but it resolves each deadlock only after
-- deadlock_timeout (1s by default), so 40 simultaneous attempts took ~40s
-- in CI and customers saw a generic error instead of "slot taken".
--
-- A transaction-scoped advisory lock per staff member makes writers queue:
-- the first commits, every later one sees the committed row and fails fast
-- with the exclusion violation (SQLSTATE 23P01). The lock is released at
-- commit or rollback, and only writes for the same staff member wait.

create or replace function private.appointments_lock_staff()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('peach.appointments.staff:' || new.staff_id::text, 0));
  if tg_op = 'UPDATE' and old.staff_id is distinct from new.staff_id then
    perform pg_advisory_xact_lock(hashtextextended('peach.appointments.staff:' || old.staff_id::text, 0));
  end if;
  return new;
end;
$$;

revoke execute on function private.appointments_lock_staff() from public, anon;
grant execute on function private.appointments_lock_staff() to authenticated, booking_api, service_role;

create trigger appointments_lock_staff
  before insert or update of staff_id, starts_at, ends_at, buffer_before_minutes, buffer_after_minutes, status
  on public.appointments
  for each row execute function private.appointments_lock_staff();
