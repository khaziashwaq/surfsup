// Shrinks a Poly Haven model for the web. Needs, outside this project: @gltf-transform/{core,extensions,functions} meshoptimizer sharp
// node shrink.mjs in.gltf out.glb triangles textureSize [nodeRegex]
import {NodeIO} from '@gltf-transform/core'
import {ALL_EXTENSIONS} from '@gltf-transform/extensions'
import {weld,simplify,textureCompress,prune,dedup,quantize,unpartition} from '@gltf-transform/functions'
import {MeshoptSimplifier} from 'meshoptimizer'
import sharp from 'sharp'
const [,,inp,out,tris,size,re]=process.argv
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS)
const doc=await io.read(inp)
if(re)for(const n of doc.getRoot().listNodes())if(n.getMesh()&&!new RegExp(re).test(n.getName()))n.dispose()
const count=()=>doc.getRoot().listMeshes().flatMap(m=>m.listPrimitives()).reduce((a,p)=>a+(p.getIndices()?.getCount()??p.getAttribute('POSITION').getCount())/3,0)
await doc.transform(prune(),weld())
const before=count()
await MeshoptSimplifier.ready
if(+tris<before)await doc.transform(simplify({simplifier:MeshoptSimplifier,ratio:+tris/before,error:1}))
for(const m of doc.getRoot().listMaterials()){m.setMetallicRoughnessTexture(null);m.setOcclusionTexture(null);m.setMetallicFactor(0);m.setRoughnessFactor(.9)}
await doc.transform(prune(),dedup(),textureCompress({encoder:sharp,targetFormat:'webp',resize:[+size,+size],quality:80}),quantize(),unpartition())
await io.write(out,doc)
console.log(inp.split('/').pop(),Math.round(before),'->',Math.round(count()),doc.getRoot().listNodes().filter(n=>n.getMesh()).map(n=>n.getName()+':'+Math.round(n.getMesh().listPrimitives()[0].getIndices().getCount()/3)).join(' '))
