// Pixel Reconstruction · components/RayTracedBackdrop.tsx，深色用冷蓝替换金色。
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 R;      // canvas size (px)
uniform float SS;    // samples per pixel: 4 = rotated-grid supersampling, 1 = off
uniform float T;     // seconds
uniform vec2 P;      // smoothed pointer, -1..1
uniform vec3 BG;     // page background colour
uniform float DARK;  // 1 in dark theme
uniform float FLOW;  // strength of the flowing light along the glass edges (per quality tier)

float A;             // aspect ratio; scene coordinates: x in [0, A], y in [0, 1] (up)
float PX;            // one pixel in scene units

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

// 玻璃边缘的流光：沿着圆周流动的光段，颜色随时间与位置不停变化
vec3 spectrum(float t){ return .5 + .5*cos(6.2832*(t + vec3(0., .33, .67))); }
// 返回 rgb = 流光颜色，a = 强度
vec4 edgeFlow(vec2 p, vec2 c, float speed, float phase){
  float a = atan(p.y - c.y, p.x - c.x);
  float run = fract(a * .32 - T * speed + phase);
  float band = smoothstep(.0, .1, run) * smoothstep(.42, .1, run);      // 一段前亮后拖尾的光
  float band2 = smoothstep(.55, .62, run) * smoothstep(.85, .62, run) * .5;
  vec3 hue = spectrum(T * .05 + a * .35 + phase);
  hue = mix(hue, vec3(.37,.71,1.), DARK * .68);
  return vec4(hue, band + band2);
}
// 深色主题：流光是发光叠加；浅色主题：白底上叠光看不见，改为按强度染上流光的颜色
vec3 applyFlow(vec3 col, vec4 flow, float amount){
  float k = clamp(flow.a * amount * FLOW, 0., 1.);
  return DARK > .5 ? col + flow.rgb * k * 1.3 : mix(col, flow.rgb * .85 + .08, k * .85);
}

// 窗外的光透过百叶窗落下的斜向光带，缓慢移动
float blinds(vec2 p){
  float u = dot(p, normalize(vec2(1., -.58))) * 4.2 + T*.03;
  float bars = smoothstep(.05, .95, .5 + .5*sin(u*6.2832));
  return bars * (.55 + .45*sin(u*1.3 + 1.3)) * smoothstep(-.1, .6, p.y + p.x*.25);
}

vec3 background(vec2 p){
  vec3 a = mix(vec3(.955,.952,.94), vec3(.028,.032,.035), DARK);
  vec3 b = mix(vec3(.87,.90,.94), vec3(.05,.07,.085), DARK);
  vec3 c = mix(a, b, smoothstep(-.2, 1.2, (p.x / A)*.8 + (1. - p.y)*.5));
  c *= 1. - .035*blinds(p)*(1. - DARK*.4);
  // 深色：右下方一团很淡的冷光，黑底不至于死黑
  c += DARK * vec3(.03,.065,.09) * exp(-dot(p - vec2(A*.62, .35), p - vec2(A*.62, .35)) * 3.);
  return c;
}

// 一片磨砂玻璃圆片：着色、边缘斜面、细颗粒、落在后面的柔影
vec3 disc(vec3 under, vec2 p, vec2 c, float r, vec3 tint, float frost){
  float d = length(p - c);
  // 投影：落向右下方，只在圆片外
  float sd = length(p - c - vec2(.025, -.035)) - r;
  under *= 1. - .16 * exp(-max(sd, 0.) * 18.) * step(r, d);
  if (d > r + PX) return under;
  float edge = r - d;
  vec3 g = mix(under, tint, frost);                         // 磨砂：后面的颜色被打散、染色
  g *= .92 + .12 * blinds(p);                                // 光带在玻璃里更明显
  // 纵深：玻璃朝右下方逐渐变深，左上方迎光更亮（参考壁纸的体积感）
  float t = clamp(dot(p - c, normalize(vec2(.55, -.84))) / r * .5 + .5, 0., 1.);
  g *= mix(1.08, .8, t);
  g += (hash(floor(p / PX)) - .5) * .03;                     // 玻璃表面的细颗粒
  g = mix(g, g * .82, smoothstep(.03, .0, edge) * .6);       // 斜面：边缘一圈更厚更深
  float rim = smoothstep(1.6*PX, 0., abs(edge - 1.2*PX));
  g += rim * mix(.55, .45, DARK) * (.55 + .45*dot(normalize(p - c), normalize(vec2(-.6, .8))));
  g = applyFlow(g, edgeFlow(p, c, .045, c.x), smoothstep(3.*PX, 0., abs(edge - 1.2*PX)) + smoothstep(14.*PX, 0., edge) * .35);   // 流光
  float aa = smoothstep(-PX, PX, edge);                      // 抗锯齿的圆边
  return mix(under, g, aa);
}

