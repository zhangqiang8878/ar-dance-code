// Personalised mesh for the supplied portrait. Distances below are millimetres
// in the Avaturn bind pose. The three dance clips and inverse binds stay intact.
import { readFile } from 'node:fs/promises';
import { BufferGeometry, Float32BufferAttribute, Vector3, CatmullRomCurve3 } from 'three';
import sharp from 'sharp';

const { PI, cos, sin, abs, exp, pow, min, max } = Math;
const TAU = 2 * PI;
const clamp = (x, lo = 0, hi = 1) => min(hi, max(lo, x));
const smooth = (a, b, x) => { const t = clamp((x-a)/(b-a)); return t*t*(3-2*t); };
const gauss = x => exp(-x*x);
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const curve = (rows, x) => {
  let k = 1;
  while (k < rows.length-1 && rows[k][0] < x) k++;
  const a = rows[k-1], b = rows[k];
  return mix(a.slice(1), b.slice(1), clamp((x-a[0]) / (b[0]-a[0])));
};
const blend = (a, b, t) => [[a, 1-t], [b, t]];
const rounded = (rows, x, radius) =>
  mix(curve(rows,x),mix(curve(rows,x-radius),curve(rows,x+radius),.5),.50);
const head = [[5,1]];
const skin = [191, 141, 134];
const pink = [212, 19, 120], rose = [153, 13, 77], cream = [229, 222, 231], ink = [36, 27, 57];

class Surface {
  positions = [];
  uvs = [];
  indices = [];
  joints = [];
  weights = [];
  seams = [];
  grid(cols, rows, sample, reverse = false, closed = true) {
    const start = this.positions.length / 3;
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        const u = i/cols, v = j/rows;
        const [xyz, influences, uv = [u, v]] = sample(u, v);
        this.positions.push(...xyz.map(p => p/1000));
        this.uvs.push(...uv);
        for (let n = 0; n < 4; n++) {
          this.joints.push(influences[n]?.[0] ?? 0);
          this.weights.push(influences[n]?.[1] ?? 0);
        }
        if (!i || !j) continue;
        const d = start + j*(cols+1)+i, c = d-1, b = d-cols-1, a = b-1;
        this.indices.push(...(reverse ? [a,c,b,c,d,b] : [a,b,c,c,b,d]));
      }
      if (closed) this.seams.push([start + j*(cols+1), start + j*(cols+1)+cols]);
    }
  }
  oval(center, radii, bone, n = 20, m = 14) {
    this.grid(n,m,(u,v) => {
      const a = u*TAU, b = (v-.5)*PI;
      return [[center[0]+radii[0]*sin(a)*cos(b), center[1]+radii[1]*sin(b),
        center[2]+radii[2]*cos(a)*cos(b)], bone];
    });
  }
  lock(points, radius, bone = head) {
    const line = new CatmullRomCurve3(points.map(p => new Vector3(...p)));
    const frames = line.computeFrenetFrames(20,false);
    this.grid(5,20,(u,v) => {
      const n = Math.round(v*20), r = radius*(1-.94*v*v);
      return [line.getPointAt(v).addScaledVector(frames.normals[n], r*cos(TAU*u))
        .addScaledVector(frames.binormals[n], r*sin(TAU*u)).toArray(), bone];
    });
  }
  normals() {
    const g = new BufferGeometry();
    g.setAttribute('position',new Float32BufferAttribute(this.positions,3));
    g.setIndex(this.indices);
    g.computeVertexNormals();
    const attr = g.attributes.normal;
    for (const [a,b] of this.seams) {
      const n = new Vector3().fromBufferAttribute(attr,a).add(new Vector3().fromBufferAttribute(attr,b)).normalize();
      attr.setXYZ(a,n.x,n.y,n.z);
      attr.setXYZ(b,n.x,n.y,n.z);
    }
    return attr.array;
  }
}

