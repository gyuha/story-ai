// 사용: node .forge/checks/check-docs.mjs <trace|schema|mermaid|links>
import fs from 'node:fs'; import path from 'node:path'; import {createRequire} from 'node:module';
const D='docs', F=['README.md','01-requirements.md','02-user-flows.md','03-ai-design.md','04-data-model.md','05-architecture-security.md','06-roadmap.md','07-screens.md'];
const errs=[]; const bad=(c,m)=>{if(!c)errs.push(m)};
const T={}; for(const f of F){const p=path.join(D,f); if(!fs.existsSync(p)){errs.push('없음: '+p);T[f]=''} else T[f]=fs.readFileSync(p,'utf8')}
const ids=s=>new Set(s.match(/F-[A-Z]+-\d+/g)||[]);
const cmd=process.argv[2];
if(cmd==='trace'){
  const defs={}; for(const l of T['01-requirements.md'].split('\n')){const c=l.split('|').map(x=>x.trim()); if(/^F-[A-Z]+-\d+$/.test(c[1]||'')){bad(!defs[c[1]],'중복 정의 '+c[1]);defs[c[1]]={p:c[4],a:c[3]};bad(/^P[123]$/.test(c[4]),c[1]+' 단계 누락');bad((c[3]||'').length>=15,c[1]+' 완료 기준 부실')}}
  const n=Object.keys(defs); bad(n.length>=30,'기능 정의 '+n.length+'개');
  for(const f of F) for(const i of ids(T[f])) bad(defs[i],f+' 미정의 ID '+i);
  const fl=ids(T['02-user-flows.md']), secs=T['06-roadmap.md'].split(/^## /m);
  for(const i of n){bad(fl.has(i),'흐름에 없음 '+i); const s=secs.filter(x=>/^P[123]\b/.test(x)&&ids(x).has(i)).map(x=>x.slice(0,2)); bad(s.length===1&&s[0]===defs[i].p,`로드맵 불일치 ${i}: ${s} vs ${defs[i].p}`)}
  const reqs=[...T['01-requirements.md'].matchAll(/^\| (R\d+) \|.*$/gm)]; bad(new Set(reqs.map(r=>r[1])).size>=10,'원 요구 대응 '+reqs.length);
  for(const r of reqs) bad(ids(r[0]).size>0,r[1]+' 대응 기능 없음');
  console.log('기능',n.length,'요구',reqs.length);
}
if(cmd==='schema'){
  const {DatabaseSync}=await import('node:sqlite'); const sql=[...T['04-data-model.md'].matchAll(/```sql\n([\s\S]*?)```/g)].map(m=>m[1]).join('\n'); bad(sql.length>500,'스키마 없음');
  if(!errs.length){const d=new DatabaseSync(':memory:'); d.exec('PRAGMA foreign_keys=ON'); d.exec(sql); const run=s=>d.exec(s), no=(s,m)=>{let ok=false;try{d.exec(s)}catch{ok=true}bad(ok,m)}, one=s=>Object.values(d.prepare(s).get())[0];
  const t='1767225600000';
  run(`insert into users(id,email,display_name,role,created_at) values('u1','a@x','A','owner',${t}),('u2','b@x','B','member',${t});
   insert into works(id,owner_id,title,created_at,updated_at) values('w1','u1','하나',${t},${t}),('w2','u2','둘',${t},${t});
   insert into volumes(id,work_id,position,title) values('v1','w1',1,'1권'),('v2','w2',1,'1권');
   insert into episodes(id,work_id,volume_id,position,title,content_json,content_text,created_at,updated_at) values('e1','w1','v1',1,'1화','{}','황제의 검은 용',${t},${t}),('e2','w2','v2',1,'1화','{}','황제',${t},${t});
   insert into bible_entries(id,work_id,kind,name,created_at,updated_at) values('b1','w1','character','린',${t},${t}),('b2','w2','character','칼',${t},${t});`);
  run(`insert into bible_facts(id,work_id,entry_id,body,from_episode_id) values('f1','w1','b1','사실','e1'); insert into foreshadows(id,work_id,title,planted_episode_id) values('s1','w1','복선','e1');
   insert into ai_runs(id,user_id,work_id,task,provider,model,prompt_version,status,input_json,cost_micros,created_at) values('a1','u1','w1','draft','p','m','1','succeeded','{}',5,${t});`);
  no(`insert into episodes(id,work_id,volume_id,position,title,content_json,content_text,created_at,updated_at) values('x','w1','v2',9,'x','{}','',${t},${t})`,'다른 작품의 권에 회차 연결됨');
  no(`insert into bible_relations(id,work_id,from_entry_id,to_entry_id,label) values('r','w1','b1','b2','적')`,'다른 작품 인물과 관계 연결됨');
  no(`insert into users(id,email,display_name,role,created_at) values('u3','A@X','C','member',${t})`,'대소문자만 다른 이메일 중복 허용');
  no(`insert into users(id,email,display_name,role,created_at) values('u4','d@x','D','owner',${t})`,'소유자 2명 허용');
  bad(one(`select count(*) from search_index where search_index match '"검은 용"' and work_id='w1'`)===1,'FTS 색인 실패');
  run(`update episodes set content_text='푸른 바다 이야기' where id='e1'`); bad(one(`select count(*) from search_index where search_index match '"검은 용"'`)===0,'FTS 수정 미반영'); bad(one(`select count(*) from search_index where search_index match '"푸른 바다"'`)===1,'FTS 새 글 미반영');
  run(`delete from works where id='w1'`); bad(one(`select count(*) from episodes where work_id='w1'`)+one(`select count(*) from bible_entries where work_id='w1'`)+one(`select count(*) from search_index where work_id='w1'`)===0,'작품 삭제 후 잔여'); bad(one(`select count(*) from episodes where work_id='w2'`)===1,'다른 작품 손상');
  bad(one(`select cost_micros from ai_runs where id='a1' and work_id is null`)===5,'비용 기록 유실');
  bad(d.prepare('PRAGMA foreign_key_check').all().length===0,'FK 위반'); console.log('테이블',one(`select count(*) from sqlite_master where type='table' and name not like 'search_index_%'`))}
}
if(cmd==='mermaid'){
  const r=createRequire((process.env.MERMAID_DIR||'/tmp/mmd')+'/x.js'); const {JSDOM}=r('jsdom'); const w=new JSDOM('').window; globalThis.window=w; globalThis.document=w.document;
  const m=(await import(r.resolve('mermaid').replace(/mermaid\.core\.mjs$|[^/]*$/,'mermaid.core.mjs'))).default; let n=0; const need=['02-user-flows.md','03-ai-design.md','05-architecture-security.md'];
  for(const f of F){const b=[...T[f].matchAll(/```mermaid\n([\s\S]*?)```/g)]; if(need.includes(f))bad(b.length,f+' 도식 없음'); for(const x of b){n++;try{await m.parse(x[1])}catch(e){errs.push(f+': '+String(e.message).slice(0,200))}}} console.log('도식',n);
}
if(cmd==='links'){
  const slug=h=>h.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu,'').replace(/\s/g,'-'); let n=0;
  for(const f of F){bad(!/\b(TODO|TBD|FIXME)\b/.test(T[f]),f+' 미완성 표시'); for(const m of T[f].matchAll(/\]\((?!https?:)([^)#]*)(?:#([^)]+))?\)/g)){n++;const t=m[1]||f; const p=path.join(D,t); if(!fs.existsSync(p)){errs.push(f+' 깨진 링크 '+m[0]);continue} if(m[2])bad([...fs.readFileSync(p,'utf8').matchAll(/^#+ (.*)$/gm)].some(h=>slug(h[1])===decodeURIComponent(m[2])),f+' 깨진 앵커 '+m[0])}}
  for(const f of F.slice(1)) bad(T['README.md'].includes(`(${f})`),'README에 없음 '+f); console.log('링크',n);
}
if(errs.length){console.log(errs.slice(0,40).join('\n'));console.log('FAIL',errs.length);process.exit(1)} console.log('PASS',cmd);
