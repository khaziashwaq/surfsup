// Makes public/shark.glb from a sculpted tiger shark (see the README's credits): one light mesh with one picture, nose
// towards +z, back up, in metres. Needs, outside this project, what build-props.mjs needs.
// node build-shark.mjs in.glb out.glb triangles textureSize
import {NodeIO,Document} from '@gltf-transform/core'
import {ALL_EXTENSIONS} from '@gltf-transform/extensions'
import {quantize,textureCompress} from '@gltf-transform/functions'
import {MeshoptSimplifier} from 'meshoptimizer'
import sharp from 'sharp'
const [,,inp,out,tris,size]=process.argv
const LENGTH=3.7 // metres, a fair-sized grown tiger shark
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS)
const doc=await io.read(inp)
await MeshoptSimplifier.ready
const mul=(m,[x,y,z],w)=>[0,1,2].map(i=>m[i]*x+m[4+i]*y+m[8+i]*z+w*m[12+i])
const pieces=[]
for(const n of doc.getRoot().listNodes()){const mesh=n.getMesh();if(!mesh)continue;const m=n.getWorldMatrix()
 for(const p of mesh.listPrimitives()){const P=p.getAttribute('POSITION'),U=p.getAttribute('TEXCOORD_0'),I=p.getIndices(),mat=p.getMaterial(),e=[]
  const pos=[],uv=[];for(let i=0;i<P.getCount();i++){pos.push(...mul(m,P.getElement(i,e),1));if(U)uv.push(...U.getElement(i,[]));else uv.push(0,0)}
  pieces.push({name:n.getName(),mat,skin:!!mat.getBaseColorTexture(),tone:mat.getBaseColorFactor(),pos,uv,index:I?[...I.getArray()]:pos.filter((_,i)=>i%3===0).map((_,i)=>i)})}}
// Which way is it lying? The longest side is its length.
const lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];for(const p of pieces)for(let i=0;i<p.pos.length;i++){lo[i%3]=Math.min(lo[i%3],p.pos[i]);hi[i%3]=Math.max(hi[i%3],p.pos[i])}
const dim=hi.map((h,i)=>h-lo[i]),k=LENGTH/dim[2];console.log('size',dim.map(d=>d.toFixed(1)))
if(dim[2]<Math.max(dim[0],dim[1]))throw Error('not lying along z')
// The mouth, and so the teeth, are at the front.
const teeth=pieces.filter(p=>!p.skin);const mz=teeth.flatMap(p=>p.pos.filter((_,i)=>i%3===2)).reduce((a,b,_,l)=>a+b/l.length,0)
const flip=mz<(lo[2]+hi[2])/2?-1:1
const mid=lo.map((l,i)=>(l+hi[i])/2)
const tex=pieces.find(p=>p.skin).mat.getBaseColorTexture()
const {data,info}=await sharp(tex.getImage()).removeAlpha().raw().toBuffer({resolveWithObject:true})
let white=[0,0],dark=[0,0],w0=-1,d0=1e9;for(let y=8;y<info.height-8;y+=4)for(let x=8;x<info.width-8;x+=4){const i=(y*info.width+x)*info.channels,l=data[i]+data[i+1]+data[i+2];if(l>w0){w0=l;white=[x/info.width,y/info.height]}if(l<d0){d0=l;dark=[x/info.width,y/info.height]}}
const P=[],U=[],I=[]
const skin=pieces.filter(p=>p.skin).reduce((a,p)=>a+p.index.length/3,0),rest=teeth.reduce((a,p)=>a+p.index.length/3,0)
for(const p of pieces){
 const pos=new Float32Array(p.pos.map((v,i)=>(v-mid[i%3])*k*(i%3===1?1:flip)))
 const eye=!p.skin&&!/tooth/i.test(p.mat.getName())
 // The same corner is there once for every face: join them, but not across a seam in the picture.
 const seen=new Map(),map=[],q=[],t=[];for(let i=0;i<pos.length/3;i++){const uv=p.skin?[p.uv[i*2],p.uv[i*2+1]]:eye?dark:white;const key=[...pos.subarray(i*3,i*3+3)].map(v=>Math.round(v*2e4)).join()+(p.skin?','+uv.map(v=>Math.round(v*4096)).join():'');let j=seen.get(key);if(j===undefined){j=q.length/3;seen.set(key,j);q.push(pos[i*3],pos[i*3+1],pos[i*3+2]);t.push(...uv)}map.push(j)}
 const index=new Uint32Array(p.index.map(i=>map[i])),want=Math.round(+tris*(p.skin?.86*(p.index.length/3)/skin:eye?.02:.10*(p.index.length/3)/rest))*3
 const [less,err]=MeshoptSimplifier.simplifyWithAttributes(index,new Float32Array(q),3,new Float32Array(t),2,[.35,.35],null,Math.min(want,index.length),1,p.skin?[]:['Permissive'].filter(()=>false))
 const base=P.length/3,use=new Map();for(const i of less){let j=use.get(i);if(j===undefined){j=use.size;use.set(i,j);P.push(q[i*3],q[i*3+1],q[i*3+2]);U.push(t[i*2],t[i*2+1])}I.push(base+j)}
 console.log(p.name,p.mat.getName(),p.skin?'skin':eye?'eye':'teeth',index.length/3,'->',less.length/3,'err',err.toFixed(4))}
// Smooth across seams: every corner in the same place faces the same way.
const at=new Map(),key=i=>P.slice(i*3,i*3+3).map(v=>Math.round(v*5e3)).join();const N=new Float32Array(P.length)
for(let f=0;f<I.length;f+=3){const [a,b,c]=[I[f],I[f+1],I[f+2]].map(i=>P.slice(i*3,i*3+3)),u=b.map((v,i)=>v-a[i]),v=c.map((x,i)=>x-a[i]),n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];for(let j=0;j<3;j++){const kk=key(I[f+j]),s=at.get(kk)??[0,0,0];n.forEach((x,i)=>s[i]+=x);at.set(kk,s)}}
for(let i=0;i<P.length/3;i++){const s=at.get(key(i)),l=Math.hypot(...s);N.set(l>1e-12?s.map(x=>x/l):[0,1,0],i*3)}
const d=new Document(),buf=d.createBuffer()
const pic=d.createTexture('skin').setImage(tex.getImage()).setMimeType(tex.getMimeType())
const mat=d.createMaterial('shark').setBaseColorTexture(pic).setMetallicFactor(0).setRoughnessFactor(.5)
const acc=(t,a)=>d.createAccessor().setType(t).setArray(a).setBuffer(buf)
const prim=d.createPrimitive().setAttribute('POSITION',acc('VEC3',new Float32Array(P))).setAttribute('NORMAL',acc('VEC3',N)).setAttribute('TEXCOORD_0',acc('VEC2',new Float32Array(U))).setIndices(acc('SCALAR',new Uint32Array(I))).setMaterial(mat)
d.createScene().addChild(d.createNode('shark').setMesh(d.createMesh('shark').addPrimitive(prim)))
await d.transform(textureCompress({encoder:sharp,targetFormat:'webp',resize:[+size,+size],quality:82}),quantize())
await new NodeIO().registerExtensions(ALL_EXTENSIONS).write(out,d);console.log('triangles',I.length/3,'points',P.length/3)
