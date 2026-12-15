import Phaser from 'phaser';
import './style.css';
import {Round, position, practiceSchedule, MAX_ROUND} from './ranked';
import type {Spawn, Click} from './ranked';

const W = 1280, H = 720;
const isPortrait = () => window.innerHeight > window.innerWidth;
const viewSize = () => isPortrait() ? {width:720,height:1440} : {width:W,height:H};
// Rotate the logical arena without changing server-side distances or scoring.
const toView = (x:number,y:number) => isPortrait() ? {x:y-70,y:x+110} : {x,y};
const toWorld = (x:number,y:number) => isPortrait() ? {x:y-110,y:x+70} : {x,y};
const app = document.querySelector<HTMLElement>('#app')!;
app.style.position = 'relative';
app.style.setProperty('--forest-backdrop', `url("${import.meta.env.BASE_URL}assets/moonlit-forest.png")`);
// Decorative layers are independent of the game arena and never receive input.
const shimmer = document.createElement('div');
shimmer.className = 'title-shimmer';
shimmer.setAttribute('aria-hidden', 'true');
shimmer.style.setProperty('--title-mask', `url("${import.meta.env.BASE_URL}assets/title-shimmer-mask.png")`);
app.appendChild(shimmer);
const ambience = document.createElement('div');
ambience.className = 'fairy-ambience';
ambience.setAttribute('aria-hidden', 'true');
app.appendChild(ambience);
for (let i = 0; i < 72; i++) {
  const fly = document.createElement('span');
  fly.className = 'ambient-firefly';
  fly.style.setProperty('--x', `${Math.random()*100}%`);
  fly.style.setProperty('--y', `${Math.random()*100}%`);
  fly.style.setProperty('--size', `${1+Math.random()*2}px`);
  fly.style.setProperty('--drift-x', `${(Math.random()-.5)*64}px`);
  fly.style.setProperty('--drift-y', `${-12-Math.random()*42}px`);
  fly.style.setProperty('--duration', `${4+Math.random()*7}s`);
  fly.style.setProperty('--delay', `${-Math.random()*10}s`);
  ambience.appendChild(fly);
}
const dustLayer = document.createElement('div');
dustLayer.className = 'fairy-dust-layer';
dustLayer.setAttribute('aria-hidden', 'true');
app.appendChild(dustLayer);
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let lastDust = -Infinity;
function sparkle(e: PointerEvent, burst: boolean) {
  if (reducedMotion.matches) return;
  const bounds = app.getBoundingClientRect();
  for (let i=0; i<(burst?8:2); i++) {
    if (dustLayer.childElementCount >= 90) break;
    const speck = document.createElement('span');
    speck.className = 'cursor-dust';
    speck.textContent = i%3===0 ? '✦' : '·';
    speck.style.left = `${e.clientX-bounds.left}px`;
    speck.style.top = `${e.clientY-bounds.top}px`;
    speck.style.setProperty('--dx', `${(Math.random()-.5)*(burst?65:22)}px`);
    speck.style.setProperty('--dy', `${(Math.random()-.5)*(burst?65:22)+12}px`);
    speck.style.fontSize = `${5+Math.random()*7}px`;
    dustLayer.appendChild(speck);
    window.setTimeout(() => speck.remove(), 850);
  }
}
app.addEventListener('pointermove', e => {
  if (e.pointerType !== 'mouse' || performance.now()-lastDust < 35) return;
  lastDust = performance.now(); sparkle(e,false);
}, {passive:true});
app.addEventListener('pointerdown', e => sparkle(e,true), {passive:true});
const panel = document.createElement('div');
Object.assign(panel.style, { position:'absolute', zIndex:'5', left:'50%', top:'57%', transform:'translate(-50%,-50%)', width:'min(340px, 85%)', padding:'24px', background:'rgba(5,18,43,.94)', border:'1px solid #b9a16c', borderRadius:'14px', color:'#fff1cf', textAlign:'center', fontFamily:'Georgia, serif', boxShadow:'0 8px 40px #0008' });
panel.className='game-panel';
app.appendChild(panel);
const heading = document.createElement('h2');
const detail = document.createElement('p');
const nickname = document.createElement('input');
nickname.placeholder = 'Your fairy nickname';
nickname.maxLength = 20;
nickname.autocomplete = 'off';
Object.assign(nickname.style,{width:'100%',padding:'12px',borderRadius:'8px',border:'1px solid #b9a16c',background:'#10274b',color:'white',fontSize:'16px'});
const play = document.createElement('button');
Object.assign(play.style,{width:'100%',marginTop:'12px',padding:'12px',border:'1px solid #e6c98a',borderRadius:'8px',background:'#a92643',color:'white',fontSize:'17px',cursor:'pointer'});
const note = document.createElement('p');
note.style.fontSize = '13px';
const leaderboardButton = document.createElement('button');
leaderboardButton.textContent = 'Global leaderboard';
Object.assign(leaderboardButton.style, {width:'100%',marginTop:'8px',padding:'10px',border:'1px solid #b9a16c',borderRadius:'8px',background:'#10274b',color:'#fff1cf',cursor:'pointer'});
const board = document.createElement('div');
board.style.display = 'none';
board.style.maxHeight = '160px';
board.style.overflowY = 'auto';
const period = document.createElement('select');
period.className='ranking-period';
for (const [value,label] of [['all','All time'],['weekly','Weekly (UTC)']]) {
 const option = document.createElement('option'); option.value=value; option.textContent=label; period.append(option);
}
const entries = document.createElement('ol');
entries.style.textAlign='left';
const boardStatus=document.createElement('p');
board.append(period,boardStatus,entries);
panel.append(heading, detail, nickname, play, note, leaderboardButton, board);
const API = import.meta.env.VITE_API_URL || 'http://localhost:8080';
type PlayerProfile = {id:string; nickname:string; token?:string};
const localAPI = ['localhost','127.0.0.1'].includes(new URL(API, window.location.href).hostname);
// Scope tokens to this game and API so development and production stay separate.
const sessionKey = 'fairydot.v2.session.' + new URL(API, window.location.href).origin;
let session = read(sessionKey);
async function api(path:string, init:RequestInit = {}) {
 const headers = new Headers(init.headers);
 if (session && !path.startsWith('/leaderboard')) headers.set('Authorization', `Bearer ${session}`);
 const response=await fetch(API+path,{...init,headers,credentials:localAPI?'include':'omit',signal:AbortSignal.timeout(10000)});
 return response;
}
async function loadBoard(){
 entries.replaceChildren(); boardStatus.textContent='Loading rankings…';
 try {
  const response=await api('/leaderboard?period='+period.value);
  if(!response.ok)throw new Error('Leaderboard unavailable');
  const rows=await response.json() as {nickname:string;score:number}[];
  entries.replaceChildren();
  boardStatus.textContent=rows.length?'Verified scores':'No verified scores yet.';
  for(const row of rows){const li=document.createElement('li');li.textContent=`${row.nickname} · ${row.score}`;entries.append(li);}
 } catch {boardStatus.textContent='Leaderboard unavailable. Try again.';}
}
leaderboardButton.onclick=()=>{board.style.display=board.style.display==='none'?'block':'none';if(board.style.display==='block')void loadBoard();};
period.onchange=()=>{void loadBoard();};
async function connectPlayer(name:string):Promise<PlayerProfile>{
 const existing=await api('/players/me');
 if(existing.ok)return await existing.json() as PlayerProfile;
 if(existing.status!==401)throw new Error('Player service unavailable');
 session=''; save(sessionKey,'');
 const response=await api('/players',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({nickname:name})});
 if(!response.ok){const data=await response.json();throw new Error(data.error||'Registration failed');}
 const profile = await response.json() as PlayerProfile;
 if (!profile.token || !/^[a-f0-9]{64}$/.test(profile.token)) throw new Error('Player session unavailable');
 session=profile.token; save(sessionKey,session);
 return profile;
}
function read(key:string) { try { return localStorage.getItem(key) || ''; } catch { return ''; } }
function save(key:string,value:string) { try { localStorage.setItem(key,value); } catch { /* Storage can be disabled. */ } }
nickname.value = read('fairydot.nickname');

