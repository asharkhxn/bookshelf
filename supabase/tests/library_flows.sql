-- Run against the hosted project with db query --remote --file ... --yes.
-- All fixture writes are rolled back and are never visible to other sessions.
begin;

do $test$
declare
  v_id uuid := gen_random_uuid();
  v_first uuid := gen_random_uuid();
  v_second uuid := gen_random_uuid();
  v_new uuid := gen_random_uuid();
  v_metadata jsonb := jsonb_build_object(
    'title', 'Integration check ' || v_id::text,
    'author', 'Database test fixture', 'genre', 'Fiction', 'isbn', null,
    'rating', 1, 'review', 'Must not overwrite the owner review',
    'reading_status', 'read'
  );
  v_owner jsonb;
  v_result jsonb;
  v_before_books bigint;
  v_before_recommendations bigint;
begin
  select count(*) into v_before_books from public.books;
  select count(*) into v_before_recommendations from public.recommendations;
  v_owner := v_metadata || jsonb_build_object(
    'id', v_id, 'reading_status', 'reading', 'rating', 4, 'review', 'Owner review'
  );
  execute 'set local role service_role';
  v_result := public.manage_library('upsert', 'read', v_owner);
  if (v_result ->> 'id')::uuid <> v_id
    or not exists (select 1 from public.books where id = v_id and reading_status = 'reading' and rating = 4) then
    raise exception 'Owner book insertion failed';
  end if;
  perform public.manage_library('upsert', 'read', v_owner);
  if (select count(*) from public.books) <> v_before_books + 1 then
    raise exception 'Owner retry created a duplicate book';
  end if;
  begin
    perform public.manage_library('upsert', 'read', v_owner || jsonb_build_object('id', gen_random_uuid()));
    raise exception 'A duplicate owner addition overwrote a library book';
  exception when sqlstate 'PT409' then null;
  end;
  perform bookshelf_private.normalize_book(v_metadata || '{"isbn":"9780735211292"}'::jsonb);
  perform bookshelf_private.normalize_book(v_metadata || '{"isbn":"080442957X"}'::jsonb);

  execute 'set local role anon';
  v_result := public.submit_recommendation(v_metadata, 'First visitor', 'A recommendation', v_first);
  if (v_result ->> 'book_id')::uuid <> v_id then
    raise exception 'Recommendation did not reuse the existing book';
  end if;
  perform public.submit_recommendation(v_metadata, 'First visitor', 'A recommendation', v_first);
  perform public.submit_recommendation(v_metadata, 'Second visitor', 'Another recommendation', v_second);
  if (select count(*) from public.recommendations where book_id = v_id) <> 2 then
    raise exception 'Recommendation retry or multiple recommendations failed';
  end if;
  if not exists (select 1 from public.books where id = v_id and reading_status = 'reading' and rating = 4 and review = 'Owner review') then
    raise exception 'A visitor modified personal library fields';
  end if;
  begin
    perform public.manage_library('delete', 'read', v_owner);
    raise exception 'Anonymous library management was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.books set rating = 1 where id = v_id;
    raise exception 'Anonymous direct book writes were allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.recommendations where id = v_first;
    raise exception 'Anonymous recommendation deletion was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.submit_recommendation(v_metadata || '{"isbn":"123"}'::jsonb, 'Visitor', null, gen_random_uuid());
    raise exception 'Invalid ISBN was accepted';
  exception when sqlstate 'PT400' then null;
  end;
  begin
    perform public.submit_recommendation(v_metadata || '{"isbn":"9780735211293"}'::jsonb, 'Visitor', null, gen_random_uuid());
    raise exception 'An invalid ISBN checksum was accepted';
  exception when sqlstate 'PT400' then null;
  end;
  v_result := public.submit_recommendation(
    v_metadata || jsonb_build_object('title', 'New recommendation check ' || v_id::text),
    'New visitor', 'A new book', v_new
  );
  if not exists (select 1 from public.books where id = (v_result ->> 'book_id')::uuid
    and reading_status is null and rating is null and review is null)
    or not exists (select 1 from public.recommendations where id = v_new) then
    raise exception 'New visitor book and recommendation were not created safely together';
  end if;

  execute 'set local role service_role';
  perform public.manage_library('upsert', 'read', v_owner || '{"reading_status":"want_to_read"}'::jsonb);
  if not exists (select 1 from public.books where id = v_id and reading_status = 'want_to_read') then
    raise exception 'Reading progress update failed';
  end if;
  perform public.manage_library('delete', 'read', v_owner);
  if not exists (select 1 from public.books where id = v_id and reading_status is null and rating is null and review is null)
    or (select count(*) from public.recommendations where book_id = v_id) <> 2 then
    raise exception 'Removing a library book erased recommendations or retained personal fields';
  end if;
  perform public.manage_library('upsert', 'recommended', v_metadata || jsonb_build_object(
    'id', v_first, 'recommender_name', 'Updated name', 'message', 'Updated message'
  ));
  if not exists (select 1 from public.recommendations where id = v_first and message = 'Updated message') then
    raise exception 'Owner recommendation editing failed';
  end if;
  perform public.manage_library('delete', 'recommended', jsonb_build_object('id', v_second));
  if exists (select 1 from public.recommendations where id = v_second) then
    raise exception 'Owner recommendation deletion failed';
  end if;

  insert into public.recommendations(book_id, recommender_name)
  select v_id, 'Rate limit fixture' from generate_series(1, 30);
  execute 'set local role anon';
  begin
    perform public.submit_recommendation(v_metadata, 'Visitor', null, gen_random_uuid());
    raise exception 'Recommendation rate limit was not enforced';
  exception when sqlstate 'PT429' then null;
  end;
  execute 'reset role';
end;
$test$;

rollback;

select 'Passed: owner saves and retries, public recommendations, field protection, permissions, validation, edits, removal and rate limits; fixtures rolled back.' as result;
