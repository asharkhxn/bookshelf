begin;

do $test$
declare
  v_book uuid := gen_random_uuid();
  v_recommendation uuid := gen_random_uuid();
begin
  insert into public.books(id, title, author, genre, reading_status)
  values (v_book, 'Atomic Habits Integration Fixture', 'Khaled Hosseini', 'Nonfiction', 'reading');
  insert into public.recommendations(id, book_id, recommender_name)
  values (v_recommendation, v_book, 'Search fixture');
  execute 'set local role anon';
  if not exists (select 1 from public.search_library_books('atmoic habbits') where id = v_book) then
    raise exception 'Transposed and doubled letters did not find the saved book';
  end if;
  if not exists (select 1 from public.search_book_recommendations('khlaed') where id = v_recommendation) then
    raise exception 'Author spelling did not find a linked recommendation';
  end if;
  if exists (select 1 from public.search_library_books('completelydifferentxyz') where id = v_book) then
    raise exception 'An unrelated query matched the fixture';
  end if;
  if exists (select 1 from public.search_library_books('9780735211293') where id = v_book) then
    raise exception 'ISBN digits were fuzzy matched';
  end if;
  if exists (select 1 from public.search_library_books('!!!')) then
    raise exception 'Punctuation-only queries returned records';
  end if;
  if has_table_privilege('anon', 'public.books', 'INSERT')
    or has_table_privilege('anon', 'public.recommendations', 'DELETE')
    or has_function_privilege('anon', 'public.manage_library(text,text,jsonb)', 'EXECUTE') then
    raise exception 'Search expanded visitor write privileges';
  end if;
  execute 'reset role';
end;
$test$;

rollback;
select 'Passed: book/recommendation spelling, strict ISBNs, unrelated queries and unchanged permissions; fixtures rolled back.' as result;