// Horizontal skull sections: height, half-width, anterior and posterior depth.
const skull = [
  [1624, .4, 34, 33],[1628,24,53,8],[1635,39,61,-15],[1648,55,63,-48],
  [1665,67,61,-85],[1688,76,62,-111],[1713,81,61,-130],[1738,82,58,-140],
  [1762,81,60,-143],[1788,78,55,-139],[1810,71,42,-128],[1830,57,23,-110],
  [1846,35,-1,-87],[1854,1,-37,-39],
];
function facePoint(u,v) {
  const a = (u-.5)*TAU, y = 1624+230*v;
  const [r,front,back] = rounded(skull,y,4);
  const x = sin(a)*r, w = abs(x), t = cos(a);
  let z = (front+back)/2 + (front-back)/2 * (t > 0 ? pow(t,.72) : t);
  if (t > 0) {
    const bulge = (cx,cy,sx,sy) => gauss((w-cx)/sx)*gauss((y-cy)/sy);
    z += smooth(0,.45,t) * (
      9*bulge(0,1729,11,25) + 13*bulge(0,1709,11,10) + 6*bulge(12,1706,6,6)
      - 3*bulge(8,1702,4,3) + 4*bulge(0,1693,20,12)
      - 5*bulge(34,1742,22,16) + 4*bulge(34,1741,13,7)
      + 4*bulge(36,1761,24,10) + 5*bulge(46,1718,20,17)
      + 5*bulge(7,1680,17,4) + 6*bulge(0,1669,19,5)
      - 3*bulge(0,1675,24,2) + 3*bulge(0,1644,15,7));
  }
  return [x,y,z];
}

// Map landmark rows in the reference to the sculpted head's UV space.
// Side and rear surfaces have independent materials. Only the face is sampled.
const landmarks = [
  [1624,1635,674,4.4],[1644,1541,676,4.8],[1668,1440,679,5.1],
  [1675,1402,678,5.1],[1683,1350,680,5.05],[1703,1234,683,5.2],
  [1712,1186,684,5.1],[1741,1058,699,5.03],[1761,956,701,5.08],
  [1786,828,711,5.16],[1820,668,720,5.12],[1854,565,728,5.1],
];
async function portraitSampler(path) {
  const { data, info } = await sharp(await readFile(path)).removeAlpha().raw().toBuffer({resolveWithObject:true});
  if (info.width !== 1216 || info.height !== 2148) throw Error('Expected original 1216 × 2148 reference');
  return (u,v) => {
    const [x,y] = facePoint(u,v), w = abs(x);
    const fade = smooth(.18,.135,abs(u-.5)) * smooth(1627,1645,y) *
      smooth(1815,1792,y+w*1.06) * smooth(72,62,w);
    if (!fade) return skin;
    const [row,col,density] = curve(landmarks,y);
    const px = Math.round(col+x*density), py = Math.round(row+.049*x);
    const offset = (py*info.width+px)*3;
    const [r,g,b] = data.subarray(offset,offset+3);
    return mix(skin,[r*.91+3,g*.8,b*.79],fade);
  };
}

