// Personalised meshes for Wei Zong (short black hair, glasses, black hooded puffer
// jacket, black sweatpants, white sneakers) sculpted on the supplied Avaturn rig.
// All geometry is in millimetres in the Avaturn bind pose; inverse binds stay intact.
import { readFile } from 'node:fs/promises';
import { BufferGeometry, Float32BufferAttribute, Vector3, CatmullRomCurve3 } from 'three';
import sharp from 'sharp';

const { PI, cos, sin, abs, exp, pow, min, max } = Math;
const TAU = 2 * PI;
const clamp = (x, lo = 0, hi = 255) => min(hi, max(lo, x));
const clamp01 = (x) => min(1, max(0, x));
const smooth = (a, b, x) => { const t = clamp01((x-a)/(b-a)); return t*t*(3-2*t); };
const gauss = x => exp(-x*x);
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const curve = (rows, x) => {
  let k = 1;
  while (k < rows.length-1 && rows[k][0] < x) k++;
  const a = rows[k-1], b = rows[k];
  return mix(a.slice(1), b.slice(1), clamp01((x-a[0]) / (b[0]-a[0])));
};
const blend = (a, b, t) => [[a, 1-t], [b, t]];
const rounded = (rows, x, radius) =>
  mix(curve(rows,x),mix(curve(rows,x-radius),curve(rows,x+radius),.5),.50);

