# Dry runs: test a migration on the live database without saving anything

Each `dry_run_0XX_*.sql` script applies one migration, checks it with fake
accounts and teams against the real data, and then **undoes everything**.

How "undo" is guaranteed: the whole script is one `do $dryrun$ ... $dryrun$`
block that always ends with a deliberate error. When a block fails, Postgres
rolls back every change made inside it — the migration, the fake accounts,
everything. This holds even if a check fails halfway or the editor misbehaves.

## How to run one

1. Supabase dashboard → the **Course-Builder** project → **SQL Editor** → New query.
2. Paste the whole contents of one script and press **Run**.
   - Supabase may warn that the query is destructive (it contains `drop policy`).
     That is expected: confirm. The drop is undone with everything else.
3. You get a **red error**. That is the expected result. Its message starts with
   `DRY RUN FINISHED: N check(s) failed. NOTHING WAS SAVED` followed by
   `PASS` / `FAIL` / `INFO` lines.
4. If the red error says something else (no `DRY RUN FINISHED`), the migration
   itself failed. Nothing was saved either; copy the message and share it.

Run them at a quiet time: while a script runs (a second or two), the tables it
changes are briefly locked.

Order: `027`, then `028`, then `029`. Each script stands on its own.

## After a dry run

Nothing to clean up. To double-check, this should return no rows:

```sql
select slug from public.groups where slug like 'dry-run-%';
```

## Changing a migration

The scripts are generated. After editing a migration, rebuild them:

```
python apps/course-builder/supabase/dry-runs/build.py
```