function hairSurface(u,v) {
  const a = (u-.5)*TAU;
  const s = abs(a);
  const [bottom] = rounded([[0,1808],[.12,1807],[.38,1792],[.65,1777],[1.02,1748],
    [1.32,1727],[1.49,1730],[1.73,1719],[1.95,1670],[2.32,1658],[PI,1657]],s,.075);
  const y = bottom + (1860-bottom)*sin(PI*.5*v);
  const [rx,front,back] = rounded(skull,min(1854,max(1646,y-6)),3);
  const volume = 6.8 + 4*sin(v*PI) + .6*cos(32*a+5*v) + .43*sin(61*a-4*v);
  const taper = smooth(1860,1851,y);
  const x = (rx+volume)*sin(a)*taper;
  const q = cos(a);
  const z = (front+back)/2 + (q>0 ? pow(q,.70) : q)*((front-back)/2+volume)*taper;
  return [x, y + 3*sin(PI*v)*sin(abs(a)*3) - 1.8*gauss(a/.034)*sin(PI*v), z];
}
function hairTone(u,v) {
  const a = (u-.5)*TAU;
  const strand = a + .77*sin(a)*v + .024*sin(4*a+6*v);
  const sheen = 11*gauss((v-.46+.13*cos(2*a))/.135);
  const sweep = 26*v + 6*sin(abs(a)*1.5) + 1.1*cos(a*4+v*6);
  const highlights = 10*pow(abs(cos(sweep*3.5)),13)*smooth(1.9,.2,abs(a));
  const k = 4*cos(28*strand)+4*cos(86*strand)+7*pow(abs(sin(192*strand)),12)
    + 5*sin(sweep*2) + 3*cos(sweep*7)+sheen+highlights;
  return [31+k,20+k,27+k];
}
function jacketSkin(y) {
  if (y < 1170) return blend(0,1,smooth(1030,1170,y));
  if (y < 1270) return blend(1,2,smooth(1170,1270,y));
  if (y < 1430) return blend(2,3,smooth(1270,1430,y));
  return blend(3,4,smooth(1510,1630,y)*.63);
}
const torso = [
  [1050,165,122,-120],[1054,183,131,-126],[1084,181,132,-125],
  [1095,188,142,-130],[1120,178,142,-125],[1170,159,144,-112],
  [1230,149,151,-109],[1310,160,164,-123],[1375,170,177,-145],
  [1430,177,153,-148],[1495,184,100,-139],[1530,186,67,-133],
  [1553,176,45,-129],[1570,146,28,-122],[1577,71,24,-118],
  [1613,71,24,-117],[1618,66,22,-112],[1619,29,-17,-83],
];
function jacketPoint(u,v) {
  const a = (u-.5)*TAU;
  const y = 1050 + 569*v;
  const [r,front,back] = rounded(torso,y,7);
  const crease = smooth(1090,1130,y)*smooth(1380,1220,y)*
    (sin(42*v+3*cos(3*a))*3 + cos(82*v-4*sin(2*a))*2);
  return [(r+crease)*sin(a), y, (front+back)/2+((front-back)/2+crease)*cos(a)];
}
function jacketTone(u,v) {
  const side = abs(u-.5);
  const seam = v - .18*min(1,side*5);
  let rgb = pink;
  if (side > .195 && side < .302 && v<.71) rgb = rose;
  if (v < .075) rgb = mix(rose,pink,.37+.13*sin(1100*u));
  if (seam > .59 && seam < .69) rgb = cream;
  if (seam > .554 && seam < .57) rgb = ink;
  if (side < .005 || v > .992) rgb = ink;
  if (abs(side-.006) < .0018) rgb = cream;
  if (abs(side-.098-.11*(v-.26)) < .004 && v>.14 && v<.34) rgb = ink;
  if (abs(side-.098-.11*(v-.26)) < .0018 && v>.14 && v<.34) rgb = cream;
  if (v > .92 && side > .08 && side < .18 && abs(v-(.94+.35*(side-.12)))<.006) rgb=cream;
  const x = (u-.42)*910, y = (v-.835)*569;
  if (abs(x/18)**.65+abs(y/21)**.65<1 ||
      abs((x-17)/7)**.65+abs((y-14)/8)**.65<1) rgb=cream;
  const grain = 1.25*sin(200*u)+.7*sin(220*v);
  return rgb.map(c=>c+grain);
}
function sleeveTone(u,v) {
  const a = cos(TAU*(u-.5));
  if (v > .905) return mix(rose,pink,.32+.18*sin(u*630));
  if (v > .825 && v < .856) return cream;
  if (v > .79 && v < .811) return ink;
  if (a>.72) return cream;
  if (a>.57 || (a>.32 && a<.4)) return ink;
  if (a<-.65) return rose;
  return pink;
}
function armSkin(side, x) {
  const base = side>0 ? 6 : 25;
  if (x < 154) return blend(3,base,smooth(77,154,x));
  if (x < 260) return blend(base,base+1,smooth(154,237,x));
  if (x < 550) return blend(base+1,base+2,smooth(391,500,x));
  return blend(base+2,base+3,smooth(626,725,x));
}
const armRadii = [[115,34],[144,52],[176,58],[211,60],[256,59],[364,56],
  [426,57],[466,56],[510,58],[620,49],[650,48],[659,42],[664,37],[701,35],[705,25]];

