// Los retoques de la malla (mesh-tools.js), las sombras de la textura (unshade.js) y lo que ofrece el panel (retouch.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import {closeHoles,facts,imageSize,patch,pieces,rims,smoothed,weld,withoutPieces} from '../mesh-tools.js';
import {charts,daylight,matches,openness,scatter,skies} from '../unshade.js';
import {fillTop} from '../dense-mesh.js';
import {buildBvh,crossed} from '../bvh.js';
import {TOOLS,factsText} from '../retouch.js';

const near=(a,b,e,what='')=>assert.ok(Math.abs(a-b)<=e,`${what}: ${a}, se esperaba ${b} ± ${e}`);

/** Un piso de n × n celdas de `cell` metros, sin las que diga `skip(x, y)`, a la altura que dé `z(x, y)`. */
function floor(n,cell,{skip=()=>false,z=()=>0}={}){
  const position=[],index=[];
  for(let y=0;y<=n;y+=1)for(let x=0;x<=n;x+=1)position.push(x*cell,y*cell,z(x*cell,y*cell));
  for(let y=0;y<n;y+=1)for(let x=0;x<n;x+=1){
    if(skip(x,y))continue;
    const a=y*(n+1)+x;index.push(a,a+1,a+n+2,a,a+n+2,a+n+1);
  }
  return {position:Float32Array.from(position),index:Uint32Array.from(index)};
}
const joined=(...meshes)=>{
  const position=[],index=[];
  for(const m of meshes){const first=position.length/3;position.push(...m.position);index.push(...Array.from(m.index,v=>v+first));}
  return {position:Float32Array.from(position),index:Uint32Array.from(index)};
};
const moved=(m,x,y,z)=>({...m,position:m.position.map((v,i)=>v+[x,y,z][i%3])});
const areaOf=({position,index})=>{let sum=0;for(let e=0;e<index.length;e+=3){const [a,b,c]=[0,1,2].map(k=>Array.from(position.subarray(index[e+k]*3,index[e+k]*3+3)));
  const u=b.map((v,k)=>v-a[k]),v=c.map((w,k)=>w-a[k]);sum+=Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])/2;}return sum;};

test("los pedazos sueltos se quitan por tamaño y el principal se queda siempre",()=>{
  const m=joined(floor(20,.25),moved(floor(2,.1),1,1,3),moved(floor(4,.25),2,2,4));
  const {to}=weld(m.position);
  assert.equal(pieces(m.position,m.index,to).list.length,3);
  const less=withoutPieces(m.position,m.index,.5);
  assert.equal(less.removed,1);
  near(areaOf({...m,index:less.index}),26,1e-3,'lo que queda');
  assert.equal(withoutPieces(m.position,m.index,100).index.length,20*20*6);
});

test("los huecos se cierran a nivel; los más grandes y la orilla de afuera se quedan",()=>{
  const small=(x,y)=>x>=10&&x<13&&y>=10&&y<12,large=(x,y)=>x>=20&&x<30&&y>=20&&y<30;
  const m=floor(40,.1,{skip:(x,y)=>small(x,y)||large(x,y)});
  const {to}=weld(m.position);
  assert.deepEqual(rims(m.position,m.index,to).list.map(r=>r.edge).sort(),[false,false,true]);
  const done=closeHoles(m.position,m.index,.5);
  assert.equal(done.closed,1);assert.equal(done.left,1);
  const all=Uint32Array.from([...done.index,...done.added.flat()]);
  near(areaOf({position:m.position,index:all}),16-1,1e-4,'superficie');
  assert.equal(closeHoles(m.position,m.index,2).left,0);
  // Cada triángulo nuevo mira hacia arriba, como los de alrededor.
  for(let e=0;e<all.length;e+=3){
    const [a,b,c]=[0,1,2].map(k=>all[e+k]*3),p=m.position;
    assert.ok((p[b]-p[a])*(p[c+1]-p[a+1])-(p[b+1]-p[a+1])*(p[c]-p[a])>-1e-9);
  }
});

test("una muesca en la orilla no es un hueco",()=>{
  const m=floor(30,.1,{skip:(x,y)=>x>=10&&x<20&&y<8});
  assert.equal(closeHoles(m.position,m.index,5).closed,0);
});

