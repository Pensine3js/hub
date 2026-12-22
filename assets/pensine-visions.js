/* Les deux visions mystiques de La Pensine. Une vision = un ciel, une palette, un cadrage et quelques objets en plus.
   Choix : ?jet=1 (L'Empyrée), ?jet=2 (Les Eaux primordiales), ou <html data-jet="1">. Sans rien : la crypte d'origine. */
import * as THREE from './vendor/pensine-vendor.js';
import { shared, NOISE } from './pensine-shaders.js';

const asked = new URLSearchParams(location.search).get('jet') ?? document.documentElement.dataset.jet ?? '0';
export const JET = ['1', '2'].includes(asked) ? +asked : 0;

/* Réglages propres à chaque vision. `el` : hauteur de l'astre au-dessus de l'horizon, en radians. */
export const VISION = [
  { fov: 42, reach: 15.2, bloom: .62, home: null },
  { fov: 58, reach: 15.2, bloom: .62, el: .40, home: { dist: 14.8, y: 2.3, target: 4.5 }, moon: [.62, .52, .46], candle: [.85, .36, .13], glow: [2.1, 1.5, .84], shaft: .017, fog: .010,
    ink: [.95, .70, .38], deep: [.62, .26, .08], rune: [1, .66, .26], shade: [.88, .93, 1.14], light: [1.05, 1, .92] },
  { fov: 50, reach: 25, bloom: .7, el: .235, home: { dist: 18.5, y: 2.9, target: 3.4 }, moon: [.20, .36, .50], candle: [1.5, .66, .22], glow: [.62, 1.5, 1.75], shaft: 0, fog: .006,
    ink: [.46, .78, .92], deep: [.04, .22, .40], runeGain: 2.6, rune: [.36, .95, 1], shade: [.88, .99, 1.08], light: [1.02, 1, .98] },
][JET];

/* ── Ciels : fonction pure d'une direction, dans un repère où l'astre est toujours à l'azimut 0. ── */
const FRAME = /* glsl */`
const vec3 C0=vec3(${Math.cos(VISION.el ?? 0).toFixed(5)},${Math.sin(VISION.el ?? 0).toFixed(5)},0.);
vec2 polar(vec3 d){ vec3 u=vec3(0.,0.,1.), v=cross(u,C0); return vec2(acos(clamp(dot(d,C0),-1.,1.)),atan(dot(d,v),dot(d,u))); }
float stars(vec3 d,float k,float cut){ vec3 q=d*k, i=floor(q); float h=h31(i); if(h<cut) return 0.; vec3 o=vec3(h31(i+3.1),h31(i+7.7),h31(i+11.3))*.6+.2; float r=length(fract(q)-o); return smoothstep(.16,0.,r)*(h-cut)/(1.-cut)*(.65+.35*sin(uTime*(1.+2.*o.x)+h*90.)); }`;

