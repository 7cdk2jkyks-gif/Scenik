"""Focused disposable PostgreSQL tests. No remote connections or full migration replay."""
import concurrent.futures
import json
import os
from pathlib import Path
import subprocess
import tempfile
import uuid

ROOT = Path(__file__).resolve().parents[1]
BIN = Path(os.environ.get('SCENIK_TEST_PG_BIN', '/usr/local/opt/postgresql@17/bin'))
MIGRATIONS = ROOT / 'supabase/migrations'
checks = []
def ident(): return str(uuid.uuid4())
def literal(value): return "'" + str(value).replace("'", "''") + "'"

with tempfile.TemporaryDirectory(prefix='scenik-intro-pg-') as temp:
    directory = Path(temp)
    socket = directory / 'socket'
    socket.mkdir()
    env = {k: v for k, v in os.environ.items() if not k.startswith('PG')}
    env.update(PGHOST=str(socket), PGPORT='55441', PGUSER='postgres', PGDATABASE='postgres')
    subprocess.run([str(BIN/'initdb'), '-D', str(directory/'data'), '-A', 'trust', '-U', 'postgres', '--no-locale', '-E', 'UTF8'], env=env, check=True, stdout=subprocess.DEVNULL)
    started = False
    try:
        subprocess.run([str(BIN/'pg_ctl'), '-D', str(directory/'data'), '-l', str(directory/'pg.log'), '-o', f"-k {socket} -p 55441 -c listen_addresses=''", '-w', 'start'], env=env, check=True, stdout=subprocess.DEVNULL)
        started = True
        def raw(query):
            return subprocess.run([str(BIN/'psql'), '-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], input=query, text=True, capture_output=True, env=env)
        def sql(query):
            result = raw(query)
            if result.returncode: raise AssertionError(result.stderr)
            return result.stdout.strip()
        def ok(name, condition):
            assert condition, name
            checks.append(name)
            print('PASS ' + name, flush=True)
        def user(email=None, verified=True, anonymous=False):
            uid = ident()
            sql(f"INSERT INTO auth.users VALUES ({literal(uid)},{literal(email or uid+'@example.test')},{'true' if anonymous else 'false'},{'now()' if verified else 'NULL'},NULL);")
            return uid
        def reserve(uid, request, token, mode='planner', hash_value='hash'):
            return f"SELECT reserve_introductory_journey({literal(uid)},{literal(request)},{literal(hash_value)},{literal(mode)},{literal(token)});"
        def status(uid, mark=False):
            return json.loads(sql(f"SELECT introductory_journey_status({literal(uid)},{'true' if mark else 'false'});"))
        def complete(uid, request, token, mode='planner', invalid=False):
            history = dict(id=request, mode=mode, mood='Curious', theme='Forest', requestedExtraMinutes=20 if mode=='planner' else None, requestedDriveMinutes=45 if mode=='surprise' else None, plannedDistanceM=1000, plannedDurationS=600, measuredExtraSeconds=60, destinationPlaceId='place' if mode=='surprise' else None, destinationRegionCode=None, discoveryCountPresented=1, discoveryCountEncountered=None, communitySourceRouteId=None)
            journey = dict(journey_history_id=request, directions={} if invalid else dict(distanceMeters=1000, durationSeconds=600))
            return f"SELECT complete_introductory_journey({literal(uid)},{literal(token)},{literal(json.dumps(history))}::jsonb,{literal(json.dumps(journey))}::jsonb);"
        sql("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE SCHEMA auth; GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role; CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,is_anonymous boolean NOT NULL DEFAULT false,email_confirmed_at timestamptz,phone_confirmed_at timestamptz); CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid $$; CREATE TABLE public.routes(id uuid PRIMARY KEY);")
        # Use actual existing history DDL/RLS and its current persistence function, not a substitute.
        history_sql = (MIGRATIONS/'20260926000100_journey_history_education_state.sql').read_text()
        sql(history_sql[:history_sql.index('-- Only trusted server code')])
        preference_sql = (MIGRATIONS/'20260926000300_preference_model_888.sql').read_text()
        sql("ALTER TABLE journey_history ADD COLUMN preferences jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(preferences)='object');")
        sql(preference_sql[preference_sql.index('CREATE OR REPLACE FUNCTION'):preference_sql.index('ALTER TABLE public.saved_searches')])
        existing = user()
        sql(f"SELECT record_generated_journey('{ident()}','{existing}','planner','Inspired','Foodie',20,NULL,1000,600,60,NULL,NULL,1,NULL,NULL);")
        before = sql("SELECT jsonb_agg(to_jsonb(h)) FROM journey_history h;")
        sql('BEGIN;'+(MIGRATIONS/'20260930000100_introductory_journey.sql').read_text()+'COMMIT;')
        ok('additive migration preserves existing history', before == sql("SELECT jsonb_agg(to_jsonb(h)) FROM journey_history h;"))
        ok('previous successful history is ineligible', not status(existing)['available'])
        ok('anonymous accounts are ineligible', not status(user(anonymous=True))['available'])
        ok('unverified accounts are ineligible', not status(user(verified=False))['available'])
        fresh = user()
        ok('permanent account with no successful history is eligible', status(fresh)['available'])
        ok('transition shown once', status(fresh, True)['showTransition'] and not status(fresh, True)['showTransition'])
        concurrent_offer = user()
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            offers = list(pool.map(lambda _: status(concurrent_offer, True), range(2)))
        ok('concurrent transition claims only show once', sum(x['showTransition'] for x in offers)==1)
        ok('unreserved completion fails closed', 'INTRODUCTORY_RESERVATION_EXPIRED' in raw(f"SELECT complete_introductory_journey('{fresh}',NULL,'{{}}','{{}}');").stderr)
        for mode in ('planner', 'surprise'):
            uid, request, token = user(), ident(), ident()
            ok(mode+' reserves exactly one allowance', json.loads(sql(reserve(uid,request,token,mode)))['kind']=='reserved')
            ok(mode+' unavailable while reserved', not status(uid)['available'])
            invalid = raw(complete(uid,request,token,mode,True))
            ok(mode+' invalid result does not persist or consume', invalid.returncode!=0 and sql(f"SELECT count(*) FROM journey_history WHERE user_id='{uid}';")=='0' and sql(f"SELECT consumed_at IS NULL FROM introductory_journeys WHERE user_id='{uid}';")=='t')
            sql(f"SELECT release_introductory_journey('{uid}','{token}');")
            ok(mode+' failure releases eligibility', status(uid)['available'])
            sql(reserve(uid,request,token,mode)); sql(complete(uid,request,token,mode))
            ok(mode+' success persists and consumes', status(uid)['journeyId']==request and not status(uid)['available'] and sql(f"SELECT count(*) FROM journey_history WHERE user_id='{uid}';")=='1')
            ok(mode+' same request replays saved result', json.loads(sql(reserve(uid,request,ident(),mode)))['kind']=='replay')
            ok(mode+' modified payload cannot replay', json.loads(sql(reserve(uid,request,ident(),mode,'changed')))['kind']=='unavailable')
            ok(mode+' second generation denied', json.loads(sql(reserve(uid,ident(),ident(),mode)))['kind']=='unavailable')
            sql(f"SELECT release_introductory_journey('{uid}','{token}');")
            ok(mode+' lost response release cannot reset consumption', not status(uid)['available'])
            ok(mode+' same journey readable by owner only', bool(sql(f"SELECT read_introductory_journey('{uid}','{request}');")) and not sql(f"SELECT read_introductory_journey('{fresh}','{request}');"))
            sql(f"DELETE FROM auth.users WHERE id='{uid}';")
            ok(mode+' account deletion cascades history and allowance', sql(f"SELECT (SELECT count(*) FROM introductory_journeys WHERE user_id='{uid}')+(SELECT count(*) FROM journey_history WHERE user_id='{uid}');")=='0')
        race = user(); requests=[ident(),ident()]; tokens=[ident(),ident()]
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            claims=list(pool.map(lambda i: json.loads(sql(reserve(race,requests[i],tokens[i],['planner','surprise'][i])))['kind'], range(2)))
        ok('concurrent Plan and Surprise only one reservation', sorted(claims)==['busy','reserved'])
        winner=claims.index('reserved'); old_token=tokens[winner]
        sql(f"UPDATE introductory_journeys SET reserved_until=now()-interval '1 second' WHERE user_id='{race}';")
        new_token=ident(); new_request=ident()
        ok('expired reservation can be retried', json.loads(sql(reserve(race,new_request,new_token)))['kind']=='reserved')
        ok('old worker fenced out after lease takeover', raw(complete(race,requests[winner],old_token,['planner','surprise'][winner])).returncode!=0)
        sql(f"SELECT release_introductory_journey('{race}','{old_token}');")
        ok('stale release cannot release current worker', not status(race)['available'])
        alias1=user('intro.test+first@gmail.com'); alias2=user('introtest+second@googlemail.com')
        aliasrequest=ident(); aliastoken=ident()
        sql(reserve(alias1,aliasrequest,aliastoken))
        ok('verified same mailbox concurrent farming blocked', json.loads(sql(reserve(alias2,ident(),ident())))['kind']=='busy')
        sql(complete(alias1,aliasrequest,aliastoken))
        ok('verified same mailbox previous redemption blocks new allowance', not status(alias2)['available'])
        ok('different mailbox remains eligible', status(user('separate@example.test'))['available'])
        for role in ('anon','authenticated'):
            for action, query in [
                ('read', 'SELECT * FROM introductory_journeys;'),
                ('forge', f"INSERT INTO introductory_journeys(user_id) VALUES('{fresh}');"),
                ('reset', 'UPDATE introductory_journeys SET consumed_at=NULL;'),
                ('delete', 'DELETE FROM introductory_journeys;'),
                ('claim RPC', reserve(fresh,ident(),ident())),
                ('status spoof', f"SELECT introductory_journey_status('{fresh}');"),
                ('replay spoof', f"SELECT read_introductory_journey('{alias1}','{aliasrequest}');"),
                ('finish RPC', complete(fresh,ident(),ident())),
            ]:
                ok(role+' cannot '+action, 'permission denied' in raw(f'SET ROLE {role};'+query).stderr)
        ok('RLS enabled', sql("SELECT relrowsecurity FROM pg_class WHERE oid='introductory_journeys'::regclass;")=='t')
        ok('owner history still visible only to owner', sql(f"SET ROLE authenticated; SET request.jwt.claim.sub='{alias1}'; SELECT count(*) FROM journey_history;")=='1')
        # Focused DeviceCheck outbox/RLS/reconciliation checks, no remote database.
        sql((MIGRATIONS/'20261006000100_introductory_devicecheck.sql').read_text())
        def device_complete(uid, request, token, invalid=False, envelope="encrypted-test-token"):
            base=complete(uid,request,token,invalid=invalid).replace('complete_introductory_journey(', 'complete_introductory_journey_with_device(')
            return base[:-2]+','+(literal(envelope) if envelope else 'NULL')+",'unused');"
        du, dr, dt = user(), ident(), ident()
        sql(reserve(du,dr,dt))
        ok('invalid generation creates no device job', raw(device_complete(du,dr,dt,invalid=True)).returncode!=0 and sql('SELECT count(*) FROM introductory_device_writes;')=='0')
        # Invalid outbox classification rolls back BOTH account consumption and history.
        bad=device_complete(du,dr,dt).replace("'unused'", "'unsafe-raw-error'")
        ok('outbox and account/history completion are atomic', raw(bad).returncode!=0 and sql(f"SELECT consumed_at IS NULL FROM introductory_journeys WHERE user_id='{du}';")=='t' and sql(f"SELECT count(*) FROM journey_history WHERE user_id='{du}';")=='0')
        sql(device_complete(du,dr,dt))
        job=sql('SELECT id FROM introductory_device_writes;')
        ok('success persists one pending encrypted write', sql("SELECT state||':'||classification FROM introductory_device_writes;")=='pending:unused' and not status(du)['available'])
        ok('same account request replays without a second job', json.loads(sql(reserve(du,dr,ident())))['kind']=='replay' and sql('SELECT count(*) FROM introductory_device_writes;')=='1')
        sql(f"DELETE FROM auth.users WHERE id='{du}';")
        ok('account deletion cannot cancel pending device redemption', sql('SELECT count(*) FROM introductory_device_writes;')=='1')
        leases=[ident(),ident()]
        def claim(lease): return sql(f"SELECT id FROM claim_introductory_device_writes(2,'{lease}');")
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            results=list(pool.map(claim,leases))
        ok('concurrent reconcilers claim a job once', sum(bool(x) for x in results)==1)
        oldlease=leases[0 if results[0] else 1]
        sql("UPDATE introductory_device_writes SET lease_until=now()-interval '1 second';")
        lease=ident()
        ok('lost acknowledgement is retryable after lease expiry', claim(lease)==job and sql('SELECT attempts FROM introductory_device_writes;')=='2')
        sql(f"SELECT finish_introductory_device_write('{job}','{oldlease}',NULL);")
        ok('stale worker cannot acknowledge new lease', sql('SELECT state FROM introductory_device_writes;')=='pending')
        sql(f"SELECT finish_introductory_device_write('{job}','{lease}','unavailable');")
        ok('temporary Apple failure preserves encrypted token with backoff', sql("SELECT token_envelope IS NOT NULL AND next_attempt_at>now() AND lease_token IS NULL FROM introductory_device_writes;")=='t')
        sql("UPDATE introductory_device_writes SET next_attempt_at=now();")
        claim(lease)
        sql(f"SELECT finish_introductory_device_write('{job}','{lease}',NULL);")
        ok('confirmed Apple write erases token', sql("SELECT state||':'||(token_envelope IS NULL)::text FROM introductory_device_writes;")=='reconciled:true')
        eu, er, et = user(), ident(), ident()
        sql(reserve(eu,er,et));sql(device_complete(eu,er,et))
        sql("UPDATE introductory_device_writes SET expires_at=now()-interval '1 second' WHERE state='pending';")
        claim(ident())
        ok('expired evidence remains unresolved, never falsely reconciled', sql("SELECT count(*) FROM introductory_device_writes WHERE state='unresolved' AND last_code='expired' AND token_envelope IS NULL;")=='1')
        nu,nr,nt=user(),ident(),ident()
        sql(reserve(nu,nr,nt));sql(device_complete(nu,nr,nt,envelope=None))
        ok('verified fallback without token records unresolved success', sql("SELECT count(*) FROM introductory_device_writes WHERE state='unresolved' AND token_envelope IS NULL;")=='2' and not status(nu)['available'])
        ok('device job contains no account/location foreign keys', sql("SELECT count(*) FROM pg_constraint WHERE conrelid='introductory_device_writes'::regclass AND contype='f';")=='0')
        ok('device outbox RLS enabled', sql("SELECT relrowsecurity FROM pg_class WHERE oid='introductory_device_writes'::regclass;")=='t')
        for role in ('anon','authenticated'):
            for label,query in [
                ('read encrypted evidence','SELECT * FROM introductory_device_writes;'),
                ('forge device state',"INSERT INTO introductory_device_writes(classification,state) VALUES('unknown','unresolved');"),
                ('delete pending jobs','DELETE FROM introductory_device_writes;'),
                ('claim reconciliation jobs',f"SELECT * FROM claim_introductory_device_writes(2,'{ident()}');"),
                ('acknowledge device state',f"SELECT finish_introductory_device_write('{job}','{ident()}',NULL);"),
                ('consume with device evidence',device_complete(user(),ident(),ident())),
            ]:
                ok(role+' cannot '+label,'permission denied' in raw(f'SET ROLE {role};'+query).stderr)
        print(f'ALL {len(checks)} DATABASE CHECKS PASSED')
    finally:
        if started:
            subprocess.run([str(BIN/'pg_ctl'),'-D',str(directory/'data'),'-m','fast','-w','stop'],env=env,check=True,stdout=subprocess.DEVNULL)
