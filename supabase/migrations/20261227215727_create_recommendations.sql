begin;

create table public.recommendations (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.books (id) on delete restrict,
  recommender_name text not null,
  message text,
  created_at timestamptz not null default now(),

  constraint recommendations_name_valid check (
    char_length(recommender_name) between 1 and 60
    and recommender_name ~ '[^[:space:]]'
  ),
  constraint recommendations_message_length check (
    char_length(message) <= 500
  )
);

create index recommendations_created_at_id_idx
  on public.recommendations (created_at desc, id desc);

create index recommendations_book_id_created_at_id_idx
  on public.recommendations (book_id, created_at desc, id desc);

alter table public.recommendations enable row level security;

revoke all on table public.recommendations
  from public, anon, authenticated, service_role;
grant select on table public.recommendations to anon, authenticated;
grant select, insert, update, delete on table public.recommendations to service_role;

-- Recommendations are public immediately; there is no approval workflow.
create policy recommendations_public_read
  on public.recommendations
  for select
  to anon, authenticated
  using (true);

commit;
