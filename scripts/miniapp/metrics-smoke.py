"""Synthetic, isolated metrics endpoint verification; never touches an existing depot."""
from pathlib import Path
import json, os, sqlite3, tempfile, time, uuid
from smoke import command, request, expect, cleanup_case

def variant(user, key='generation-cadence-v2'):
    h=2166136261
    for c in key+':'+user: h=((h^ord(c))*16777619)&0xffffffff
    h=((h^(h>>16))*0x85ebca6b)&0xffffffff
    h=((h^(h>>13))*0xc2b2ae35)&0xffffffff
    h^=h>>16
    return 'control' if h%2==0 else 'short'

def run():
    image=os.environ.get('MINIAPP_TEST_IMAGE','645-trailbase:miniapp')
    container='645-metrics-'+uuid.uuid4().hex[:8]
    with tempfile.TemporaryDirectory(prefix='645-metrics-') as folder:
        try:
            command('docker','run','-d','--name',container,'-p','127.0.0.1::4000','-v',f'{folder}:/app/traildepot','-e','BACKFILL_ON_STARTUP=false','-e','AIT_ENABLED=true','-e','AIT_ALLOW_DEV_IDENTITY=true','-e','AIT_BOTS_ENABLED=false','-e','AIT_TEST_ADS=true',image)
            base='http://127.0.0.1:'+command('docker','port',container,'4000/tcp').rsplit(':',1)[1]
            for _ in range(100):
                try:
                    if request(base,'/api/healthcheck')[0]==200: break
                except OSError: pass
                time.sleep(.2)
            else: raise AssertionError('startup failed')
            status,data=request(base,'/api/app/v1/session/bootstrap',{'anonymousHash':'dev-anon-'+uuid.uuid4().hex});expect(status,200,'bootstrap')
            auth={'Authorization':'Bearer '+data['authTokens']['authToken'],'CSRF-Token':data['authTokens']['csrfToken']}
            arm=variant(data['user']['id'])
            policy='generation-cadence-v2/'+arm+(':device:3-3:3-12' if arm=='control' else ':device:1-3:2-8')
            props=dict(placement='generation_continue',format='rewarded',policy=policy,flow_id='flow',outcome='',entry_point='continuation',app_version='1.6.0',session_id='synthetic',event_id='synthetic-1')
            event=dict(eventName='experiment_exposed',eventPayload=props,clientCreatedAt=int(time.time()*1000))
            payload={'events':[event]}
            expect(request(base,'/api/app/v1/metrics',payload)[0],401,'auth required')
            expect(request(base,'/api/app/v1/metrics',payload,auth)[0],200,'record')
            expect(request(base,'/api/app/v1/metrics',payload,auth)[0],200,'deduplicate retry')
            with sqlite3.connect(Path(folder)/'data/analytics.db') as db:
                assert db.execute('SELECT count(*) FROM events').fetchone()[0]==1
                assert db.execute('SELECT source FROM events').fetchone()[0]==arm
                for f in ['11-generation-ab-funnel.sql','12-generation-ab-retention.sql']:
                    # Queries run from main with analytics attached, as in the editor.
                    with sqlite3.connect(':memory:') as query:
                        query.execute('ATTACH DATABASE ? AS analytics',(str(Path(folder)/'data/analytics.db'),))
                        query.execute((Path(__file__).resolve().parents[2]/'services/trailbase/sql'/f).read_text()).fetchall()
            purchase=json.loads(json.dumps(payload))
            purchase['events'][0]['eventName']='purchase_entered'
            purchase['events'][0]['eventPayload'].update(placement='ad_free_purchase',format='non_consumable',policy='purchase-v1',flow_id='checkout',event_id='purchase-1')
            expect(request(base,'/api/app/v1/metrics',purchase,auth)[0],200,'purchase metric')
            expect(request(base,'/api/app/v1/metrics',purchase,auth)[0],200,'purchase dedup')
            with sqlite3.connect(Path(folder)/'data/analytics.db') as db:
                assert db.execute("SELECT count(*) FROM events WHERE name='purchase_entered'").fetchone()[0]==1

            for name in ['purchase_link_viewed','purchase_link_clicked','purchase_info_viewed','purchase_cta_viewed','purchase_button_clicked']:
                purchase['events'][0]['eventName']=name
                purchase['events'][0]['eventPayload']['event_id']=name+'-1'
                expect(request(base,'/api/app/v1/metrics',purchase,auth)[0],200,name)
                expect(request(base,'/api/app/v1/metrics',purchase,auth)[0],200,name+' dedup')
                with sqlite3.connect(Path(folder)/'data/analytics.db') as db:
                    assert db.execute('SELECT count(*) FROM events WHERE name=?',(name,)).fetchone()[0]==1
            purchase['events'][0]['eventName']='completed'
            expect(request(base,'/api/app/v1/metrics',purchase,auth)[0],400,'purchase cannot impersonate ad completion')
            journey=json.loads(json.dumps(payload))
            journey['events'][0]['eventName']='journey_generation_finished'
            journey['events'][0]['eventPayload'].update(placement='app_journey',format='product',policy='journey-v1',flow_id='generate',event_id='journey-1',outcome='ticket')
            expect(request(base,'/api/app/v1/metrics',journey,auth)[0],200,'journey metric')
            for name,point,outcome in [
                ('after_attendance_viewed','attendance_free',''),
                ('after_attendance_clicked','attendance_choice',''),
                ('results_prompt_viewed','saved','generator'),
                ('results_prompt_clicked','saved','live'),
                ('first_generation_copy_viewed','generator','control'),
                ('first_generation_copy_clicked','generator','six_numbers'),
                ('round_combination_saved','saved','1252'),
                ('round_result_viewed','saved','1252'),
            ]:
                journey['events'][0].update(eventName=name)
                journey['events'][0]['eventPayload'].update(entry_point=point,outcome=outcome,event_id=name)
                expect(request(base,'/api/app/v1/metrics',journey,auth)[0],200,name)
            delayed_at = int(time.time()*1000) - 11*60000
            journey['events'][0].update(clientCreatedAt=delayed_at)
            journey['events'][0]['eventPayload']['event_id']='delayed-view'
            stale=json.loads(json.dumps(journey['events'][0]))
            stale['clientCreatedAt'] -= 8*86400000
            stale['eventPayload']['event_id']='stale-view'
            expect(request(base,'/api/app/v1/metrics',{'events':[stale,journey['events'][0]]},auth)[0],200,'isolated late events')
            with sqlite3.connect(Path(folder)/'data/analytics.db') as db:
                assert db.execute("SELECT client_at FROM events WHERE request_id='delayed-view'").fetchone()==(delayed_at,)
                assert db.execute("SELECT count(*) FROM events WHERE request_id='stale-view'").fetchone()==(0,)
            journey['events'][0]['eventPayload']['outcome']='unbounded-value'
            expect(request(base,'/api/app/v1/metrics',journey,auth)[0],400,'round allowlist')
            journey['events'][0]['eventName']='completed'
            expect(request(base,'/api/app/v1/metrics',journey,auth)[0],400,'journey cannot impersonate ad completion')
            wrong=json.loads(json.dumps(payload));wrong['events'][0]['eventPayload']['policy']='wrong'
            expect(request(base,'/api/app/v1/metrics',wrong,auth)[0],400,'policy validation')
            wrong=json.loads(json.dumps(payload));wrong['events'][0]['eventPayload']['secret']='not-allowed'
            expect(request(base,'/api/app/v1/metrics',wrong,auth)[0],400,'payload allowlist')
            status,public=request(base,'/api/records/v1/events',headers=auth)
            assert status in (400,401,403,404) or public is None, f'unexpected public records response: {status}'
            status,ctx=request(base,'/api/app/v1/lotto/round-context')
            expect(status,200,'round context')
            assert ctx['uxWeek']['startsAt'] in (None,1798470000000) and len(ctx['uxWeek']['active'])==11
            start=ctx['serverTime']-1000
            # Only the disposable synthetic depot is attached here.
            command('docker','exec',container,'bun','-e',"""
import {Database} from 'bun:sqlite';
const db=new Database('/app/traildepot/data/main.db');
db.query('UPDATE ait_lotto_ux_week SET starts_at=? WHERE id=1').run(Number(process.argv[1]));
db.close();
""",str(start))
            status,ctx=request(base,'/api/app/v1/lotto/round-context')
            assert ctx['uxWeek']['startsAt']==start, (ctx['uxWeek'],start)
            ux='/api/app/v1/metrics/ux'
            exposure=dict(test='first_save',source='eligible',cadence=arm,at=ctx['serverTime'],elapsed=0,id='one',round=ctx['targetRound'])
            activity=dict(test='activity',source='ad_impression',cadence=arm,at=ctx['serverTime'],elapsed=0,id='two')
            ux_payload=dict(version='test',revision=1,events=[exposure,activity])
            expect(request(base,ux,ux_payload)[0],401,'UX auth')
            expect(request(base,ux,{**ux_payload,'events':[{**exposure,'numbers':[1,2]}]},auth)[0],400,'UX reject raw payload')
            for _ in range(2):
                expect(request(base,ux,ux_payload,auth)[0],200,'UX accepted and deduplicated')
            with sqlite3.connect(Path(folder)/'data/main.db') as db:
                db.execute('ATTACH DATABASE ? AS analytics',(str(Path(folder)/'data/analytics.db'),))
                exported=db.execute((Path(__file__).resolve().parents[2]/'services/trailbase/sql/15-ux-week-export.sql').read_text()).fetchall()
                assert len(exported)==2
                first=json.loads(exported[0][0])
                assert first['visitor']=='1' and first['params']['ux_arm']==('control' if variant(data['user']['id'],'first_save_split_v1')=='control' else 'treatment')
                assert data['user']['id'] not in exported[0][0] and 'draw_round' not in first['params']
            # Pending registrations are account- and round-specific. The fixture runs without a message provider.
            status,other=request(base,'/api/app/v1/session/bootstrap',{'anonymousHash':'dev-anon-'+uuid.uuid4().hex})
            expect(status,200,'second account')
            target=ctx['targetRound']
            command('docker','exec',container,'bun','-e',"""
import {Database} from 'bun:sqlite';
const db = new Database('/app/traildepot/data/main.db');
const [me,other,round] = JSON.parse(process.argv[1]);
const insert = db.query('INSERT INTO ait_lotto_result_watches(user_id,round,created_at) VALUES (?,?,?)');
for (const [owner, draw] of [[me,round],[me,round-1],[other,round]]) {
  insert.run(Buffer.from(owner,'base64url'), draw, Date.now());
}
db.close();
""",json.dumps([data['user']['id'],other['user']['id'],target]))
            cancel='/api/app/v1/notifications/cancel-watch'
            expect(request(base,cancel,{'round':target})[0],401,'cancel requires auth')
            for _ in range(2):
                expect(request(base,cancel,{'round':target},auth)[0],200,'cancel is idempotent')
            def registrations():
                return json.loads(command('docker','exec',container,'bun','-e',"""
import {Database} from 'bun:sqlite';
const db = new Database('/app/traildepot/data/main.db',{readonly:true});
const rows = db.query("SELECT round,user_id FROM ait_lotto_result_watches ORDER BY round").all();
console.log(JSON.stringify(rows.map(r=>[r.round, Buffer.from(r.user_id).toString("base64url")])));
db.close();
"""))
            remaining=registrations()
            assert remaining==[[target-1,data['user']['id']],[target,other['user']['id']]], [(r,owner==data['user']['id'],owner==other['user']['id']) for r,owner in remaining]
            command('docker','exec',container,'bun','-e',"""
import {Database} from 'bun:sqlite';
const db = new Database('/app/traildepot/data/main.db');
const draw = Number(process.argv[1]);
const date = new Date(1039258800000+(draw-1)*604800000+32400000).toISOString().slice(0,10);
db.query("INSERT INTO lotto_draw_results(round,draw_date,draw_number_1,draw_number_2,draw_number_3,draw_number_4,draw_number_5,draw_number_6,bonus_number) VALUES (?,?,1,2,3,4,5,6,7)").run(draw,date);
db.close();
""",str(target-1))
            expect(request(base,cancel,{'round':target-1},auth)[0],409,'announced results cannot be cancelled')
            expect(request(base,'/api/app/v1/session/withdraw',{},auth)[0],200,'withdrawal')
            assert registrations()==[[target,other['user']['id']]]
            with sqlite3.connect(Path(folder)/'data/analytics.db') as db:
                assert db.execute('SELECT count(*) FROM events').fetchone()[0]==0
            print('metrics auth, cohort, retry deduplication, private database, SQL, watch isolation, result cutoff and withdrawal passed')
        finally: cleanup_case(container,folder,image)
if __name__=='__main__': run()