/* L'Empyrée : neuf chœurs concentriques d'âmes ailées autour d'un point de lumière (Dante, Paradis XXVIII-XXXI). */
const EMPYREAN = /* glsl */`${FRAME}
vec3 heaven(vec3 d){
  vec2 P=polar(d); float r=P.x, a=P.y;
  vec3 col=mix(vec3(.010,.013,.040),vec3(.075,.030,.045),exp(-r*1.7));
  /* bancs de nuées enroulés autour du centre */
  float lr=log(max(r,.02)); float tw=a+lr*.55-uTime*.006; vec3 q=vec3(cos(tw)*1.9,sin(tw)*1.9,lr*2.6+uTime*.012);
  float w=n3(q*1.3+4.), f=fbm4(q*1.7+w*1.6), f2=fbm4(q*1.7+w*1.6+vec3(0.,0.,.16)); float cl=smoothstep(.40,.74,f), rim=clamp((f-f2)*5.+.35,0.,1.);
  col+=mix(vec3(.10,.055,.11),vec3(1.,.55,.22),rim)*cl*(.05+.42*exp(-r*2.6));
  /* rais */
  float ray=pow(n3(vec3(cos(a)*7.,sin(a)*7.,uTime*.05)),2.)*1.4+.35*n3(vec3(cos(a)*22.,sin(a)*22.,uTime*.08)); col+=vec3(1.,.66,.32)*ray*exp(-r*4.6)*.34;
  /* chœurs */
  float k=log(max(r,1e-3)/.085)/.215, ring=floor(k), fy=fract(k);
  if(ring>=0.&&ring<9.){ float n=34.+ring*8., s=mod(ring,2.)*2.-1.; float aa=(a/6.2831853+s*uTime*.0032/(1.+ring*.12))*n; 
    col*=mix(1.,.6+.4*smoothstep(.30,.5,abs(fy-.5)),exp(-ring*.3)); col+=vec3(1.,.62,.28)*exp(-pow(min(fy,1.-fy)*16.,2.))*.13*exp(-ring*.30)*(.4+n3(vec3(cos(a)*5.,sin(a)*5.,ring)));
    for(int j=0;j<2;j++){ float oy=j==0?.33:.68, x=aa+float(j)*.5+ring*.37; float id=mod(floor(x),n); float h=h31(vec3(id,ring,float(j)*5.+2.)), h2=h31(vec3(id,ring+31.,float(j)));
      vec2 p=vec2(fract(x)-.5+(h-.5)*.22,(fy-oy-(h2-.5)*.22)*.95); float flap=.55+.35*sin(uTime*(.7+h)+h2*6.28), ax=abs(p.x);
      float wing=exp(-pow((p.y-ax*flap*1.5+ax*ax*3.4)/(.026+.17*ax*(1.-ax*2.2)),2.))*smoothstep(.36,.04,ax)*.8; float body=exp(-(p.x*p.x*1100.+pow(p.y+.02,2.)*260.)), halo=exp(-dot(p,p)*22.)*.20;
      float lum=(.34+1.1*h*h*h)*(.75+.25*sin(uTime*.5+h*40.)); vec3 tint=mix(vec3(1.,.86,.58),mix(vec3(1.,.50,.30),vec3(.62,.52,1.),smoothstep(4.,8.,ring)),smoothstep(0.,5.,ring)*.8);
      col+=tint*(wing+body*1.6+halo)*lum*(3.0*exp(-ring*.17)*smoothstep(9.2,6.,ring))*smoothstep(0.,.10,fy)*smoothstep(1.,.90,fy); } }
  col+=vec3(1.,.80,.50)*(exp(-r*r*420.)*6.+exp(-r*17.)*1.5+exp(-r*5.)*.13);
  col+=vec3(.9,.88,1.)*(stars(d,70.,.965)+.5*stars(d,140.,.96))*smoothstep(.55,1.1,r)*(1.-cl);
  return col;
}`;

/* Les Eaux primordiales : éclipse totale, couronne solaire, lueur de crépuscule sur tout l'horizon. */
const ECLIPSE = /* glsl */`${FRAME}
vec3 heaven(vec3 d){
  vec2 P=polar(d); float r=P.x, a=P.y; const float R=.118;
  float y=max(d.y,0.); vec3 col=mix(vec3(.005,.026,.038),vec3(.0012,.003,.010),smoothstep(0.,.55,y));
  col+=vec3(.85,.30,.10)*exp(-y*22.)*.055*(.55+.9*n3(vec3(d.xz*3.,2.)))+vec3(.05,.20,.24)*exp(-y*9.)*.13;
  col+=vec3(.10,.26,.31)*exp(-y*30.)*smoothstep(.35,.8,fbm3(vec3(d.xz*4.+uTime*.004,y*24.))/.875)*.32;   // nappes de brume sur l'horizon
  /* voie lactée */
  vec3 ax=normalize(vec3(.42,.55,.72)); float b=dot(d,ax); float neb=fbm4(d*3.1+fbm3(d*5.)*.9), band=exp(-b*b*9.); float dust=smoothstep(.42,.62,fbm4(d*6.3+9.));
  col+=mix(vec3(.035,.13,.17),vec3(.20,.17,.28),neb)*band*smoothstep(.30,.80,neb)*(1.-.75*dust)*.9;
  float st=stars(d,60.,.955)*1.3+stars(d,120.,.94)*.7+stars(d,210.,.90)*(.25+1.1*band)*(1.-.6*dust); col+=vec3(.80,.93,1.)*st*smoothstep(.0,.10,y);
  /* couronne */
  float x=r/R, o=max(x-1.,0.);
  /* grands jets courbés à l'équateur, plumes fines aux pôles : la structure d'une vraie couronne */
  float g=a+(n3(vec3(cos(a)*1.6,sin(a)*1.6,o*.5+2.))-.5)*.42*min(o,1.6); vec2 e=vec2(cos(g),sin(g)); float eq=e.x*e.x;
  float n=n3(vec3(e*1.7,uTime*.02)), m=n3(vec3(e*6.,uTime*.03+4.)), hh=.6*n3(vec3(e*21.,o*.8))+.4*n3(vec3(e*55.,o*1.1+7.));
  float helm=smoothstep(.34,.80,n)*(.25+.75*eq), cor=(exp(-o*3.4)*.85+helm*exp(-o/(.42+.75*eq))*.60+m*m*exp(-o*1.5)*.30)*(.34+.9*hh); 
  float out1=step(1.,x); col*=mix(0.,1.,smoothstep(.985,1.01,x));
  float edge=smoothstep(.988,1.006,x);
  col+=edge*(vec3(.62,.90,1.)*cor*.95+vec3(1.,.96,.88)*exp(-o*17.)*3.2+vec3(1.,.28,.20)*exp(-o*70.)*2.*m+vec3(.16,.42,.52)*exp(-o*.75)*.075);
  /* anneau de diamant */
  const float da=2.2; vec2 bd=vec2(cos(a),sin(a))*x-vec2(cos(da),sin(da))*1.005; float bl=dot(bd,bd); col+=vec3(1.,.95,.86)*(exp(-bl*900.)*26.+exp(-sqrt(bl)*9.)*.9);
  /* halo de 22 degrés */
  float hl=(r-.50)/.018; col+=mix(vec3(1.,.72,.5),vec3(.5,.85,1.),smoothstep(-1.,1.,hl))*exp(-hl*hl)*.014*(.5+n);
  return max(col,0.);
}`;
const HEAVEN = ['', EMPYREAN, ECLIPSE][JET];
const rot = 'vec3 spin(vec3 d,float a){ float c=cos(a),s=sin(a); return vec3(c*d.x+s*d.z,d.y,-s*d.x+c*d.z); }';