export async function applyPortrait(doc, views, path) {
  // Use a material slot per skinned part so the same meshes export to UsdSkel.
  function attribute(values, type, width, indices = false) {
    const typed = indices ? Uint16Array.from(values) : type === 'JOINTS_0'
      ? Uint8Array.from(values) : Float32Array.from(values);
    const bufferView = views.push(Buffer.from(typed.buffer)) - 1;
    doc.bufferViews.push({buffer:0,byteLength:typed.byteLength,target:indices?34963:34962});
    const a = {bufferView, type:width===1?'SCALAR':'VEC'+width,
      count:values.length/width, componentType:indices?5123:type==='JOINTS_0'?5121:5126};
    if (type==='POSITION') {
      a.min = [Infinity,Infinity,Infinity];
      a.max = [-Infinity,-Infinity,-Infinity];
      typed.forEach((v,i)=>{a.min[i%3]=min(a.min[i%3],v); a.max[i%3]=max(a.max[i%3],v);});
    }
    return doc.accessors.push(a)-1;
  }
  async function part(id,name,surface,w,h,sampler,roughness=.69) {
    const node = doc.nodes.find(n=>n.mesh===id);
    node.name = name;
    node.extras = {name};
    const p = doc.meshes[id].primitives[0];
    p.indices = attribute(surface.indices,'indices',1,true);
    p.attributes = {
      POSITION:attribute(surface.positions,'POSITION',3), NORMAL:attribute(surface.normals(),'NORMAL',3),
      TEXCOORD_0:attribute(surface.uvs,'TEXCOORD_0',2),
      JOINTS_0:attribute(surface.joints,'JOINTS_0',4), WEIGHTS_0:attribute(surface.weights,'WEIGHTS_0',4),
    };
    const pixels = Buffer.alloc(w*h*3);
    for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
      const rgb = sampler((x+.5)/w,(y+.5)/h);
      for (let c=0;c<3;c++) pixels[3*(y*w+x)+c]=clamp(Math.round(rgb[c]),0,255);
    }
    const bytes = await sharp(pixels,{raw:{width:w,height:h,channels:3}}).jpeg({quality:94,chromaSubsampling:'4:4:4'}).toBuffer();
    const bufferView = views.push(bytes)-1;
    doc.bufferViews.push({buffer:0,byteLength:bytes.length});
    const source = doc.images.push({bufferView,mimeType:'image/jpeg'})-1;
    const index = doc.textures.push({source,sampler:0})-1;
    doc.materials[p.material] = {name, doubleSided:true, pbrMetallicRoughness:{
      baseColorTexture:{index}, metallicFactor:0, roughnessFactor:roughness,
    }};
  }
  const face = new Surface();
  face.grid(88,74,(u,v)=>[facePoint(u,v),head]);
  await part(1,'Portrait',face,1280,640,await portraitSampler(path),.82);

  const neck = new Surface();
  neck.grid(36,12,(u,v)=>{
    const a=TAU*u, r=46-6*sin(PI*v);
    return [[r*sin(a),1545+143*v,-55+19*v+1.15*r*cos(a)],blend(4,5,smooth(.14,.9,v)),[.88,.88]];
  });
  for (const side of [-1,1]) {
    neck.grid(24,16,(u,v)=>{
      const a=u*TAU,b=(v-.5)*PI;
      const d=gauss((u-.25)/.14)*gauss((v-.54)/.25);
      return [[side*(80+sin(a)*cos(b)*13-6*d),1702+24*sin(b),-25+cos(a)*cos(b)*13],head,[u,v]];
    },side<0);
  }
  await part(2,'NeckAndEars',neck,128,128,(u,v)=>mix(skin,[138,68,69],gauss((u-.25)/.11)*gauss((v-.54)/.19)));
  const hair = new Surface();
  hair.grid(100,26,(u,v)=>[hairSurface(u,v),head]);
  hair.grid(100,2,(u,v)=>{
    const [x,y,z] = hairSurface(u,0);
    return [[x*(.81+.19*v),y+8*(1-v),-42+(z+42)*(.81+.19*v)],head,[u,.005]];
  });
  await part(3,'HairPart',hair,1024,256,hairTone,.52);

  const bun = new Surface();
  bun.oval([0,1695,-156],[55,51,49],head,36,22);
  bun.oval([0,1676,-128],[52,34,34],head);
  for (let j=0;j<10;j++) {
    const points = Array.from({length:10},(_,k)=>{
      const t=k/9, a=TAU*(j/10+.41*t);
      return [54*sin(a)*sin(t*PI),1695+51*cos(t*PI),-156+48*cos(a)*sin(t*PI)];
    });
    bun.lock(points,2.5);
  }
  for (const side of [-1,1]) {
    bun.lock([[side*76,1760,13],[side*79,1732,9],[side*81,1710,1],[side*83,1697,-6]],1.8);
  }
  bun.lock([[-3,1812,45],[-8,1795,56],[-6,1768,62],[1,1740,69]],.64);
  await part(4,'HairBun',bun,128,64,(u,v)=>hairTone(u*.25,v),.52);
  const coat = new Surface();
  coat.grid(56,57,(u,v)=>[jacketPoint(u,v),jacketSkin(1050+569*v)]);
  await part(5,'FuchsiaTrackJacket',coat,1024,512,jacketTone);
  const sleeves = new Surface();
  for (const side of [-1,1]) {
    sleeves.grid(26,42,(u,v)=>{
      const a=TAU*(u-.5),x=115+590*v;
      const r=rounded(armRadii,x,9)[0] + smooth(.28,.49,v)*smooth(.93,.71,v)*(2.9*sin(79*v+3*sin(a))+1.6*cos(106*v-4*a));
      return [[side*x,1524+7*v-5*gauss((x-160)/50)+r*cos(a),-49-9*sin(PI*v)+r*sin(a)],armSkin(side,x)];
    },side<0);
  }
  await part(6,'RacingSleeves',sleeves,256,512,sleeveTone);
  const details = new Surface();
  for (const side of [-1,1]) {
    details.oval([side*85,1683,-19],[5,5,5],head,12,8);
    details.oval([side*85,1674,-19],[3,6,3],head,12,8);
  }
  details.oval([0,1598,28],[4,14,3],jacketSkin(1598),12,8);
  details.oval([0,1583,28],[7,6,3],jacketSkin(1583),12,8);
  await part(7,'SilverDetails',details,16,16,()=>[248,246,249],.24);
  const trim = new Surface();
  trim.grid(8,50,(u,v)=>{
    const [x,y,z]=jacketPoint(.5,v);
    return [[x+3*sin(TAU*u),y,z+3*cos(TAU*u)],jacketSkin(y)];
  });
  await part(8,'Zip',trim,16,16,()=>ink);

  function array(i,Type) {
    const a = doc.accessors[i], bytes=views[a.bufferView];
    return new Type(bytes.buffer,bytes.byteOffset+(a.byteOffset||0),a.count*(a.type==='VEC3'?3:1));
  }
  // Keep the original articulated fingers, shoes and trouser legs. Remove the
  // old suit by connected island so its lapels cannot intersect the jacket.
  for (const id of [0,10]) {
    const p=doc.meshes[id].primitives[0], pos=array(p.attributes.POSITION,Float32Array);
    const indices=array(p.indices,Uint16Array);
    const parent=Array.from({length:pos.length/3},(_,i)=>i);
    const root=i=>parent[i]===i?i:parent[i]=root(parent[i]);
    const same=new Map();
    parent.forEach((_,i)=>{
      const key=[0,1,2].map(c=>Math.round(1e5*pos[i*3+c])).join();
      if(same.has(key)) parent[i]=same.get(key);
      else same.set(key,i);
    });
    for(let i=0;i<indices.length;i+=3){
      parent[root(indices[i+1])]=root(indices[i]);
      parent[root(indices[i+2])]=root(indices[i]);
    }
    const keep = new Set((id===0?[245,1873,1748,120]:[1409]).map(root));
    const kept=indices.filter(i=>keep.has(root(i)));
    if (kept.length < 900) throw Error('Unexpected base rig topology');
    const vertices=[...new Set(kept)];
    const map=new Map(vertices.map((index,i)=>[index,i]));
    p.indices=attribute(kept.map(i=>map.get(i)),'indices',1,true);
    const attrs = {};
    for (const [key,width] of Object.entries({POSITION:3,NORMAL:3,TEXCOORD_0:2,JOINTS_0:4,WEIGHTS_0:4})) {
      const acc=doc.accessors[p.attributes[key]];
      const Type=key==='JOINTS_0'?Uint8Array:Float32Array;
      const bytes=views[acc.bufferView];
      const data=new Type(bytes.buffer,bytes.byteOffset+(acc.byteOffset||0),acc.count*width);
      const compact=[];
      for(const i of vertices) {
        const values=Array.from(data.subarray(i*width,(i+1)*width));
        if (key==='POSITION' && id===10) {
          // Fit the top of the trousers under the jacket, including hip flexion.
          const shrink=1-.23*smooth(.985,1.10,values[1]);
          values[0]*=shrink;
          values[2]*=shrink;
        }
        if (key==='WEIGHTS_0') {
          const sum=values.reduce((a,b)=>a+b,0);
          for(let k=0;k<4;k++) values[k]/=sum;
        }
        compact.push(...values);
      }
      attrs[key]=attribute(compact,key,width);
    }
    p.attributes=attrs;
  }
  doc.asset.extras={character:'Fuchsia', version:1};
  // Prune maps of the old head, hair, and suit.
  const textures=[], images=[], remap=new Map();
  for (const m of doc.materials) {
    const pbr = m.pbrMetallicRoughness;
    for (const map of [pbr.baseColorTexture,pbr.metallicRoughnessTexture,m.normalTexture,m.occlusionTexture]) {
      if (!map) continue;
      if (!remap.has(map.index)) {
        const tex = doc.textures[map.index];
        const source = images.push(doc.images[tex.source])-1;
        remap.set(map.index,textures.push({...tex,source})-1);
      }
      map.index=remap.get(map.index);
    }
  }
  doc.images=images;
  doc.textures=textures;
}
