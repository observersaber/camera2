// Display-referred colour. All world distances in metres, Y axis up, -Z north.
export const common = `
uniform vec3 sun;
uniform float altitude;
uniform float visibility;
uniform sampler2D grain;
float rand(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * .1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float n(vec2 p) {
  vec2 f=fract(p);
  return textureLod(grain,(floor(p)+f*f*(3.-2.*f)+.5)/256.,0.).r;
}
float fbm(vec2 p) {
  float t=0.,amp=.50;
  for(int i=0;i<6;i++) {
    t+=n(p)*amp;
    p=mat2(1.85,-.84,.84,1.85)*p+2.12;
    amp*=.51;
  }
  return t;
}
float day(){return smoothstep(1.,17.,altitude);}
float light(){return smoothstep(-8.,2.,altitude);}
float dusk(){return (1.-day())*smoothstep(-7.,1.,altitude);}
float forwardGlow(vec3 ray){
  return pow(max(0., dot(ray,sun)),6.);
}
vec3 air(vec3 ray) {
  float lit=light();
  vec3 haze=mix(vec3(.056,.082,.142),vec3(.44,.42,.57),smoothstep(-13.,-1.,altitude));
  haze=mix(haze,vec3(.96,.62,.46)+vec3(.18,.14,.12)*forwardGlow(ray),dusk());
  return mix(haze,vec3(.78,.855,.91),day());
}
vec3 veil(vec3 color,vec3 p) {
  float d=length(p);
  vec3 ray=p/d;
  float fog=1.-exp(-d*(.003912/visibility)*mix(1.25,1.,day())*exp(-max(0.,p.y)*.00058));
  float sheen=dusk()*pow(max(0.,dot(ray,sun)),30.);
  color+=vec3(.35,.149,.035)*sheen*(1.-exp(-d*.00095));
  return mix(color,air(ray),min(.99,fog));
}
vec3 dither(vec3 rgb) {
  return rgb+vec3((rand(gl_FragCoord.xy)-.5)*.014);
}
`
export const skyVert=`
varying vec3 dir;
uniform mat4 cameraRotation;
uniform mat4 projectionInverse;
void main(){
  dir=mat3(cameraRotation)*(projectionInverse*vec4(position.xy,1.,1.)).xyz;
  gl_Position=vec4(position.xy,1.,1.);
}`
export const skyFrag=common+`
varying vec3 dir;
uniform float sunR,moonR,showBodies;
uniform vec2 solarLimb,lunarLimb;
uniform vec3 moon;
uniform vec3 lunarLight;
void main(){
  vec3 ray=normalize(dir);
  float h=max(.0,ray.y), r=length(ray-sun);
  float lit=light(), warm=dusk(), noon=day(), facing=forwardGlow(ray);
  vec3 horizon=mix(vec3(.017,.031,.077),vec3(.88,.49,.35),smoothstep(-14.,-2.,altitude));
  horizon=mix(horizon,vec3(1.0,.638,.345)+vec3(.08,.112,.074)*facing,warm);
  horizon=mix(horizon,vec3(.85,.9,.94),noon);
  vec3 high=mix(vec3(.008,.014,.05),vec3(.105,.192,.355),smoothstep(-17.,-3.,altitude));
  high=mix(high,vec3(.17,.334,.53),lit);
  high=mix(high,vec3(.085,.321,.636),noon);
  vec3 pink=mix(vec3(.052,.07,.17),vec3(.54,.42,.57),smoothstep(-12.,-.5,altitude));
  pink=mix(pink,vec3(.845,.518,.462)+vec3(.13,.12,.07)*facing,warm);
  pink=mix(pink,vec3(.535,.735,.89),noon);
  vec3 col=mix(horizon,pink,smoothstep(0.,.172,h));
  col=mix(col,high,smoothstep(.08,.47+noon*.38,h));
  col*=1.-.215*smoothstep(.3,1.,h);
  // Thin, high cloud sheets. Two scales give the horizon more, finer streaks.
  if(h>0.){
    vec2 uv=ray.xz/(h+.067);
    float a=fbm(uv*1.68+3.3);
    float b=fbm(uv*vec2(2.8,1.65)+a*.75);
    float wisps=smoothstep(.39,.73,.4*a+.6*b);
    float lower=h<.24?fbm(uv*7.1+vec2(.6,8.)+a*3.):0.;
    float clouds=(wisps*.62+.52*smoothstep(.48,.76,lower)*(1.-smoothstep(.015,.24,h)))*smoothstep(.0,.032,h);
    vec3 cloudColor=mix(vec3(.021,.031,.067),vec3(.855,.77,.875),smoothstep(-12.,6.,altitude));
    cloudColor=mix(cloudColor, mix(vec3(1.,.75,.555),vec3(.51,.385,.51),smoothstep(.47,.82,b)),warm);
    cloudColor=mix(cloudColor,vec3(.93,.955,1.),noon);
    col=mix(col,cloudColor,clouds);
  }
  float intensity=smoothstep(-.105,.044,sun.y);
  col+=vec3(.37,.17,.045)*exp(-r*4.95)*intensity*(1.-.68*noon);
  col+=vec3(.36,.185,.085)*exp(-r*19.)*intensity;
  col=min(col,vec3(1.,.846,.641)+.37*(1.-warm));
  col+=vec3(.32,.143,.077)*exp(-r*94.)*intensity;
  float dy=dot(ray,normalize(vec3(0.,1.,0.)-sun*sun.y));
  float sy=dy/(dy>0.?solarLimb.x:solarLimb.y);
  float sr=sqrt(max(0.,r*r-dy*dy+sy*sy));
  float aa=clamp(fwidth(sr),.000001,sunR);
  float disc=1.-smoothstep(sunR-aa*.6,sunR+aa*.6,sr);
  col=mix(col,vec3(1.,1.,.996),disc*showBodies);
  float rm=length(ray-moon);
  vec3 X=normalize(cross(moon,vec3(0.,1.,0.)));
  vec3 Y=cross(X,moon);
  vec2 m=vec2(dot(ray,X),dot(ray,Y))/moonR;
  m.y/=m.y>0.?lunarLimb.x:lunarLimb.y;
  if(rm<moonR*2.) rm=length(m)*moonR;
  float ma=clamp(fwidth(rm),.000001,moonR);
  if(showBodies>.5&&rm<moonR+ma*.5){
    float bright=dot(vec3(m,sqrt(max(0.,1.-dot(m,m)))),lunarLight);
    float phase=smoothstep(-.035,.035,bright);
    vec3 mooncolor=mix(col*.85,vec3(1.,.957,.855)*(.8+.24*sqrt(max(.0,bright)))*(.84+.21*fbm(8.*m)),phase);
    col=mix(col,mooncolor,(1.-smoothstep(moonR-ma*.5,moonR+ma*.5,rm))*(1.-lit*.36));
  }
  col+=vec3(.3,.42,.68)*exp(-rm*36.)*(.12+.1*lunarLight.z)*(1.-lit)*showBodies;
  gl_FragColor=vec4(dither(col),1.);
}`
export const landVert=`
varying vec3 pos;
varying vec3 norm;
varying vec2 tex;
varying float seed;
attribute float tile;
void main(){
  pos=position;
  norm=normal;
  tex=uv;
  seed=tile;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`