test("el parche cubre toda la vuelta, aunque tenga entrantes",()=>{
  const ring=[[0,0,0],[4,0,0],[4,1,0],[1,1,0],[1,4,0],[0,4,0]],list=patch(ring);
  assert.equal(list.length,ring.length-2);
  near(list.reduce((sum,[a,b,c])=>sum+((ring[b][0]-ring[a][0])*(ring[c][1]-ring[a][1])-(ring[b][1]-ring[a][1])*(ring[c][0]-ring[a][0]))/2,0),7,1e-9,'superficie');
});

test("suavizar quita el ruido y no mueve ningún punto más de lo pedido",()=>{
  const rough=(x,y)=>.008*Math.sin(x*41)*Math.cos(y*37),m=floor(60,.05,{z:rough});
  const after=smoothed(m.position,m.index,.01);
  const spread=p=>Math.sqrt(p.reduce((s,v,i)=>i%3===2?s+v*v:s,0)/(p.length/3));
  assert.ok(spread(after)<.6*spread(m.position),spread(after)+' de '+spread(m.position));
  for(let v=0;v<after.length;v+=3)assert.ok(Math.hypot(...[0,1,2].map(k=>after[v+k]-m.position[v+k]))<.0101);
});

test("el tamaño de un JPEG y de un PNG sale de sus primeros bytes",()=>{
  const png=new Uint8Array(33);png.set([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,3,0,0,0,2,0]);
  assert.deepEqual(imageSize(png),[768,512]);
  assert.deepEqual(imageSize(Uint8Array.from([255,216,255,224,0,4,0,0,255,192,0,11,8,1,0,2,0,1,1,17,0])),[512,256]);
});

test("la cuenta da triángulos, superficie, pedazos y huecos",()=>{
  const m=joined(floor(40,.1,{skip:(x,y)=>x>=10&&x<13&&y>=10&&y<12}),moved(floor(2,.1),1,1,3));
  const f=facts({...m,uv:new Float32Array(m.position.length/3*2),parts:[{firstVertex:0,firstTriangle:0,triangles:m.index.length/3,textured:false}],glb:{json:{},bin:new Uint8Array()}});
  assert.equal(f.triangles,m.index.length/3);near(f.area,16-.06+.04,1e-3);assert.equal(f.pieces,2);assert.equal(f.holes.length,1);
  assert.match(factsText({...f,textures:[[8192,5632]],pixel:.0052}),/3,196 triángulos.*8192 × 5632, a 5\.2 mm.*1 hueco.*1 pedazo suelto/);
});

test("una verja con huecos se rellena hasta el piso; un cable no",()=>{
  const [w,h,voxel]=[120,60,.05];
  const run=measured=>{
    const top=new Float32Array(w*h).fill(10),stand=new Uint16Array(w*h).fill(3);
    // Dos celdas de ancho, 5 m de largo y 1.8 m de alto; una de cada cuatro columnas solo se vio por arriba.
    for(let y=30;y<32;y+=1)for(let x=10;x<110;x+=1){top[y*w+x]=46;stand[y*w+x]=x%4&&measured?34:2;}
    return fillTop({top,w,h},voxel,null,null,stand).fill;
  };
  const [fence,cable]=[run(true),run(false)];
  near(fence[30*w+48],46,.01,'verja');near(cable[30*w+48],10,.01,'debajo del cable');
});

test("un poste se rellena hasta el piso; la punta de una hoja, no",()=>{
  const [w,h,voxel]=[80,40,.05],top=new Float32Array(w*h).fill(10),stand=new Uint16Array(w*h).fill(3);
  // Dos cosas de 10 cm de ancho a 5 m de alto: de una se midió casi todo lo que baja, y de la otra solo la punta.
  for(const [x0,seen] of [[20,70],[60,4]])for(let y=20;y<22;y+=1)for(let x=x0;x<x0+2;x+=1){top[y*w+x]=110;stand[y*w+x]=seen;}
  const {fill}=fillTop({top,w,h},voxel,null,null,stand);
  near(fill[20*w+20],110,.01,'el poste');near(fill[20*w+60],10,.01,'debajo de la hoja');
  // Lo bajo se rellena como siempre: ahí no hay cómo dar una sombra larga que no existe.
  for(let y=20;y<22;y+=1)for(let x=60;x<62;x+=1)top[y*w+x]=26;
  near(fillTop({top,w,h},voxel,null,null,stand).fill[20*w+60],26,.01,'lo bajo');
});

