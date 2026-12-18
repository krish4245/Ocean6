/** WebGPU kernels for an unnormalised, centred, radix-2 inverse FFT. */
const COMPLEX = `
fn cmul(a: vec2f, b: vec2f) -> vec2f {
  return vec2f(a.x*b.x - a.y*b.y, a.x*b.y + a.y*b.x);
}
struct Cell { a: vec4f, b: vec4f };
`;

export const EVOLVE = COMPLEX + `
struct Params { n:u32, bits:u32, size:f32, time:f32, gravity:f32, chop:f32, dt:f32, pad:f32 };
@group(0) @binding(0) var<uniform> p: Params;
@group(0) @binding(1) var<storage,read> initial: array<vec4f>;
@group(0) @binding(2) var<storage,read_write> result: array<Cell>;
@compute @workgroup_size(8,8)
fn main(@builtin(global_invocation_id) id:vec3u) {
  if (id.x >= p.n || id.y >= p.n) { return; }
  let k = (vec2f(id.xy) - vec2f(f32(p.n)*0.5)) * (6.28318530718 / p.size);
  let kl = length(k);
  var a = vec4f(0.0);
  var b = vec4f(0.0);
  if (kl > 0.0) {
    let h0 = initial[id.y*p.n + id.x];
    let phase = sqrt(p.gravity * kl) * p.time;
    let c = cos(phase);
    let s = sin(phase);
    let h = vec2f(h0.x*c - h0.y*s + h0.z*c - h0.w*s,
                  h0.x*s + h0.y*c - h0.z*s - h0.w*c);
    let dir = k / kl;
    a = vec4f(h, h.y*dir.x, -h.x*dir.x);
    b = vec4f(h.y*dir.y, -h.x*dir.y, 0.0, 0.0);
  }
  // Both axes are bit reversed once before the butterfly passes.
  let x = reverseBits(id.x) >> (32u - p.bits);
  let y = reverseBits(id.y) >> (32u - p.bits);
  result[y*p.n+x] = Cell(a,b);
}`;

export const BUTTERFLY = COMPLEX + `
struct Stage { n:u32, span:u32, axis:u32, pad:u32 };
@group(0) @binding(0) var<uniform> p: Stage;
@group(0) @binding(1) var<storage,read> src: array<Cell>;
@group(0) @binding(2) var<storage,read_write> dst: array<Cell>;
fn rotate(v:vec4f, w:vec2f) -> vec4f { return vec4f(cmul(v.xy,w), cmul(v.zw,w)); }
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u) {
  let i = id.x;
  if (i >= p.n*p.n) { return; }
  let x = i % p.n;
  let y = i / p.n;
  let coord = select(x,y,p.axis == 1u);
  let halfSpan = p.span/2u;
  let k = coord % halfSpan;
  let first = (coord / p.span)*p.span + k;
  let second = first + halfSpan;
  let ia = select(y*p.n+first, first*p.n+x, p.axis == 1u);
  let ib = select(y*p.n+second, second*p.n+x, p.axis == 1u);
  let ang = 6.28318530718 * f32(k) / f32(p.span);
  let w = vec2f(cos(ang),sin(ang));
  let a = src[ia];
  let b = src[ib];
  let factor = select(1.0,-1.0,(coord % p.span) >= halfSpan);
  dst[i] = Cell(a.a + factor*rotate(b.a,w), a.b + factor*rotate(b.b,w));
}`;

export const PACK = COMPLEX + `
struct Params { n:u32, bits:u32, size:f32, time:f32, gravity:f32, chop:f32, dt:f32, pad:f32 };
@group(0) @binding(0) var<uniform> p:Params;
@group(0) @binding(1) var<storage,read> src:array<Cell>;
@group(0) @binding(2) var displacement:texture_storage_2d<rgba16float,write>;
@group(0) @binding(3) var previous:texture_2d<f32>;
@group(0) @binding(4) var normalFoam:texture_storage_2d<rgba16float,write>;
fn spatial(x:i32,y:i32) -> vec3f {
  let n = i32(p.n);
  let xx = (x+n)%n;
  let yy = (y+n)%n;
  let c = src[u32(yy*n+xx)];
  // Centred frequency bins require a checkerboard sign after the transform.
  let s = select(1.0,-1.0,((xx+yy)&1) == 1);
  return vec3f(c.a.z*p.chop,c.a.x,c.b.x*p.chop)*s;
}
@compute @workgroup_size(8,8)
fn main(@builtin(global_invocation_id) id:vec3u) {
  if (id.x >= p.n || id.y >= p.n) { return; }
  let x = i32(id.x);
  let y = i32(id.y);
  let dx = (spatial(x+1,y)-spatial(x-1,y)) * (f32(p.n)/(2.0*p.size));
  let dz = (spatial(x,y+1)-spatial(x,y-1)) * (f32(p.n)/(2.0*p.size));
  let j = (1.0+dx.x)*(1.0+dz.z)-dx.z*dz.x;
  let old = textureLoad(previous,vec2i(x,y),0).z;
  let foam = max(old*exp(-p.dt/12.0), 1.0-smoothstep(0.45,0.85,j));
  textureStore(displacement,vec2i(x,y),vec4f(spatial(x,y),j));
  textureStore(normalFoam,vec2i(x,y),vec4f(dx.y,dz.y,foam,j));
}`;
