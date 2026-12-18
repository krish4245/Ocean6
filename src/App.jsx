import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Html, Sky, useGLTF, useProgress, useTexture } from '@react-three/drei'
import { Physics, RigidBody, CuboidCollider, useBeforePhysicsStep } from '@react-three/rapier'
import { Bloom, EffectComposer, N8AO, Vignette } from '@react-three/postprocessing'
import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { Water } from 'three/addons/objects/Water.js'
import { Anchor, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, AudioLines, Compass, Maximize2, Settings2, Volume2, VolumeX, Waves, X } from 'lucide-react'
import { useGameStore } from './store/gameStore.js'

const SEA = '#123c51'
const TAU = Math.PI * 2
const DebugControls = lazy(() => import('./DebugControls.jsx'))

const WAVE_SET = [
  { a: 0.57, k: 0.046, d: [0.89, 0.46], s: 0.68 },
  { a: 0.3, k: 0.082, d: [-0.42, 0.91], s: 1.16 },
  { a: 0.18, k: 0.145, d: [0.17, -0.98], s: 1.7 },
  { a: 0.075, k: 0.27, d: [-0.92, -0.38], s: 2.2 },
]

function getWaveHeightAt(x, z, time, scale = 1) {
  let height = 0
  for (let i = 0; i < WAVE_SET.length; i += 1) {
    const wave = WAVE_SET[i]
    const phase = (x * wave.d[0] + z * wave.d[1]) * wave.k + time * wave.s
    height += wave.a * (0.84 * Math.sin(phase) + 0.16 * Math.sin(phase * 2))
  }
  return height * scale
}

function getWaveNormalAt(x, z, time, scale = 1) {
  let dx = 0
  let dz = 0
  for (const wave of WAVE_SET) {
    const phase = (x * wave.d[0] + z * wave.d[1]) * wave.k + time * wave.s
    const slope = wave.a * wave.k * scale * (0.84 * Math.cos(phase) + 0.32 * Math.cos(2 * phase))
    dx += slope * wave.d[0]
    dz += slope * wave.d[1]
  }
  return new THREE.Vector3(-dx, 1, -dz).normalize()
}

const WAVE_SHADER = `
  uniform vec2 uOceanOrigin;
  uniform float uWaveScale;
  float oceanHeightAt(vec2 p, float t) {
    float h = 0.0;
    ${WAVE_SET.map((wave, index) => `float phase${index} = dot(p, vec2(${wave.d[0]}, ${wave.d[1]})) * ${wave.k} + t * ${wave.s};\n    h += ${wave.a} * (0.84 * sin(phase${index}) + 0.16 * sin(phase${index} * 2.0));`).join('\n    ')}
    return h * uWaveScale;
  }
`

function getSunState(timeOfDay) {
  const elevation = Math.max(0.055, Math.sin(timeOfDay * Math.PI))
  const angle = (timeOfDay - 0.5) * Math.PI
  const horizontal = Math.sqrt(1 - elevation * elevation)
  const direction = new THREE.Vector3(Math.sin(angle) * horizontal, elevation, -Math.cos(angle) * horizontal).normalize()
  const warm = THREE.MathUtils.clamp(1 - elevation * 1.35, 0, 1)
  const color = new THREE.Color('#fff4dc').lerp(new THREE.Color('#ffad68'), warm * 0.68)
  return { direction, color }
}

function Ocean({ simulation, onTime }) {
  const normals = useTexture('/assets/water-normals.jpg')
  const settings = useGameStore((state) => state.settings)
  const water = useMemo(() => {
    normals.wrapS = THREE.RepeatWrapping
    normals.wrapT = THREE.RepeatWrapping
    normals.colorSpace = THREE.NoColorSpace
    const geometry = new THREE.PlaneGeometry(5000, 5000, 180, 180)
    const mesh = new Water(geometry, {
      textureWidth: 512,
      textureHeight: 512,
      waterNormals: normals,
      sunColor: '#ffd6a1',
      waterColor: '#164c62',
      distortionScale: 5.5,
      fog: true,
    })
    mesh.rotation.x = -Math.PI / 2
    mesh.frustumCulled = false
    mesh.material.uniforms.size.value = 1.2
    mesh.material.uniforms.uOceanOrigin = { value: new THREE.Vector2() }
    mesh.material.uniforms.uWaveScale = { value: 1 }
    mesh.material.vertexShader = mesh.material.vertexShader
      .replace('uniform float time;', `uniform float time;\n${WAVE_SHADER}`)
      .replace('void main() {', 'void main() {\nvec3 displacedPosition = position;\nvec2 waveCoord = vec2(position.x + uOceanOrigin.x, -position.y + uOceanOrigin.y);\ndisplacedPosition.z += oceanHeightAt(waveCoord, time);')
      .replaceAll('vec4( position, 1.0 )', 'vec4( displacedPosition, 1.0 )')
    mesh.material.needsUpdate = true
    return mesh
  }, [normals])
  useEffect(() => () => {
    water.geometry.dispose()
    water.material.uniforms.mirrorSampler.value.dispose()
    water.material.dispose()
  }, [water])

  useFrame(({ clock }) => {
    const time = clock.elapsedTime
    onTime.current = time
    const snap = 256
    const x = Math.floor(simulation.position.x / snap) * snap
    const z = Math.floor(simulation.position.z / snap) * snap
    water.position.set(x, 0, z)
    water.material.uniforms.uOceanOrigin.value.set(x, z)
    water.material.uniforms.uWaveScale.value = settings.waveScale * (settings.weather === 'storm' ? 1.75 : settings.weather === 'overcast' ? 1.18 : 1)
    water.material.uniforms.time.value = time
    const sun = getSunState(settings.timeOfDay)
    water.material.uniforms.sunDirection.value.copy(sun.direction)
    water.material.uniforms.sunColor.value.copy(sun.color)
    water.material.uniforms.distortionScale.value = settings.weather === 'storm' ? 8 : 5.5
  })

  return <primitive object={water} />
}

function BoatModel() {
  const gltf = useGLTF('/assets/center-console-fishing-boat.glb')
  const model = useMemo(() => {
    const object = gltf.scene.clone(true)
    const bounds = new THREE.Box3().setFromObject(object)
    const center = bounds.getCenter(new THREE.Vector3())
    const scale = 2.35
    object.scale.setScalar(scale)
    object.position.set(-center.x * scale, -0.48 - bounds.min.y * scale, -center.z * scale)
    object.traverse((part) => {
      if (part.isMesh) {
        part.castShadow = true
        part.receiveShadow = true
      }
    })
    return object
  }, [gltf.scene])

  return <group><primitive object={model} /></group>
}

