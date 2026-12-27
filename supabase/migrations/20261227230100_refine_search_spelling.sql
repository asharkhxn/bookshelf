begin;

create extension if not exists fuzzystrmatch with schema extensions;

-- Load pg_trgm so its USERSET parameters are registered on this connection.
select extensions.word_similarity('bookshelf', 'bookshelf');

create or replace function public.search_library_books(p_query text)
returns setof public.books
language sql
stable
security invoker
set search_path = ''
set pg_trgm.word_similarity_threshold = '0.25'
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
              and extensions.word_similarity(word, lower(book.title || ' ' || book.author)) >= 0.25
              and exists (
                select 1 from regexp_split_to_table(lower(book.title || ' ' || book.author), '[^[:alnum:]]+') as candidate
                where char_length(candidate) <= 200 and (
                  extensions.levenshtein_less_equal(word, candidate,
                    case when char_length(word) >= 8 then 2 else 1 end)
                    <= case when char_length(word) >= 8 then 2 else 1 end
                  or (char_length(word) = char_length(candidate) and exists (
                    select 1 from generate_series(1, char_length(word) - 1) as position
                    where candidate = substr(word, 1, position - 1)
                      || substr(word, position + 1, 1) || substr(word, position, 1)
                      || substr(word, position + 2)
                  ))
                )
              ))
          )
      )
    )
  );
$$;

notify pgrst, 'reload schema';
commit;
