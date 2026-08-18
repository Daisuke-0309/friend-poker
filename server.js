const http=require("http"),fs=require("fs"),path=require("path"),WebSocket=require("ws");
const PORT=process.env.PORT||3000,rooms=new Map();
const html=fs.readFileSync(path.join(__dirname,"public","index.html"));
const server=http.createServer((req,res)=>{if(req.url==="/"||req.url==="/index.html"){res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});return res.end(html)}res.writeHead(404);res.end()});
const wss=new WebSocket.Server({server});
const suits=["♠","♥","♦","♣"],ranks=["2","3","4","5","6","7","8","9","10","J","Q","K","A"],rv=Object.fromEntries(ranks.map((r,i)=>[r,i+2]));
const shuffle=a=>a.slice().sort(()=>Math.random()-.5);
function deck(){return shuffle(suits.flatMap(s=>ranks.map(r=>({s,r}))))}
function code(){let c;do c=Math.random().toString(36).slice(2,8).toUpperCase();while(rooms.has(c));return c}
function send(ws,x){if(ws.readyState===1)ws.send(JSON.stringify(x))}
function pub(r){return{code:r.code,players:r.p.map((p,i)=>({id:p.id,name:p.name,chips:p.chips,fold:p.fold,bet:p.bet,host:i===0})),community:r.community,pot:r.pot,turn:r.turn,street:r.street,started:r.started,phase:r.phase,log:r.log.slice(0,40),currentBet:r.currentBet}}
function sync(r){for(const p of r.p)send(p.ws,{type:"state",state:pub(r),you:p.id,hand:p.hand})}
function log(r,x){r.log.unshift(x)}
function active(r){return r.p.filter(p=>!p.fold)}
function nextActive(r){for(let i=1;i<=r.p.length;i++){let n=(r.turn+i)%r.p.length;if(!r.p[n].fold&&r.p[n].chips+pBet(r.p[n])>0){r.turn=n;return}}}
function pBet(p){return p.bet||0}
function everyoneActed(r){let a=active(r);return a.every(p=>p.acted&&p.bet===r.currentBet||p.chips===0)}
function dealStreet(r){
 r.p.forEach(p=>p.acted=false);
 if(r.street===0){r.community.push(r.deck.pop(),r.deck.pop(),r.deck.pop());r.street=1;log(r,"🃏 フロップ公開")}
 else if(r.street===1){r.community.push(r.deck.pop());r.street=2;log(r,"🃏 ターン公開")}
 else if(r.street===2){r.community.push(r.deck.pop());r.street=3;log(r,"🃏 リバー公開")}
 else return showdown(r);
 r.currentBet=0;r.p.forEach(p=>p.bet=0);r.turn=r.p.findIndex(p=>!p.fold&&p.chips>0);sync(r)
}
function startHand(r){
 r.deck=deck();r.community=[];r.pot=0;r.street=0;r.phase="betting";r.currentBet=20;r.turn=0;r.log=[];
 r.p.forEach(p=>{p.fold=false;p.acted=false;p.bet=20;p.chips-=20;p.hand=[r.deck.pop(),r.deck.pop()];r.pot+=20});
 log(r,"🃏 新しいハンド開始");sync(r)
}
function evaluate(cards){
 const groups={};cards.forEach(c=>groups[c.r]=(groups[c.r]||0)+1);
 let nums=[...new Set(cards.map(c=>rv[c.r]))].sort((a,b)=>b-a);
 if(nums.includes(14))nums.push(1);
 let straight=0;for(let i=0;i<=nums.length-5;i++)if(nums[i]-nums[i+4]===4){straight=nums[i];break}
 const flushS=suits.find(s=>cards.filter(c=>c.s===s).length>=5);
 let flush=flushS?cards.filter(c=>c.s===flushS).map(c=>rv[c.r]).sort((a,b)=>b-a):[];
 if(flushS){let u=[...new Set(flush)];if(u.includes(14))u.push(1);for(let i=0;i<=u.length-5;i++)if(u[i]-u[i+4]===4)return[8,u[i]]}
 const quads=Object.entries(groups).filter(x=>x[1]===4).map(x=>rv[x[0]]).sort((a,b)=>b-a);
 if(quads.length)return[7,quads[0],Math.max(...cards.filter(c=>rv[c.r]!==quads[0]).map(c=>rv[c.r]))];
 const trips=Object.entries(groups).filter(x=>x[1]>=3).map(x=>rv[x[0]]).sort((a,b)=>b-a),pairs=Object.entries(groups).filter(x=>x[1]>=2).map(x=>rv[x[0]]).sort((a,b)=>b-a);
 if(trips.length>=2)return[6,trips[0],trips[1]];
 if(trips.length&&pairs.some(x=>x!==trips[0]))return[6,trips[0],Math.max(...pairs.filter(x=>x!==trips[0]))];
 if(flushS)return[5,...flush.slice(0,5)];
 if(straight)return[4,straight];
 if(trips.length){let ks=cards.map(c=>rv[c.r]).filter(x=>x!==trips[0]).sort((a,b)=>b-a);return[3,trips[0],...ks.slice(0,2)]}
 let ps=pairs.slice(0,2);if(ps.length>=2){let k=Math.max(...cards.map(c=>rv[c.r]).filter(x=>!ps.includes(x)));return[2,...ps,k]}
 if(ps.length===1){let ks=cards.map(c=>rv[c.r]).filter(x=>x!==ps[0]).sort((a,b)=>b-a);return[1,ps[0],...ks.slice(0,3)]}
 return[0,...cards.map(c=>rv[c.r]).sort((a,b)=>b-a).slice(0,5)]
}
function best7(cards){let best=null;for(let a=0;a<cards.length;a++)for(let b=a+1;b<cards.length;b++)for(let c=b+1;c<cards.length;c++)for(let d=c+1;d<cards.length;d++)for(let e=d+1;e<cards.length;e++){let v=evaluate([cards[a],cards[b],cards[c],cards[d],cards[e]]);if(!best||v.join(",")>best.join(","))best=v}return best}
function handName(v){return["ハイカード","ワンペア","ツーペア","スリーカード","ストレート","フラッシュ","フルハウス","フォーカード","ストレートフラッシュ"][v[0]]}
function showdown(r){
 r.phase="showdown";let a=active(r),vals=a.map(p=>({p,v:best7(p.hand.concat(r.community))}));vals.sort((x,y)=>{for(let i=0;i<Math.max(x.v.length,y.v.length);i++){let d=(y.v[i]||0)-(x.v[i]||0);if(d)return d}return 0});
 let top=vals.filter(x=>JSON.stringify(x.v)===JSON.stringify(vals[0].v));let share=Math.floor(r.pot/top.length);top.forEach(x=>x.p.chips+=share);log(r,"🏆 "+top.map(x=>x.p.name).join(" / ")+" の勝ち！ "+handName(vals[0].v)+"、+"+share+"チップ");r.started=false;sync(r)
}
function action(ws,a){
 const r=ws.room,p=r?.p.find(x=>x.id===ws.pid);if(!r||!r.started||r.p[r.turn]!==p||p.fold)return;
 const max=r.currentBet;
 if(a==="fold"){p.fold=true;log(r,p.name+" がフォールド")}
 else if(a==="check"){if(p.bet!==max)return send(ws,{type:"error",message:"チェックできません"});p.acted=true;log(r,p.name+" がチェック")}
 else if(a==="call"){let d=Math.min(max-p.bet,p.chips);p.chips-=d;p.bet+=d;r.pot+=d;p.acted=true;log(r,p.name+" がコール")}
 else if(a==="raise"){let target=max+50,d=Math.min(target-p.bet,p.chips);if(d<=0)return;p.chips-=d;p.bet+=d;r.pot+=d;r.currentBet=p.bet;r.p.forEach(x=>{if(x!==p&&!x.fold)x.acted=false});p.acted=true;log(r,p.name+" が50レイズ")}
 if(active(r).length===1)return showdown(r);
 if(everyoneActed(r))return dealStreet(r);
 nextActive(r);sync(r)
}
function join(ws,id,r,name){r.p.push({ws,id,name:String(name||"名無し").slice(0,16),chips:1000,hand:[],fold:false,bet:0,acted:false});ws.room=r;ws.pid=id;send(ws,{type:"joined",you:id,code:r.code});sync(r)}
wss.on("connection",ws=>{let id=Math.random().toString(36).slice(2);ws.on("message",raw=>{let m;try{m=JSON.parse(raw)}catch{return}
 if(m.type==="create"){let r={code:code(),p:[],deck:[],community:[],pot:0,turn:0,street:0,currentBet:0,started:false,phase:"lobby",log:[]};rooms.set(r.code,r);join(ws,id,r,m.name)}
 if(m.type==="join"){let r=rooms.get(String(m.code||"").toUpperCase());if(!r)return send(ws,{type:"error",message:"ルームがありません"});if(r.started)return send(ws,{type:"error",message:"ゲーム中です"});if(r.p.length>=8)return send(ws,{type:"error",message:"満員です"});join(ws,id,r,m.name)}
 if(m.type==="start"){let r=ws.room;if(r?.p[0]?.id===ws.pid&&r.p.length>=2){r.started=true;startHand(r)}}
 if(m.type==="action")action(ws,m.action)
 if(m.type==="next"&&!ws.room?.started&&ws.room?.p[0]?.id===ws.pid)startHand(ws.room)
 });ws.on("close",()=>{for(const r of rooms.values()){let i=r.p.findIndex(p=>p.ws===ws);if(i>=0){r.p.splice(i,1);if(!r.p.length)rooms.delete(r.code);else sync(r);break}}})});
server.listen(PORT,()=>console.log("Poker Holdem server "+PORT));
