begin;

create table public.books (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  author text not null,
  genre text not null default 'Other',
  isbn text unique,
  cover_id bigint,
  open_library_key text,
  -- A recommended book joins the personal library only when a status is set.
  reading_status text,
  rating smallint,
  review text,
  finished_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search_document tsvector generated always as (
    to_tsvector(
      'pg_catalog.simple'::regconfig,
      title || ' ' || author || ' ' || coalesce(isbn, '')
    )
  ) stored,

  constraint books_title_valid check (
    char_length(title) between 1 and 200 and title ~ '[^[:space:]]'
  ),
  constraint books_author_valid check (
    char_length(author) between 1 and 160 and author ~ '[^[:space:]]'
  ),
  constraint books_genre_valid check (
    genre in (
      'Nonfiction', 'Fiction', 'Sci-Fi', 'Mystery & Thriller',
      'Fantasy', 'Romance', 'Other'
    )
  ),
  constraint books_isbn_format check (
    isbn ~ '^([0-9]{13}|[0-9]{9}[0-9X])$'
  ),
  constraint books_cover_id_valid check (
    cover_id between 1 and 9007199254740991
  ),
  constraint books_open_library_key_format check (
    char_length(open_library_key) <= 80
    and open_library_key ~ '^/works/OL[0-9]+W$'
  ),
  constraint books_reading_status_valid check (
    reading_status in ('want_to_read', 'reading', 'read')
  ),
  constraint books_rating_valid check (rating between 1 and 5),
  constraint books_review_length check (char_length(review) <= 3000),
  constraint books_finished_on_requires_read check (
    finished_on is null or coalesce(reading_status = 'read', false)
  )
);

create index books_created_at_id_idx
  on public.books (created_at desc, id desc);

create index books_reading_status_created_at_id_idx
  on public.books (reading_status, created_at desc, id desc);

create index books_genre_created_at_id_idx
  on public.books (genre, created_at desc, id desc);

create index books_search_document_idx
  on public.books using gin (search_document);

create function public.set_books_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.statement_timestamp();
  return new;
end;
$$;

revoke all on function public.set_books_updated_at()
  from public, anon, authenticated;
grant execute on function public.set_books_updated_at() to service_role;

create trigger books_set_updated_at
  before update on public.books
  for each row execute function public.set_books_updated_at();

alter table public.books enable row level security;

-- Visitor submissions will use a validated server function, never table writes.
revoke all on table public.books
  from public, anon, authenticated, service_role;
grant select on table public.books to anon, authenticated;
grant select, insert, update, delete on table public.books to service_role;

create policy books_public_read
  on public.books
  for select
  to anon, authenticated
  using (true);

commit;