const lighting=`
uniform sampler2D shadeMap;
uniform mat4 shadeMatrix;
uniform float shadeActive;
float sunlight(vec3 point){
  if(shadeActive<.5)return 1.;
  vec3 tc=(shadeMatrix*vec4(point,1.)).xyz*.5+.5;
  float margin=max(abs(tc.x-.5),abs(tc.y-.5));
  if(margin>.499||tc.z<0.||tc.z>1.)return 1.;
  float shadow=0.;
  for(int i=0;i<2;i++) for(int j=0;j<2;j++){
    vec2 uv=tc.xy+(vec2(float(i),float(j))-.5)/2048.;
    shadow+=step(textureLod(shadeMap,uv,0.).r+.00022,tc.z);
  }
  return 1.-.13*shadow*(1.-smoothstep(.38,.49,margin))*smoothstep(0.,5.,altitude);
}
`
export const earthFrag=common+lighting+`
varying vec3 pos;
varying vec3 norm;
varying vec2 tex;
varying float seed;
uniform sampler2D surface;
uniform float eye;
uniform sampler2D aerial;
uniform vec4 footprint;
uniform float useAerial;
void main(){
  float d=length(pos);
  vec3 ray=normalize(pos);
  float noon=day(),lit=light();
  vec3 channels=texture2D(surface,tex).rgb*step(max(abs(tex.x-.5),abs(tex.y-.5)),.499);
  float water=max(channels.r,smoothstep(.36,.62,seed));
  float road=channels.g;
  float trees=fbm(pos.xz*.048+pos.y*.027);
  float ridges=fbm(pos.xz*.003);
  float l=clamp(.55+.85*dot(normalize(norm),sun),.1,1.);
  float level=pos.y+eye+dot(pos.xz,pos.xz)/12742017.;
  // A shoreline may pass through a sloping triangle at the edge of an island.
  // Limit lake reflections to the level surface, not the adjacent hillside.
  vec3 faceNormal=normalize(cross(dFdx(pos),dFdy(pos)));
  if(channels.b>.84)water*=smoothstep(.999,.99994,abs(faceNormal.y));
  vec3 forest=mix(vec3(.028,.063,.064),vec3(.172,.249,.174),trees)*(.48+.65*ridges);
  forest=mix(forest,vec3(.36,.338,.332)*(.38+ridges),smoothstep(1850.,2850.,level));
  float snow=level+720.*(ridges-.48)+490.*(trees-.56)+610.*(norm.y-.91);
  forest=mix(forest,vec3(.67,.72,.76)*(.55+.75*ridges),smoothstep(2910.,3500.,snow));
  float category=channels.b*255.;
  if(category>22. && category<200.){
    vec3 base=category<48.?vec3(.21,.33,.16):
      category<80.?vec3(.39,.36,.20):category<118.?vec3(.33,.325,.31):
      category<143.?vec3(.72,.62,.46):category<175.?vec3(.34,.33,.33):vec3(.81,.86,.9);
    forest=mix(forest,base*(.65+.45*trees),.85);
  }
  vec2 imageUV=(pos.xz-footprint.xy)/footprint.zw;
  float edge=max(abs(imageUV.x-.5),abs(imageUV.y-.5));
  vec4 img=texture2D(aerial,imageUV);
  float photo=useAerial*img.a*(1.-smoothstep(.40,.495,edge));
  // The aerial mosaic is already lit. Leave headroom for directional light.
  vec3 albedo=clamp(img.rgb*vec3(.66,.69,.61)-.02,.02,.59);
  forest=mix(forest,albedo*(.81+.36*trees),photo*.86);
  vec3 color=mix(vec3(.009,.014,.029),forest*vec3(.78,.79,.96)*(.6+.7*l),lit);
  color+=.53*forest*l*noon;
  color+=vec3(.15,.081,.072)*dusk()*l*(.32+ridges);
  color=mix(color,vec3(.43,.4,.39)*lit+vec3(1.,.596,.19)*(1.-lit),road*.73);
  color*=sunlight(pos);
  float wave=water>0.?fbm(vec2(dot(ray.xz,vec2(61.,-35.)),ray.y*970.)+trees*.73):0.;
  float glint=pow(max(0.,dot(normalize(ray.xz),normalize(sun.xz))),390.);
  float grazing=exp(-abs(ray.y)*5.);
  vec3 river=mix(vec3(.02,.04,.078),mix(vec3(.065,.21,.282),vec3(.537,.68,.75),grazing),lit);
  river=mix(river,mix(vec3(.19,.18,.24),vec3(.9,.555,.367),grazing)+vec3(.55,.49,.22)*glint*wave*1.95,dusk());
  river+=(wave-.5)*vec3(.38,.465,.45)*(.22+.78*lit);
  color=mix(color,river,water);
  gl_FragColor=vec4(dither(veil(color,pos)),1.);
}`
export const cityFrag=common+lighting+`
varying vec3 pos;
varying vec3 norm;
varying vec2 tex;
varying float seed;
void main(){
  float d=length(pos);
  float lit=light(),noon=day();
  vec3 face=dot(norm,pos)<0.?norm:-norm;
  float side=dot(face,sun);
  float shade=clamp(side*.45+.52,.15,1.);
  bool tower=seed>1.5;
  float id=fract(seed);
  float density=mix(.14,.33,id);
  vec2 pane=tex*vec2(tower?.405:.48,tower?.239:.302);
  vec2 cell=floor(pane);
  vec2 fractional=fract(pane);
  float r=rand(cell+seed*12.);
  float horiz=step(.24,fractional.y);
  float vert=step(.145,fractional.x);
  float bands=horiz*vert;
  float daylight=rand(vec2(seed,cell.y));
  float facade=1.-smoothstep(.63,.8,abs(norm.y));
  float lights=facade*step(.815+.116*sin(id*35.+cell.y*3.),r)*bands*(1.-smoothstep(-5.,8.,altitude));
  vec3 base=mix(vec3(.036,.047,.084),vec3(.092,.105,.14),lit);
  base+=mix(vec3(.125,.115,.144),vec3(.47,.456,.42),noon)*(.11+.85*shade)*lit;
  base*=.52+id*.88;
  base+=vec3(.132,.072,.032)*shade*dusk();
  if(!tower){
    vec3 palette=mix(vec3(.81,.94,1.12),vec3(1.13,.98,.81),rand(vec2(id,1.7)));
    base*=palette;
    // Diffuse skylight on backlit walls, with blue reflections on glazed facades.
    base+=noon*vec3(.062,.081,.103)*(.68+.5*id)*(1.-shade);
    float glazing=smoothstep(.55,.92,id)*facade;
    base=mix(base,base*vec3(.68,.88,1.)+vec3(.04,.085,.13)*noon,glazing);
    float sky=pow(1.-abs(dot(normalize(pos),face)),4.);
    base+=vec3(.12,.18,.21)*sky*noon*bands*facade;
    float spec=pow(max(dot(reflect(normalize(pos),face),sun),0.),105.);
    base+=vec3(1.,.79,.54)*spec*lit*bands*facade;
  }
  if(tower){
    float reflectivity=abs(face.x);
    base=mix(vec3(.015,.041,.058),vec3(.038,.115,.159),lit)*(.46+reflectivity);
    base+=vec3(.135,.087,.053)*dusk()*pow(1.-reflectivity,3.);
    base+=vec3(.092,.18,.194)*noon*(1.-reflectivity);
    base*=.65+.18*horiz+.08*vert;
    base+=vec3(.082,.12,.13)*step(.82,fract(pane.x*.25))*(.18+.33*lit);
    if(id>.52) base+=vec3(.59,.34,.15)*(.34+.31*(1.-lit));
    if(id<.08) base*=.34;
  }
  base*=mix(1.,sunlight(pos),smoothstep(-.08,.55,side));
  base*=1.-facade*density*bands*(.45+.25*daylight+.3*r);
  base+=vec3(.057,.045,.033)*daylight*lit;
  vec3 lamp=mix(vec3(.84,.49,.208),vec3(.96,.78,.59),daylight);
  lamp=mix(lamp,vec3(.58,.74,.87),smoothstep(.58,.9,id));
  base+=lamp*lights*(.34+.66*rand(cell*7.3))*(1.-.7*smoothstep(3800.,14000.,d));
  if(abs(norm.y)>.7 && !tower) {
    vec3 roof=mix(vec3(.22,.235,.26),vec3(.47,.435,.397),seed);
    base=mix(vec3(.025,.03,.056),roof*(.76+.27*noon+.15*n(tex*.35)),lit)*sunlight(pos);
  }
  gl_FragColor=vec4(dither(veil(base,pos)),1.);
}`
export const towerVert=landVert.replace('attribute float tile;', 'attribute float tile; attribute vec3 tint; varying vec3 paint;')
  .replace('pos=position;','pos=position; paint=tint;')
export const towerFrag=common+lighting+`
varying vec3 pos;
varying vec3 norm;
varying float seed;
varying vec3 paint;
void main(){
  vec3 normal=normalize(norm);
  float facing=dot(normal,sun);
  float side=.52+.52*max(facing,0.);
  vec3 diffuse=paint*side*(.26+.83*light())*sunlight(pos);
  vec3 lamps=vec3(.92,.48,.13)*(.28+.44*paint.r);
  if(seed>1.5&&seed<2.5)lamps=vec3(1.,.045,.008);
  if(seed>2.5)lamps*=.09;
  if(seed>.5&&seed<1.5)diffuse+=vec3(.12,.17,.22)*day();
  gl_FragColor=vec4(dither(veil(diffuse+lamps*(1.-smoothstep(-6.,1.,altitude)),pos)),1.);
}`

