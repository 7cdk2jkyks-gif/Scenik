#!/usr/bin/env python3
"""Replay migrations and exercise contracts in a disposable, socket-only PG17 cluster.

No remote database/credentials are accepted. PG_BIN may name a local PostgreSQL 17
bin directory. Optional outputs contain schema metadata and synthetic test results.
All cluster files are removed and its server stopped, including on test failure.
"""
import argparse
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading

ROOT = Path(__file__).resolve().parents[1]
A = '11111111-1111-4111-8111-111111111111'
B = '22222222-2222-4222-8222-222222222222'
RA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
RB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
RELEASE_HASHES = {
    '20260906000100_sprint_c_subscription_preferences.sql': '803976c53d7968d340a3b165cbbbf6b88e0851332d799ffc8ea6785a8e3375e5',
    '20260906000200_cost_abuse_remediation.sql': '0f44bdae15cee7fae07b7b8d256f6941587cd21c0e8e8111d2d8377a4aac9633',
    '20260908000100_scenik_voice_preference.sql': 'ffe266aec1e0f5f07cb110dbc256e7baade4c51aa2536ee254eef60d4b3e7bb8',
}


def context(user=A, role='authenticated', anonymous=False):
    claims = json.dumps({'sub': user, 'role': role, 'is_anonymous': anonymous})
    return f"SET LOCAL ROLE {role}; SET LOCAL request.jwt.claims = '{claims}';"


def insert(table, user=A, route=RB):
    if table == 'saved_searches':
        return f"INSERT INTO saved_searches(user_id,start_address,end_address) VALUES ('{user}','A','B');"
    if table == 'road_reports':
        return f"INSERT INTO road_reports(user_id,kind,lat,lng) VALUES ('{user}','hazard',0,0);"
    if table == 'route_comments':
        return f"INSERT INTO route_comments(user_id,route_id,body) VALUES ('{user}','{route}','synthetic');"
    raise ValueError(table)


