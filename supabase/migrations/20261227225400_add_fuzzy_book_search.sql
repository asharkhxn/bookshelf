begin;

create extension if not exists pg_trgm with schema extensions;

create index books_fuzzy_search_idx on public.books
using gin (lower(title || ' ' || author) extensions.gin_trgm_ops);

-- These are read-only, invoker functions. The existing public SELECT policies
-- still apply; no table-write or owner-management privileges are granted.
create function public.search_library_books(p_query text)
returns setof public.books
language sql
stable
security invoker
set search_path = ''
set pg_trgm.word_similarity_threshold = '0.35'
as $$
  with input as (
    select lower(left(btrim(p_query), 200)) as term
  ), tokens as (
    select value[1] as word from input,
      regexp_matches(input.term, '[[:alnum:]]+', 'g') as value
  ), query as (
    select to_tsquery('pg_catalog.simple'::regconfig,
      string_agg(quote_literal(word) || ':*', ' & ')) as exact
    from tokens
  )
  select book.* from public.books as book cross join input cross join query
  where input.term <> '' and (
    book.search_document @@ query.exact
    or (
      char_length(input.term) >= 4
      and input.term !~ '^[0-9[:space:]x-]+$'
      and input.term operator(extensions.<%) lower(book.title || ' ' || book.author)
      and not exists (
        select 1 from tokens
        where word not in ('a', 'an', 'and', 'the', 'of', 'for', 'to', 'in', 'on', 'with')
          and not (
            book.search_document @@ to_tsquery('pg_catalog.simple'::regconfig, quote_literal(word) || ':*')
            or (char_length(word) >= 4
              and extensions.word_similarity(word, lower(book.title || ' ' || book.author)) >= 0.35)
          )
      )
    )
  );
$$;

create function public.search_book_recommendations(p_query text)
returns setof public.recommendations
language sql
stable
security invoker
set search_path = ''
as $$
  select recommendation.* from public.recommendations as recommendation
  where recommendation.book_id in (
    select id from public.search_library_books(p_query)
  );
$$;

revoke all on function public.search_library_books(text), public.search_book_recommendations(text)
  from public, anon, authenticated, service_role;
grant execute on function public.search_library_books(text), public.search_book_recommendations(text)
  to anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