// 背景 + 两片圆片（不含最前面那片透明大玻璃）
vec3 layers(vec2 p){
  vec3 c = background(p);
  vec2 q = p + P * vec2(-.01, .006);                         // 圆片随指针轻微视差
  vec3 tintA = mix(vec3(.42,.52,.76), vec3(.34,.56,.78), DARK);   // 浅色：雾蓝；深色：冰蓝
  vec3 tintB = mix(vec3(.64,.80,.76), vec3(.10,.135,.16), DARK);  // 浅色：薄荷；深色：石墨灰玻璃
  c = disc(c, q, vec2(A*.80 + .015*sin(T*.06), .88 + .012*sin(T*.05)), .5, tintA, .72);
  c = disc(c, q, vec2(A*.16 + .012*sin(T*.05 + 1.), .1 + .015*sin(T*.07)), .62, tintB, mix(.62, .7, DARK));
  return c;
}

vec3 shade(vec2 frag){
  vec2 p = frag / R.y;
  // 最前面：一片很薄的透明大玻璃，只看得见它的边——一道扫过画面的细亮弧线（“丝带”）。
  // 弧线内侧的东西被它折射，整体错开一点，这就是参考壁纸里圆片被“切断错位”的效果。
  vec2 cc = vec2(A*1.18 + .03*sin(T*.04), -.52) + P * vec2(-.018, .01);
  float rr = 1.42 + .02*sin(T*.05);
  float d = length(p - cc) - rr;
  vec3 col;
  if (d < 0.) {
    vec2 n = normalize(p - cc);
    float lens = exp(d * 9.);                                // 越靠近边缘弯折越强
    vec2 off = -n * (.022 + .05*lens);
    // 三个通道偏移略不同：边缘带一点色散
    col = vec3(layers(p + off*1.04).r, layers(p + off).g, layers(p + off*.96).b);
    col = col * mix(1.03, 1.08, DARK) + mix(.015, .01, DARK);
  } else {
    col = layers(p);
  }
  // 弧线本身：一条极细的高光，深色主题里是冰蓝
  vec3 lineCol = mix(vec3(.96,.98,1.), vec3(.52,.80,.93), DARK);
  float line = exp(-pow(d / (1.1*PX), 2.));
  col += lineCol * (line * .75 + exp(-abs(d) * 90.) * .06);
  // 丝带上的流光：一段彩色光沿弧线缓缓流过，外侧带一点辉光
  col = applyFlow(col, edgeFlow(p, cc, .03, .2), exp(-pow(d / (2.4*PX), 2.)) + exp(-abs(d) * 70.) * .45);
  return col;
}

void main(){
  A = R.x / R.y;
  PX = 1. / R.y;
  vec3 c = vec3(0.);
  for (int i = 0; i < 4; i++){
    if (float(i) >= SS) break;
    vec2 o = SS > 1.5 ? (i == 0 ? vec2(.125,.375) : i == 1 ? vec2(-.375,.125) : i == 2 ? vec2(-.125,-.375) : vec2(.375,-.125)) : vec2(0.);
    c += shade(gl_FragCoord.xy + o);
  }
  c /= SS;
  // 正文区域再向页面底色收一些，颜色整体克制
  vec2 uv = gl_FragCoord.xy / R;
  float calm = smoothstep(.34, .1, abs(uv.x - .5)) * .3;
  c = mix(c, BG, calm);
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898,78.233))) * 43758.5453) - .5) / 255.; // 抖动去色带
  gl_FragColor = vec4(c, 1.);
}
