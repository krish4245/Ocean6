precision highp float;

in vec3 position;

uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform vec3 cameraPosition;
uniform vec2 uOrigin;

out vec3 vWorld;
out vec3 vNormal;
out float vDist;

// Deterministic world-space seabed height (must match core reefHeight in reef.ts).
float reefHeight(vec2 p) {
  float shelf = sin(p.x * 0.017 + 0.4) * cos(p.y * 0.015 - 0.3) * 2.1;
  float bank = sin((p.x + p.y) * 0.031 + 1.2) * cos((p.x - p.y) * 0.024) * 1.1;
  float micro = sin(p.x * 0.085 - p.y * 0.07) * 0.32 + cos(p.x * 0.14 + p.y * 0.11) * 0.16;
  return clamp(-5.6 + shelf + bank + micro, -10.5, -2.5);
}

void main() {
  vec2 xz = uOrigin + position.xz;
  float h = reefHeight(xz);
  float eps = 0.6;
  float hx = reefHeight(xz + vec2(eps, 0.0));
  float hz = reefHeight(xz + vec2(0.0, eps));
  vNormal = normalize(vec3(h - hx, eps, h - hz));
  // Smoothly drop the seabed over a wide 80 m span so Beer-Lambert
  // transparency fades imperceptibly into deep open ocean water.
  float edgeDist = max(abs(position.x), abs(position.z));
  float edgeDrop = smoothstep(55.0, 118.0, edgeDist);
  h = mix(h, -32.0, edgeDrop);
  vWorld = vec3(xz.x, h, xz.y);
  vDist = distance(vWorld, cameraPosition);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}
