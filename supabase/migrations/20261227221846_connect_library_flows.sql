begin;

create schema if not exists bookshelf_private;
revoke all on schema bookshelf_private from public, anon, authenticated;
grant usage on schema bookshelf_private to service_role;

create function bookshelf_private.normalize_book(p_book jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_field text;
  v_title text;
  v_author text;
  v_genre text;
  v_isbn text;
  v_cover text;
  v_work text;
  v_sum integer := 0;
  v_digit integer;
  v_index integer;
begin
  if p_book is null or jsonb_typeof(p_book) <> 'object'
    or octet_length(p_book::text) > 32768 then
    raise sqlstate 'PT400' using message = 'Invalid book details.';
  end if;
  foreach v_field in array array['title', 'author'] loop
    if jsonb_typeof(p_book -> v_field) is distinct from 'string' then
      raise sqlstate 'PT400' using message = 'Invalid book details.';
    end if;
  end loop;
  foreach v_field in array array['genre', 'isbn', 'open_library_key'] loop
    if p_book ? v_field and p_book -> v_field <> 'null'::jsonb
      and jsonb_typeof(p_book -> v_field) <> 'string' then
      raise sqlstate 'PT400' using message = 'Invalid book details.';
    end if;
  end loop;
  v_title := btrim(p_book ->> 'title');
  v_author := btrim(p_book ->> 'author');
  v_genre := coalesce(nullif(btrim(p_book ->> 'genre'), ''), 'Other');
  v_isbn := nullif(upper(regexp_replace(p_book ->> 'isbn', '[[:space:]-]', '', 'g')), '');
  v_cover := nullif(p_book ->> 'cover_id', '');
  v_work := nullif(p_book ->> 'open_library_key', '');
  if char_length(v_title) not between 1 and 200 or v_title !~ '[^[:space:]]'
    or char_length(v_author) not between 1 and 160 or v_author !~ '[^[:space:]]'
    or v_genre not in ('Nonfiction', 'Fiction', 'Sci-Fi', 'Mystery & Thriller', 'Fantasy', 'Romance', 'Other') then
    raise sqlstate 'PT400' using message = 'Invalid book details.';
  end if;
  if v_isbn is not null then
    if v_isbn !~ '^([0-9]{13}|[0-9]{9}[0-9X])$' then
      raise sqlstate 'PT400' using message = 'Invalid ISBN.';
    end if;
    for v_index in 1..char_length(v_isbn) loop
      v_digit := case when substr(v_isbn, v_index, 1) = 'X' then 10
        else substr(v_isbn, v_index, 1)::integer end;
      v_sum := v_sum + v_digit * case when char_length(v_isbn) = 10 then 11 - v_index
        when v_index % 2 = 0 then 3 else 1 end;
    end loop;
    if v_sum % (case when char_length(v_isbn) = 10 then 11 else 10 end) <> 0 then
      raise sqlstate 'PT400' using message = 'Invalid ISBN.';
    end if;
  end if;
  if v_cover is not null and (
    jsonb_typeof(p_book -> 'cover_id') <> 'number'
    or v_cover !~ '^[0-9]{1,16}$'
  ) then
    raise sqlstate 'PT400' using message = 'Invalid cover ID.';
  end if;
  if v_cover is not null and v_cover::bigint not between 1 and 9007199254740991 then
    raise sqlstate 'PT400' using message = 'Invalid cover ID.';
  end if;
  if v_work is not null and (char_length(v_work) > 80 or v_work !~ '^/works/OL[0-9]+W$') then
    raise sqlstate 'PT400' using message = 'Invalid Open Library reference.';
  end if;
  return jsonb_build_object(
    'title', v_title, 'author', v_author, 'genre', v_genre, 'isbn', v_isbn,
    'cover_id', v_cover::bigint, 'open_library_key', v_work
  );
end;
$$;

create index books_name_lookup_idx on public.books (
  lower(regexp_replace(btrim(title), '[[:space:]]+', ' ', 'g')),
  lower(regexp_replace(btrim(author), '[[:space:]]+', ' ', 'g'))
);

create function bookshelf_private.resolve_book(p_book jsonb)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
  v_title text := lower(regexp_replace(btrim(p_book ->> 'title'), '[[:space:]]+', ' ', 'g'));
  v_author text := lower(regexp_replace(btrim(p_book ->> 'author'), '[[:space:]]+', ' ', 'g'));
begin
  -- Serialize matching titles, including simultaneous ISBN and manual submissions.
  perform pg_advisory_xact_lock(hashtextextended(v_title || '|' || v_author, 0));
  if p_book ->> 'isbn' is not null then
    select id into v_id from public.books where isbn = p_book ->> 'isbn';
  end if;
  if v_id is null then
    select id into v_id from public.books
    where lower(regexp_replace(btrim(title), '[[:space:]]+', ' ', 'g')) = v_title
      and lower(regexp_replace(btrim(author), '[[:space:]]+', ' ', 'g')) = v_author
      and (isbn is null or p_book ->> 'isbn' is null)
    order by (reading_status is not null) desc, created_at, id
    limit 1;
  end if;
  if v_id is null then
    insert into public.books (id, title, author, genre, isbn, cover_id, open_library_key)
    values (
      coalesce((p_book ->> 'id')::uuid, gen_random_uuid()),
      p_book ->> 'title', p_book ->> 'author', p_book ->> 'genre', p_book ->> 'isbn',
      (p_book ->> 'cover_id')::bigint, p_book ->> 'open_library_key'
    ) on conflict (isbn) do nothing returning id into v_id;
    if v_id is null then
      select id into v_id from public.books where isbn = p_book ->> 'isbn';
    end if;
  end if;
  return v_id;
end;
$$;

create function public.submit_recommendation(
  p_book jsonb, p_recommender_name text, p_message text, p_submission_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_metadata jsonb;
  v_book_id uuid;
  v_existing public.recommendations;
  v_name text := btrim(p_recommender_name);
begin
  if p_submission_id is null or v_name is null
    or char_length(v_name) not between 1 and 60 or v_name !~ '[^[:space:]]'
    or char_length(p_message) > 500 then
    raise sqlstate 'PT400' using message = 'Invalid recommendation.';
  end if;
  v_metadata := bookshelf_private.normalize_book(p_book);
  -- A global ceiling protects this small public form without introducing accounts.
  perform pg_advisory_xact_lock(214701001);
  select * into v_existing from public.recommendations where id = p_submission_id;
  if found then
    return jsonb_build_object('id', v_existing.id, 'book_id', v_existing.book_id);
  end if;
  if (select count(*) from public.recommendations where created_at > now() - interval '1 minute') >= 30 then
    raise sqlstate 'PT429' using message = 'Too many recommendations. Try again in a minute.';
  end if;
  v_book_id := bookshelf_private.resolve_book(v_metadata);
  insert into public.recommendations (id, book_id, recommender_name, message)
  values (p_submission_id, v_book_id, v_name, nullif(btrim(p_message), ''));
  return jsonb_build_object('id', p_submission_id, 'book_id', v_book_id);
end;
$$;

create function public.manage_library(p_operation text, p_shelf text, p_book jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
  v_book_id uuid;
  v_metadata jsonb;
  v_status text;
begin
  if p_operation is null or p_operation not in ('upsert', 'delete')
    or p_shelf is null or p_shelf not in ('read', 'recommended')
    or jsonb_typeof(p_book) is distinct from 'object' then
    raise sqlstate 'PT400' using message = 'Invalid library request.';
  end if;
  v_id := (p_book ->> 'id')::uuid;
  if v_id is null then
    raise sqlstate 'PT400' using message = 'A book ID is required.';
  end if;
  if p_operation = 'delete' then
    if p_shelf = 'read' then
      update public.books set reading_status = null, rating = null, review = null, finished_on = null
      where id = v_id returning id into v_book_id;
    else
      delete from public.recommendations where id = v_id returning book_id into v_book_id;
    end if;
    if not found then
      raise sqlstate 'PT404' using message = 'This record no longer exists.';
    end if;
    return jsonb_build_object('id', v_id, 'book_id', v_book_id);
  end if;
  v_metadata := bookshelf_private.normalize_book(p_book);
  if p_shelf = 'read' then
    select id into v_book_id from public.books where id = v_id for update;
    if not found then
      v_book_id := bookshelf_private.resolve_book(v_metadata || jsonb_build_object('id', v_id));
      if exists (select 1 from public.books where id = v_book_id and reading_status is not null) then
        raise sqlstate 'PT409' using message = 'This book is already in your library.';
      end if;
    end if;
    v_status := coalesce(nullif(p_book ->> 'reading_status', ''), 'read');
    update public.books set
      title = v_metadata ->> 'title', author = v_metadata ->> 'author',
      genre = v_metadata ->> 'genre', isbn = v_metadata ->> 'isbn',
      cover_id = (v_metadata ->> 'cover_id')::bigint,
      open_library_key = v_metadata ->> 'open_library_key',
      reading_status = v_status, rating = (p_book ->> 'rating')::smallint,
      review = nullif(p_book ->> 'review', ''),
      finished_on = case when v_status = 'read' then finished_on else null end
    where id = v_book_id;
    return jsonb_build_object('id', v_book_id, 'book_id', v_book_id);
  end if;
  select book_id into v_book_id from public.recommendations where id = v_id for update;
  if not found then
    return public.submit_recommendation(
      v_metadata, p_book ->> 'recommender_name', p_book ->> 'message', v_id
    );
  end if;
  update public.books set
    title = v_metadata ->> 'title', author = v_metadata ->> 'author',
    genre = v_metadata ->> 'genre', isbn = v_metadata ->> 'isbn',
    cover_id = (v_metadata ->> 'cover_id')::bigint,
    open_library_key = v_metadata ->> 'open_library_key'
  where id = v_book_id;
  update public.recommendations set recommender_name = btrim(p_book ->> 'recommender_name'),
    message = nullif(btrim(p_book ->> 'message'), '') where id = v_id;
  return jsonb_build_object('id', v_id, 'book_id', v_book_id);
end;
$$;

revoke all on function bookshelf_private.normalize_book(jsonb), bookshelf_private.resolve_book(jsonb)
  from public, anon, authenticated;
grant execute on function bookshelf_private.normalize_book(jsonb), bookshelf_private.resolve_book(jsonb)
  to service_role;

revoke all on function public.submit_recommendation(jsonb, text, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.submit_recommendation(jsonb, text, text, uuid)
  to anon, authenticated, service_role;

revoke all on function public.manage_library(text, text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.manage_library(text, text, jsonb) to service_role;

notify pgrst, 'reload schema';

commit;