function FoamTrail({ simulation }) {
  const refs = useRef([])
  const group = useRef(null)
  const wakeRefs = useRef([])
  const sprayRefs = useRef([])
  useFrame(({ clock }) => {
    const surface = getWaveHeightAt(simulation.position.x, simulation.position.z, clock.elapsedTime)
    group.current?.position.set(simulation.position.x, surface + 0.025, simulation.position.z)
    if (group.current) group.current.rotation.y = simulation.yaw
    const speed = simulation.speed.length()
    for (let i = 0; i < refs.current.length; i += 1) {
      const puff = refs.current[i]
      if (!puff) continue
      const spread = (i % 2 === 0 ? -1 : 1) * (0.3 + (i % 5) * 0.22)
      const behind = 2.8 + Math.floor(i / 2) * 1.52 + ((clock.elapsedTime * speed * 0.4 + i * 1.7) % 2)
      puff.position.set(spread, -0.015, behind)
      const fade = THREE.MathUtils.clamp(speed / 5, 0.03, 0.88)
      const scale = fade * (0.22 + (i % 6) * 0.06) * (1 + Math.sin(clock.elapsedTime * 5 + i) * 0.13)
      puff.scale.set(scale * 1.6, 0.07, scale)
      puff.material.opacity = fade * (0.62 - (i % 7) * 0.055)
    }
    const wakeOpacity = THREE.MathUtils.clamp((speed - 1.3) / 14, 0, 0.38)
    for (const wake of wakeRefs.current) if (wake) wake.material.opacity = wakeOpacity
    const sprayStrength = THREE.MathUtils.clamp((speed - 8) / 22, 0, 0.75)
    for (let i = 0; i < sprayRefs.current.length; i += 1) {
      const spray = sprayRefs.current[i]
      if (!spray) continue
      const pulse = sprayStrength * (0.72 + Math.sin(clock.elapsedTime * 16 + i * 2) * 0.28)
      spray.position.set(i === 0 ? -0.43 : 0.43, 0.2 + pulse * 0.5, -1.95)
      spray.scale.setScalar(pulse * (0.22 + i * 0.035))
      spray.material.opacity = pulse * 0.52
    }
  })
  return (
    <group ref={group}>
      <mesh ref={(node) => { wakeRefs.current[0] = node }} position={[-1.45, 0, 2.6]} rotation={[-Math.PI / 2, -0.35, 0]}>
        <planeGeometry args={[0.14, 9]} /><meshBasicMaterial color="#e9f5e9" transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      <mesh ref={(node) => { wakeRefs.current[1] = node }} position={[1.45, 0, 2.6]} rotation={[-Math.PI / 2, 0.35, 0]}>
        <planeGeometry args={[0.14, 9]} /><meshBasicMaterial color="#e9f5e9" transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      {Array.from({ length: 2 }, (_, i) => <mesh key={`spray-${i}`} ref={(node) => { sprayRefs.current[i] = node }}><sphereGeometry args={[0.2, 10, 8]} /><meshBasicMaterial color="#f3fbf5" transparent opacity={0} depthWrite={false} /></mesh>)}
      {Array.from({ length: 22 }, (_, i) => (
        <mesh key={i} ref={(node) => { refs.current[i] = node }}>
          <sphereGeometry args={[1, 12, 8]} />
          <meshBasicMaterial color="#d7f0e8" transparent opacity={0} depthWrite={false} />
        </mesh>
      ))}
    </group>
  )
}

function SplashBurst({ simulation }) {
  const particles = useRef([])
  const motion = useRef([])
  const version = useRef(simulation.splashVersion)
  if (motion.current.length === 0) motion.current = Array.from({ length: 26 }, () => ({ velocity: new THREE.Vector3(), age: 2, life: 1 }))
  useFrame((_, dt) => {
    const nodes = particles.current
    if (simulation.splashVersion !== version.current) {
      version.current = simulation.splashVersion
      for (let i = 0; i < motion.current.length; i += 1) {
        const particle = motion.current[i]
        const angle = (i / motion.current.length) * TAU + Math.sin(i * 8.3) * 0.35
        const strength = 1.1 + simulation.splashStrength * 4
        particle.velocity.set(Math.cos(angle) * strength * 0.65, 1.6 + (i % 7) * 0.38 + simulation.splashStrength * 2.6, Math.sin(angle) * strength * 0.65)
        particle.age = 0
        particle.life = 0.55 + (i % 5) * 0.09
        nodes[i]?.position.set(simulation.position.x, simulation.position.y - 0.24, simulation.position.z)
      }
    }
    for (let i = 0; i < motion.current.length; i += 1) {
      const node = nodes[i]
      const particle = motion.current[i]
      if (!node) continue
      particle.age += dt
      if (particle.age >= particle.life) {
        node.visible = false
        continue
      }
      node.visible = true
      particle.velocity.y -= 5.8 * dt
      node.position.addScaledVector(particle.velocity, dt)
      const fade = 1 - particle.age / particle.life
      node.scale.setScalar((0.06 + simulation.splashStrength * 0.13) * fade)
      node.material.opacity = fade * 0.82
    }
  })
  return <group>{Array.from({ length: 26 }, (_, i) => <mesh key={i} visible={false} ref={(node) => { particles.current[i] = node }}><icosahedronGeometry args={[1, 1]} /><meshBasicMaterial color="#eaf9f4" transparent opacity={0} depthWrite={false} /></mesh>)}</group>
}

function LoadingScreen() {
  const { progress } = useProgress()
  return <Html fullscreen><div className="loading-screen"><div className="loading-mark"><Waves size={21} /></div><span>PREPARING THE SEA</span><div className="loading-track"><i style={{ width: `${Math.max(8, progress)}%` }} /></div><small>{Math.round(progress)}%</small></div></Html>
}