/* Fige le ciel dans une HDRI pour le verre, le bronze et le liquide. Sous la ligne des murs, l'Empyrée garde la crypte. */
export function bakeSky(renderer, crypt){
  if (!JET) return crypt;
  const rt = new THREE.WebGLRenderTarget(2048, 1024, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping });
  const m = new THREE.ShaderMaterial({ depthTest: false, uniforms: { uTime: { value: 0 }, uCrypt: { value: crypt } }, vertexShader: 'varying vec2 vU; void main(){ vU=uv; gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: `uniform float uTime; uniform sampler2D uCrypt; varying vec2 vU; ${NOISE}${HEAVEN}
      void main(){ float p=(vU.x-.5)*6.2831853, t=(vU.y-.5)*3.14159265; vec3 d=vec3(cos(t)*cos(p),sin(t),cos(t)*sin(p));
        ${JET === 1 ? 'vec3 c=textureLod(uCrypt,vU,0.).rgb*vec3(1.15,.82,.52); vec3 h=min(heaven(d),vec3(9.)); gl_FragColor=vec4(mix(c,h,smoothstep(.16,.30,d.y)),1.);'
    : 'vec3 h=min(heaven(vec3(d.x,abs(d.y),d.z)),vec3(14.)); gl_FragColor=vec4(d.y<0.?h*.35:h,1.);'} }` });
  const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m), s = new THREE.Scene(); q.frustumCulled = false; s.add(q);
  renderer.setRenderTarget(rt); renderer.render(s, new THREE.Camera()); renderer.setRenderTarget(null); m.dispose(); q.geometry.dispose(); crypt?.dispose();
  rt.texture.mapping = THREE.EquirectangularReflectionMapping; return rt.texture;
}

/* Alphabet de traits, le même esprit que la margelle : aucun besoin de police runique. */
function glyphStrip(n = 32){
  const S = 64, c = document.createElement('canvas'); c.width = S * n; c.height = S; const g = c.getContext('2d'); g.strokeStyle = '#fff'; g.lineWidth = 4.2; g.lineCap = 'round'; g.lineJoin = 'round';
  const F = ['30 38 M30 14 50 26 M30 26 48 38', 'M20 8 20 56 M20 8 44 24 44 56', 'M26 8 26 56 M26 20 44 32 26 44', 'M24 8 24 56 M24 10 44 24 M24 26 44 40', 'M24 8 24 56 M24 8 42 20 24 32 44 56', 'M42 12 22 32 42 52', 'M18 10 46 54 M46 10 18 54', 'M20 8 20 56 M44 8 44 56 M20 24 44 40', 'M32 8 32 56 M20 24 44 40', 'M32 8 32 56', 'M32 8 32 56 M32 8 46 20 M32 56 18 44', 'M22 8 22 56 M22 8 34 20 46 10 M22 56 34 44 46 54', 'M32 8 32 56 M32 28 16 10 M32 28 48 10', 'M42 8 22 26 42 38 22 56', 'M32 8 32 56 M16 24 32 8 48 24', 'M22 8 22 56 M22 8 42 20 22 32 42 44 22 56'];
  F[0] = 'M24 8 24 56 M24 26 46 12 M24 40 46 26';
  for (let i = 0; i < n; i++){ g.save(); g.translate(i * S, 0); g.stroke(new Path2D(F[(i * 7 + (i >> 4) * 3) % 16].replace(/(\d+) (\d+)(?= \d)/g, '$1 $2 L').replace(/L(?= *M)/g, ''))); g.restore(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}

const V3 = THREE.Vector3;
/* Construit les objets propres à la vision. `reflect` : uniformes du reflet planaire du sol. */
export function buildVision(reflect, floorY){
  if (!JET) return null;
  const g = new THREE.Group(), T = shared.uTime, A = shared.uSkyA, noReflect = []; let water;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(JET === 2 ? 2700 : 100, 64, 40), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { uTime: T, uSkyA: A },
    vertexShader: 'varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }',
    fragmentShader: `uniform float uTime,uSkyA; varying vec3 vW; ${NOISE}${HEAVEN}${rot} void main(){ gl_FragColor=vec4(heaven(spin(normalize(vW-cameraPosition),uSkyA)),1.); }` }));
  dome.renderOrder = -10; dome.frustumCulled = false; g.add(dome);

  /* particules : âmes aspirées vers la rose, ou gouttes qui remontent vers le ciel */
  const N = JET === 1 ? 7000 : 2600, seeds = new Float32Array(N * 4); for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3)); pg.setAttribute('aD', new THREE.BufferAttribute(seeds, 4));
  const uPx = { value: 900 };
  const souls = new THREE.Points(pg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: T, uSkyA: A, uPx },
    vertexShader: `attribute vec4 aD; uniform float uTime,uSkyA,uPx; varying vec3 vC; ${NOISE}
      void main(){ vec3 p; float k; float sz; vec3 col;
      ${JET === 1 ? `
        if(aD.w<.72){ float t=fract(aD.x+uTime*(.012+.010*aD.y)); float ph=aD.z*6.283+t*9.+uTime*.05; float w=.25+1.9*sqrt(aD.y);
          vec3 up=vec3(cos(uSkyA)*${(Math.cos(VISION.el) * 82).toFixed(1)},${(Math.sin(VISION.el) * 82).toFixed(1)},sin(uSkyA)*${(Math.cos(VISION.el) * 82).toFixed(1)});
          float e=t*t*(1.6-.6*t); vec3 q=vec3(0.,10.5,0.); p=mix(mix(vec3(0.),q,min(t*1.6,1.)),mix(q,up,e),smoothstep(.05,1.,t)); 
          p+=vec3(cos(ph),.35*sin(ph*1.7),sin(ph))*w*(.22+.9*sin(3.1416*min(t*1.3,1.))+t*2.4); k=smoothstep(0.,.05,t)*smoothstep(1.,.75,t); sz=.009+.026*aD.y*aD.y*aD.y+t*.10; col=mix(vec3(1.,.93,.78),vec3(1.,.62,.26),aD.z)*(1.6+2.4*step(.93,aD.y)); }
        else { float t=fract(aD.x+uTime*(.02+.02*aD.y)), a=aD.z*6.283; p=vec3(cos(a)*(16.-t*3.5),6.6+t*9.+aD.y*2.,sin(a)*(16.-t*3.5)); p.xz+=(vec2(n3(p*.5+uTime*.1),n3(p*.5+9.+uTime*.1))-.5)*2.6; k=smoothstep(0.,.08,t)*pow(1.-t,1.6); sz=.026+.03*aD.y; col=vec3(1.,.46,.14)*2.6; }`
    : `
        float t=fract(aD.x+uTime*(.010+.022*aD.y)), a=aD.z*6.283, r=3.4+22.*pow(aD.w,1.3); p=vec3(cos(a)*r,${floorY.toFixed(1)}+t*t*15.,sin(a)*r); p.xz+=sin(uTime*.2+aD.yz*40.)*.12;
        k=smoothstep(0.,.02,t)*smoothstep(1.,.5,t); sz=.016+.030*aD.y*aD.y; col=mix(vec3(.42,.92,1.),vec3(.95,.98,1.),aD.w)*(.8+2.6*step(.92,aD.z));`}
        vec4 mv=viewMatrix*vec4(p,1.); float d=-mv.z, s=sz*uPx/max(d,.1), px=max(s,1.7); vC=col*k*min(1.,s*s/(px*px)*1.6)*(.6+.4*sin(uTime*1.3+aD.x*70.))*smoothstep(.8,2.6,d); gl_PointSize=min(px*2.2,40.); gl_Position=projectionMatrix*mv; }`,
    fragmentShader: 'varying vec3 vC; void main(){ float r=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(vC*(exp(-r*r*14.)+.10*smoothstep(1.,0.,r)),1.); }' }));
  souls.frustumCulled = false; souls.renderOrder = 6; g.add(souls);

  if (JET === 2){
    const glyph = glyphStrip();
    /* eau noire : miroir planaire, houle lente, sceaux immergés */
    water = new THREE.Mesh(new THREE.CircleGeometry(2600, 96).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({ uniforms: { uTime: T, uSkyA: A, uGlow: shared.uGlow, uGlyph: { value: glyph }, uOrbN: shared.uOrbN, uEnv: shared.uEnv, ...reflect },
      vertexShader: 'uniform mat4 uReflM; varying vec4 vRP; varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vRP=uReflM*w; gl_Position=projectionMatrix*viewMatrix*w; }',
      fragmentShader: `uniform float uTime,uGlow,uReflLod; uniform sampler2D uRefl,uGlyph,uEnv; varying vec4 vRP; varying vec3 vW; ${NOISE}
        float wave(vec2 p){ float r=length(p); float h=(n3(vec3(p*.55+uTime*.05,uTime*.13))-.5)*.10+(n3(vec3(p*1.7-uTime*.08,uTime*.2))-.5)*.030+(n3(vec3(p*5.2,uTime*.32))-.5)*.006;
          return h+.020*sin((r-6.)*3.1-uTime*1.05)*exp(-max(r-6.2,0.)*.16); }
        float sig(vec2 p,float R,float w,float n,float sp){ float r=length(p), y=(r-R)/w; float ln=exp(-pow((abs(y)-.62)*26.*w,2.)*60.)*.7; if(abs(y)>.5) return ln; float x=atan(p.y,p.x)/6.2831853*n+uTime*sp; return ln+textureGrad(uGlyph,vec2(x/32.,.5-y),dFdx(vec2(p.x,p.y))*vec2(.02),dFdy(p)*.02).r; }
        void main(){ vec2 p=vW.xz; float r=length(p), D=distance(cameraPosition,vW); vec3 V=(cameraPosition-vW)/D;
          float e=.02+D*.004, h=wave(p); vec3 N=normalize(vec3(h-wave(p+vec2(e,0.)),e,h-wave(p+vec2(0.,e)))); N.xz*=1./(1.+D*.012); 
          float F=.05+.95*pow(max(1.-dot(normalize(N),V),0.),4.);
          vec2 ruv=vRP.xy/vRP.w+N.xz*vec2(.10,.22)*min(1.,9./D+.25); vec3 rf=vec3(0.); for(int i=0;i<4;i++){ float a=float(i)*1.5708+ign(gl_FragCoord.xy)*1.5708; rf+=textureLod(uRefl,ruv+vec2(cos(a)*.0012,sin(a)*.0045),1.2).rgb; } rf*=.25;
          vec2 q=p-V.xz/max(V.y,.22)*.35+N.xz*.55; float sg=sig(q,8.35,.85,64.,.05)+.7*sig(q,11.6,1.1,64.,-.035)+.45*sig(q,16.2,1.5,64.,.02);
          /* onde de lumière : toutes les 18 s, elle part de la vasque et réveille les sceaux */
          float wv=mod(uTime,18.)*3.0, fr=exp(-pow((r-5.-wv)/(1.0+wv*.05),2.))*exp(-wv*.055)*smoothstep(0.,2.,wv); float pul=.35+.35*sin(uTime*.35-r*.5)+4.5*fr; vec3 deep=vec3(.0012,.0060,.0085)+vec3(.10,.62,.74)*sg*(.10+.20*pul)*uGlow*smoothstep(30.,9.,r);
          deep+=vec3(.02,.13,.16)*exp(-max(r-6.,0.)*.55)*uGlow*.5+vec3(.03,.20,.25)*fr*(.5+N.x*3.);
          vec3 col=deep*(1.-F)+rf*(.16+.84*F); float hz=smoothstep(60.,420.,D); col=mix(col,vec3(.010,.030,.038),hz*.25); gl_FragColor=vec4(col,1.); }` }));
    water.position.y = floorY + .03; g.add(water); noReflect.push(water);

    /* sphères célestes : trois grands cercles gravés qui tournent autour de la vasque */
    const bands = new THREE.InstancedBufferGeometry(), cyl = new THREE.CylinderGeometry(1, 1, 1, 220, 1, true); bands.index = cyl.index; bands.attributes.position = cyl.attributes.position; bands.attributes.uv = cyl.attributes.uv; bands.instanceCount = 3;
    bands.setAttribute('aB', new THREE.InstancedBufferAttribute(new Float32Array([6.3, .34, .30, .035, 7.7, .40, -.52, -.024, 9.3, .48, .92, .016]), 4));
    const rings = new THREE.Mesh(bands, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uTime: T, uGlyph: { value: glyph }, uGlow: shared.uGlow },
      vertexShader: `attribute vec4 aB; uniform float uTime; varying vec2 vU; varying float vR,vF; void main(){ vU=uv; vR=aB.x; vec3 p=vec3(position.x*aB.x,position.y*aB.y,position.z*aB.x); float t=aB.z+.06*sin(uTime*.11+aB.x), y=uTime*aB.w+aB.x; 
        p.yz=mat2(cos(t),sin(t),-sin(t),cos(t))*p.yz; p.xz=mat2(cos(y),sin(y),-sin(y),cos(y))*p.xz; p.y+=2.1; vec4 mv=viewMatrix*vec4(p,1.); vF=smoothstep(1.5,5.,-mv.z); gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `uniform float uTime,uGlow; uniform sampler2D uGlyph; varying vec2 vU; varying float vR,vF; void main(){ float y=vU.y*2.-1.; float ln=smoothstep(.06,.0,abs(abs(y)-.93)); float n=floor(vR*2.6)*8.; float tk=smoothstep(.10,.0,abs(fract(vU.x*n*2.)-.5))*smoothstep(.70,.74,abs(y))*step(abs(y),.93)*.6;
        float gl=abs(y)<.66?texture2D(uGlyph,vec2(vU.x*n/32.*1.,vU.y*1.5-.25)).r:0.; float sw=pow(.5+.5*sin(vU.x*6.2831853*2.-uTime*.4+vR),6.);
        vec3 c=vec3(.95,.74,.42)*(ln*.55+tk*.4)+vec3(.55,.95,1.)*gl*(.35+2.2*sw); gl_FragColor=vec4(c*vF*(.45+.35*uGlow),1.); }` }));
    rings.frustumCulled = false; rings.renderOrder = 5; g.add(rings);
  }

  /* le reflet lit le ciel déjà cuit : inutile de recalculer l'éclipse deux fois par image */
  const cheap = JET === 2 && new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { uEnv: shared.uEnv, uSkyA: A }, vertexShader: dome.material.vertexShader,
    fragmentShader: 'uniform sampler2D uEnv; uniform float uSkyA; varying vec3 vW; void main(){ vec3 d=normalize(vW-cameraPosition); gl_FragColor=vec4(textureLod(uEnv,vec2((atan(d.z,d.x)-uSkyA)*.15915494+.5,asin(clamp(d.y,-1.,1.))*.31830989+.5),0.).rgb,1.); }' });
  const full = dome.material;
  let init = false; const dir = new V3();
  return { group: g, noReflect, uPx, mirror(on){ if (cheap) dome.material = on ? cheap : full; },
    /* l'astre reste face au visiteur, avec un temps de retard : le ciel semble répondre au regard */
    update(cam, target, dt, scene){ if (water) water.position.set(cam.position.x, water.position.y, cam.position.z); dir.subVectors(target, cam.position); if (Math.hypot(dir.x, dir.z) < .4) return; const a = Math.atan2(dir.z, dir.x); let d = a - A.value; d = Math.atan2(Math.sin(d), Math.cos(d));
      A.value += init ? d * (1 - Math.exp(-dt * 1.1)) : d; init = true; scene.environmentRotation.y = -A.value; } };
}

/* La crypte se défait au-dessus des fenêtres : bord rongé et braises d'or. */
export const RUIN = JET === 1 ? { cut: /* glsl */`float rn=fn(vWP*.55)*3.6+fn(vWP*2.3)*1.1+fn(vWP*8.)*.35; float rh=vWP.y-(.9+rn*1.15); if(rh>0.) discard;`,
  glow: 'totalEmissiveRadiance+=vec3(1.,.42,.11)*(exp(rh*7.)*1.1+exp(rh*2.)*.09);' } : null;