const TYPES = [
 {name:'Common',color:0xf06c92,points:10,mark:'✦',radius:24},
 {name:'Swift',color:0x60ccff,points:20,mark:'»',radius:20},
 {name:'Golden',color:0xffdc71,points:50,mark:'★',radius:24},
 {name:'Time',color:0xb6a2ff,points:0,mark:'+',radius:24},
 {name:'Healing',color:0x8af2ce,points:0,mark:'♥',radius:24},
 {name:'Cursed',color:0xff8b32,points:0,mark:'×',radius:25}
];
type Fairy = {view:Phaser.GameObjects.Container; id:number};
type RankedSession = {id:string;schedule:Spawn[]};

class ForestScene extends Phaser.Scene {
 private active = false;
 private bg!:Phaser.GameObjects.Image;
 private hudFrame!:Phaser.GameObjects.Graphics;
 private hearts!:Phaser.GameObjects.Text;
 private round!:Round;
 private started=0;
 private session:RankedSession|null=null;
 private clicks:Click[]=[];
 private lastClick=-35;
 private fairies:Fairy[] = [];
 private hud!:Phaser.GameObjects.Text;
 private player = '';
 constructor(){ super('ForestScene'); }
 preload(){ this.load.image('forest',`${import.meta.env.BASE_URL}assets/moonlit-forest.png`); this.load.image('playForest',`${import.meta.env.BASE_URL}assets/gameplay-forest.png`); }
 create(){
   if(this.textures.exists('forest')){
     this.bg=this.add.image(W/2,H/2,'forest');
     this.fitBackground();
   }
   this.hudFrame=this.add.graphics().setDepth(19).setVisible(false);
   this.hudFrame.fillStyle(0x08152d,.88).fillRoundedRect(335,16,610,98,14);
   this.hudFrame.lineStyle(1.5,0xe1bf79,.9).strokeRoundedRect(335,16,610,98,14);
   this.hud=this.add.text(W/2,30,'',{fontFamily:'Georgia',fontSize:'26px',color:'#fff1cf',align:'center'}).setOrigin(.5,0).setDepth(20).setVisible(false);
   this.hearts=this.add.text(W/2,78,'',{fontFamily:'Arial',fontSize:'25px',color:'#ff5473'}).setOrigin(.5,0).setDepth(20).setVisible(false);
   this.input.on('pointerdown',(p:Phaser.Input.Pointer)=>{
     if(!this.active)return;
     const at=this.clock();this.round.advance(at);if(this.round.ended){this.finish();return;}
     if(at-this.lastClick<35)return;
     const q=toWorld(p.worldX,p.worldY);
     const e={at,x:Math.max(0,Math.min(W,Math.round(q.x))),y:Math.max(0,Math.min(H,Math.round(q.y)))};
     this.lastClick=at;this.clicks.push(e);const hit=this.round.hit(e);if(hit)this.burst(hit.s,hit.message,at);this.syncFairies();this.refreshHud();
   });
   play.onclick=async()=>{
     if(play.disabled)return;
     const name=nickname.value.trim();
     if(name.length<3 || name.length>20){note.textContent='Please enter 3–20 characters.';return;}
     play.disabled=true; note.textContent='Connecting player…';
     this.session=null;
     try {
       const profile=await connectPlayer(name);
       this.player=profile.nickname; nickname.value=profile.nickname;
       const r=await api('/games/start',{method:'POST'});
       if(!r.ok)throw new Error('Ranked round unavailable');
       this.session=await r.json() as RankedSession;
     } catch(e) {
       if(e instanceof Error && e.message.startsWith('Use 3')){note.textContent=e.message;play.disabled=false;return;}
       this.player=name;
     }
     save('fairydot.nickname',this.player);play.disabled=false;board.style.display='none';this.startRound();
   };
   nickname.onkeydown=(e)=>{if(e.key==='Enter')play.click();};
   this.layout();
   window.addEventListener('resize',this.layout);
   this.events.once('shutdown',()=>window.removeEventListener('resize',this.layout));
   this.menu();
   void api('/players/me').then(async r=>{if(r.ok){const profile=await r.json() as PlayerProfile;if(!this.active && !play.disabled){nickname.value=profile.nickname;save('fairydot.nickname',profile.nickname);}}}).catch(()=>{});
 }
private fitBackground() {
    if (this.bg) {
        this.bg.setVisible(false);
    }
}
 private layout=()=>{
   const {width,height}=viewSize();
   if(this.scale.gameSize.width!==width || this.scale.gameSize.height!==height)this.scale.setGameSize(width,height);
   this.fitBackground();
   const portrait=isPortrait();
   const frameWidth=portrait?670:610, frameHeight=portrait?128:98;
   const left=(width-frameWidth)/2;
   this.hudFrame.clear();
   this.hudFrame.fillStyle(0x08152d,.92).fillRoundedRect(left,16,frameWidth,frameHeight,14);
   this.hudFrame.lineStyle(1.5,0xe1bf79,.9).strokeRoundedRect(left,16,frameWidth,frameHeight,14);
   this.hud.setPosition(width/2,portrait?25:30).setFontSize(portrait?30:26);
   this.hearts.setPosition(width/2,portrait?100:78).setFontSize(portrait?28:25);
   if(this.active){this.syncFairies();this.refreshHud();}
 };
 private menu(){
   panel.style.display='block'; heading.textContent='Enter the moonlit forest'; detail.textContent='Catch the fairies before they vanish.'; play.textContent='Play';note.textContent='Play ranked when connected · Offline practice available';nickname.style.display='block';
 }
 private clock(){return Math.min(MAX_ROUND,Math.max(this.round.now,Math.floor(performance.now()-this.started)));}
 private startRound(){
   shimmer.hidden = true;this.clearFairies();this.round=new Round(this.session?.schedule||practiceSchedule());this.started=performance.now();this.clicks=[];this.lastClick=-35;this.active=true;panel.style.display='none';this.hud.setVisible(true);this.hudFrame.setVisible(true);this.hearts.setVisible(true);if(this.bg && this.textures.exists('playForest')){this.bg.setTexture('playForest');app.style.setProperty('--forest-backdrop', `url("${import.meta.env.BASE_URL}assets/gameplay-forest.png")`);this.fitBackground();}this.round.advance(0);this.syncFairies();this.refreshHud();
 }
 private refreshHud(){const g=this.round;this.hud.setText(`Score ${g.score}    Time ${Math.ceil(Math.max(0,g.deadline-g.now)/1000)}s${isPortrait()?'\n':'    '}Streak ${g.streak} · ${g.multiplier()}×`);this.hearts.setText('♥ '.repeat(g.lives)+'♡ '.repeat(3-g.lives)+(this.session?'   Ranked':'   Practice'));}
 private spawn(s:Spawn){
   const t=TYPES[s.kind],r=t.radius;
   const p=toView(s.x,s.y);
   const view=this.add.container(p.x,p.y).setDepth(10);
   // Luminous winged silhouette; the symbol distinguishes each fairy type.
   const g=this.add.graphics();
   for(let i=5;i>0;i--){g.fillStyle(t.color,.035);g.fillCircle(0,0,r+i*4);}
   const left=this.add.graphics(),right=this.add.graphics();
   for(const [wing,side] of [[left,-1],[right,1]] as const){
     wing.fillStyle(t.color,.65);wing.lineStyle(1.4,0xfff5e0,.85);
     wing.beginPath();wing.moveTo(0,0);wing.lineTo(side*r*1.12,-r*1.22);wing.lineTo(side*r*1.35,-r*.64);wing.lineTo(side*r*.92,-r*.12);wing.closePath();wing.fillPath();wing.strokePath();
     wing.fillStyle(t.color,.48);wing.fillEllipse(side*r*.63,r*.28,r*.85,r*.62);
   }
   g.fillStyle(t.color,.9);g.fillEllipse(0,4,r*.55,r*1.1);g.fillStyle(0xfff6df,1);g.fillCircle(0,-r*.37,r*.29);
   const symbol=this.add.text(0,r*.85,t.mark,{fontFamily:'Arial',fontSize:'17px',color:'#ffffff',stroke:'#08152d',strokeThickness:3}).setOrigin(.5);
   view.add([left,right,g,symbol]);
   this.fairies.push({view,id:s.id});
 }
 private clearFairies(){for(const f of this.fairies)f.view.destroy();this.fairies=[];}
 private syncFairies(){const active=this.round.active;this.fairies=this.fairies.filter(f=>{if(active.some(s=>s.id===f.id))return true;f.view.destroy();return false;});for(const s of active){let f=this.fairies.find(f=>f.id===s.id);if(!f){this.spawn(s);f=this.fairies[this.fairies.length-1];}const q=position(s,this.round.now),p=toView(q.x,q.y);f.view.setPosition(p.x,p.y);const flap=.55+.45*Math.abs(Math.sin(this.round.now*.013));(f.view.list[0] as Phaser.GameObjects.Graphics).setScale(flap,1);(f.view.list[1] as Phaser.GameObjects.Graphics).setScale(flap,1);}}
 private burst(s:Spawn,msg:string,at:number){const q=position(s,at),{x,y}=toView(q.x,q.y),t=TYPES[s.kind];
   for(let i=0;i<9;i++){const spark=this.add.circle(x,y,Phaser.Math.FloatBetween(1,2.5),t.color,.95).setDepth(14);const a=i*Math.PI*2/9;this.tweens.add({targets:spark,x:x+Math.cos(a)*45,y:y+Math.sin(a)*45,alpha:0,duration:450,onComplete:()=>{spark.destroy();}});}
   const pop=this.add.text(x,y,msg,{fontFamily:'Georgia',fontSize:'25px',color:'#fff1b8',stroke:'#07162e',strokeThickness:3}).setOrigin(.5).setDepth(15);
   this.tweens.add({targets:pop,y:y-45,alpha:0,duration:650,onComplete:()=>{pop.destroy();}});
 }
 update(){if(!this.active)return;this.round.advance(this.clock());if(this.round.ended){this.finish();return;}this.syncFairies();this.refreshHud();}
 private finish(){
   this.active=false;this.clearFairies();this.hud.setVisible(false);this.hudFrame.setVisible(false);this.hearts.setVisible(false);
   const score=this.round.score;const session=this.session;const events=this.clicks.slice();const endedAt=this.round.now;
   const key='fairydot.best.'+this.player.toLowerCase();const best=Math.max(score,Number(read(key))||0);save(key,String(best));
   panel.style.display='block';heading.textContent='Game over';detail.textContent=`${this.player}, your score: ${score} · Personal best: ${best}`;play.textContent='Play again';note.textContent=session?'Verifying ranked score…':'Local practice score · Not submitted';
   if(session){play.disabled=true;void (async()=>{try{const r=await api('/games/finish',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:session.id,endedAt,events})});if(!r.ok)throw new Error('Not verified');const result=await r.json() as {score:number};note.textContent=`Verified global score: ${result.score}`;if(board.style.display==='block')void loadBoard();}catch{note.textContent='Score not verified. Local best retained.';}finally{play.disabled=false;}})();}
 }

}
new Phaser.Game({type:Phaser.AUTO,width:viewSize().width,height:viewSize().height,parent:'app',transparent: true,scale:{mode:Phaser.Scale.FIT,autoCenter:Phaser.Scale.CENTER_BOTH},scene:[ForestScene]});