function PalmInstances({ trees }) {
  const { scene } = useGLTF('/models/tall-coconut-palm.glb')
  const refs = useRef([])
  const parts = useMemo(() => {
    scene.updateMatrixWorld(true)
    const materials = new Map()
    const found = []
    scene.traverse((part) => {
      if (!part.isMesh) return
      const materialKey = part.material
      let material = materials.get(materialKey)
      if (!material) {
        material = materialKey.clone()
        material.transparent = false
        materials.set(materialKey, material)
      }
      found.push({ geometry: part.geometry, material, matrix: part.matrixWorld.clone() })
    })
    return found
  }, [scene])

  useLayoutEffect(() => {
    const root = new THREE.Object3D()
    for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
      const instance = refs.current[partIndex]
      if (!instance) continue
      for (let i = 0; i < trees.length; i += 1) {
        const tree = trees[i]
        root.position.set(tree.pos[0], tree.pos[1], tree.pos[2])
        root.rotation.set(0, tree.rot, 0)
        root.scale.setScalar(tree.scale * 0.78)
        root.updateMatrix()
        instance.setMatrixAt(i, root.matrix.clone().multiply(parts[partIndex].matrix))
      }
      instance.instanceMatrix.needsUpdate = true
      instance.computeBoundingSphere()
    }
  }, [parts, trees])

  return (
    <group>
      {parts.map((part, i) => (
        <instancedMesh
          key={i}
          ref={(node) => { refs.current[i] = node }}
          args={[part.geometry, part.material, trees.length]}
          castShadow
          receiveShadow
        />
      ))}
    </group>
  )
}

function islandElevation(normalizedRadius, angle, seed) {
  const shore = 1 - THREE.MathUtils.smoothstep(normalizedRadius, 0.8, 1.06)
  const ridge = 0.5 + 0.25 * Math.sin(angle * 2 + seed) + 0.17 * Math.cos(angle * 3 - seed)
  const inland = 0.3 + Math.sin(Math.min(normalizedRadius, 1) * Math.PI * 0.5) * 0.7
  return 0.08 + shore * (0.48 + ridge * 2.55) * inland
}

