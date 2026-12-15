export type Spawn = {id:number;at:number;kind:number;x:number;y:number;vx:number;vy:number;life:number};
export type Click = {at:number;x:number;y:number};
const radii=[24,20,24,24,24,25],points=[10,20,50,0,0,0];
export const MAX_ROUND=180000;
function bounce(p:number,v:number,dt:number,lo:number,hi:number){const span=hi-lo;let q=(p-lo+v*dt/1000)%(2*span);if(q<0)q+=2*span;if(q>span)q=2*span-q;return lo+q;}
export function position(s:Spawn,at:number){return {x:bounce(s.x,s.vx,at-s.at,55,1225),y:bounce(s.y,s.vy,at-s.at,200,665)};}
export function practiceSchedule():Spawn[]{const out:Spawn[]=[];for(let at=0;at<MAX_ROUND;){const level=Math.floor(at/15000),weights=[Math.max(30,62-level*5),20+level*3,6,4,4,4+level*2];let roll=Math.random()*weights.reduce((a,b)=>a+b,0),kind=0;while(roll>=weights[kind]&&kind<5){roll-=weights[kind];kind++;}const speed=(kind===1?150:65)+level*18,angle=Math.random()*Math.PI*2;out.push({id:out.length+1,at,kind,x:75+Math.random()*1130,y:215+Math.random()*430,vx:Math.cos(angle)*speed,vy:Math.sin(angle)*speed,life:Math.max(1200,(kind===2?2300:3700)-level*250)});at+=Math.max(550,1700-level*200);}return out;}
export class Round {
 active:Spawn[]=[]; next=0;now=0;deadline=60000;lives=3;score=0;streak=0;ended=false;
 public schedule: Spawn[];

constructor(schedule: Spawn[]) {
    this.schedule = schedule;
}
 multiplier(){return this.streak>=10?2:this.streak>=6?1.5:this.streak>=3?1.2:1;}
 advance(target:number){while(!this.ended){let event=this.deadline;if(this.next<this.schedule.length)event=Math.min(event,this.schedule[this.next].at);for(const s of this.active)event=Math.min(event,s.at+s.life);if(event>target){this.now=target;return;}this.now=event;if(event>=this.deadline){this.ended=true;return;}this.active=this.active.filter(s=>{if(s.at+s.life>event)return true;if(s.kind<=2){this.lives--;this.streak=0;}return false;});if(this.lives<=0){this.lives=0;this.ended=true;return;}if(this.next<this.schedule.length&&this.schedule[this.next].at===event){if(this.active.length<4)this.active.push(this.schedule[this.next]);this.next++;}}}
 hit(e:Click):{s:Spawn;message:string}|undefined{for(let i=this.active.length-1;i>=0;i--){const s=this.active[i],p=position(s,e.at);if(Math.hypot(e.x-p.x,e.y-p.y)>radii[s.kind]+8)continue;this.active.splice(i,1);let message='';if(s.kind===5){this.score=Math.max(0,this.score-15);this.streak=0;message='−15';}else{this.streak++;if(s.kind===3){this.deadline=Math.min(MAX_ROUND,this.deadline+5000);message='+5s';}else if(s.kind===4){this.lives=Math.min(3,this.lives+1);message='+1 life';}else{const pts=Math.round(points[s.kind]*this.multiplier());this.score+=pts;message=`+${pts}`;}}return {s,message};}this.streak=0;return undefined;}
}