def route_insert(user, route_id, public=True, source='NULL'):
    return f"""INSERT INTO routes(id,user_id,title,mood,theme,start_address,end_address,
      start_lat,start_lng,end_lat,end_lng,is_public,copy_source_route_id)
      VALUES ('{route_id}','{user}','Synthetic','Joyful','Forest','A','B',0,0,1,1,{str(public).lower()},{source});"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--schema-output', type=Path)
    parser.add_argument('--report-output', type=Path)
    args = parser.parse_args()
    binary = Path(os.environ.get('PG_BIN', '/usr/local/opt/postgresql@17/bin'))
    version = subprocess.check_output([str(binary / 'postgres'), '--version'], text=True).strip()
    if not version.startswith('postgres (PostgreSQL) 17.'):
        raise RuntimeError(f'PostgreSQL 17 required: {version}')
    for name, expected in RELEASE_HASHES.items():
        assert hashlib.sha256((ROOT / 'supabase/migrations' / name).read_bytes()).hexdigest() == expected, name
    results = []
    migrations = []
    with tempfile.TemporaryDirectory(prefix='scenik-pg17-') as temporary:
        directory = Path(temporary)
        socket = directory / 'socket'
        socket.mkdir(mode=0o700)
        data = directory / 'data'
        # Ignore all inherited PG connection settings, including production links.
        env = {k: v for k, v in os.environ.items() if not k.startswith('PG')}
        env.update(PGHOST=str(socket), PGPORT='55439', PGUSER='postgres', PGDATABASE='postgres', PGCONNECT_TIMEOUT='10')
        started = False
        try:
            subprocess.run([str(binary / 'initdb'), '-D', str(data), '-A', 'trust', '-U', 'postgres', '--no-locale', '-E', 'UTF8'], check=True, stdout=subprocess.DEVNULL, env=env)
            subprocess.run([str(binary / 'pg_ctl'), '-D', str(data), '-l', str(directory / 'postgres.log'), '-o', f"-k {socket} -p 55439 -c listen_addresses='' -c max_connections=100", '-w', 'start'], check=True, env=env)
            started = True

            def sql(query):
                return subprocess.run([str(binary / 'psql'), '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'], input=query, env=env, text=True, capture_output=True, timeout=60)

            def read(query):
                result = sql(query)
                if result.returncode:
                    raise RuntimeError(result.stderr)
                return result.stdout.strip()

            def test(name, query, expected='', error=None):
                result = sql('BEGIN;' + query + 'ROLLBACK;')
                passed = (result.returncode == 0 and result.stdout.strip() == expected) if error is None else (result.returncode != 0 and error in result.stderr)
                results.append({'name': name, 'passed': passed, 'output': result.stdout.strip(), 'error': result.stderr.strip()})
                print(('PASS ' if passed else 'FAIL ') + name, flush=True)
                return passed

            read("""CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
              CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE SCHEMA auth;
              GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;
              CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,raw_user_meta_data jsonb DEFAULT '{}'::jsonb);
              CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT COALESCE(NULLIF(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
              CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
              CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT auth.jwt()->>'role' $$;""")
            for migration in sorted((ROOT / 'supabase/migrations').glob('*.sql')):
                result = sql('BEGIN;\n' + migration.read_text() + '\nCOMMIT;')
                if result.returncode:
                    raise RuntimeError(f'Migration failed: {migration.name}\n{result.stderr}')
                migrations.append({'name': migration.name, 'sha256': hashlib.sha256(migration.read_bytes()).hexdigest()})
                print('REPLAY ' + migration.name, flush=True)
            read(f"INSERT INTO auth.users(id,email) VALUES ('{A}','a@example.invalid'),('{B}','b@example.invalid');")
            read(route_insert(A, RA) + route_insert(B, RB))
            for table in ['saved_searches', 'road_reports', 'route_comments']:
                test(table + ' owner insert/read', context() + insert(table) + f"SELECT count(*) FROM {table} WHERE user_id='{A}';", '1')
                test(table + ' anonymous JWT denied', context(anonymous=True) + insert(table), error='row-level security')
                test(table + ' anon role denied', context(role='anon') + insert(table), error='permission denied')
                test(table + ' cross-owner/forged user_id denied', context(user=B) + insert(table), error='row-level security')
                test(table + ' service-role insert', context(role='service_role') + insert(table), '')
                own = insert(table)
                test(table + ' ownership reassignment denied', own + context() + f"UPDATE {table} SET user_id='{B}' WHERE user_id='{A}';", error='permission denied' if table == 'route_comments' else 'row-level security')
                if table == 'route_comments':
                    test(table + ' update remains forbidden', own + context() + "UPDATE route_comments SET body='changed';", error='permission denied')
                else:
                    col = 'start_address' if table == 'saved_searches' else 'note'
                    test(table + ' owner update allowed', own + context() + f"UPDATE {table} SET {col}='changed' WHERE user_id='{A}'; SELECT {col} FROM {table} WHERE user_id='{A}';", 'changed')
                    test(table + ' cross-owner update filtered', own + context(user=B) + f"WITH changed AS (UPDATE {table} SET {col}='forged' WHERE user_id='{A}' RETURNING 1) SELECT count(*) FROM changed;", '0')
            read(f"INSERT INTO journey_preferences(user_id,onboarding_version,preferred_extra_time) VALUES ('{A}',1,45),('{B}',1,30);")
            test('preferences owner isolation', context() + 'SELECT count(*) FROM journey_preferences;', '1')
            test('preferences anonymous exclusion', context(anonymous=True) + 'SELECT count(*) FROM journey_preferences;', '0')
            test('preferences owner update', context() + 'UPDATE journey_preferences SET preferred_extra_time=60; SELECT preferred_extra_time FROM journey_preferences;', '60')
            test('preferences ownership reassignment denied', context() + f"UPDATE journey_preferences SET user_id='{B}' WHERE user_id='{A}';", error='row-level security')
            for col, value in [('preferred_extra_time', '15'), ('onboarding_version', '0'), ('preferred_moods', "'[1]'::jsonb"), ('travel_companions', "'[\"a\",\"b\",\"c\",\"d\",\"e\"]'::jsonb"), ('driving_priorities', "jsonb_build_array(repeat('x',3000))")]:
                test('preferences invalid ' + col, context() + f'UPDATE journey_preferences SET {col}={value};', error='violates check constraint')
            test('voice constraint', context() + "UPDATE profiles SET scenik_voice='bad';", error='violates check constraint')
            test('all public tables RLS', "SELECT count(*)||':'||bool_and(relrowsecurity) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r';", '13:true')
            functions = json.loads(read("SELECT json_agg(x) FROM (SELECT p.oid::regprocedure::text AS signature,p.proname,p.prorettype::regtype::text AS result_type FROM pg_proc p WHERE p.pronamespace='public'::regnamespace) x;"))
            for function in functions:
                if function['proname'] in ['apply_revenuecat_subscription_event', 'consume_abuse_operation', 'consume_expensive_operation', 'reserve_route_generation', 'enforce_owned_row_ceiling', 'enforce_owned_route_copy_ceiling']:
                    for role in ['anon', 'authenticated', 'service_role']:
                        test(role + ' EXECUTE ' + function['signature'], f"SELECT has_function_privilege('{role}','{function['signature']}','EXECUTE');", 't' if role == 'service_role' else 'f')
            def rc(event, at, transaction='transaction', status='active', period=None):
                arguments = f"'{event}','{at}'::timestamptz,'{A}'::uuid,'product','entitlement','{transaction}','{status}',now(),now()+interval '1 month',false"
                if period is not None:
                    arguments += f",'{period}'"
                return 'SELECT apply_revenuecat_subscription_event(' + arguments + ');'
            service = context(role='service_role')
            test('RevenueCat legacy callable', service + rc('old', '2026-01-01'), 't')
            test('RevenueCat period persists', service + rc('new', '2026-01-01', period='trial') + "SELECT period_type FROM subscriptions WHERE store_transaction_id='transaction';", 't\ntrial')
            test('RevenueCat stale and duplicate rejected', service + rc('e2', '2026-01-02', period='normal') + rc('e2', '2026-01-02', period='normal') + rc('e1', '2026-01-01', period='trial'), 't\nf\nf')
            test('RevenueCat equal-time order', service + rc('e1', '2026-01-01', period='normal') + rc('e2', '2026-01-01', status='expired', period='normal') + rc('e3', '2026-01-01', period='normal'), 't\nt\nf')
            test('abuse limiter cap', service + "SELECT consume_abuse_operation(repeat('a',64),'account_write',1,60); SELECT consume_abuse_operation(repeat('a',64),'account_write',1,60);", 't\nf')
            test('expensive limiter cap', service + f"SELECT consume_expensive_operation('{A}','route_generation',1,60); SELECT consume_expensive_operation('{A}','route_generation',1,60);", 't\nf')
            test('generation reservation cap', service + f"SELECT reserve_route_generation('{A}',1,false); SELECT reserve_route_generation('{A}',1,false); SELECT reserve_route_generation('{A}',1,true);", 't\nf\nt')
            copy = route_insert(A, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', source=f"'{RB}'")
            copy2 = route_insert(A, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', source=f"'{RB}'")
            test('copied route duplicate rejected', context() + copy + copy2, error='DUPLICATE_CONTENT')
            test('copied route forged owner denied', context(user=B) + copy, error='row-level security')

            # Multiple independent connections contend on the same owner lock.
            for index, (table, attempts, cap) in enumerate([('saved_searches', 60, 50), ('road_reports', 110, 100), ('route_comments', 510, 500)], 3):
                user = f'00000000-0000-4000-8000-{index:012d}'
                read(f"INSERT INTO auth.users(id,email) VALUES ('{user}','concurrency{index}@example.invalid');")
                workers = min(60, attempts)
                barrier = threading.Barrier(workers)
                def attempt(number):
                    if number < workers:
                        barrier.wait(timeout=30)
                    return sql('BEGIN;' + context(user=user) + insert(table, user=user) + 'COMMIT;')
                with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
                    writes = list(pool.map(attempt, range(attempts)))
                stored = int(read(f"SELECT count(*) FROM {table} WHERE user_id='{user}';"))
                succeeded = sum(r.returncode == 0 for r in writes)
                expected_failures = sum('ROW_LIMIT_REACHED' in r.stderr for r in writes)
                passed = stored == cap and succeeded == cap and expected_failures == attempts - cap
                results.append({'name': table + ' concurrent ceiling', 'passed': passed, 'attempts': attempts, 'stored': stored, 'succeeded': succeeded, 'ceiling_rejections': expected_failures})
                print(('PASS ' if passed else 'FAIL ') + f'{table} concurrency: {stored}/{attempts}, cap {cap}', flush=True)

            # Real fixture INSERTs; no trigger bypasses are used anywhere.
            owned = ['profiles', 'routes', 'saved_searches', 'road_reports', 'route_comments', 'route_likes', 'route_ratings', 'route_generations', 'user_badges', 'subscriptions', 'journey_preferences', 'expensive_operation_buckets']
            fixture = ''.join(insert(table) for table in ['saved_searches', 'road_reports', 'route_comments']) + copy
            fixture += f"""INSERT INTO route_comments(user_id,route_id,body) VALUES ('{B}','{RA}','cross-owner interaction');
              INSERT INTO route_likes(user_id,route_id) VALUES ('{A}','{RB}'),('{B}','{RA}');
              INSERT INTO route_ratings(user_id,route_id,rating) VALUES ('{A}','{RB}',5),('{B}','{RA}',4);
              INSERT INTO route_generations(user_id) VALUES ('{A}');
              INSERT INTO subscriptions(user_id,paddle_subscription_id,paddle_customer_id,product_id,price_id) VALUES ('{A}','s1','c1','p','p');
              INSERT INTO expensive_operation_buckets VALUES ('{A}','route_generation',now(),1);
              DELETE FROM auth.users WHERE id='{A}';"""
            counts = ''.join(f"SELECT '{table}:'||count(*) FROM {table} WHERE {'id' if table == 'profiles' else 'user_id'}='{A}';" for table in owned)
            final = f"SELECT count(*) FROM auth.users WHERE id='{B}'; SELECT count(*) FROM routes WHERE id='{RB}'; SELECT count(*) FROM route_comments WHERE route_id='{RA}'; SELECT count(*) FROM route_likes WHERE route_id='{RA}'; SELECT count(*) FROM route_ratings WHERE route_id='{RA}';"
            test('auth deletion cascades all 12 tables including copies; other user survives', fixture + counts + final, '\n'.join(table + ':0' for table in owned) + '\n1\n1\n0\n0\n0')
            queries = {
                'columns': "SELECT table_name,column_name,data_type,udt_name,is_nullable,column_default FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position",
                'functions': "SELECT p.proname,p.proargnames,oidvectortypes(p.proargtypes) AS input_types,p.pronargs,p.pronargdefaults,pg_get_function_result(p.oid) AS result,p.proacl::text AS acl FROM pg_proc p WHERE p.pronamespace='public'::regnamespace ORDER BY p.proname,p.pronargs",
                'foreign_keys': "SELECT conrelid::regclass::text AS table_name,pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE connamespace='public'::regnamespace AND contype='f'",
                'policies': "SELECT tablename,policyname,roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='public' ORDER BY 1,2",
            }
            schema = {key: json.loads(read("SELECT coalesce(json_agg(x),'[]') FROM (" + query + ') x;')) for key, query in queries.items()}
            if args.schema_output:
                args.schema_output.write_text(json.dumps(schema, indent=2) + '\n')
            if args.report_output:
                args.report_output.write_text(json.dumps({'version': version, 'migrations': migrations, 'tests': results}, indent=2) + '\n')
            failures = [result for result in results if not result['passed']]
            print(f'{len(migrations)} migrations; {len(results) - len(failures)}/{len(results)} tests passed', flush=True)
            if failures:
                raise AssertionError(json.dumps(failures, indent=2))
        finally:
            if started:
                subprocess.run([str(binary / 'pg_ctl'), '-D', str(data), '-m', 'fast', '-w', 'stop'], check=True, env=env)
            print('Disposable cluster stopped; removing its directory.', flush=True)


if __name__ == '__main__':
    main()