/** Un patio de 12 × 12 m con una caja de 3 × 3 × 2 m en medio. */
function yard(){
  const side=(a,b,c,d)=>({position:Float32Array.from([a,b,c,d].flat()),index:Uint32Array.from([0,1,2,0,2,3])});
  const [l,r,t]=[4.5,7.5,2];
  const m=joined(floor(24,.5),side([l,l,t],[r,l,t],[r,r,t],[l,r,t]),side([l,l,0],[r,l,0],[r,l,t],[l,l,t]),side([r,l,0],[r,r,0],[r,r,t],[r,l,t]),
    side([r,r,0],[l,r,0],[l,r,t],[r,r,t]),side([l,r,0],[l,l,0],[l,l,t],[l,r,t]));
  const spots=scatter({...m,uv:new Float32Array(m.position.length/3*2),parts:[{firstVertex:0}]},5000);
  const lifted=spots.point.map((v,i)=>v+spots.normal[i]*.02),bvh=buildBvh(m.position,m.index,new Uint8Array(m.index.length/3));
  const shine=suns=>{const seen=new Map();return (i,s)=>{const k=i*suns.length+s;if(!seen.has(k))seen.set(k,!crossed(bvh,...lifted.subarray(i*3,i*3+3),...suns[s]));return seen.get(k);};};
  return {m,spots,shine};
}
const RAD=Math.PI/180;

test("el sol sale de las sombras de la textura, y cuánto más alumbra que el cielo",()=>{
  const {spots,shine}=yard(),sun=[Math.cos(50*RAD)*Math.sin(200*RAD),Math.cos(50*RAD)*Math.cos(200*RAD),Math.sin(50*RAD)];
  const n=spots.part.length,truth=shine([sun]),ways=skies(20*RAD),sky=openness(spots,ways,shine(ways));
  assert.ok(sky.every(v=>v>.2&&v<=1.0001));
  // Un sol de 4, 3.8 y 3 veces todo el cielo, sobre un piso con manchas.
  const color=new Float32Array(n*3);
  for(let i=0;i<n;i+=1){
    const front=Math.max(0,[0,1,2].reduce((s,k)=>s+spots.normal[i*3+k]*sun[k],0)),stain=.09+.02*Math.sin(spots.point[i*3]*3);
    [4,3.8,3].forEach((r,k)=>color[i*3+k]=stain*(sky[i]+(truth(i,0)?r*front:0)));
  }
  let best=null;
  for(const suns of [()=>skies(8*RAD),()=>skies(2*RAD,best.sun,8*RAD)]){
    const list=suns(),score=matches(spots.point,color,list.length,shine(list)),top=score.reduce((m,v,i)=>v>score[m]?i:m,0);
    best={sun:list[top],score:score[top]};
  }
  assert.ok(best.score>.6,'parecido '+best.score);
  near(Math.acos(Math.min(1,best.sun.reduce((s,v,k)=>s+v*sun[k],0)))/RAD,0,2,'grados hasta el sol');
  const sunny=Float32Array.from({length:n},(_,i)=>truth(i,0)?1:0),light=daylight(spots,color,sunny,sky,sun);
  near(light.usual,3.8,.5,'sol contra cielo');
  near(light.tone[2]/light.tone[0],.75,.05,'tono');
  // Sin sombras, ninguna posición del sol explica los colores.
  const cloudy=Float32Array.from(color,(_,i)=>.3+.02*Math.sin(spots.point[Math.floor(i/3)*3]*3)),list=skies(6*RAD);
  assert.ok(Math.max(...matches(spots.point,cloudy,list.length,shine(list)))<.35);
});

test("cada pedazo de la textura lleva un solo número",()=>{
  const m=joined(floor(3,1),floor(2,1)),c=charts(m.index,m.position.length/3);
  assert.equal(new Set(c.subarray(0,18)).size,1);assert.equal(new Set(c.subarray(18)).size,1);assert.notEqual(c[0],c[20]);
});

test("cada herramienta trae sus medidas y sale escogida una de ellas",()=>{
  for(const [key,{name,ask,help,choices,usual}] of Object.entries(TOOLS)){
    assert.ok(name&&ask&&help&&choices.every(([value,text])=>value>0&&text),key);
    assert.ok(choices.some(([value])=>value===usual),key);
  }
});
