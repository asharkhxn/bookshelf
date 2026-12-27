-- Exercise the actual database roles. All fixture writes roll back.
begin;

do $test$
declare
  v_run uuid := gen_random_uuid();
  v_book uuid := gen_random_uuid();
  v_role text;
  v_table text;
  v_privilege text;
  v_statement text;
  v_existing_rec uuid;
  v_new_rec uuid;
  v_new_book uuid;
  v_owner jsonb;
  v_before_book jsonb;
  v_before_rec jsonb;
  v_result jsonb;
begin
  v_owner := jsonb_build_object(
    'id', v_book, 'title', 'RBAC owner fixture ' || v_run::text,
    'author', 'Permission test fixture', 'genre', 'Nonfiction',
    'reading_status', 'reading', 'rating', 4, 'review', 'Owner notes',
    'cover_id', 100
  );
  execute 'set local role service_role';
  perform public.manage_library('upsert', 'read', v_owner);
  select to_jsonb(book) into v_before_book from public.books book where id = v_book;
  if v_before_book ->> 'reading_status' <> 'reading' then
    raise exception 'Owner could not add a library book';
  end if;
  execute 'reset role';

  foreach v_role in array array['anon', 'authenticated'] loop
    foreach v_table in array array['books', 'recommendations'] loop
      if not (select relrowsecurity from pg_class where oid = ('public.' || v_table)::regclass) then
        raise exception 'RLS is disabled on %', v_table;
      end if;
      if not has_table_privilege(v_role, 'public.' || v_table, 'SELECT') then
        raise exception '% cannot browse %', v_role, v_table;
      end if;
      foreach v_privilege in array array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
        if has_table_privilege(v_role, 'public.' || v_table, v_privilege) then
          raise exception '% unexpectedly has % on %', v_role, v_privilege, v_table;
        end if;
      end loop;
    end loop;
    if has_schema_privilege(v_role, 'bookshelf_private', 'USAGE') then
      raise exception '% can access the private schema', v_role;
    end if;

    execute format('set local role %I', v_role);
    foreach v_statement in array array[
      format('insert into public.books (title, author, reading_status) values (%L, %L, %L)', 'Unauthorized fixture', 'Visitor', 'reading'),
      format('update public.books set reading_status = %L, review = %L where id = %L', 'read', 'Unauthorized edit', v_book),
      format('delete from public.books where id = %L', v_book),
      format('insert into public.recommendations (book_id, recommender_name) values (%L, %L)', v_book, 'Unauthorized direct insert'),
      format('update public.recommendations set message = %L where book_id = %L', 'Unauthorized edit', v_book),
      format('delete from public.recommendations where book_id = %L', v_book),
      format('select public.manage_library(%L, %L, %L::jsonb)', 'upsert', 'read', v_owner::text),
      format('select public.manage_library(%L, %L, %L::jsonb)', 'delete', 'read', v_owner::text),
      format('select public.manage_library(%L, %L, %L::jsonb)', 'upsert', 'recommended', v_owner::text),
      format('select public.manage_library(%L, %L, %L::jsonb)', 'delete', 'recommended', v_owner::text),
      format('select bookshelf_private.normalize_book(%L::jsonb)', v_owner::text),
      format('select bookshelf_private.resolve_book(%L::jsonb)', v_owner::text)
    ] loop
      begin
        execute v_statement;
        raise exception 'An unauthorized operation succeeded for %', v_role;
      exception when insufficient_privilege then null;
      end;
    end loop;

    -- A visitor can recommend an existing library book, but cannot change any
    -- metadata, cover, notes, rating or progress, even by sending owner fields.
    v_existing_rec := gen_random_uuid();
    v_result := public.submit_recommendation(
      v_owner || '{"reading_status":"read","rating":1,"review":"Unauthorized notes","cover_id":999,"genre":"Romance"}'::jsonb,
      'Visitor fixture', 'Allowed recommendation', v_existing_rec
    );
    if (v_result ->> 'book_id')::uuid <> v_book
      or (select to_jsonb(book) from public.books book where id = v_book) is distinct from v_before_book then
      raise exception 'A recommendation altered the owner book for %', v_role;
    end if;
    select to_jsonb(recommendation) into v_before_rec
    from public.recommendations recommendation where id = v_existing_rec;
    perform public.submit_recommendation(v_owner, 'Changed name', 'Changed message', v_existing_rec);
    if (select to_jsonb(recommendation) from public.recommendations recommendation where id = v_existing_rec)
      is distinct from v_before_rec then
      raise exception 'Reusing a submission ID edited a recommendation for %', v_role;
    end if;

    -- New recommendations may create catalogue metadata, never a personal shelf
    -- entry. A supplied owner ID and personal fields must be ignored.
    v_new_rec := gen_random_uuid();
    v_result := public.submit_recommendation(
      v_owner || jsonb_build_object('title', 'RBAC visitor fixture ' || v_role || ' ' || v_run::text),
      'Visitor fixture', null, v_new_rec
    );
    v_new_book := (v_result ->> 'book_id')::uuid;
    if v_new_book = v_book or not exists (
      select 1 from public.books where id = v_new_book
        and reading_status is null and rating is null and review is null and finished_on is null
    ) or not exists (
      select 1 from public.recommendations where id = v_new_rec and book_id = v_new_book
    ) then
      raise exception 'A visitor could add to the personal library for %', v_role;
    end if;
    execute 'reset role';
  end loop;

  execute 'set local role service_role';
  perform public.manage_library('upsert', 'read', v_owner || '{"reading_status":"want_to_read","review":"Updated owner notes"}'::jsonb);
  if not exists (select 1 from public.books where id = v_book
    and reading_status = 'want_to_read' and review = 'Updated owner notes') then
    raise exception 'Owner could not edit a library book';
  end if;
  perform public.manage_library('upsert', 'recommended', v_owner || jsonb_build_object(
    'id', v_existing_rec, 'recommender_name', 'Owner-edited attribution', 'message', 'Owner-edited message'
  ));
  if not exists (select 1 from public.recommendations where id = v_existing_rec and message = 'Owner-edited message') then
    raise exception 'Owner could not edit a recommendation';
  end if;
  perform public.manage_library('delete', 'recommended', jsonb_build_object('id', v_existing_rec));
  if exists (select 1 from public.recommendations where id = v_existing_rec) then
    raise exception 'Owner could not remove a recommendation';
  end if;
  perform public.manage_library('delete', 'read', v_owner);
  if not exists (select 1 from public.books where id = v_book and reading_status is null and review is null) then
    raise exception 'Owner could not remove a library book';
  end if;
  execute 'reset role';
end;
$test$;

rollback;
select 'PASS: anon/authenticated can browse and recommend only; 24 unauthorized operations denied; forged owner fields and recommendation edits blocked; owner add/edit/remove succeeds; fixtures rolled back.' as result;