function Island({ data, simulation, timeRef }) {
  const group = useRef()
  const geo = useMemo(() => {
    const rows = 9
    const sides = 32
    const verts = []
    const indices = []
    for (let row = 0; row <= rows; row += 1) {
      const t = row / rows
      for (let side = 0; side <= sides; side += 1) {
        const angle = side / sides * TAU
        const jitter = 1 + 0.12 * Math.sin(angle * 3 + data.seed) + 0.065 * Math.cos(angle * 5 - data.seed * 2)
        const radius = data.radius * t * jitter
        const x = Math.cos(angle) * radius
        const z = Math.sin(angle) * radius
        const normalizedRadius = Math.sqrt(x * x + z * z) / data.radius
        const y = islandElevation(normalizedRadius, angle, data.seed)
        verts.push(x, y, z)
        if (row < rows && side < sides) {
          const a = row * (sides + 1) + side
          const b = a + sides + 1
          indices.push(a, a + 1, b, a + 1, b + 1, b)
        }
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
    g.setIndex(indices)
    g.computeVertexNormals()
    return g
  }, [data.radius, data.seed])

  const treePositions = useMemo(() => {
    const rng = (index) => {
      const v = Math.sin((index + 1) * 127.1 + data.seed * 311.7) * 43758.5453
      return v - Math.floor(v)
    }
    return Array.from({ length: 18 }, (_, i) => {
      const a = rng(i * 2) * TAU
      const r = data.radius * (0.1 + rng(i * 2 + 1) * 0.7)
      return { pos: [Math.cos(a) * r, islandElevation(r / data.radius, a, data.seed) + 0.04, Math.sin(a) * r], scale: 0.72 + rng(i + 70) * 0.25, rot: a }
    })
  }, [data.radius, data.seed])

  useFrame(() => {
    if (!group.current) return
    const dx = data.x - simulation.position.x
    const dz = data.z - simulation.position.z
    const distance = Math.hypot(dx, dz)
    const t = timeRef.current
    group.current.position.set(data.x, 0.04 + Math.sin(t * 0.7 + data.seed) * 0.07, data.z)
    const opacity = THREE.MathUtils.smoothstep(1250 - distance, 0, 180)
    group.current.visible = opacity > 0.008
    group.current.traverse((obj) => {
      if (!obj.isMesh) return
      const mat = obj.material
      if (mat && 'opacity' in mat) {
        mat.transparent = opacity < 0.995
        mat.opacity = opacity
      }
    })
  })

  return (
    <group ref={group}>
      <mesh geometry={geo} receiveShadow castShadow>
        <meshStandardMaterial color="#9b9473" roughness={0.94} />
      </mesh>
      {/* Pale, shallow reef shelf around every coast marks the no-go water. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
        <ringGeometry args={[data.radius * 0.94, data.radius * 1.24, 72]} />
        <meshStandardMaterial color="#70a495" roughness={0.55} metalness={0.12} transparent opacity={0.34} />
      </mesh>
      <PalmInstances trees={treePositions} />
      {Array.from({ length: 10 }, (_, i) => {
        const a = i * TAU / 10 + data.seed
        const r = data.radius * (0.73 + (i % 3) * 0.08)
        return (
          <mesh key={`rock-${i}`} position={[Math.cos(a) * r, islandElevation(r / data.radius, a, data.seed) + 0.2, Math.sin(a) * r]} rotation={[0.1 * i, a, 0.13]} castShadow>
            <dodecahedronGeometry args={[2.3 + (i % 3) * 0.8, 0]} />
            <meshStandardMaterial color="#827d68" roughness={0.97} />
          </mesh>
        )
      })}
    </group>
  )
}

const ISLAND_SPACING = 1800
function islandRandom(x, z, salt) {
  const value = Math.sin(x * 127.1 + z * 311.7 + salt * 74.7) * 43758.5453
  return value - Math.floor(value)
}

function getIslandsAround(x, z) {
  const centerX = Math.floor(x / ISLAND_SPACING)
  const centerZ = Math.floor(z / ISLAND_SPACING)
  const islands = []
  for (let dz = -2; dz <= 2; dz += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const cellX = centerX + dx
      const cellZ = centerZ + dz
      const offsetX = cellX === 0 && cellZ === 0 ? -390 : (islandRandom(cellX, cellZ, 1) - 0.5) * 720
      const offsetZ = cellX === 0 && cellZ === 0 ? -520 : (islandRandom(cellX, cellZ, 2) - 0.5) * 720
      const seed = Math.round(islandRandom(cellX, cellZ, 3) * 100000) / 1000
      islands.push({
        x: cellX * ISLAND_SPACING + offsetX,
        z: cellZ * ISLAND_SPACING + offsetZ,
        radius: 104 + islandRandom(cellX, cellZ, 4) * 112,
        seed,
      })
    }
  }
  return islands
}

function World({ simulation, onTime, islands }) {
  const { gl } = useThree()
  const settings = useGameStore((state) => state.settings)
  const sun = useMemo(() => getSunState(settings.timeOfDay), [settings.timeOfDay])
  const weather = settings.weather
  const fog = useMemo(() => new THREE.FogExp2(weather === 'storm' ? '#718d97' : '#a4c7c8', weather === 'storm' ? 0.00072 : 0.00048), [weather])
  const lightScale = Math.max(0.32, Math.sin(settings.timeOfDay * Math.PI)) * (weather === 'overcast' ? 0.54 : weather === 'storm' ? 0.34 : 1)
  useEffect(() => {
    gl.outputColorSpace = THREE.SRGBColorSpace
    gl.toneMapping = THREE.ACESFilmicToneMapping
    gl.toneMappingExposure = 0.94
    gl.shadowMap.enabled = true
    gl.shadowMap.type = THREE.PCFSoftShadowMap
  }, [fog, gl])

  return (
    <>
      <color attach="background" args={['#b5d2cf']} />
      <Sky distance={450000} sunPosition={[sun.direction.x * 100, sun.direction.y * 100, sun.direction.z * 100]} rayleigh={weather === 'overcast' ? 1.7 : 2.7} turbidity={weather === 'overcast' ? 13 : weather === 'storm' ? 18 : 8} mieCoefficient={weather === 'storm' ? 0.012 : 0.006} mieDirectionalG={0.81} />
      <ambientLight intensity={0.48 + lightScale * 0.35} color="#b7d5db" />
      <hemisphereLight intensity={0.72 + lightScale * 0.58} color="#d9e8e5" groundColor="#453e35" />
      <directionalLight position={sun.direction.clone().multiplyScalar(400)} color={sun.color} intensity={1.1 + lightScale * 1.5} castShadow shadow-mapSize-width={2048} shadow-mapSize-height={2048} shadow-camera-far={1200} shadow-camera-left={-320} shadow-camera-right={320} shadow-camera-top={320} shadow-camera-bottom={-320} shadow-bias={-0.00018} />
      <primitive object={fog} attach="fog" />
      <Ocean simulation={simulation} onTime={onTime} />
      <group>
        {islands.map((island) => <Island key={`${island.x}:${island.z}`} data={island} simulation={simulation} timeRef={onTime} />)}
      </group>
    </>
  )
}

function SceneEffects() {
  const quality = useGameStore((state) => state.settings.quality)
  const low = quality === 'low'
  const resolutionScale = quality === 'low' ? 0.65 : quality === 'medium' ? 0.82 : 1
  return (
    <EffectComposer multisampling={low ? 0 : 2} enableNormalPass={!low} resolutionScale={resolutionScale}>
      {!low && <N8AO aoRadius={0.55} intensity={1.05} quality={quality === 'ultra' ? 'high' : 'medium'} halfRes />}
      <Bloom luminanceThreshold={0.82} luminanceSmoothing={0.18} intensity={0.28} mipmapBlur />
      <Vignette offset={0.3} darkness={0.13} />
    </EffectComposer>
  )
}

function applyBoatForces(body, simulation, keys, islands, temp, time, splashCooldown, onSplash) {
  const positionRaw = body.translation()
  const rotationRaw = body.rotation()
  const velocityRaw = body.linvel()
  const angularRaw = body.angvel()
  const position = temp.position.set(positionRaw.x, positionRaw.y, positionRaw.z)
  const velocity = temp.velocity.set(velocityRaw.x, velocityRaw.y, velocityRaw.z)
  const angularVelocity = temp.angularVelocity.set(angularRaw.x, angularRaw.y, angularRaw.z)
  const quaternion = temp.quaternion.set(rotationRaw.x, rotationRaw.y, rotationRaw.z, rotationRaw.w)
  const forward = temp.forward.set(0, 0, -1).applyQuaternion(quaternion)
  const side = temp.side.set(1, 0, 0).applyQuaternion(quaternion)
  const forwardSpeed = velocity.dot(forward)
  const speed = velocity.length()
  const pad = navigator.getGamepads?.()[0]
  const keyThrottle = (keys.current.has('KeyW') || keys.current.has('ArrowUp') ? 1 : 0) - (keys.current.has('KeyS') || keys.current.has('ArrowDown') ? 1 : 0)
  const padThrottle = pad ? (pad.buttons[7]?.value || 0) - (pad.buttons[6]?.value || 0) : 0
  const throttle = THREE.MathUtils.clamp(keyThrottle + padThrottle, -1, 1)
  const keySteer = (keys.current.has('KeyD') || keys.current.has('ArrowRight') ? 1 : 0) - (keys.current.has('KeyA') || keys.current.has('ArrowLeft') ? 1 : 0)
  const steer = THREE.MathUtils.clamp(keySteer + (pad?.axes[0] || 0), -1, 1)
  const boost = keys.current.has('ShiftLeft') || keys.current.has('ShiftRight') || Boolean(pad?.buttons[5]?.pressed)
  const brake = keys.current.has('Space') || Boolean(pad?.buttons[1]?.pressed)
  const dt = 1 / 60
  simulation.throttle = THREE.MathUtils.damp(simulation.throttle || 0, brake ? 0 : throttle, 1.45, dt)
  simulation.impact = Math.max(0, (simulation.impact || 0) - dt * 1.7)
  const tuning = useGameStore.getState().debugTuning
  const settings = useGameStore.getState().settings
  const waveScale = settings.waveScale * (settings.weather === 'storm' ? 1.75 : settings.weather === 'overcast' ? 1.18 : 1)
  const thrust = tuning.enginePower * simulation.throttle * (boost ? 1.35 : 1)

  const probes = [[-0.55, -0.16, -1.4], [0.55, -0.16, -1.4], [-0.62, -0.18, -0.55], [0.62, -0.18, -0.55], [-0.57, -0.17, 1.35], [0.57, -0.17, 1.35]]
  let wetSamples = 0
  for (const [x, y, z] of probes) {
    const offset = temp.offset.set(x, y, z).applyQuaternion(quaternion)
    const point = temp.point.copy(position).add(offset)
    const depth = getWaveHeightAt(point.x, point.z, time, waveScale) - point.y
    if (depth > -0.08) wetSamples += 1
    const pointVelocityY = velocity.y + angularVelocity.z * offset.x - angularVelocity.x * offset.z
    const lift = THREE.MathUtils.clamp(depth * tuning.buoyancy - pointVelocityY * 1900, 0, 5200)
    if (lift > 0) body.addForceAtPoint({ x: 0, y: lift, z: 0 }, { x: point.x, y: point.y, z: point.z }, true)
  }

  const stern = temp.point.copy(position).addScaledVector(forward, -1.82)
  const engineForce = temp.force.copy(forward).multiplyScalar(thrust)
  body.addForceAtPoint({ x: engineForce.x, y: engineForce.y, z: engineForce.z }, { x: stern.x, y: stern.y, z: stern.z }, true)
  const rudder = -steer * forwardSpeed * 34
  const rudderForce = temp.force.copy(side).multiplyScalar(rudder)
  body.addForceAtPoint({ x: rudderForce.x, y: 0, z: rudderForce.z }, { x: stern.x, y: stern.y, z: stern.z }, true)

  const horizontalDrag = 76 + speed * 15
  body.addForce({ x: -velocity.x * horizontalDrag, y: -velocity.y * 95, z: -velocity.z * horizontalDrag }, true)
  const lateralSpeed = velocity.dot(side)
  const lateralForce = temp.force.copy(side).multiplyScalar(-lateralSpeed * 680)
  body.addForce({ x: lateralForce.x, y: 0, z: lateralForce.z }, true)
  if (brake) body.addForce({ x: -velocity.x * 1150, y: -velocity.y * 700, z: -velocity.z * 1150 }, true)
  const planing = THREE.MathUtils.smoothstep(Math.abs(forwardSpeed), 7, 18)
  if (planing > 0) {
    const bow = temp.point.copy(position).addScaledVector(forward, 1.76)
    body.addForceAtPoint({ x: 0, y: planing * 1550, z: 0 }, { x: bow.x, y: bow.y, z: bow.z }, true)
  }
  const bankTorque = forward.clone().multiplyScalar(steer * Math.min(speed, 20) * 82)
  body.addTorque({ x: bankTorque.x, y: 0, z: bankTorque.z }, true)

  for (const island of islands) {
    const dx = position.x - island.x
    const dz = position.z - island.z
    const distance = Math.hypot(dx, dz)
    const safe = island.radius * 1.38 + 22
    if (distance < safe) {
      const nx = dx / Math.max(distance, 0.001)
      const nz = dz / Math.max(distance, 0.001)
      position.x = island.x + nx * safe
      position.z = island.z + nz * safe
      body.setTranslation({ x: position.x, y: position.y, z: position.z }, true)
      const toward = velocity.x * nx + velocity.z * nz
      if (toward < 0) body.setLinvel({ x: velocity.x - nx * toward * 1.65, y: velocity.y, z: velocity.z - nz * toward * 1.65 }, true)
    }
  }

  if (wetSamples < 2 && velocity.y > 0.8) simulation.airborne = true
  if (simulation.airborne && wetSamples >= 4 && velocity.y < -2.2 && time > splashCooldown.current) {
    simulation.airborne = false
    simulation.impact = Math.min(1, Math.abs(velocity.y) * 0.13)
    splashCooldown.current = time + 1.1
    onSplash?.()
  }
}

function Boat({ simulation, keys, onMetrics, onTime, onSplash, islands }) {
  const bodyRef = useRef(null)
  const hudClock = useRef(0)
  const splashCooldown = useRef(0)
  const { camera } = useThree()
  const temp = useMemo(() => ({
    position: new THREE.Vector3(),
    velocity: new THREE.Vector3(),
    angularVelocity: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    yawQuaternion: new THREE.Quaternion(),
    euler: new THREE.Euler(0, 0, 0, 'YXZ'),
    forward: new THREE.Vector3(),
    side: new THREE.Vector3(),
    offset: new THREE.Vector3(),
    point: new THREE.Vector3(),
    force: new THREE.Vector3(),
    cameraTarget: new THREE.Vector3(),
    cameraPosition: new THREE.Vector3(),
    aim: new THREE.Vector3(),
    angles: new THREE.Vector3(),
  }), [])

  useBeforePhysicsStep(() => {
    const body = bodyRef.current
    if (body) applyBoatForces(body, simulation, keys, islands, temp, onTime.current, splashCooldown, onSplash)
  })

  useFrame((state, rawDelta) => {
    const body = bodyRef.current
    if (!body) return
    const dt = Math.min(rawDelta, 0.04)
    const time = state.clock.elapsedTime
    onTime.current = time
    const positionRaw = body.translation()
    const rotationRaw = body.rotation()
    const velocityRaw = body.linvel()
    const angularRaw = body.angvel()
    const position = temp.position.set(positionRaw.x, positionRaw.y, positionRaw.z)
    const velocity = temp.velocity.set(velocityRaw.x, velocityRaw.y, velocityRaw.z)
    const angularVelocity = temp.angularVelocity.set(angularRaw.x, angularRaw.y, angularRaw.z)
    const quaternion = temp.quaternion.set(rotationRaw.x, rotationRaw.y, rotationRaw.z, rotationRaw.w)
    const yaw = temp.euler.setFromQuaternion(quaternion, 'YXZ').y
    const forward = temp.forward.set(0, 0, -1).applyQuaternion(quaternion)
    const side = temp.side.set(1, 0, 0).applyQuaternion(quaternion)
    const forwardSpeed = velocity.dot(forward)
    const speed = velocity.length()
    simulation.position.copy(position)
    simulation.speed.copy(velocity)
    simulation.yaw = yaw
    const cameraMode = useGameStore.getState().cameraMode
    const cameraForward = temp.angles.set(0, yaw, 0)
    temp.yawQuaternion.setFromEuler(new THREE.Euler(cameraForward.x, cameraForward.y, cameraForward.z))
    const focus = temp.cameraTarget.copy(position)
    if (cameraMode === 'bow') {
      temp.cameraPosition.set(0, 1.02, -0.75).applyQuaternion(quaternion).add(position)
      temp.aim.copy(focus).addScaledVector(forward, 28).add(new THREE.Vector3(0, 0.55, 0))
    } else {
      temp.cameraPosition.set(0, 4.8, 13.5).applyQuaternion(temp.yawQuaternion).add(position)
      temp.aim.copy(focus).addScaledVector(forward, 8).add(new THREE.Vector3(0, 0.7, 0))
    }
    const shake = simulation.impact * 0.1 + Math.min(speed / 24, 1) * 0.018
    temp.cameraPosition.x += Math.sin(time * 31) * shake
    temp.cameraPosition.y += Math.sin(time * 24) * shake * 0.55
    camera.position.lerp(temp.cameraPosition, 1 - Math.exp(-dt * (cameraMode === 'bow' ? 7 : 2.6)))
    camera.lookAt(temp.aim)
    const wantedFov = (cameraMode === 'bow' ? 63 : 47) + Math.min(speed / 21, 1) * (cameraMode === 'bow' ? 4 : 8)
    if (Math.abs(camera.fov - wantedFov) > 0.08) {
      camera.fov = THREE.MathUtils.damp(camera.fov, wantedFov, 3.5, dt)
      camera.updateProjectionMatrix()
    }

    if (time - hudClock.current > 0.12) {
      hudClock.current = time
      const heading = ((THREE.MathUtils.radToDeg(yaw) % 360) + 360) % 360
      onMetrics({ speed: Math.max(0, forwardSpeed * 1.94384), heading, throttle: simulation.throttle, moving: speed > 0.45, fps: Math.round(1 / Math.max(rawDelta, 0.001)), x: position.x, z: position.z })
    }
  })

  return (
    <RigidBody
      ref={bodyRef}
      type="dynamic"
      position={[0, 0.62, 0]}
      colliders={false}
      canSleep={false}
      ccd
      linearDamping={0.08}
      angularDamping={1.05}
      additionalSolverIterations={4}
    >
      <CuboidCollider args={[0.83, 0.38, 2.12]} position={[0, -0.05, 0]} mass={780} friction={0.25} restitution={0.02} />
      <BoatModel />
    </RigidBody>
  )
}

function MiniMap({ heading, islands }) {
  return (
    <div className="map-shell" aria-label="Nearby islands radar">
      <div className="map-heading"><span>OPEN WATER</span><span>RANGE · 2 NM</span></div>
      <svg className="mini-map" viewBox="0 0 170 170" role="img" aria-label="Compass and nearby coastline">
        <defs>
          <radialGradient id="radarGlow"><stop offset="0" stopColor="#8ad6ca" stopOpacity=".19"/><stop offset="1" stopColor="#153e4a" stopOpacity="0"/></radialGradient>
          <clipPath id="radarClip"><circle cx="85" cy="85" r="71" /></clipPath>
        </defs>
        <circle cx="85" cy="85" r="71" fill="#143c49" fillOpacity=".56" stroke="#cce2da" strokeOpacity=".3" />
        <circle cx="85" cy="85" r="52" fill="none" stroke="#d2e4dc" strokeOpacity=".12" />
        <circle cx="85" cy="85" r="29" fill="none" stroke="#d2e4dc" strokeOpacity=".15" />
        <circle cx="85" cy="85" r="71" fill="url(#radarGlow)" />
        <path d="M85 14v142M14 85h142" stroke="#d2e4dc" strokeOpacity=".12" />
        <g clipPath="url(#radarClip)">
          {islands.map((island) => <ellipse key={island.seed} cx={85 + island.x} cy={85 + island.z} rx={Math.max(6, island.r)} ry={Math.max(4, island.r * .71)} transform={`rotate(${island.angle} ${85 + island.x} ${85 + island.z})`} fill="#849879" fillOpacity=".88" stroke="#c2c1a1" strokeOpacity=".7" strokeWidth="1.2" />)}
        </g>
        <g transform={`rotate(${-heading} 85 85)`}>
          <path d="M85 68 91 91 85 86 79 91Z" fill="#f4ead1" />
          <path d="M85 68 85 86 91 91Z" fill="#9ee2cc" />
        </g>
        <circle cx="85" cy="85" r="2.2" fill="#f1e8d5" />
      </svg>
      <div className="map-cardinal"><span>N</span><span>E</span><span>S</span><span>W</span></div>
    </div>
  )
}

function SoundEngine({ enabled, speedRef, simulation, volume }) {
  const tracks = useRef(null)
  const enabledRef = useRef(enabled)
  const volumeRef = useRef(volume)
  const lastSplash = useRef(0)
  enabledRef.current = enabled
  volumeRef.current = volume

  useEffect(() => {
    const audio = {
      engine: new Audio('/audio/boat_engine.ogg'),
      rush: new Audio('/audio/boat_rush.ogg'),
      wind: new Audio('/audio/wind.ogg'),
      slap: new Audio('/audio/hull_slap.ogg'),
      splash: new Audio('/audio/splash.ogg'),
    }
    for (const key of ['engine', 'rush', 'wind']) {
      audio[key].loop = true
      audio[key].preload = 'auto'
      audio[key].volume = 0
    }
    audio.slap.preload = 'auto'
    audio.splash.preload = 'auto'
    tracks.current = audio
    const start = () => {
      if (!enabledRef.current) return
      for (const key of ['engine', 'rush', 'wind']) audio[key].play().catch(() => {})
    }
    window.addEventListener('pointerdown', start)
    window.addEventListener('keydown', start)
    return () => {
      window.removeEventListener('pointerdown', start)
      window.removeEventListener('keydown', start)
      for (const clip of Object.values(audio)) {
        clip.pause()
        clip.src = ''
      }
      tracks.current = null
    }
  }, [])

  useEffect(() => {
    if (enabled) {
      for (const key of ['engine', 'rush', 'wind']) tracks.current?.[key].play().catch(() => {})
    } else if (tracks.current) {
      for (const key of ['engine', 'rush', 'wind']) tracks.current[key].pause()
    }
  }, [enabled])

  useEffect(() => {
    let id
    const update = () => {
      const audio = tracks.current
      if (audio) {
        const speed = THREE.MathUtils.clamp(Math.max(0, speedRef.current) / 32, 0, 1)
        const master = enabledRef.current ? volumeRef.current : 0
        audio.engine.volume = master * (0.13 + speed * 0.35)
        audio.engine.playbackRate = 0.78 + speed * 0.72
        audio.rush.volume = master * speed * 0.54
        audio.rush.playbackRate = 0.82 + speed * 0.55
        audio.wind.volume = master * (0.1 + speed * 0.2)
        audio.wind.playbackRate = 0.92 + speed * 0.2
        if (simulation.splashVersion !== lastSplash.current) {
          lastSplash.current = simulation.splashVersion
          if (enabledRef.current) {
            const clip = simulation.splashStrength > 0.55 ? audio.splash : audio.slap
            clip.volume = master * Math.min(1, 0.38 + simulation.splashStrength * 0.72)
            clip.currentTime = 0
            clip.play().catch(() => {})
          }
        }
      }
      id = requestAnimationFrame(update)
    }
    id = requestAnimationFrame(update)
    return () => cancelAnimationFrame(id)
  }, [simulation, speedRef])
  return null
}

function SettingsPanel({ settings, setSetting, onClose }) {
  return (
    <section className="settings-panel" aria-label="Voyage settings">
      <div className="settings-heading"><div><span>VESSEL & SEA</span><h2>Voyage settings</h2></div><button className="settings-close" aria-label="Close settings" onClick={onClose}><X size={17} /></button></div>
      <label className="setting-row"><span>Graphics quality</span><select value={settings.quality} onChange={(event) => setSetting('quality', event.target.value)}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="ultra">Ultra</option></select></label>
      <label className="setting-row"><span>Sea & weather</span><select value={settings.weather} onChange={(event) => setSetting('weather', event.target.value)}><option value="clear">Clear</option><option value="overcast">Overcast</option><option value="storm">Storm swell</option></select></label>
      <label className="setting-range"><span><span>Time of day</span><b>{settings.timeOfDay < 0.2 || settings.timeOfDay > 0.8 ? 'GOLDEN HOUR' : settings.timeOfDay < 0.5 ? 'MORNING' : 'AFTERNOON'}</b></span><input type="range" min="0.06" max="0.94" step="0.01" value={settings.timeOfDay} onChange={(event) => setSetting('timeOfDay', Number(event.target.value))} /></label>
      <label className="setting-range"><span><span>Wave height</span><b>{settings.waveScale.toFixed(1)}×</b></span><input type="range" min="0.55" max="1.65" step="0.05" value={settings.waveScale} onChange={(event) => setSetting('waveScale', Number(event.target.value))} /></label>
      <label className="setting-range"><span><span>Master volume</span><b>{Math.round(settings.volume * 100)}%</b></span><input type="range" min="0" max="1" step="0.01" value={settings.volume} onChange={(event) => setSetting('volume', Number(event.target.value))} /></label>
      <p>WASD steer · Shift boost · Space brake · C camera · H hide instruments</p>
    </section>
  )
}

function App() {
  const keys = useRef(new Set())
  const timeRef = useRef(0)
  const speedRef = useRef(0)
  const [metrics, setMetrics] = useState({ speed: 0, heading: 0, throttle: 0, moving: false, fps: 0 })
  const [sound, setSound] = useState(false)
  const [mobileKeys, setMobileKeys] = useState(() => new Set())
  const [elapsed, setElapsed] = useState(0)
  const simulation = useMemo(() => ({
    position: new THREE.Vector3(0, 0, 0),
    speed: new THREE.Vector3(0, 0, 0),
    yaw: 0,
    throttle: 0,
    impact: 0,
    airborne: false,
    splashVersion: 0,
    splashStrength: 0,
  }), [])
  const updateMetrics = useCallback((value) => {
    speedRef.current = value.speed
    setMetrics(value)
  }, [])

  useEffect(() => {
    const update = (event, down) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(event.code)) event.preventDefault()
      if (down) {
        if (!keys.current.has(event.code)) {
          if (event.code === 'KeyC') useGameStore.getState().cycleCamera()
          if (event.code === 'KeyH') useGameStore.getState().toggleHud()
          if (event.code === 'F3') useGameStore.getState().toggleDebug()
          if (event.code === 'Escape') useGameStore.getState().setSettingsOpen(false)
        }
        keys.current.add(event.code)
      } else keys.current.delete(event.code)
    }
    const onDown = (event) => update(event, true)
    const onUp = (event) => update(event, false)
    const onBlur = () => { keys.current.clear(); setMobileKeys(new Set()) }
    const onVisibility = () => { if (document.hidden) { keys.current.clear(); setMobileKeys(new Set()) } }
    const timer = window.setInterval(() => setElapsed((seconds) => seconds + 1), 1000)
    window.addEventListener('keydown', onDown)
    window.addEventListener('keyup', onUp)
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('keydown', onDown)
      window.removeEventListener('keyup', onUp)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const setTouchKey = (code, down) => {
    if (down) keys.current.add(code)
    else keys.current.delete(code)
    setMobileKeys((current) => {
      const next = new Set(current)
      if (down) next.add(code)
      else next.delete(code)
      return next
    })
  }

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {})
    else document.exitFullscreen?.()
  }

  const islandCellX = Math.floor((metrics.x || 0) / ISLAND_SPACING)
  const islandCellZ = Math.floor((metrics.z || 0) / ISLAND_SPACING)
  const islands = useMemo(() => getIslandsAround(islandCellX * ISLAND_SPACING, islandCellZ * ISLAND_SPACING), [islandCellX, islandCellZ])
  const nearby = useMemo(() => islands.map((island) => {
    const angle = simulation.yaw
    const dx = island.x - simulation.position.x
    const dz = island.z - simulation.position.z
    return {
      seed: island.seed,
      x: Math.max(-68, Math.min(68, (dx * Math.cos(angle) - dz * Math.sin(angle)) * 0.16)),
      z: Math.max(-68, Math.min(68, (dx * Math.sin(angle) + dz * Math.cos(angle)) * 0.16)),
      r: island.radius * 0.16,
      angle: (island.seed * 17) % 90,
    }
  }), [islands, metrics.x, metrics.z, simulation.position.x, simulation.position.z, simulation.yaw])

  const settings = useGameStore((state) => state.settings)
  const settingsOpen = useGameStore((state) => state.settingsOpen)
  const hudVisible = useGameStore((state) => state.hudVisible)
  const debugVisible = useGameStore((state) => state.debugVisible)
  const setSetting = useGameStore((state) => state.setSetting)
  const setSettingsOpen = useGameStore((state) => state.setSettingsOpen)

  return (
    <main className={`experience${hudVisible ? '' : ' hud-hidden'}`}>
      <Canvas
        shadows
        dpr={settings.quality === 'low' ? [0.8, 1] : settings.quality === 'medium' ? [1, 1.3] : settings.quality === 'ultra' ? [1, 2] : [1, 1.65]}
        gl={{ antialias: true, powerPreference: 'high-performance', alpha: false }}
        camera={{ position: [0, 5.3, 13.5], fov: 47, near: 0.1, far: 8000 }}
        onCreated={({ camera }) => camera.lookAt(0, 0, -8)}
      >
        <Suspense fallback={<LoadingScreen />}>
          <Physics gravity={[0, -9.81, 0]} timeStep={1 / 60} interpolate>
            <World simulation={simulation} onTime={timeRef} islands={islands} />
            <Boat simulation={simulation} keys={keys} onMetrics={updateMetrics} onTime={timeRef} islands={islands} onSplash={() => {
              simulation.splashVersion += 1
              simulation.splashStrength = simulation.impact
            }} />
            <FoamTrail simulation={simulation} />
          </Physics>
          <SplashBurst simulation={simulation} />
          <SceneEffects />
        </Suspense>
      </Canvas>
      {debugVisible && <Suspense fallback={null}><DebugControls /></Suspense>}
      <div className="color-grade" />
      <header className="topbar">
        <a className="brand" href="#" aria-label="Blue Hour home">
          <span className="brand-mark"><Waves size={18} strokeWidth={1.65} /></span>
          <span className="brand-type">BLUE<span>HOUR</span></span>
        </a>
        <div className="voyage-tag"><span className="live-dot" /> SOLO VOYAGE <i /> NO DESTINATION</div>
        <div className="top-actions">
          <button className="icon-button" aria-label={sound ? 'Mute ocean and engine' : 'Enable ocean and engine audio'} onClick={() => setSound((value) => !value)}>{sound ? <Volume2 size={16} /> : <VolumeX size={16} />}</button>
          <button className="icon-button" aria-label="Open settings" onClick={() => setSettingsOpen(!settingsOpen)}><Settings2 size={16} /></button>
          <button className="icon-button" aria-label="Toggle fullscreen" onClick={toggleFullscreen}><Maximize2 size={16} /></button>
        </div>
      </header>

      {settingsOpen && <SettingsPanel settings={settings} setSetting={setSetting} onClose={() => setSettingsOpen(false)} />}

      <section className="scene-heading" aria-label="Current voyage">
        <div className="eyebrow"><span className="eyebrow-line" /> PACIFIC · OPEN WATER</div>
        <h1>Nothing ahead.<br /><em>Everything around.</em></h1>
        <p>Just the sea, the wind, and a little more horizon.</p>
      </section>

      <div className="sun-coordinate"><span>WIND</span><strong>ENE <small>08</small></strong><span className="sun-symbol">✳</span></div>
      <MiniMap heading={metrics.heading} islands={nearby} />
      {debugVisible && <div className="debug-readout"><span>SIMULATION</span><b>{metrics.fps} FPS</b><small>{metrics.speed.toFixed(1)} KN · X {Math.round(metrics.x || 0)} · Z {Math.round(metrics.z || 0)}</small></div>}

      <section className="instrument" aria-label="Boat instruments">
        <div className="speed-instrument">
          <div className="speed-ring">
            <svg viewBox="0 0 88 88" aria-hidden="true"><circle className="ring-track" cx="44" cy="44" r="37" /><circle className="ring-progress" cx="44" cy="44" r="37" strokeDasharray={`${Math.min(metrics.speed / 42, 1) * 188} 233`} /></svg>
            <div className="speed-readout"><strong>{Math.round(metrics.speed).toString().padStart(2, '0')}</strong><span>KN</span></div>
          </div>
          <div className="instrument-copy"><span>BOAT SPEED</span><strong>{metrics.speed > 22 ? 'CRUISING' : metrics.speed > 1 ? 'UNDER WAY' : 'AT DRIFT'}</strong></div>
        </div>
        <span className="instrument-divider" />
        <div className="heading-instrument"><Compass size={15} strokeWidth={1.5} /><div><span>HEADING</span><strong>{Math.round((360 - metrics.heading) % 360).toString().padStart(3, '0')}° <small>{['N', 'NW', 'W', 'SW', 'S', 'SE', 'E', 'NE'][Math.round(metrics.heading / 45) % 8]}</small></strong></div></div>
        <span className="instrument-divider" />
        <div className="sea-state"><span>SEA STATE</span><strong><i className={`state-bars ${settings.weather}`}><b /><b /><b /><b /><b /><b /><b /></i> {settings.weather === 'storm' ? 'ROUGH SWELL' : settings.weather === 'overcast' ? 'MODERATE' : 'GENTLE SWELL'}</strong></div>
      </section>

      <div className="controls-hint"><span className="keycap">W</span><span className="keycap">A</span><span className="keycap">S</span><span className="keycap">D</span><span>TO STEER</span><i /> <span>SHIFT BOOST</span><i /> <span>C CAMERA</span><i /> <span>H HUD</span></div>
      <div className="voyage-timer"><Anchor size={13} /> <span>OUT HERE</span> {Math.floor(elapsed / 60).toString().padStart(2, '0')}:{(elapsed % 60).toString().padStart(2, '0')}</div>

      <div className="mobile-controls" aria-label="Touch boat controls">
        <button aria-label="Turn left" className={mobileKeys.has('KeyA') ? 'pressed' : ''} onPointerDown={() => setTouchKey('KeyA', true)} onPointerUp={() => setTouchKey('KeyA', false)} onPointerLeave={() => setTouchKey('KeyA', false)} onPointerCancel={() => setTouchKey('KeyA', false)}><ArrowLeft /></button>
        <div><button aria-label="Throttle forward" className={mobileKeys.has('KeyW') ? 'pressed' : ''} onPointerDown={() => setTouchKey('KeyW', true)} onPointerUp={() => setTouchKey('KeyW', false)} onPointerLeave={() => setTouchKey('KeyW', false)} onPointerCancel={() => setTouchKey('KeyW', false)}><ArrowUp /></button><button aria-label="Reverse" className={mobileKeys.has('KeyS') ? 'pressed' : ''} onPointerDown={() => setTouchKey('KeyS', true)} onPointerUp={() => setTouchKey('KeyS', false)} onPointerLeave={() => setTouchKey('KeyS', false)} onPointerCancel={() => setTouchKey('KeyS', false)}><ArrowDown /></button></div>
        <button aria-label="Turn right" className={mobileKeys.has('KeyD') ? 'pressed' : ''} onPointerDown={() => setTouchKey('KeyD', true)} onPointerUp={() => setTouchKey('KeyD', false)} onPointerLeave={() => setTouchKey('KeyD', false)} onPointerCancel={() => setTouchKey('KeyD', false)}><ArrowRight /></button>
      </div>

      <footer className="bottom-note"><span className="bottom-mark" /> A SMALL PLACE TO GET LOST <span>·</span> {new Date().getFullYear()}</footer>
      <SoundEngine enabled={sound} speedRef={speedRef} simulation={simulation} volume={settings.volume} />
    </main>
  )
}

export default App