const head = [[5,1]];
const skin = [196, 158, 140];
const fabricHi = [27, 29, 34];
const fabricLo = [9, 10, 12];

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
  tube(points, radius, bone, sections = 20, sides = 6) {
    const line = new CatmullRomCurve3(points.map(p => new Vector3(...p)));
    const frames = line.computeFrenetFrames(sections,false);
    this.grid(sides,sections,(u,v) => {
      const n = Math.round(v*sections), r = typeof radius === 'function' ? radius(v) : radius;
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

// Horizontal skull sections: height, half-width, anterior and posterior depth (mm).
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

// Landmark rows in person_000.jpg (1280 x 1707) mapped to the sculpted head:
// skull height (mm) -> photo row, centre column, lateral pixel density.
const weiLandmarks = [
  [1624, 563, 645, 0.46],[1644, 551, 646, 0.56],[1668, 537, 646, 0.64],
  [1690, 523, 646, 0.68],[1712, 513, 646, 0.70],[1736, 495, 646, 0.72],
  [1750, 484, 646, 0.72],[1764, 476, 646, 0.72],[1790, 460, 646, 0.70],
  [1815, 448, 645, 0.66],[1840, 434, 644, 0.60],[1854, 420, 643, 0.55],
];
async function weiPortraitSampler(path) {
  const { data, info } = await sharp(await readFile(path)).removeAlpha().raw().toBuffer({resolveWithObject:true});
  if (info.width !== 1280 || info.height !== 1707) throw Error('Expected 1280 × 1707 Wei reference photo');
  const sample = (px, py) => {
    px = clamp(px, 0, info.width-1); py = clamp(py, 0, info.height-1);
    const x0 = Math.floor(px), y0 = Math.floor(py);
    const x1 = Math.min(info.width-1, x0+1), y1 = Math.min(info.height-1, y0+1);
    const tx = px - x0, ty = py - y0;
    const out = [0,0,0];
    for (let c = 0; c < 3; c++) {
      const a = data[(y0*info.width+x0)*3+c], b = data[(y0*info.width+x1)*3+c];
      const d = data[(y1*info.width+x0)*3+c], e = data[(y1*info.width+x1)*3+c];
      out[c] = (a*(1-tx)+b*tx)*(1-ty) + (d*(1-tx)+e*tx)*ty;
    }
    return out;
  };
  return (u,v) => {
    const [x,y] = facePoint(u,v), w = abs(x);
    const fade = smooth(.155,.105,abs(u-.5)) * smooth(1627,1645,y) *
      smooth(1810,1786,y+w*1.02) * smooth(62,52,w);
    if (!fade) return skin;
    const [row,col,density] = curve(weiLandmarks,y);
    const [r,g,b] = sample(col+x*density, row);
    return mix(skin, [clamp(r*1.32+8), clamp(g*1.26+6), clamp(b*1.18+5)], fade);
  };
}

function weiHairSurface(u,v) {
  const a = (u-.5)*TAU, s = abs(a);
  const [bottom] = rounded([[0,1788],[.12,1786],[.38,1780],[.65,1768],
    [.95,1744],[1.18,1724],[1.35,1722],[1.5,1736],[1.72,1728],
    [1.95,1702],[2.32,1690],[PI,1686]],s,.07);
  const y = bottom + (1860-bottom)*sin(PI*.5*v);
  const [rx,front,back] = rounded(skull,min(1854,max(1646,y-6)),3);
  const volume = 7.2 + 3.0*sin(v*PI) + .5*cos(30*a+5*v) + .35*sin(58*a-4*v);
  const taper = smooth(1860,1850,y);
  const x = (rx+volume)*sin(a)*taper;
  const q = cos(a);
  const z = (front+back)/2 + (q>0 ? pow(q,.70) : q)*((front-back)/2+volume)*taper;
  return [x, y + 2.2*sin(PI*v)*sin(s*3) - 1.2*gauss(a/.04)*sin(PI*v), z];
}
function weiHairTone(u,v) {
  const a = (u-.5)*TAU;
  const strand = a + .62*sin(a)*v + .03*sin(4*a+5*v);
  const sheen = 8*gauss((v-.52+.11*cos(2*a))/.16);
  const k = 3*cos(26*strand) + 3*cos(74*strand)
    + 4*pow(abs(sin(158*strand)),12) + 3*sin(17*v+3*a) + sheen;
  return [24+k, 23+k, 25+k];
}

function pufferColor(q, lit) {
  const t = smooth(.06,.55,q);
  return fabricLo.map((lo,i) => {
    const hi = fabricHi[i];
    return lo + (hi-lo)*t + (5+7*lit)*pow(q,4);
  });
}

function jacketSkin(y) {
  if (y < 1170) return blend(0,1,smooth(1030,1170,y));
  if (y < 1270) return blend(1,2,smooth(1170,1270,y));
  if (y < 1430) return blend(2,3,smooth(1270,1430,y));
  return blend(3,4,smooth(1510,1630,y)*.63);
}
// Boxy puffer jacket silhouette: hem at y=985 up to collar at y=1619 (mm).
const torsoW = [
  [985,188,146,-138],[1010,198,156,-146],[1060,196,158,-144],
  [1130,190,160,-140],[1210,189,162,-138],[1300,193,167,-142],
  [1380,200,170,-148],[1450,206,150,-151],[1500,207,122,-146],
  [1540,201,92,-138],[1570,166,58,-126],[1600,122,38,-114],
  [1615,94,26,-106],[1619,42,-6,-80],
];
const JACKET_BOTTOM = 985, JACKET_TOP = 1619, BAFFLE = 46;
const baffleQ = (y, phase = 10) => abs(sin(PI*(y+phase)/BAFFLE));
function weiJacketPoint(u,v) {
  const a = (u-.5)*TAU;
  const y = JACKET_BOTTOM + (JACKET_TOP-JACKET_BOTTOM)*v;
  const [r,front,back] = rounded(torsoW,y,7);
  const q = baffleQ(y);
  const puff = smooth(.05,.5,q) * (7.2*(pow(q,.65)-.44));
  const crease = smooth(.05,.25,q) *
    (1.7*sin(41*v+3*cos(3*a)) + 1.0*cos(77*v-4*sin(2*a)));
  const rad = r + puff + crease, zf = front + puff + crease, zb = back - puff - crease;
  return [rad*sin(a), y, (zf+zb)/2 + (zf-zb)/2*cos(a)];
}
function weiJacketTone(u,v) {
  const a = (u-.5)*TAU;
  const y = JACKET_BOTTOM + (JACKET_TOP-JACKET_BOTTOM)*v;
  const q = baffleQ(y);
  const lit = 0.5 + 0.5*cos(a + 0.55);
  let rgb = pufferColor(q, lit);
  const side = abs(u-.5);
  // centre zip tape
  if (side < .0055) rgb = [12,13,15].map(c => c + (side < .0015 ? 18 : 0));
  // vertical zip pockets on the front panels
  const pocket = Math.abs(side - .094);
  if (pocket < .008 && y > 1128 && y < 1320) {
    rgb = pocket < .0022 ? [52,55,60] : [7,8,10];
  }
  // left-chest brand wordmark
  if (u-.5 > .035 && u-.5 < .088 && y > 1428 && y < 1447) {
    const glyph = sin((u-.5)*1350)*sin((y-1428)*1.9);
    if (glyph > .02) rgb = [201,205,210];
  }
  // ribbed hem band
  if (y < 1002) rgb = rgb.map((c,i) => (c + fabricLo[i]) * .54 + (sin(u*210)*2));
  return rgb;
}

function armSkin(side, x) {
  const base = side>0 ? 6 : 25;
  if (x < 154) return blend(3,base,smooth(77,154,x));
  if (x < 260) return blend(base,base+1,smooth(154,237,x));
  if (x < 550) return blend(base+1,base+2,smooth(391,500,x));
  return blend(base+2,base+3,smooth(626,725,x));
}
const armRadiiW = [[115,58],[150,78],[200,83],[260,82],[340,79],[420,76],
  [500,73],[560,70],[610,66],[650,61],[680,54],[700,48],[708,43]];
function weiSleeveTone(u,v) {
  const x = 115 + 590*v;
  const q = abs(sin(PI*(x+8)/44));
  const lit = 0.5 + 0.45*cos(TAU*(u-.5) - 0.4);
  let rgb = pufferColor(q, lit);
  if (v > .955) rgb = [15,16,18].map(c => c + 2*cos(600*u));
  else if (v > .938) rgb = [22,23,26];
  return rgb;
}

function weiHoodTone(u,v) {
  const q = abs(sin(PI*v*9.0));
  const lit = 0.45 + 0.4*cos(TAU*(u-.5) - 0.4);
  const rgb = pufferColor(q, lit);
  if (v > .975 || v < .025) return rgb.map(c => c*.55);
  return rgb;
}

// 3D glasses rims + bridge + temples sitting just in front of the sculpted face.
function glassesSurface() {
  const g = new Surface();
  const glassBone = head;
  const rimZ = (x) => min(74, 69 - 0.875*(abs(x)-34));
  for (const s of [-1, 1]) {
    const cx = s*34, cy = 1749;
    const points = [];
    for (let k = 0; k <= 40; k++) {
      const t = TAU*k/40;
      // super-ellipse rounded rectangle lens
      const ct = cos(t), st = sin(t);
      const px = cx + 25*Math.sign(ct)*pow(abs(ct), .62);
      const py = cy + 16*Math.sign(st)*pow(abs(st), .62);
      points.push([px, py, rimZ(px)]);
    }
    g.tube(points, 2.1, glassBone, 44, 6);
    // temple arm round to the ear
    g.tube([[s*59, 1750, 51], [s*74, 1751, 22], [s*82, 1748, -4], [s*84, 1740, -22]], 1.7, glassBone, 14, 5);
  }
  g.tube([[-11, 1752, rimZ(11)], [0, 1754, 73.5], [11, 1752, rimZ(11)]], 1.9, glassBone, 10, 5);
  return g;
}

export async function applyWeiRig(doc, views, refPath) {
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
  async function part(id,name,surface,w,h,sampler,roughness=.69,metallic=0) {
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
    const bytes = await sharp(pixels,{raw:{width:w,height:h,channels:3}}).jpeg({quality:92,chromaSubsampling:'4:4:4'}).toBuffer();
    const bufferView = views.push(bytes)-1;
    doc.bufferViews.push({buffer:0,byteLength:bytes.length});
    const source = doc.images.push({bufferView,mimeType:'image/jpeg'})-1;
    const index = doc.textures.push({source,sampler:0})-1;
    doc.materials[p.material] = {name, doubleSided:true, pbrMetallicRoughness:{
      baseColorTexture:{index}, metallicFactor:metallic, roughnessFactor:roughness,
    }};
  }
  const flatFactor = (srgb) => srgb.map(c => +(Math.pow(c/255, 2.2)).toFixed(4));

  // 1. Face
  const face = new Surface();
  face.grid(88,74,(u,v)=>[facePoint(u,v),head]);
  await part(1,'Portrait',face,1024,512,await weiPortraitSampler(refPath),.80);

  // 2. Neck and ears
  const neck = new Surface();
  neck.grid(36,12,(u,v)=>{
    const a=TAU*u, r=48-5*sin(PI*v);
    return [[r*sin(a),1545+143*v,-55+19*v+1.15*r*cos(a)],blend(4,5,smooth(.14,.9,v)),[.88,.88]];
  });
  for (const side of [-1,1]) {
    neck.grid(24,16,(u,v)=>{
      const a=u*TAU,b=(v-.5)*PI;
      const d=gauss((u-.25)/.14)*gauss((v-.54)/.25);
      return [[side*(80+sin(a)*cos(b)*13-6*d),1702+24*sin(b),-25+cos(a)*cos(b)*13],head,[u,v]];
    },side<0);
  }
  await part(2,'NeckAndEars',neck,128,128,(u,v)=>mix(skin,[136,100,88],gauss((u-.25)/.11)*gauss((v-.54)/.19)),.78);

  // 3. Short black hair
  const hair = new Surface();
  hair.grid(100,26,(u,v)=>[weiHairSurface(u,v),head]);
  hair.grid(100,2,(u,v)=>{
    const [x,y,z] = weiHairSurface(u,0);
    return [[x*(.81+.19*v),y+8*(1-v),-42+(z+42)*(.81+.19*v)],head,[u,.005]];
  });
  await part(3,'Hair',hair,512,256,weiHairTone,.52);

  // 4. Puffer hood collar + hood bag hanging on the upper back
  const hood = new Surface();
  hood.grid(64,14,(u,v)=>{
    const a = (u-.5)*TAU;
    const dip = smooth(.8,0,abs(a));
    const top = 1652 - 76*dip, bottom = 1546;
    const y = bottom + (top-bottom)*v;
    const puff = 4.5*sin(PI*v) + 4.0*abs(sin(PI*(y-1546)/34 + .3*cos(a)));
    const rx = 118 + puff + 10*smooth(0,.6,v);
    const rz = 94 + puff;
    return [[rx*sin(a), y, -36 + rz*cos(a)], blend(3,4,smooth(1546,1626,y)*.62)];
  });
  hood.grid(44,18,(u,v)=>{
    const a=(u-.5)*TAU, b=(v-.5)*PI;
    const q = baffleQ(1545 + 88*sin(b), 4);
    const bulge = 2.2*(pow(q,.65)-.45);
    const x=(122+bulge)*sin(a)*cos(b);
    const y=1545+(86+bulge)*sin(b);
    const z=-158+(42+bulge)*cos(a)*cos(b);
    return [[x,y,z], blend(3,4,.28*smooth(1545,1633,y))];
  });
  await part(4,'Hood',hood,512,256,weiHoodTone,.55);

  // 5. Puffer jacket torso
  const coat = new Surface();
  coat.grid(60,64,(u,v)=>[weiJacketPoint(u,v),jacketSkin(JACKET_BOTTOM+(JACKET_TOP-JACKET_BOTTOM)*v)]);
  await part(5,'PufferJacket',coat,1024,512,weiJacketTone,.54);

  // 6. Puffer sleeves
  const sleeves = new Surface();
  for (const side of [-1,1]) {
    sleeves.grid(28,46,(u,v)=>{
      const a=TAU*(u-.5),x=115+590*v;
      const q=abs(sin(PI*(x+8)/44));
      const puff=smooth(.2,.45,v)*smooth(.965,.78,v)*(7.0*(pow(q,.65)-.42));
      const r=rounded(armRadiiW,x,9)[0]+puff;
      return [[side*x,1524+7*v-5*gauss((x-160)/50)+r*cos(a),-49-9*sin(PI*v)+r*sin(a)],armSkin(side,x)];
    },side<0);
  }
  await part(6,'PufferSleeves',sleeves,256,512,weiSleeveTone,.54);

  // 7. Glasses
  const glasses = glassesSurface();
  await part(7,'Glasses',glasses,16,16,()=>[42,43,48],.34,.45);

  // 8. Zipper strip + ring pull
  const zip = new Surface();
  zip.grid(8,50,(u,v)=>{
    const [x,y,z]=weiJacketPoint(.5,v);
    return [[x+3.2*sin(TAU*u),y,z+3.2*cos(TAU*u)],jacketSkin(y)];
  });
  {
    const yPull = 1453;
    const [ , , zf] = weiJacketPoint(.5, (yPull-JACKET_BOTTOM)/(JACKET_TOP-JACKET_BOTTOM));
    const pts = Array.from({length:24},(_,k)=>{
      const t = TAU*k/24;
      return [13.5*sin(t), yPull-13.5 + 13.5*cos(t), zf + 12];
    });
    zip.tube(pts, 2.3, jacketSkin(yPull), 26, 6);
  }
  await part(8,'Zipper',zip,16,16,()=>[16,17,20],.42,.2);

  // Keep the original articulated hands (Body islands), trousers (look_0 island) and shoes.
  function array(i,Type) {
    const a = doc.accessors[i], bytes=views[a.bufferView];
    return new Type(bytes.buffer,bytes.byteOffset+(a.byteOffset||0),a.count*(a.type==='VEC3'?3:1));
  }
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
    // Loose sweatpants: push the trouser shell outward along its normals.
    const pantBump=new Map();
    if (id===10) {
      const nAcc=doc.accessors[p.attributes.NORMAL], nBytes=views[nAcc.bufferView];
      const nrm=new Float32Array(nBytes.buffer,nBytes.byteOffset+(nAcc.byteOffset||0),nAcc.count*3);
      for (const i of vertices) {
        const y=pos[i*3+1];
        const d=.012*smooth(.99,.935,y);
        if (d) pantBump.set(i,[nrm[i*3]*d,nrm[i*3+2]*d]);
      }
    }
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
          const shrink=1-.23*smooth(.985,1.10,values[1]);
          values[0]*=shrink; values[2]*=shrink;
          const bump=pantBump.get(i);
          if (bump) { values[0]+=bump[0]; values[2]+=bump[1]; }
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

  // Hands: warm skin tone sampled from the reference photo.
  doc.materials[0] = { name:'Hands', doubleSided:true, pbrMetallicRoughness:{
    baseColorFactor: [...flatFactor([196,158,140]), 1], metallicFactor:0, roughnessFactor:.76 } };
  // Trousers: plain black sweatpants.
  doc.materials[10] = { name:'Sweatpants', doubleSided:true, pbrMetallicRoughness:{
    baseColorFactor: [...flatFactor([20,21,24]), 1], metallicFactor:0, roughnessFactor:.9 } };
  // Shoes: Wei's clean white sneakers.
  doc.materials[9] = { name:'Sneakers', doubleSided:true, pbrMetallicRoughness:{
    baseColorFactor: [...flatFactor([214,211,205]), 1], metallicFactor:0, roughnessFactor:.72 } };
  doc.asset.extras = { character:'WeiZong', version:1 };

  // Prune maps no longer referenced.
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
