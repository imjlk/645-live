"""Check the shipped entrypoint and interrupted requests in a disposable, offline container."""
import os
import subprocess
import time
import uuid

from smoke import command

IMAGE = os.environ.get('MINIAPP_TEST_IMAGE', '645-trailbase:miniapp')
NAME = '645-recovery-' + uuid.uuid4().hex[:10]


def inside(script):
    return subprocess.run(
        ['docker', 'exec', '-i', NAME, 'bun', '-'], input=script,
        text=True, check=True, timeout=40, stdout=subprocess.PIPE,
    ).stdout.strip()


def ready():
    for _ in range(80):
        if command('docker', 'inspect', '-f', '{{.State.Running}}', NAME) != 'true':
            raise AssertionError('TrailBase exited during startup')
        if inside('console.log(await fetch("http://127.0.0.1:4000/api/healthcheck").then(r=>r.status).catch(()=>0))') == '200':
            return
        time.sleep(.25)
    raise AssertionError('TrailBase did not become healthy')


def run():
    command('docker', 'run', '-d', '--network', 'none', '--name', NAME,
            '-e', 'BACKFILL_DRAWS=false', '-e', 'BACKFILL_STORES=false',
            '-e', 'BACKFILL_ON_STARTUP=true', '-e', 'BACKFILL_STRICT=true',
            '-e', 'AIT_BOTS_ENABLED=false', '-e', 'RUNTIME_THREADS=8', IMAGE)
    try:
        ready()
        # Use non-contiguous rounds. The latest round and the number of rows differ.
        inside("""
import {Database} from 'bun:sqlite';
const db = new Database('/app/traildepot/data/main.db', {create:false});
db.exec(`INSERT INTO lotto_draw_results
 (round,draw_date,draw_number_1,draw_number_2,draw_number_3,draw_number_4,draw_number_5,draw_number_6,bonus_number)
 VALUES (1,'2002-12-07',1,2,3,4,5,6,7), (3,'2002-12-21',1,2,13,24,35,42,43);
 DELETE FROM lotto_draw_ac_stats WHERE round=1;
 UPDATE lotto_number_stats SET draw_count=0;
 DELETE FROM lotto_number_pair_stats;`);
db.close();
""")
        command('docker', 'restart', '--time', '5', NAME)
        ready()
        logs = command('docker', 'logs', NAME)
        assert '[reconcile] rebuilt=true latest_round=3 draw_count=2' in logs
        report = command('docker', 'exec', NAME, 'bun', '/app/traildepot/scripts/reconcile-lotto-stats.ts')
        assert '[reconcile] rebuilt=false latest_round=3 draw_count=2' in report
        print(inside("""
import assert from 'node:assert/strict';
import {Database} from 'bun:sqlite';
const db = new Database('/app/traildepot/data/main.db',{create:false});
const one = sql => db.query(sql).values()[0][0];
assert.equal(one('SELECT sum(draw_count) FROM lotto_number_stats'),12);
assert.equal(one('SELECT sum(pair_count) FROM lotto_number_pair_stats'),30);
assert.equal(one('SELECT count(*) FROM lotto_draw_ac_stats'),2);
assert.equal(one('SELECT sum(combined_count) FROM lotto_bonus_number_stats'),14);

const base='http://127.0.0.1:4000/api/app/v1/lotto/';
const read = async path => {
  const response=await fetch(base+path,{signal:AbortSignal.timeout(5000)});
  assert.equal(response.status,200);
  return response;
};
const {targetRound}=await (await read('round-context')).json();
// A full set of pairs gives us a real, streaming activity response.
const insert=db.prepare('INSERT INTO lotto_activity_pairs VALUES(?,?,?,?,1)');
db.transaction(()=>{
  for(const source of ['generated','scanned'])
    for(let a=1;a<45;a++) for(let b=a+1;b<=45;b++) insert.run(source,targetRound,a,b);
})();
db.close();
const activity='activity?period=round';
assert.ok((await (await read(activity)).arrayBuffer()).byteLength>32768);
// Leaving the activity page must not affect the next screen or other users.
const response=await read(activity);
await response.body.cancel();
await Bun.sleep(300);
for (let i=0;i<8;i++)
  assert.equal((await (await read('round-context')).json()).targetRound,targetRound);
assert.ok((await (await read(activity)).arrayBuffer()).byteLength>32768);
console.log('Boot, stats repair, repeat run and post-cancellation requests passed');
"""))
    finally:
        subprocess.run(['docker', 'rm', '-f', '-v', NAME], capture_output=True, check=True)


if __name__ == '__main__':
    run()
