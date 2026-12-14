import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import type { Lure, Point, Quality, Save, Snapshot, SpeciesId } from './contracts';
import { animateFish, beam, box, makeAngler, makeFish, mesh, poseAngler, roundedBox, surface } from './models';
import { HOTSPOTS, RODS, WORLD, bossUnlocked, hotspotAt, isWater } from './simulation';

const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);
const SPECIES: SpeciesId[] = ['perch', 'trout', 'bass', 'pike', 'king'];

function random(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
}

function woodTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const rand = random(127);
  ctx.fillStyle = '#d4b78c';
  ctx.fillRect(0, 0, 128, 512);
  for (let i = 0; i < 230; i++) {
    const x = rand() * 128;
    ctx.strokeStyle = `rgba(70,43,23,${0.025 + rand() * 0.12})`;
    ctx.lineWidth = 0.3 + rand() * 1.2;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + 8, 140, x - 8, 340, x + rand() * 5, 512);
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

interface Ring {
  mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  age: number;
  duration: number;
  size: number;
}

interface Droplet {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  age: number;
}

/** The entire lake is procedural: no image downloads, models, or reflection passes. */
export class LakeScene {
  public readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(48, 1, 0.15, 1200);
  private readonly boat = new THREE.Group();
  private readonly avatar = makeAngler();
  private readonly rod = new THREE.Group();
  private readonly float = new THREE.Group();
  private readonly fighter = new THREE.Group();
  private readonly trophy = new THREE.Group();
  private readonly trophyLight = new THREE.PointLight('#fff1d2', 45, 9, 2);
  private readonly aim = new THREE.Group();
  private readonly oars: THREE.Group[] = [];
  private readonly schools: THREE.Group[] = [];
  private readonly feedingGrounds: THREE.Group[] = [];
  private readonly fineDetail = new THREE.Group();
  private readonly sceneryBatches: THREE.InstancedMesh[] = [];
  private readonly landmarks: THREE.Group[] = [];
  private readonly royalWake = new THREE.Group();
  private readonly fishShadow = new THREE.Group();
  private readonly fishes = new Map<SpeciesId, THREE.Group>();
  private readonly trophies = new Map<SpeciesId, THREE.Object3D>();
  private readonly fishFraming = new Map<SpeciesId, { length: number; center: number }>();
  private readonly rings: Ring[] = [];
  private readonly droplets: Droplet[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly plane = new THREE.Plane(UP, 0);
  private readonly hit = new THREE.Vector3();
  private readonly cameraGoal = new THREE.Vector3();
  private readonly lookGoal = new THREE.Vector3();
  private readonly look = new THREE.Vector3(0, 0, 16);
  private readonly anchor = new THREE.Vector3();
  private readonly previousPlayer = new THREE.Vector2();
  private previousMode: Snapshot['mode'] | null = null;
  private stride = 0;
  private walkBlend = 0;
  private readonly rodTip = new THREE.Vector3();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Vector3();
  private readonly linePositions = new Float32Array(49 * 3);
  private readonly rodPositions = new Float32Array(19 * 3);
  private readonly lineGeometry = new THREE.BufferGeometry();
  private readonly rodGeometry = new THREE.BufferGeometry();
  private readonly rodGuides: THREE.Mesh[] = [];
  private readonly lureModels = new Map<Lure, THREE.Group>();
  private readonly heldLures = new Map<Lure, THREE.Group>();
  private rodShaft!: THREE.InstancedMesh;
  private readonly water: THREE.ShaderMaterial;
  private readonly hullPaint: THREE.MeshStandardMaterial;
  private readonly sun: THREE.DirectionalLight;
  private readonly particles: THREE.InstancedMesh;
  private readonly grain: THREE.CanvasTexture;
  private quality: Quality = 'high';
  private orbitYaw = 0;
  private orbitPitch = 0;
  private viewYaw = 0;
  private viewPitch = 0;
  private elapsed = 0;
  private ringCursor = 0;
  private dropCursor = 0;
  private effectClock = 0;
  private previousPhase = '';
  private paint = '';
  private lost = false;
  private disposed = false;
  private cameraReady = false;
  private readonly onLost: (event: Event) => void;
  private readonly onRestored: () => void;

  constructor(container: HTMLElement, onContextLost: () => void, onContextRestored: () => void) {
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    } catch {
      throw new Error('Stillwater needs WebGL 2. Enable hardware acceleration in your browser, update your graphics driver, and reload. Try a current Chrome, Firefox, or Safari browser.');
    }
    this.canvas = this.renderer.domElement;
    this.canvas.setAttribute('aria-label', 'Stillwater wilderness lake, fishing boat, and moving water');
    this.canvas.style.display = 'block';
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    container.appendChild(this.canvas);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.03;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene.fog = new THREE.FogExp2('#b2c1ad', 0.0035);
    this.scene.add(new THREE.HemisphereLight('#c2d6cf', '#6c6c43', 1.85));
    this.sun = new THREE.DirectionalLight('#ffdb9f', 3.0);
    this.sun.position.set(-65, 95, -110);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.left = this.sun.shadow.camera.bottom = -70;
    this.sun.shadow.camera.right = this.sun.shadow.camera.top = 70;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 300;
    this.sun.shadow.normalBias = 0.06;
    this.sun.shadow.bias = -0.00015;
    this.scene.add(this.sun, this.sun.target);
    this.grain = woodTexture();
    this.hullPaint = surface('#476f68', 0.64);
    this.makeSky();
    this.water = this.makeWater();
    this.makeLandscape();
    this.makeDock();
    this.makeBoat();
    this.makeFishingGear();
    for (const species of SPECIES) {
      const fish = makeFish(species);
      const bounds = new THREE.Box3().setFromObject(fish);
      this.fishFraming.set(species, { length: bounds.max.z - bounds.min.z, center: (bounds.max.z + bounds.min.z) / 2 });
      fish.visible = false;
      this.fishes.set(species, fish);
      this.fighter.add(fish);
      const trophy = cloneSkeleton(fish);
      this.trophies.set(species, trophy);
      this.trophy.add(trophy);
    }
    this.trophyLight.visible = false;
    this.scene.add(this.boat, this.avatar, this.float, this.fighter, this.trophy, this.trophyLight, this.aim);
    this.makeSchools();
    this.makeFeedingGrounds();
    const ringGeometry = new THREE.RingGeometry(0.88, 1, 48);
    for (let i = 0; i < 28; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: '#c4ded0', transparent: true, opacity: 0, depthWrite: false,
        side: THREE.DoubleSide,
      });
      const circle = mesh(ringGeometry, material, this.scene) as Ring['mesh'];
      circle.rotation.x = -Math.PI / 2;
      circle.visible = false;
      circle.castShadow = false;
      this.rings.push({ mesh: circle, age: 10, duration: 2, size: 1 });
    }
    this.particles = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.045, 4, 3),
      new THREE.MeshBasicMaterial({ color: '#f4e8ba', transparent: true, opacity: 0.8 }),
      48,
    );
    this.particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particles.frustumCulled = false;
    this.scene.add(this.particles);
    for (let i = 0; i < 48; i++) this.droplets.push({ x: 0, y: -20, z: 0, vx: 0, vy: 0, vz: 0, age: 10 });
    this.onLost = (event: Event) => {
      event.preventDefault();
      this.lost = true;
      onContextLost();
    };
    this.onRestored = () => {
      if (this.disposed) return;
      this.lost = false;
      this.renderer.resetState();
      this.setQuality(this.quality);
      this.resize();
      onContextRestored();
    };
    this.canvas.addEventListener('webglcontextlost', this.onLost);
    this.canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.camera.position.set(5, 13, 51);
    this.setQuality('high');
    this.resize();
  }

  private makeSky(): void {
    const sky = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        sunDirection: { value: new THREE.Vector3(-0.4, 0.19, -0.9).normalize() },
      },
      vertexShader: `
        varying vec3 vDirection;
        void main() {
          vDirection = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 sunDirection;
        varying vec3 vDirection;
        void main() {
          vec3 d = normalize(vDirection);
          float h = max(d.y, 0.0);
          vec3 horizon = vec3(0.88, 0.70, 0.44);
          vec3 zenith = vec3(0.29, 0.47, 0.50);
          vec3 color = mix(horizon, zenith, smoothstep(0.0, 0.8, h));
          float sun = max(dot(d, sunDirection), 0.0);
          color += vec3(1.0, 0.46, 0.13) * pow(sun, 18.0) * 0.33;
          color += vec3(1.0, 0.80, 0.46) * pow(sun, 600.0) * 2.3;
          float cloud = sin(d.x * 19.0 + d.z * 7.0) * sin(d.z * 29.0 - d.x * 3.0);
          cloud *= sin(d.x * 55.0 + d.z * 18.0) * 0.4 + 0.6;
          color = mix(color, vec3(0.91, 0.82, 0.65), smoothstep(0.35, 0.8, cloud) * smoothstep(0.1, 0.25, h) * (1.0 - smoothstep(0.3, 0.55, h)) * 0.2);
          gl_FragColor = vec4(color, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const dome = mesh(new THREE.SphereGeometry(900, 40, 24), sky, this.scene);
    dome.castShadow = dome.receiveShadow = false;
  }

  private makeWater(): THREE.ShaderMaterial {
    const material = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        effects: { value: 1 },
        boatPosition: { value: new THREE.Vector2(0, 30) },
        boatSpeed: { value: 0 },
        boatHeading: { value: 0 },
        fishPosition: { value: new THREE.Vector2() },
        fishActivity: { value: 0 },
        royal: { value: 0 },
        lakeSize: { value: new THREE.Vector2(WORLD.rx, WORLD.rz) },
        islands: { value: WORLD.islands.map(island => new THREE.Vector4(island.x, island.z, island.rx, island.rz)) },
      },
      transparent: true,
      depthWrite: false,
      vertexShader: `
        uniform float time;
        varying vec3 vWorld;
        void main() {
          vec3 p = position;
          vec4 world = modelMatrix * vec4(p, 1.0);
          world.y += sin(world.x * 0.27 + time * 0.7) * sin(world.z * 0.23 + time * 0.4) * 0.035;
          vWorld = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }`,
      fragmentShader: `
        uniform float time;
        uniform float effects;
        uniform vec2 boatPosition;
        uniform float boatSpeed;
        uniform float boatHeading;
        uniform vec2 fishPosition;
        uniform float fishActivity;
        uniform float royal;
        uniform vec2 lakeSize;
        uniform vec4 islands[${WORLD.islands.length}];
        varying vec3 vWorld;
        void main() {
          vec2 p = vWorld.xz;
          float a = p.x * 0.52 + p.y * 0.31 + time * 0.85;
          float b = p.x * -0.34 + p.y * 0.68 - time * 0.6;
          float c = p.x * 1.71 + p.y * 1.24 + time * 1.4;
          vec2 gradient = vec2(cos(a) * 0.052 - cos(b) * 0.027, cos(a) * 0.031 + cos(b) * 0.054);
          gradient += vec2(cos(c), sin(c * 0.83)) * 0.014 * effects;
          vec3 n = normalize(vec3(-gradient.x, 1.0, -gradient.y));
          vec3 viewDir = normalize(cameraPosition - vWorld);
          float fresnel = pow(1.0 - max(dot(viewDir, n), 0.0), 3.0);
          float edge = length(p / lakeSize);
          float islandEdge = 100.0;
          for (int i = 0; i < ${WORLD.islands.length}; i++) {
            islandEdge = min(islandEdge, length((p - islands[i].xy) / islands[i].zw));
          }
          float shallow = max(smoothstep(0.88, 1.0, edge), 1.0 - smoothstep(1.0, 1.5, islandEdge));
          vec3 deep = vec3(0.018, 0.115, 0.145);
          vec3 color = mix(deep, vec3(0.19, 0.40, 0.32), shallow * 0.8);
          vec3 reflectedSky = mix(vec3(0.20, 0.36, 0.33), vec3(0.43, 0.37, 0.23), fresnel);
          color = mix(color, reflectedSky, 0.12 + fresnel * 0.48);
          // Broken vertical forest reflections anchor the lake to its banks.
          float reflectedTrees = sin(p.x * 0.43 + sin(p.x * 0.19) * 2.8 + gradient.x * 9.0);
          reflectedTrees += sin(p.x * 1.47 + gradient.y * 13.0) * 0.28;
          float bankReflection = smoothstep(0.45, 0.95, edge) * smoothstep(-0.6, 0.8, reflectedTrees);
          color = mix(color, vec3(0.06, 0.15, 0.13), bankReflection * 0.38);
          vec3 lightDir = normalize(vec3(-0.4, 0.35, -0.9));
          vec3 halfDir = normalize(lightDir + viewDir);
          float spec = pow(max(dot(n, halfDir), 0.0), 150.0);
          float sparkle = pow(max(dot(n, halfDir), 0.0), 580.0);
          color += vec3(1.0, 0.76, 0.38) * (spec * 0.30 + sparkle * 0.44) * effects;
          float ribbon = sin(p.y * 3.8 + sin(p.x * 1.1 + time) * 1.3 + time * 1.1);
          float rippleBreak = smoothstep(-0.15, 0.65, sin(p.x * 0.73 + p.y * 0.24 + sin(p.y * 0.81)));
          color += vec3(0.09, 0.15, 0.11) * smoothstep(0.94, 1.0, ribbon) * rippleBreak * 0.24;
          float foam = smoothstep(0.965, 0.999, edge) * (0.5 + sin(a * 2.0) * 0.3);
          foam += (1.0 - smoothstep(1.0, 1.07, islandEdge)) * 0.22;
          vec2 relative = p - boatPosition;
          vec2 stern = vec2(-sin(boatHeading), cos(boatHeading));
          float aft = dot(relative, stern);
          float lateral = abs(dot(relative, vec2(stern.y, -stern.x)));
          float wakeEdge = exp(-pow((lateral - aft * 0.32) * 3.0, 2.0));
          float wake = wakeEdge * smoothstep(0.5, 2.8, aft) * (1.0 - smoothstep(4.0, 13.0, aft));
          wake *= min(boatSpeed * 0.065, 0.35) * (0.7 + 0.3 * sin(aft * 6.0 - time * 4.0));
          color += vec3(0.55, 0.62, 0.48) * (foam * 0.42 + wake);
          float fishDistance = length(p - fishPosition);
          float pressure = sin(fishDistance * 5.0 - time * 3.0);
          float fishWave = smoothstep(0.76, 1.0, pressure) * exp(-fishDistance * 0.25) * fishActivity;
          color += mix(vec3(0.22, 0.40, 0.35), vec3(0.74, 0.43, 0.09), royal) * fishWave * 0.38;
          float caustic = sin(p.x * 2.6 + sin(p.y * 2.0 + time * 0.35)) * sin(p.y * 2.8 - time * 0.3);
          color += vec3(0.12, 0.20, 0.11) * smoothstep(0.72, 0.98, caustic) * shallow * effects * 0.28;
          float distanceFog = 1.0 - exp(-pow(length(cameraPosition - vWorld) * 0.0035, 2.0));
          color = mix(color, vec3(0.44, 0.52, 0.43), distanceFog);
          gl_FragColor = vec4(color, 0.965);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const geometry = new THREE.CircleGeometry(1, 144);
    geometry.rotateX(-Math.PI / 2);
    const water = mesh(geometry, material, this.scene);
    water.scale.set(WORLD.rx, 1, WORLD.rz);
    water.position.y = 0.015;
    water.castShadow = water.receiveShadow = false;
    water.renderOrder = 1;
    return material;
  }

  private makeLandscape(): void {
    const rand = random(9453);
    const turf = surface('#7e8550');
    const sand = surface('#ad9b70');
    const bark = surface('#65543d');
    const rock = surface('#7d8173');
    const darkRock = surface('#566c65');
    const leaves = [surface('#36594b'), surface('#4b6b4b'), surface('#627e50'), surface('#768548'), surface('#344f45')];
    const terrainGeometry = new THREE.BufferGeometry();
    const vertices: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const rings = 12;
    const segments = 160;
    const color = new THREE.Color();
    for (let r = 0; r <= rings; r++) {
      for (let j = 0; j <= segments; j++) {
        const angle = j / segments * TAU;
        const f = r / rings;
        const radius = 1 + f * 2.4;
        const x = Math.sin(angle) * WORLD.rx * radius;
        const z = Math.cos(angle) * WORLD.rz * radius;
        const ridge = Math.sin(angle * 7 + 1) * 1.2 + Math.cos(angle * 13) * 0.6;
        const y = r === 0 ? -0.16 : 0.45 + f * 9 + ridge * Math.min(f * 6, 1) + Math.sin(x * 0.06) * Math.sin(z * 0.05) * f * 8;
        vertices.push(x, y, z);
        color.set(r < 2 ? '#ad9b70' : '#7e8550');
        color.multiplyScalar(0.93 + rand() * 0.14);
        colors.push(color.r, color.g, color.b);
        if (r < rings && j < segments) {
          const a = r * (segments + 1) + j;
          const b = a + segments + 1;
          indices.push(a, a + 1, b, a + 1, b + 1, b);
        }
      }
    }
    terrainGeometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    terrainGeometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    terrainGeometry.setIndex(indices);
    terrainGeometry.computeVertexNormals();
    mesh(terrainGeometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }), this.scene);
    const bed = mesh(new THREE.CircleGeometry(1, 100), surface('#626d49'), this.scene, 0, -1.4, 0);
    bed.rotation.x = -Math.PI / 2;
    bed.scale.set(WORLD.rx, WORLD.rz, 1);
    const islands = WORLD.islands;
    for (const island of islands) {
      const shape = new THREE.SphereGeometry(1, 32, 10, 0, TAU, 0, Math.PI / 2);
      // Hemisphere equator is exactly the collision ellipse, not a larger submerged sphere.
      const bank = mesh(shape, sand, this.scene, island.x, 0.025, island.z);
      bank.scale.set(island.rx, 2.3, island.rz);
      const grass = mesh(shape, turf, this.scene, island.x, 0.4, island.z);
      grass.scale.set(island.rx * 0.87, 2.05, island.rz * 0.87);
    }

    // Shared instancing keeps a dense, hand-shaped forest inexpensive.
    const trunkInstances: THREE.Matrix4[] = [];
    const leafInstances: THREE.Matrix4[][] = leaves.map(() => []);
    const stoneInstances: THREE.Matrix4[] = [];
    const object = new THREE.Object3D();
    const addMatrix = (list: THREE.Matrix4[], x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw = 0) => {
      object.position.set(x, y, z);
      object.rotation.set(0, yaw, 0);
      object.scale.set(sx, sy, sz);
      object.updateMatrix();
      list.push(object.matrix.clone());
    };
    const tree = (x: number, y: number, z: number, size: number, pine: boolean) => {
      const height = (pine ? 9 : 7.5) * size;
      addMatrix(trunkInstances, x, y + height * 0.42, z, 0.30 * size, height * 0.86, 0.30 * size);
      const tint = Math.floor(rand() * leaves.length);
      if (pine) {
        for (let tier = 0; tier < 5; tier++) {
          const width = (2.8 - tier * 0.43) * size;
          for (let lobe = 0; lobe < 3; lobe++) {
            const a = lobe * TAU / 3 + tier * 0.8;
            addMatrix(leafInstances[tint], x + Math.sin(a) * width * 0.3, y + (3.1 + tier * 1.25) * size, z + Math.cos(a) * width * 0.3,
              width * 0.78, size * (1.6 - tier * 0.12), width * 0.76, rand() * TAU);
          }
        }
        addMatrix(leafInstances[tint], x, y + height * 1.02, z, 0.65 * size, 1.4 * size, 0.65 * size);
      } else {
        for (let lobe = 0; lobe < 7; lobe++) {
          const a = lobe * 2.4;
          const spread = lobe === 0 ? 0 : size * (1.1 + rand() * 1.6);
          addMatrix(leafInstances[(tint + (lobe % 3 === 0 ? 1 : 0)) % leaves.length],
            x + Math.sin(a) * spread, y + height * (0.68 + rand() * 0.28), z + Math.cos(a) * spread,
            size * (1.8 + rand() * 1.1), size * (1.6 + rand()), size * (1.8 + rand()), rand() * TAU);
        }
      }
    };
    for (let i = 0; i < 530; i++) {
      const angle = rand() * TAU;
      const radius = 1.09 + rand() * 0.75;
      const x = Math.sin(angle) * WORLD.rx * radius;
      const z = Math.cos(angle) * WORLD.rz * radius;
      if (z > 56 && Math.abs(x) < 21) continue;
      const f = (radius - 1) / 2.4;
      const y = 0.7 + f * 9 + (Math.sin(angle * 7 + 1) * 1.2 + Math.cos(angle * 13) * 0.6) * Math.min(f * 6, 1)
        + Math.sin(x * 0.06) * Math.sin(z * 0.05) * f * 8;
      tree(x, y, z, 0.7 + rand() * 0.9, rand() > 0.49);
    }
    for (const island of islands) {
      for (let i = 0; i < 8; i++) {
        const a = rand() * TAU;
        const r = Math.sqrt(rand()) * 0.55;
        tree(island.x + Math.cos(a) * r * island.rx, 1.6, island.z + Math.sin(a) * r * island.rz, 0.65 + rand() * 0.4, i % 3 === 0);
      }
    }
    for (let i = 0; i < 300; i++) {
      const a = rand() * TAU;
      const r = 1.01 + rand() * 0.045;
      const size = 0.5 + rand() * 1.4;
      if (Math.cos(a) > 0.9 && Math.abs(Math.sin(a) * WORLD.rx) < 7) continue;
      addMatrix(stoneInstances, Math.sin(a) * WORLD.rx * r, 0.18, Math.cos(a) * WORLD.rz * r,
        size * 1.4, size * 0.75, size, rand() * TAU);
    }
    for (const island of islands) {
      for (let i = 0; i < 17; i++) {
        const a = i / 17 * TAU;
        addMatrix(stoneInstances, island.x + Math.sin(a) * island.rx * 0.91, 0.35, island.z + Math.cos(a) * island.rz * 0.91,
          0.7 + rand(), 0.5 + rand() * 0.5, 0.7 + rand(), a);
      }
    }
    const instantiate = (geometry: THREE.BufferGeometry, material: THREE.Material, list: THREE.Matrix4[]) => {
      const cells = new Map<string, THREE.Matrix4[]>();
      for (const matrix of list) {
        const key = `${Math.floor(matrix.elements[12] / 48)},${Math.floor(matrix.elements[14] / 48)}`;
        const cell = cells.get(key) ?? [];
        cell.push(matrix);
        cells.set(key, cell);
      }
      for (const matrices of cells.values()) {
        const batch = new THREE.InstancedMesh(geometry, material, matrices.length);
        matrices.forEach((matrix, index) => batch.setMatrixAt(index, matrix));
        batch.castShadow = batch.receiveShadow = true;
        batch.computeBoundingSphere();
        this.sceneryBatches.push(batch);
        this.scene.add(batch);
      }
    };
    instantiate(new THREE.CylinderGeometry(0.8, 1, 1, 6), bark, trunkInstances);
    const foliageGeometry = new THREE.IcosahedronGeometry(1, 1);
    leaves.forEach((material, i) => instantiate(foliageGeometry, material, leafInstances[i]));
    instantiate(new THREE.DodecahedronGeometry(1, 0), rock, stoneInstances);

    // Reeds form irregular coves rather than an unbroken decorative border.
    const reedMatrices: THREE.Matrix4[] = [];
    const reedTops: THREE.Matrix4[] = [];
    for (let i = 0; i < 720; i++) {
      const a = rand() * TAU;
      if (Math.sin(a * 5) < -0.05 || (Math.cos(a) > 0.92 && Math.abs(Math.sin(a)) < 0.25)) continue;
      const r = 0.965 + rand() * 0.037;
      const x = Math.sin(a) * WORLD.rx * r, z = Math.cos(a) * WORLD.rz * r;
      const h = 0.7 + rand() * 1.2;
      addMatrix(reedMatrices, x, h * 0.5 - 0.08, z, 0.035, h, 0.035);
      addMatrix(reedTops, x, h - 0.05, z, 0.065, 0.28, 0.065);
    }
    instantiate(new THREE.CylinderGeometry(1, 1, 1, 4), surface('#6c7b43'), reedMatrices);
    instantiate(new THREE.CylinderGeometry(1, 1, 1, 5), surface('#72563d'), reedTops);

    const mountainColors = ['#738f87', '#89a099', '#a1afa0'];
    for (let layer = 2; layer >= 0; layer--) {
      const material = surface(mountainColors[layer]);
      for (let i = 0; i < 10; i++) {
        const x = (i - 4.5) * WORLD.rx * 0.22 + (layer % 2) * 21;
        const z = -WORLD.rz - 75 - layer * 74 - rand() * 20;
        const height = 35 + rand() * 45 + layer * 9;
        const geometry = new THREE.BufferGeometry();
        const pts: number[] = [], idx: number[] = [];
        const count = 13;
        for (let tier = 0; tier < 5; tier++) {
          const t = tier / 4;
          for (let j = 0; j < count; j++) {
            const a = j / count * TAU;
            const radius = (1 - t) * (29 + rand() * 13);
            pts.push(Math.cos(a) * radius + t * 7, t * height + (tier > 0 && tier < 4 ? rand() * 8 : 0), Math.sin(a) * radius * 0.7);
            if (tier < 4) {
              const p = tier * count + j, n = tier * count + (j + 1) % count;
              idx.push(p, p + count, n, n, p + count, n + count);
            }
          }
        }
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        geometry.setIndex(idx);
        geometry.computeVertexNormals();
        const mountain = mesh(geometry, material, this.scene, x, 0, z);
        mountain.castShadow = false;
        mountain.material = material;
      }
    }
    // A few exposed outcrops give the northern shore a recognizable landmark.
    for (let i = 0; i < 7; i++) {
      const outcrop = mesh(new THREE.DodecahedronGeometry(1, 0), darkRock, this.scene, 18 + i * 3, 2 + rand() * 2, -WORLD.rz - rand() * 5);
      outcrop.scale.set(3 + rand() * 2, 4 + rand() * 6, 3 + rand() * 2);
      outcrop.rotation.set(rand(), rand(), rand() * 0.2);
    }
    this.scene.add(this.fineDetail);
    const needleMatrices: THREE.Matrix4[] = [];
    for (let i = 0; i < 110; i++) {
      const a = rand() * TAU;
      const r = 1.15 + rand() * 0.6;
      const x = Math.sin(a) * WORLD.rx * r, z = Math.cos(a) * WORLD.rz * r;
      if (z > 60 && Math.abs(x) < 22) continue;
      const h = 7 + rand() * 9;
      for (let tier = 0; tier < 4; tier++) {
        const width = (3.6 - tier * 0.68) * h / 12;
        addMatrix(needleMatrices, x, 4 + h * (0.33 + tier * 0.2), z, width, h * 0.48, width, a);
      }
    }
    instantiate(new THREE.ConeGeometry(1, 1, 7), surface('#254d45'), needleMatrices);

    // Jagged snow shelves repeat the summit profile, not isolated white cones.
    for (let ridge = 0; ridge < 2; ridge++) {
      const positions: number[] = [], snow: number[] = [];
      const z = -WORLD.rz - 180 - ridge * 78;
      const span = WORLD.rx / 7;
      for (let i = 0; i < 22; i++) {
        const x = -WORLD.rx * 1.5 + i * span;
        const h = 39 + ridge * 20 + Math.sin(i * 1.7 + ridge) * 17 + rand() * 21;
        const nextH = 39 + ridge * 20 + Math.sin((i + 1) * 1.7 + ridge) * 17 + rand() * 21;
        positions.push(x, -3, z, x, h, z, x + span, nextH, z, x, -3, z, x + span, nextH, z, x + span, -3, z);
        snow.push(x, h, z + 0.1, x + span, nextH, z + 0.1, x + span * 0.72, nextH - 9, z + 0.1,
          x, h, z + 0.1, x + span * 0.72, nextH - 9, z + 0.1, x + span * 0.28, h - 7, z + 0.1);
      }
      for (const [vertices, color] of [[positions, ridge ? '#8ba2a3' : '#617f82'], [snow, ridge ? '#d0d4c4' : '#b9c9c0']] as const) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
        geometry.computeVertexNormals();
        const silhouette = mesh(geometry, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }), this.scene);
        silhouette.castShadow = silhouette.receiveShadow = false;
      }
    }
    const mist = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec2 vUv; void main() {
        float veil = pow(sin(vUv.y * 3.14159), 2.0) * pow(sin(vUv.x * 3.14159), 0.5);
        gl_FragColor = vec4(0.68, 0.76, 0.68, veil * 0.19);
        #include <colorspace_fragment>
      }`,
    });
    for (let i = 0; i < 3; i++) {
      const veil = mesh(new THREE.PlaneGeometry(230 + i * 45, 9 + i * 3), mist, this.fineDetail, -18 + i * 13, 8 + i * 4, -79 - i * 33);
      veil.castShadow = veil.receiveShadow = false;
    }
    const padMaterial = surface('#527654', 0.57);
    const padGeometry = new THREE.CircleGeometry(1, 14, 0.17, TAU - 0.34);
    padGeometry.rotateX(-Math.PI / 2);
    for (let i = 0; i < 48; i++) {
      const x = -64 + rand() * 12, z = -1 + rand() * 25;
      if (!isWater({ x, z })) continue;
      const pad = mesh(padGeometry, padMaterial, this.fineDetail, x, 0.075 + i % 3 * 0.005, z);
      pad.scale.setScalar(0.24 + rand() * 0.40);
      pad.rotation.y = rand() * TAU;
      if (i % 7 === 0) {
        const flower = mesh(new THREE.ConeGeometry(0.14, 0.22, 7), surface('#d9bd83'), this.fineDetail, x, 0.2, z);
        flower.rotation.z = 0.2;
      }
    }
    const fallen = new THREE.Group();
    fallen.position.set(-46, 2.1, -20);
    fallen.rotation.y = 0.7;
    beam(fallen, bark, new THREE.Vector3(-5, 0, 0), new THREE.Vector3(4, 0.6, 0), 0.46);
    for (let i = 0; i < 4; i++) beam(fallen, bark, new THREE.Vector3(-2 + i * 1.5, 0.2, 0), new THREE.Vector3(-3 + i * 1.8, 1.2, i % 2 ? 1.6 : -1.1), 0.09);
    this.fineDetail.add(fallen);
    this.makeRegionalScenery();
  }

  private makeDock(): void {
    const dock = new THREE.Group();
    this.scene.add(dock);
    const timber = new THREE.MeshStandardMaterial({ color: '#a2855b', map: this.grain, roughness: 0.92 });
    const edge = surface('#594b35');
    const dark = surface('#3d554c');
    const roof = surface('#4b6258');
    const brass = new THREE.MeshStandardMaterial({ color: '#bda16a', roughness: 0.4, metalness: 0.6 });
    for (let i = 0; i < 33; i++) {
      box(dock, timber, -3, 0.4, 29.2 + i * 0.455, 2.8, 0.20, 0.43);
      if (i % 10 === 0) {
        for (const x of [-4.5, -1.5]) {
          mesh(new THREE.CylinderGeometry(0.13, 0.17, 2.4, 8), edge, dock, x, -0.2, 29.2 + i * 0.455);
          const cap = mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.1, 8), timber, dock, x, 1.05, 29.2 + i * 0.455);
          cap.rotation.y = 0.3;
        }
      }
    }
    box(dock, edge, -4.1, 0.2, 36.5, 0.18, 0.28, 15);
    box(dock, edge, -1.9, 0.2, 36.5, 0.18, 0.28, 15);
    for (const z of [37, 40]) {
      beam(dock, timber, new THREE.Vector3(-4.5, 0.95, z), new THREE.Vector3(-4.5, 0.95, z + 3), 0.055);
    }
    for (const x of [-4, -2]) {
      mesh(new THREE.TorusGeometry(0.18, 0.04, 6, 16), brass, dock, x, 0.56, 31).rotation.x = Math.PI / 2;
    }
    const rope = new THREE.MeshStandardMaterial({ color: '#b9aa80', roughness: 1 });
    for (let i = 0; i < 4; i++) {
      const coil = mesh(new THREE.TorusGeometry(0.3 - i * 0.05, 0.025, 5, 28), rope, dock, -4, 0.56 + i * 0.025, 33);
      coil.rotation.x = Math.PI / 2;
    }
    const house = new THREE.Group();
    house.position.set(-10.5, 1.8, WORLD.rz + 12);
    this.scene.add(house);
    box(house, edge, 0, 0.22, 0, 10, 0.4, 8);
    box(house, dark, 0, 2.55, 0, 8.5, 4.8, 6.6);
    for (let i = 0; i < 21; i++) {
      box(house, timber, -4.1 + i * 0.41, 2.55, -3.36, 0.32, 4.65, 0.12);
    }
    for (const x of [-4.3, 4.3]) {
      box(house, edge, x, 2.7, -3.5, 0.25, 5.3, 0.3);
    }
    box(house, edge, 0, 4.9, -3.5, 9.2, 0.27, 0.35);
    for (const side of [-1, 1]) {
      const panel = box(house, roof, side * 2.4, 5.3, 0, 5.55, 0.28, 8.25);
      panel.rotation.z = -side * 0.31;
      for (let i = 0; i < 10; i++) {
        const seam = box(house, dark, side * 2.4, 5.47, -3.8 + i * 0.83, 5.6, 0.06, 0.06);
        seam.rotation.z = -side * 0.31;
      }
    }
    box(house, edge, 0, 6.16, 0, 0.20, 0.2, 8.4);
    box(house, edge, 1.9, 2.5, -3.5, 2.8, 2.2, 0.18);
    const glass = new THREE.MeshStandardMaterial({ color: '#d7a65d', emissive: '#b16d27', emissiveIntensity: 0.35, roughness: 0.3 });
    box(house, glass, 1.9, 2.5, -3.61, 2.5, 1.9, 0.05);
    box(house, timber, 1.9, 2.5, -3.66, 0.12, 2, 0.08);
    box(house, timber, 1.9, 2.5, -3.66, 2.6, 0.12, 0.08);
    box(house, dark, -2, 2.1, -3.52, 2, 3.6, 0.12);
    for (let i = 0; i < 6; i++) box(house, timber, -2.8 + i * 0.31, 2.1, -3.6, 0.25, 3.5, 0.08);
    mesh(new THREE.SphereGeometry(0.08, 8, 6), brass, house, -1.35, 2.05, -3.75);
    box(house, timber, 0, 0.55, -5.3, 10, 0.23, 3.8);
    for (const x of [-4.5, 4.5]) box(house, timber, x, 2, -6.6, 0.18, 3.1, 0.18);
    const awning = box(house, surface('#9a7651'), 0, 3.95, -5.15, 10, 0.16, 3.9);
    awning.rotation.x = -0.10;
    box(house, timber, 1.8, 1.4, -5.2, 3.7, 1.5, 0.9);
    for (let i = 0; i < 3; i++) {
      box(house, edge, -3.2 + i * 1.1, 1.1, -5.2, 0.9, 0.8, 0.8);
      for (let j = 0; j < 3; j++) box(house, timber, -3.2 + i * 1.1, 0.85 + j * 0.24, -5.66, 0.92, 0.15, 0.07);
    }
    const signCanvas = document.createElement('canvas');
    signCanvas.width = 512;
    signCanvas.height = 128;
    const ctx = signCanvas.getContext('2d')!;
    ctx.fillStyle = '#283e36';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = '#cbbd8b';
    ctx.lineWidth = 3;
    ctx.strokeRect(9, 9, 494, 110);
    ctx.fillStyle = '#f1dfae';
    ctx.textAlign = 'center';
    ctx.font = '28px Georgia, serif';
    ctx.fillText('STILLWATER', 256, 52);
    ctx.font = '17px Georgia, serif';
    ctx.fillText('B O A T H O U S E   &   M A R K E T', 256, 87);
    const signTexture = new THREE.CanvasTexture(signCanvas);
    signTexture.colorSpace = THREE.SRGBColorSpace;
    mesh(new THREE.PlaneGeometry(5.8, 1.45), new THREE.MeshStandardMaterial({ map: signTexture, roughness: 0.9 }), house, 0, 4.1, -7.15).rotation.y = Math.PI;
    const lanternMetal = surface('#39443b');
    for (const x of [-4, 4]) {
      box(house, lanternMetal, x, 3.25, -6.7, 0.36, 0.5, 0.34);
      box(house, glass, x, 3.25, -6.73, 0.25, 0.34, 0.28);
      box(house, lanternMetal, x, 3.55, -6.7, 0.45, 0.12, 0.43);
    }
    const rack = new THREE.Group();
    rack.position.set(-4.05, 0.5, 35);
    dock.add(rack);
    box(rack, edge, 0, 0.42, 0, 0.36, 0.12, 1.8);
    box(rack, timber, 0, 1.25, 0, 0.12, 0.12, 1.8);
    for (let i = 0; i < 4; i++) {
      const shaft = surface(['#7b593c', '#488777', '#8f678d', '#d2af55'][i], 0.45);
      beam(rack, shaft, new THREE.Vector3(0, 0.1, -0.6 + i * 0.4), new THREE.Vector3(-0.22, 2.8 + i * 0.17, -0.6 + i * 0.4), 0.025);
      mesh(new THREE.TorusGeometry(0.10, 0.025, 5, 10), brass, rack, 0, 0.65, -0.6 + i * 0.4).rotation.y = Math.PI / 2;
    }
    box(dock, dark, -4.4, 1.65, 35, 0.12, 0.55, 2.1);
    this.label('TACKLE · SHOP', '#f2d595', 2.4, 0.55, dock, -3.7, 2.3, 35);
    this.label('BOARD', '#cbe7d9', 1.5, 0.4, dock, -2.9, 1.4, 30);
    const buoy = mesh(new THREE.SphereGeometry(0.38, 12, 8), surface('#bb7049'), dock, 3, 0.2, 36);
    buoy.scale.y = 1.4;
  }

  private label(text: string, color: string, width: number, height: number, parent: THREE.Object3D, x = 0, y = 0, z = 0): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 96;
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'rgba(24,43,39,0.88)';
    context.fillRect(0, 0, 512, 96);
    context.strokeStyle = color;
    context.lineWidth = 3;
    context.strokeRect(3, 3, 506, 90);
    context.fillStyle = color;
    context.font = 'bold 30px Georgia, serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(text, 256, 48, 480);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthWrite: false }));
    sprite.position.set(x, y, z);
    sprite.scale.set(width, height, 1);
    parent.add(sprite);
    return sprite;
  }

  private makeRegionalScenery(): void {
    const bark = surface('#66543e');
    const granite = surface('#789b9e');
    const snow = surface('#d5dcd0');
    const gold = surface('#bca05e');
    const reed = surface('#8d9861');
    const droopingLeaves = surface('#85924b');
    const stone = new THREE.DodecahedronGeometry(1, 0);
    // Low-poly landmarks are static, local, and individually distance/frustum culled.
    WORLD.islands.forEach((island, index) => {
      const landmark = new THREE.Group();
      landmark.position.set(island.x, 1.8, island.z);
      this.landmarks.push(landmark);
      this.scene.add(landmark);
      if (island.x < -80) {
        beam(landmark, bark, new THREE.Vector3(), new THREE.Vector3(0.8, 8, 0), 0.52);
        for (let i = 0; i < 8; i++) {
          const a = i / 8 * TAU;
          const x = Math.sin(a) * 4.3, z = Math.cos(a) * 4.3;
          beam(landmark, bark, new THREE.Vector3(0.5, 5, 0), new THREE.Vector3(x, 7.4, z), 0.13);
          const curtain = mesh(new THREE.ConeGeometry(1.25, 6.3, 6), droopingLeaves, landmark, x, 5.3, z);
          curtain.rotation.z = Math.sin(a) * 0.16;
        }
      } else if (island.z < -65 && island.x < 80) {
        for (let i = 0; i < 5; i++) {
          const spire = mesh(stone, granite, landmark, (i - 2) * 2.1, 1.4 + i % 2, Math.sin(i) * 2);
          spire.scale.set(1.4, 4 + i % 3 * 1.5, 1.7);
          const cap = mesh(stone, snow, landmark, (i - 2) * 2.1, 5 + i % 3, Math.sin(i) * 2);
          cap.scale.set(1.05, 0.6, 1.25);
        }
        if (index === WORLD.islands.length - 1) {
          const crown = mesh(new THREE.TorusGeometry(3.1, 0.35, 6, 20), gold, landmark, 0, 7.5, 0);
          crown.rotation.x = Math.PI / 2;
          for (let i = 0; i < 5; i++) mesh(new THREE.ConeGeometry(0.55, 2, 4), gold, landmark, Math.sin(i * TAU / 5) * 3.1, 8.3, Math.cos(i * TAU / 5) * 3.1);
        }
      } else if (island.x > 80 && island.z < 75) {
        for (let i = 0; i < 6; i++) {
          const crystal = mesh(new THREE.CylinderGeometry(0.3, 1.5, 7 + i % 3 * 2, 5), granite, landmark, Math.sin(i * 2.4) * 4, 2.6, Math.cos(i * 2.4) * 3);
          crystal.rotation.z = Math.sin(i) * 0.19;
        }
      }
    });
    const orchard = new THREE.Group();
    const orchardIsland = WORLD.islands.find(island => island.x > 80 && island.z > 75)!;
    orchard.position.set(orchardIsland.x, 1.8, orchardIsland.z);
    for (let i = 0; i < 12; i++) {
      const x = (i % 4 - 1.5) * 5.6, z = Math.floor(i / 4) * 5 - 5;
      beam(orchard, bark, new THREE.Vector3(x, -0.8, z), new THREE.Vector3(x + 0.5, 3 + i % 3, z), 0.20);
      for (const side of [-1, 1]) beam(orchard, bark, new THREE.Vector3(x, 1.6, z), new THREE.Vector3(x + side * 1.6, 3.3, z + side * 0.7), 0.08);
    }
    this.landmarks.push(orchard);
    this.scene.add(orchard);
    const wetland = new THREE.Group();
    wetland.position.set(-180, 0, 12);
    const stamps = new THREE.InstancedMesh(new THREE.ConeGeometry(0.15, 1.8, 4), reed, 90);
    for (let i = 0; i < 90; i++) {
      this.dummy.position.set(Math.sin(i * 2.4) * (5 + i % 8), 0.65, Math.cos(i * 2.4) * (3 + i % 5));
      this.dummy.rotation.set(0, i, Math.sin(i) * 0.12);
      this.dummy.scale.setScalar(0.7 + i % 4 * 0.17);
      this.dummy.updateMatrix();
      stamps.setMatrixAt(i, this.dummy.matrix);
    }
    stamps.computeBoundingSphere();
    wetland.add(stamps);
    this.landmarks.push(wetland);
    this.scene.add(wetland);
    const falls = new THREE.Group();
    falls.position.set(WORLD.rx + 2, 0, -8);
    for (let i = 0; i < 5; i++) {
      const cliff = mesh(stone, granite, falls, i % 2 * 3, 4 + i % 2 * 3, (i - 2) * 5);
      cliff.scale.set(5, 7 + i % 2 * 3, 4);
    }
    const cascade = box(falls, new THREE.MeshStandardMaterial({ color: '#c3e4db', emissive: '#305d61', transparent: true, opacity: 0.78, roughness: 0.35 }), -4, 6, 0, 0.15, 11, 3.8);
    cascade.rotation.z = -0.1;
    this.landmarks.push(falls);
    this.scene.add(falls);
  }

  private makeBoat(): void {
    const wood = new THREE.MeshStandardMaterial({ color: '#b99866', map: this.grain, roughness: 0.73 });
    const paleWood = wood.clone();
    paleWood.color.set('#d0b181');
    const trim = surface('#d4b47c', 0.7);
    const darkWood = surface('#68533c');
    const metal = new THREE.MeshStandardMaterial({ color: '#535e59', metalness: 0.65, roughness: 0.4 });
    const stations = [
      [-2.75, 0.05], [-2.3, 0.64], [-1.6, 1.03], [-0.5, 1.18], [0.7, 1.16], [1.65, 0.96], [2.0, 0.86],
    ];
    const sections = new THREE.CatmullRomCurve3(stations.map(([z, width]) => new THREE.Vector3(width, 0, z))).getPoints(36);
    this.hullPaint.side = wood.side = THREE.DoubleSide;
    this.hullPaint.vertexColors = true;
    for (const side of [-1, 1]) {
      for (let plank = 0; plank < 5; plank++) {
        const points: number[] = [], indices: number[] = [], uvs: number[] = [], colors: number[] = [];
        const seam: THREE.Vector3[] = [];
        for (let i = 0; i < sections.length; i++) {
          const { z, x: width } = sections[i];
          for (let edge = 0; edge < 2; edge++) {
            const t = (plank + edge) / 5;
            const x = side * width * (0.20 + Math.sin(t * Math.PI / 2) * 0.8);
            const y = -0.40 + t * 1.13 + (Math.abs(z) / 2.75) ** 2 * 0.3;
            points.push(x, y, z);
            uvs.push(t, (z + 2.75) / 4.75 * 2);
            const shade = plank % 2 ? 0.91 : 1;
            colors.push(shade, shade, shade);
            if (edge === 0) seam.push(new THREE.Vector3(x + side * 0.005, y, z));
          }
          if (i < sections.length - 1) {
            const a = i * 2;
            indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
          }
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
        geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        geometry.setIndex(indices);
        geometry.computeVertexNormals();
        mesh(geometry, plank === 4 ? wood : this.hullPaint, this.boat);
        if (plank > 1) mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(seam), 36, 0.009, 4), darkWood, this.boat);
      }
      const railPoints = sections.map(({ z, x: width }) => new THREE.Vector3(side * width, 0.76 + (Math.abs(z) / 2.75) ** 2 * 0.3, z));
      mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPoints), 48, 0.065, 8, false), trim, this.boat);
      for (let i = 1; i < 6; i++) {
        const [z, width] = stations[i];
        const rib = new THREE.CatmullRomCurve3([
          new THREE.Vector3(side * width * 0.16, -0.26, z),
          new THREE.Vector3(side * width * 0.68, 0.10, z),
          new THREE.Vector3(side * width * 0.95, 0.67, z),
        ]);
        mesh(new THREE.TubeGeometry(rib, 8, 0.045, 5), darkWood, this.boat);
      }
    }
    for (let i = 0; i < 7; i++) {
      box(this.boat, wood, (i - 3) * 0.20, -0.13, -0.2, 0.185, 0.09, 3.8);
      roundedBox(this.boat, i % 3 === 0 ? paleWood : wood, (i - 3) * 0.185, 0.4, 0, 0.176, 0.10, 2.6);
    }
    const transom = new THREE.Shape();
    transom.moveTo(-0.86, 0.89);
    transom.lineTo(0.86, 0.89);
    transom.quadraticCurveTo(0.85, 0.08, 0.17, -0.24);
    transom.lineTo(-0.17, -0.24);
    transom.quadraticCurveTo(-0.85, 0.08, -0.86, 0.89);
    mesh(new THREE.ExtrudeGeometry(transom, { depth: 0.10, bevelEnabled: false, curveSegments: 12 }), wood, this.boat, 0, 0, 1.96);
    beam(this.boat, trim, new THREE.Vector3(-0.86, 0.92, 2.01), new THREE.Vector3(0.86, 0.92, 2.01), 0.065);
    beam(this.boat, darkWood, new THREE.Vector3(0, -0.1, -2.72), new THREE.Vector3(0, 1.04, -2.75), 0.045);
    for (const z of [-1.6, 1.6]) {
      const width = z < 0 ? 1.83 : 1.92;
      for (let i = -1; i <= 1; i++) roundedBox(this.boat, paleWood, 0, 0.49, z + i * 0.15, width, 0.12, 0.14);
      for (const x of [-width * 0.4, width * 0.4]) {
        box(this.boat, darkWood, x, 0.24, z, 0.1, 0.45, 0.28);
        for (const offset of [-0.12, 0.12]) {
          mesh(new THREE.SphereGeometry(0.025, 5, 3), metal, this.boat, x, 0.56, z + offset);
        }
      }
    }
    box(this.boat, darkWood, 0, 0.12, 2.13, 0.08, 0.55, 0.7);
    const crate = roundedBox(this.boat, surface('#4f655b'), -0.44, 0.77, 1.56, 0.58, 0.43, 0.48);
    roundedBox(crate, trim, 0, 0.23, 0, 0.61, 0.06, 0.51);
    roundedBox(crate, metal, 0, 0.04, -0.25, 0.10, 0.11, 0.035);
    mesh(new THREE.TorusGeometry(0.09, 0.018, 6, 16, Math.PI), metal, crate, 0, 0.28, 0).scale.x = 1.4;
    const bucketMetal = metal.clone();
    bucketMetal.side = THREE.DoubleSide;
    mesh(new THREE.CylinderGeometry(0.21, 0.17, 0.37, 20, 1, true), bucketMetal, this.boat, 0.53, 0.75, 1.62);
    mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.025, 20), darkWood, this.boat, 0.53, 0.58, 1.62);
    mesh(new THREE.TorusGeometry(0.21, 0.018, 6, 24), metal, this.boat, 0.53, 0.94, 1.62).rotation.x = Math.PI / 2;
    mesh(new THREE.TorusGeometry(0.21, 0.012, 5, 20, Math.PI), metal, this.boat, 0.53, 0.94, 1.62);
    for (const side of [-1, 1]) {
      const oar = new THREE.Group();
      oar.position.set(side * 1.14, 0.68, 0.2);
      oar.rotation.y = side * 0.25;
      oar.rotation.z = side * -0.1;
      beam(oar, wood, new THREE.Vector3(-side * 0.3, 0, 0), new THREE.Vector3(side * 2.2, 0, 0), 0.045);
      const blade = roundedBox(oar, trim, side * 2.38, 0, 0, 0.8, 0.085, 0.24);
      blade.rotation.y = side * 0.1;
      mesh(new THREE.TorusGeometry(0.11, 0.025, 5, 12), metal, this.boat, side * 1.14, 0.76, 0.2).rotation.y = Math.PI / 2;
      this.boat.add(oar);
      this.oars.push(oar);
    }
    const rope = surface('#bcb089');
    for (let i = 0; i < 4; i++) {
      const coil = mesh(new THREE.TorusGeometry(0.25 - i * 0.04, 0.022, 4, 24), rope, this.boat, 0, 0.59 + i * 0.015, -1.45);
      coil.rotation.x = Math.PI / 2;
    }
    const cushion = roundedBox(this.boat, surface('#865c43'), 0, 0.60, -1.6, 0.74, 0.13, 0.42);
    cushion.rotation.z = 0.02;
    const net = new THREE.Group();
    net.position.set(-0.82, 0.60, 0.45);
    net.rotation.y = -0.15;
    this.boat.add(net);
    const hoop = mesh(new THREE.TorusGeometry(1, 0.045, 6, 32), trim, net);
    hoop.rotation.x = Math.PI / 2;
    hoop.scale.set(0.24, 0.36, 0.5);
    beam(net, wood, new THREE.Vector3(0, 0, 0.34), new THREE.Vector3(0, 0, 1.12), 0.025);
    const knots: number[] = [];
    for (let i = -4; i <= 4; i++) {
      const t = i / 5, reach = Math.sqrt(1 - t * t);
      knots.push(t * 0.24, -0.025, -reach * 0.36, t * 0.24, -0.025, reach * 0.36);
      knots.push(-reach * 0.24, -0.027, t * 0.36, reach * 0.24, -0.027, t * 0.36);
    }
    const netting = new THREE.BufferGeometry();
    netting.setAttribute('position', new THREE.Float32BufferAttribute(knots, 3));
    net.add(new THREE.LineSegments(netting, new THREE.LineBasicMaterial({ color: '#647a68', transparent: true, opacity: 0.75 })));
    for (const z of [-2.25, 1.91]) {
      for (const x of [-0.085, 0.085]) mesh(new THREE.CylinderGeometry(0.027, 0.035, 0.08, 8), metal, this.boat, x, 0.96, z);
      roundedBox(this.boat, metal, 0, 1.015, z, 0.30, 0.045, 0.075);
    }
  }

  private makeFishingGear(): void {
    const carbon = surface('#343c33', 0.45);
    const cork = surface('#c0a575');
    const metal = new THREE.MeshStandardMaterial({ color: '#adb8a0', roughness: 0.3, metalness: 0.7 });
    this.rod.position.set(0.28, 0.94, -0.42);
    this.avatar.add(this.rod);
    beam(this.rod, cork, new THREE.Vector3(0, 0, 0.45), new THREE.Vector3(0, 0.5, -0.1), 0.06);
    this.rodGeometry.setAttribute('position', new THREE.BufferAttribute(this.rodPositions, 3).setUsage(THREE.DynamicDrawUsage));
    const rodLine = new THREE.Line(this.rodGeometry, new THREE.LineBasicMaterial({ color: '#2d3e37', linewidth: 2 }));
    rodLine.frustumCulled = false;
    this.rod.add(rodLine);
    this.rodShaft = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 6), carbon, 18);
    this.rodShaft.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.rodShaft.frustumCulled = false;
    this.rod.add(this.rodShaft);
    mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.16, 12), metal, this.rod, -0.12, 0.25, 0.1).rotation.z = Math.PI / 2;
    beam(this.rod, carbon, new THREE.Vector3(-0.2, 0.2, 0.1), new THREE.Vector3(-0.33, 0.1, 0.1), 0.025);
    mesh(new THREE.SphereGeometry(0.055, 7, 5), cork, this.rod, -0.34, 0.1, 0.1);
    for (let i = 0; i < 5; i++) {
      const t = (i + 1) / 5;
      const guide = mesh(new THREE.TorusGeometry(0.04 - t * 0.02, 0.008, 4, 8), metal, this.rod, 0, 0.5 + t * 1.85, -0.1 - t * 3.15);
      guide.rotation.x = Math.PI / 2;
      this.rodGuides.push(guide);
    }
    this.lineGeometry.setAttribute('position', new THREE.BufferAttribute(this.linePositions, 3).setUsage(THREE.DynamicDrawUsage));
    const line = new THREE.Line(this.lineGeometry, new THREE.LineBasicMaterial({ color: '#ede6bf', transparent: true, opacity: 0.78, depthWrite: false }));
    line.frustumCulled = false;
    line.renderOrder = 4;
    this.scene.add(line);
    const white = surface('#e8e4cc', 0.5);
    const red = surface('#bd6745', 0.5);
    mesh(new THREE.SphereGeometry(0.11, 12, 8), white, this.float, 0, 0.05, 0).scale.y = 1.3;
    mesh(new THREE.SphereGeometry(0.09, 12, 8), red, this.float, 0, 0.14, 0);
    mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.38, 5), red, this.float, 0, 0.30, 0);
    const spinner = new THREE.Group();
    mesh(new THREE.TorusGeometry(0.11, 0.04, 5, 10), surface('#d69252', 0.3), spinner).scale.set(0.65, 1.4, 1);
    const fly = new THREE.Group();
    mesh(new THREE.SphereGeometry(0.08, 8, 6), surface('#c8dcdf'), fly).scale.set(1, 0.7, 2.6);
    for (const side of [-1, 1]) {
      const wing = mesh(new THREE.ConeGeometry(0.09, 0.32, 4), surface('#e9d7c3'), fly, side * 0.11, 0.08, 0);
      wing.rotation.z = side * -0.9;
    }
    const minnow = new THREE.Group();
    mesh(new THREE.SphereGeometry(0.12, 10, 7), surface('#e4ba58', 0.3), minnow).scale.set(0.7, 0.8, 2.2);
    mesh(new THREE.ConeGeometry(0.12, 0.17, 3), red, minnow, 0, 0, 0.25).rotation.x = Math.PI / 2;
    for (const [id, model] of [['spinner', spinner], ['fly', fly], ['minnow', minnow]] as const) {
      model.position.set(0, -0.12, 0);
      this.lureModels.set(id, model);
      this.float.add(model);
      const held = model.clone();
      held.position.set(-0.13, 1.10, -0.25);
      held.scale.setScalar(0.45);
      held.rotation.x = id === 'spinner' ? 0 : Math.PI / 2;
      this.avatar.add(held);
      this.heldLures.set(id, held);
    }
    const ring = mesh(new THREE.RingGeometry(0.7, 0.81, 56), new THREE.MeshBasicMaterial({ color: '#dfd4a3', transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false }), this.aim);
    ring.rotation.x = -Math.PI / 2;
    ring.castShadow = false;
    for (let i = 0; i < 4; i++) {
      const tick = box(this.aim, new THREE.MeshBasicMaterial({ color: '#dfd4a3', transparent: true, opacity: 0.6 }), Math.sin(i * Math.PI / 2) * 1.05, 0, Math.cos(i * Math.PI / 2) * 1.05, 0.05, 0.025, 0.28);
      tick.rotation.y = i * Math.PI / 2;
      tick.castShadow = false;
    }
  }

  private makeSchools(): void {
    const material = new THREE.MeshBasicMaterial({ color: '#b1cbb2', transparent: true, opacity: 0.20, depthWrite: false });
    const body = new THREE.SphereGeometry(1, 8, 5);
    for (let i = 0; i < 22; i++) {
      const group = new THREE.Group();
      const fish = mesh(body, material, group);
      fish.scale.set(0.13, 0.07, 0.48);
      fish.renderOrder = 2;
      fish.castShadow = false;
      const tail = mesh(new THREE.ConeGeometry(0.18, 0.30, 3), material, group, 0, 0, 0.5);
      tail.rotation.x = Math.PI / 2;
      tail.scale.z = 0.3;
      tail.renderOrder = 2;
      tail.castShadow = false;
      group.position.y = -0.09;
      this.schools.push(group);
      this.scene.add(group);
    }
    // Tiny distant birds are deliberately geometry, not a screen-space overlay.
    const birdMaterial = surface('#475d55');
    for (let i = 0; i < 7; i++) {
      const bird = new THREE.Group();
      const x = -20 + i * 5, y = 31 + Math.sin(i) * 3, z = -110 - i * 3;
      beam(bird, birdMaterial, new THREE.Vector3(-0.8, 0.25, 0), new THREE.Vector3(0, 0, -0.1), 0.045);
      beam(bird, birdMaterial, new THREE.Vector3(0, 0, -0.1), new THREE.Vector3(0.8, 0.25, 0), 0.045);
      bird.position.set(x, y, z);
      this.scene.add(bird);
    }
  }

  private makeFeedingGrounds(): void {
    const fishShape = new THREE.Shape();
    fishShape.moveTo(0, -0.85);
    fishShape.bezierCurveTo(0.35, -0.43, 0.35, 0.14, 0.08, 0.52);
    fishShape.lineTo(0.30, 0.85);
    fishShape.lineTo(0, 0.70);
    fishShape.lineTo(-0.30, 0.85);
    fishShape.lineTo(-0.08, 0.52);
    fishShape.bezierCurveTo(-0.35, 0.14, -0.35, -0.43, 0, -0.85);
    const silhouette = new THREE.ShapeGeometry(fishShape, 12);
    silhouette.rotateX(-Math.PI / 2);
    const shadow = mesh(silhouette, new THREE.MeshBasicMaterial({ color: '#a8d2be', transparent: true, opacity: 0.34, depthWrite: false, side: THREE.DoubleSide }), this.fishShadow);
    shadow.castShadow = shadow.receiveShadow = false;
    shadow.renderOrder = 2;
    this.scene.add(this.fishShadow);
    HOTSPOTS.forEach((spot, index) => {
      const ground = new THREE.Group();
      ground.position.set(spot.x, 0.095, spot.z);
      const color = spot.species === 'king' ? '#eac06a' : '#a4cec1';
      for (let i = 0; i < 3; i++) {
        const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.30, side: THREE.DoubleSide, depthWrite: false });
        const arc = mesh(new THREE.RingGeometry(0.97, 1, 56, 1, i * TAU / 3, TAU * 0.22), material, ground);
        arc.rotation.x = -Math.PI / 2;
        arc.scale.setScalar(spot.radius * 0.72);
        arc.castShadow = arc.receiveShadow = false;
        arc.renderOrder = 3;
      }
      for (let i = 0; i < 3; i++) {
        const fish = mesh(silhouette, new THREE.MeshBasicMaterial({ color: spot.species === 'king' ? '#deb460' : '#9ac6af', transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide }), ground);
        fish.name = 'activity';
        fish.position.set(Math.sin(i * 2.1 + index) * spot.radius * 0.34, 0.006 + i * 0.002, Math.cos(i * 2.1 + index) * spot.radius * 0.34);
        fish.scale.setScalar(spot.species === 'king' ? 1.35 : 0.72);
        fish.castShadow = fish.receiveShadow = false;
        fish.renderOrder = 3;
      }
      if (spot.species === 'king') {
        const crest = new THREE.Shape();
        crest.moveTo(-1, -0.5);
        crest.lineTo(-1.25, 0.75);
        crest.lineTo(-0.5, 0.15);
        crest.lineTo(0, 1.05);
        crest.lineTo(0.5, 0.15);
        crest.lineTo(1.25, 0.75);
        crest.lineTo(1, -0.5);
        crest.closePath();
        const geometry = new THREE.ShapeGeometry(crest);
        geometry.rotateX(-Math.PI / 2);
        const crown = mesh(geometry, new THREE.MeshBasicMaterial({ color: '#eaca83', side: THREE.DoubleSide, transparent: true, opacity: 0.5, depthWrite: false }), ground, 0, 0.02, 0);
        crown.name = 'crest';
        crown.renderOrder = 3;
        crown.castShadow = crown.receiveShadow = false;
      }
      const label = this.label(spot.name, color, 7.2, 1.35, ground, 0, 2.8, 0);
      label.name = 'destination';
      this.feedingGrounds.push(ground);
      this.scene.add(ground);
    });
    const gold = new THREE.MeshBasicMaterial({ color: '#ffe0a0', transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false });
    const inner = mesh(new THREE.RingGeometry(0.47, 0.54, 48), gold, this.aim);
    inner.name = 'precision';
    inner.rotation.x = -Math.PI / 2;
    inner.castShadow = false;
    for (let i = 0; i < 4; i++) {
      const diamond = mesh(new THREE.OctahedronGeometry(0.12, 0), gold, this.aim, Math.sin(i * Math.PI / 2) * 1.35, 0.04, Math.cos(i * Math.PI / 2) * 1.35);
      diamond.name = 'precision';
      diamond.scale.y = 0.25;
      diamond.castShadow = false;
    }
    for (let i = 0; i < 3; i++) {
      const material = new THREE.MeshBasicMaterial({ color: '#e3bc6d', transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false });
      const crest = mesh(new THREE.RingGeometry(0.97, 1, 64, 1, i * 0.7, TAU * 0.78), material, this.royalWake);
      crest.rotation.x = -Math.PI / 2;
      crest.scale.setScalar(1.5 + i * 0.7);
      crest.castShadow = false;
      crest.renderOrder = 3;
    }
    const direction = mesh(new THREE.ConeGeometry(0.3, 1.2, 3), gold, this.royalWake, 0, 0.03, -3.1);
    direction.rotation.x = -Math.PI / 2;
    direction.castShadow = false;
    direction.renderOrder = 3;
    this.scene.add(this.royalWake);
  }

  private ripple(x: number, z: number, size: number, duration = 2.4): void {
    const ring = this.rings[this.ringCursor++ % this.rings.length];
    ring.age = 0;
    ring.duration = duration;
    ring.size = size;
    ring.mesh.position.set(x, 0.055 + this.ringCursor % 3 * 0.004, z);
    ring.mesh.visible = true;
  }

  private splash(x: number, z: number, amount: number): void {
    this.ripple(x, z, 2.8, 2.5);
    this.ripple(x, z, 1.5, 1.8);
    for (let i = 0; i < amount; i++) {
      const drop = this.droplets[this.dropCursor++ % this.droplets.length];
      const angle = i * 2.39996;
      drop.x = x;
      drop.y = 0.1;
      drop.z = z;
      drop.vx = Math.sin(angle) * (0.6 + (i % 3) * 0.35);
      drop.vz = Math.cos(angle) * (0.6 + (i % 3) * 0.35);
      drop.vy = 1.8 + i % 5 * 0.43;
      drop.age = 0;
    }
  }

  update(snapshot: Snapshot, save: Save, dt: number): void {
    if (this.disposed || this.lost) return;
    const step = snapshot.paused ? 0 : Math.min(Math.max(dt, 0), 0.05);
    const motion = !save.settings.reducedMotion;
    const moving = motion && step > 0;
    if (moving) this.elapsed += step;
    const time = this.elapsed;
    this.water.uniforms.time.value = time;
    this.water.uniforms.boatPosition.value.set(snapshot.boat.x, snapshot.boat.z);
    this.water.uniforms.boatSpeed.value = Math.abs(snapshot.boat.speed);
    this.water.uniforms.boatHeading.value = snapshot.boat.yaw;
    this.water.uniforms.fishPosition.value.set(snapshot.fish.x, snapshot.fish.z);
    const kingFight = snapshot.phase === 'fight' && snapshot.fish.species === 'king';
    const telling = snapshot.phase === 'fight' && snapshot.behavior === 'tell';
    this.water.uniforms.fishActivity.value = snapshot.phase === 'fight' ? telling ? 1 : snapshot.behavior === 'run' ? 0.7 : 0.25 : 0;
    this.water.uniforms.royal.value = kingFight ? 1 : 0;
    if (this.quality !== save.settings.quality) this.setQuality(save.settings.quality);
    if (this.paint !== save.paint) {
      this.paint = save.paint;
      const paints: Record<string, string> = {
        cedar: '#887248', forest: '#446b58', teal: '#477f7b', red: '#974f3d',
        cream: '#b9b18a', blue: '#4e7484', sunset: '#a96546', moss: '#657650',
        midnight: '#3a505b', ivory: '#d4ccb0', ember: '#9c5541', sage: '#7d8d6d',
      };
      this.hullPaint.color.set(paints[save.paint] ?? (/^#[0-9a-f]{6}$/i.test(save.paint) ? save.paint : '#476f68'));
    }
    this.boat.position.set(snapshot.boat.x, 0.05 + (motion ? Math.sin(time * 1.45) * 0.035 : 0), snapshot.boat.z);
    this.boat.rotation.set(motion ? Math.sin(time * 1.15) * 0.009 : 0, -snapshot.boat.yaw, motion ? Math.sin(time * 1.6) * 0.014 : 0);
    const onDock = snapshot.mode === 'dock';
    if (onDock) {
      this.avatar.position.set(snapshot.player.x, 0.5, snapshot.player.z);
      this.avatar.rotation.y = 0;
    } else {
      const sin = Math.sin(snapshot.boat.yaw), cos = Math.cos(snapshot.boat.yaw);
      this.avatar.position.set(
        snapshot.boat.x + snapshot.player.x * cos - snapshot.player.z * sin,
        0.5,
        snapshot.boat.z + snapshot.player.x * sin + snapshot.player.z * cos,
      );
      this.avatar.rotation.y = -snapshot.boat.yaw;
    }
    if (step > 0) {
      const distance = this.previousMode === snapshot.mode && (onDock || snapshot.mode === 'deck')
        ? Math.hypot(snapshot.player.x - this.previousPlayer.x, snapshot.player.z - this.previousPlayer.y) : 0;
      this.walkBlend = THREE.MathUtils.lerp(this.walkBlend, Math.min(1, distance / (step * 2.5)), 1 - Math.exp(-step * 12));
      this.stride += Math.min(distance, 0.2) * 7;
    }
    this.previousPlayer.set(snapshot.player.x, snapshot.player.z);
    this.previousMode = snapshot.mode;
    const rodIndex = Math.max(0, RODS.findIndex(rod => rod.id === save.tackle.rod));
    this.rod.scale.setScalar([0.92, 1.07, 1.20][rodIndex] ?? 1);
    (this.rodShaft.material as THREE.MeshStandardMaterial).color.set(['#76543b', '#3c968a', '#d6b66c'][rodIndex] ?? '#76543b');
    for (const [id, model] of this.lureModels) model.visible = id === save.tackle.lure;
    for (const [id, model] of this.heldLures) model.visible = id === save.tackle.lure && snapshot.phase === 'aim';
    const rowing = Math.min(Math.abs(snapshot.boat.speed) / 5, 1);
    this.oars.forEach((oar, index) => {
      const side = index === 0 ? -1 : 1;
      oar.rotation.y = side * (0.25 + Math.sin(time * 3.3) * 0.45 * rowing);
      oar.rotation.z = side * (-0.10 + Math.cos(time * 3.3) * 0.17 * rowing);
    });
    const fishing = snapshot.mode === 'fish' && snapshot.phase !== 'aim' && snapshot.phase !== 'charge' && snapshot.phase !== 'land';
    const aiming = (snapshot.mode === 'deck' || snapshot.mode === 'fish') && (snapshot.phase === 'aim' || snapshot.phase === 'charge');
    this.aim.visible = aiming;
    this.aim.position.set(snapshot.target.x, 0.11, snapshot.target.z);
    const spot = hotspotAt(snapshot.target);
    const precision = snapshot.precision && !!spot && (spot.species !== 'king' || bossUnlocked(save));
    this.aim.scale.setScalar((precision ? 1.45 : 1.25) + (motion ? Math.sin(time * 2) * 0.025 : 0));
    this.aim.children.forEach(object => {
      if (object.name === 'precision') object.visible = precision;
      const material = (object as THREE.Mesh).material as THREE.MeshBasicMaterial;
      material.color.set(snapshot.legalTarget ? precision ? '#ffcf64' : '#dce6ca' : '#d18168');
      material.opacity = precision ? 0.95 : 0.65;
    });
    this.float.visible = fishing;
    this.float.position.set(snapshot.float.x, Math.max(-0.16, snapshot.float.y) + (motion ? Math.sin(time * 3) * 0.025 : 0), snapshot.float.z);
    this.float.rotation.z = motion ? snapshot.phase === 'bite' ? Math.sin(time * 16) * 0.4 : Math.sin(time * 2) * 0.08 : 0;
    const tension = snapshot.phase === 'fight' ? snapshot.tension : 0;
    const cast = snapshot.phase === 'charge' ? snapshot.charge : snapshot.phase === 'cast' ? 0.25 : 0;
    this.rod.rotation.y = snapshot.mode === 'fish' ? THREE.MathUtils.clamp(snapshot.boat.yaw - snapshot.aimYaw, -1.25, 1.25) : 0;
    this.rod.rotation.x = snapshot.phase === 'land' ? -0.8 : -cast * 0.85 + (snapshot.phase === 'fight' ? -0.16 : 0);
    poseAngler(this.avatar, this.rod, this.stride, this.walkBlend, !motion);
    for (let i = 0; i < 19; i++) {
      const t = i / 18;
      const bend = tension * t * t;
      this.rodPositions[i * 3] = Math.sin(time * 9) * bend * (motion ? 0.06 : 0);
      this.rodPositions[i * 3 + 1] = 0.5 + t * 1.85 - bend * 1.25;
      this.rodPositions[i * 3 + 2] = -0.1 - t * 3.15;
    }
    this.rodGeometry.attributes.position.needsUpdate = true;
    for (let i = 0; i < 18; i++) {
      this.p.fromArray(this.rodPositions, i * 3);
      this.q.fromArray(this.rodPositions, (i + 1) * 3);
      this.dummy.position.copy(this.p).add(this.q).multiplyScalar(0.5);
      const length = this.p.distanceTo(this.q);
      this.q.sub(this.p).normalize();
      this.dummy.quaternion.setFromUnitVectors(UP, this.q);
      const radius = 0.028 - i / 18 * 0.016;
      this.dummy.scale.set(radius, length, radius);
      this.dummy.updateMatrix();
      this.rodShaft.setMatrixAt(i, this.dummy.matrix);
    }
    this.rodShaft.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < this.rodGuides.length; i++) {
      const t = (i + 1) / 5;
      this.rodGuides[i].position.set(0, 0.5 + t * 1.85 - tension * t * t * 1.25, -0.1 - t * 3.15);
    }
    this.avatar.updateMatrixWorld(true);
    this.rodTip.set(this.rodPositions[54], this.rodPositions[55], this.rodPositions[56]);
    this.rod.localToWorld(this.rodTip);
    this.p.set(fishing ? snapshot.float.x : snapshot.boat.x, fishing ? this.float.position.y + 0.35 : 0.4, fishing ? snapshot.float.z : snapshot.boat.z - 2);
    const lineDistance = this.p.distanceTo(this.rodTip);
    for (let i = 0; i < 49; i++) {
      const t = i / 48;
      this.q.lerpVectors(this.rodTip, this.p, t);
      const arc = snapshot.phase === 'cast' ? Math.min(lineDistance * 0.24, 6) : -Math.min(lineDistance * 0.035, 1.1) * (1 - tension * 0.85);
      this.q.y += Math.sin(t * Math.PI) * arc;
      this.linePositions[i * 3] = this.q.x;
      this.linePositions[i * 3 + 1] = Math.max(this.q.y, 0.10);
      this.linePositions[i * 3 + 2] = this.q.z;
    }
    this.lineGeometry.attributes.position.needsUpdate = true;
    this.lineGeometry.setDrawRange(0, snapshot.mode === 'fish' && snapshot.phase !== 'land' ? 49 : 0);
    const showFish = snapshot.phase === 'fight';
    this.fighter.visible = showFish;
    this.fighter.position.set(snapshot.fish.x, snapshot.fish.y, snapshot.fish.z);
    this.fighter.rotation.set(0, -snapshot.fish.heading, motion && snapshot.behavior === 'jump' ? Math.sin(time * 7) * 0.3 : 0);
    this.fighter.scale.setScalar(kingFight ? 1.18 : 1);
    for (const [species, fish] of this.fishes) fish.visible = species === snapshot.fish.species;
    this.trophy.visible = snapshot.phase === 'land' && snapshot.catch !== null;
    for (const [species, fish] of this.trophies) fish.visible = species === snapshot.catch?.species;
    const yaw = -snapshot.boat.yaw;
    this.trophy.position.set(snapshot.boat.x - Math.sin(yaw) * 2.4, 2.7, snapshot.boat.z - Math.cos(yaw) * 2.4);
    this.trophy.rotation.set(0, yaw + Math.PI / 2 + (motion ? Math.sin(time * 0.7) * 0.15 : 0), -0.08);
    this.trophy.scale.setScalar(1.5);
    for (const model of this.fishes.values()) {
      if (this.fighter.visible && model.visible) animateFish(model, time, telling ? 0.65 : snapshot.behavior === 'run' ? 1.4 : 0.85, !motion);
    }
    for (const model of this.trophies.values()) {
      if (this.trophy.visible && model.visible) animateFish(model, time, 0.35, !motion);
    }
    this.fishShadow.visible = showFish && snapshot.fish.y < 0.1;
    this.fishShadow.position.set(snapshot.fish.x, 0.088, snapshot.fish.z);
    this.fishShadow.rotation.y = -snapshot.fish.heading;
    this.fishShadow.scale.set(kingFight ? 1.6 : 0.8, 1, kingFight ? 2.1 : snapshot.fish.species === 'pike' ? 1.5 : 1.05);
    const shadowMaterial = (this.fishShadow.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial;
    shadowMaterial.color.set(kingFight ? '#ecc875' : '#b2d5ba');
    this.royalWake.visible = showFish && (kingFight || telling);
    this.royalWake.position.set(snapshot.fish.x, 0.105, snapshot.fish.z);
    this.royalWake.rotation.y = -snapshot.fish.heading - snapshot.runDirection * 0.8;
    this.royalWake.children.forEach((object, index) => {
      object.visible = index === 3 ? telling : index < (kingFight ? snapshot.bossPhase : 1);
      if (index < 3) {
        const material = (object as THREE.Mesh).material as THREE.MeshBasicMaterial;
        material.color.set(telling ? '#ffda87' : kingFight ? ['#e4be70', '#f4a65c', '#fff0bb'][snapshot.bossPhase - 1] ?? '#e4be70' : '#b5d9c6');
        material.opacity = telling ? 0.48 : 0.23;
        const scale = 1.5 + index * 0.7 + (telling ? 1 - Math.min(snapshot.surgeIn, 1) : 0);
        object.scale.setScalar(scale);
      }
    });
    const unlocked = bossUnlocked(save);
    this.feedingGrounds.forEach((ground, index) => {
      const hot = HOTSPOTS[index];
      const distance = Math.hypot(hot.x - this.avatar.position.x, hot.z - this.avatar.position.z);
      ground.visible = (hot.species !== 'king' || unlocked) && distance < (this.quality === 'low' ? 110 : 210);
      const matched = hot.lure === snapshot.lure;
      for (let i = 0; i < ground.children.length; i++) {
        const object = ground.children[i] as THREE.Mesh;
        const material = object.material as THREE.MeshBasicMaterial;
        if (object.name === 'destination') {
          object.visible = distance < 75;
        } else if (object.name === 'activity') {
          const a = time * (hot.species === 'king' ? 0.13 : 0.25) + i * 2.1 + index;
          object.position.x = Math.sin(a) * hot.radius * 0.34;
          object.position.z = Math.cos(a) * hot.radius * 0.34;
          object.rotation.y = Math.PI / 2 + a;
          object.visible = this.quality !== 'low' || i === 3;
        } else if (object.name !== 'crest') {
          const swell = 0.72 + (motion ? Math.sin(time * 0.7 + i * 2.1) * 0.05 : 0);
          object.scale.setScalar(hot.radius * swell);
          material.opacity = matched ? 0.40 : 0.22;
          material.color.set(matched ? '#e9ca86' : hot.species === 'king' ? '#bfab78' : '#a0cbbd');
        }
      }
    });

    if (snapshot.phase !== this.previousPhase) {
      if (moving && (snapshot.phase === 'wait' || snapshot.phase === 'bite')) this.splash(snapshot.float.x, snapshot.float.z, 14);
      if (moving && snapshot.phase === 'land') this.splash(snapshot.boat.x, snapshot.boat.z - 2, 24);
      this.previousPhase = snapshot.phase;
    }
    if (moving) this.effectClock += step;
    if (this.effectClock > 0.42) {
      this.effectClock = 0;
      if (fishing) this.ripple(snapshot.float.x, snapshot.float.z, snapshot.phase === 'fight' ? 1.6 : 0.9);
      if (Math.abs(snapshot.boat.speed) > 0.5) {
        this.ripple(snapshot.boat.x + Math.sin(yaw) * 1.6, snapshot.boat.z + Math.cos(yaw) * 1.6, 1.5, 2.2);
      }
      if (snapshot.behavior === 'jump' && showFish) this.splash(snapshot.fish.x, snapshot.fish.z, this.quality === 'low' ? 6 : 12);
    }
    for (const ring of this.rings) {
      if (moving) ring.age += step;
      const t = ring.age / ring.duration;
      ring.mesh.visible = t < 1 && !save.settings.reducedMotion && (this.quality !== 'low' || this.rings.indexOf(ring) < 10);
      ring.mesh.scale.setScalar((0.1 + t * ring.size));
      ring.mesh.material.opacity = Math.max(0, (1 - t) * 0.32);
    }
    for (let i = 0; i < this.droplets.length; i++) {
      const drop = this.droplets[i];
      if (moving && drop.age < 2) {
        drop.age += step;
        drop.x += drop.vx * step;
        drop.z += drop.vz * step;
        drop.vy -= 7 * step;
        drop.y += drop.vy * step;
      }
      this.dummy.position.set(drop.x, drop.y, drop.z);
      this.dummy.scale.setScalar(drop.y > 0 && drop.age < 2 ? 1 : 0);
      this.dummy.updateMatrix();
      this.particles.setMatrixAt(i, this.dummy.matrix);
    }
    this.particles.instanceMatrix.needsUpdate = true;
    this.particles.visible = this.quality !== 'low' && !save.settings.reducedMotion;
    for (let i = 0; i < this.schools.length; i++) {
      const fish = this.schools[i];
      const centerX = i < 11 ? -12 : 19;
      const centerZ = i < 11 ? 11 : -10;
      const a = time * 0.11 + i * 0.62;
      fish.position.set(centerX + Math.sin(a) * (4 + i % 4), 0.078, centerZ + Math.cos(a) * (3 + i % 3));
      fish.rotation.y = Math.PI / 2 - a;
      fish.visible = this.quality !== 'low' || i < 6;
    }

    const detailDistance = this.quality === 'low' ? 110 : this.quality === 'medium' ? 175 : 250;
    for (const batch of this.sceneryBatches) {
      const bounds = batch.boundingSphere!;
      batch.visible = Math.hypot(bounds.center.x - this.avatar.position.x, bounds.center.z - this.avatar.position.z) < detailDistance + bounds.radius;
      batch.castShadow = this.quality !== 'low' && Math.hypot(bounds.center.x - this.avatar.position.x, bounds.center.z - this.avatar.position.z) < 65;
    }
    for (const landmark of this.landmarks) {
      landmark.visible = landmark.position.distanceTo(this.avatar.position) < detailDistance + 30;
    }
    if (!this.cameraReady || step > 0) {
      const smoothing = this.cameraReady ? 1 - Math.exp(-step * 9) : 1;
      this.viewYaw = THREE.MathUtils.lerp(this.viewYaw, this.orbitYaw, smoothing);
      this.viewPitch = THREE.MathUtils.lerp(this.viewPitch, this.orbitPitch, smoothing);
      // Only manual orbit is smoothed. A shared flat anchor translates both endpoints
      // exactly, so steering, fish motion, bobbing and dock teleports cannot rotate the view.
      this.anchor.set(this.avatar.position.x, 0, this.avatar.position.z);
      const sin = Math.sin(this.viewYaw), cos = Math.cos(this.viewYaw);
      this.cameraGoal.set(this.anchor.x - sin * 17.5 + cos * 3.3, 10.8 + this.viewPitch * 11, this.anchor.z + cos * 17.5 + sin * 3.3);
      this.lookGoal.set(this.anchor.x + sin * 8, 4.5, this.anchor.z - cos * 8);
      this.camera.position.copy(this.cameraGoal);
      this.look.copy(this.lookGoal);
      this.camera.lookAt(this.look);
      this.cameraReady = true;
      this.sun.position.set(this.anchor.x - 65, 95, this.anchor.z - 110);
      this.sun.target.position.copy(this.anchor);
    }
    const portrait = this.camera.aspect <= 1;
    if (this.trophy.visible && snapshot.catch && (portrait || this.canvas.clientWidth < 1100)) {
      // Keep the fish clear of compact decision cards without moving the camera.
      this.p.set(portrait ? -0.03 : -0.43, portrait ? 0.38 : 0, 0).unproject(this.camera).sub(this.camera.position).normalize();
      this.trophy.position.copy(this.camera.position).addScaledVector(this.p, 14);
      this.trophy.quaternion.copy(this.camera.quaternion);
      this.trophy.rotateY(Math.PI / 2 + (motion ? Math.sin(time * 0.7) * 0.10 : 0));
      const width = 28 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.aspect;
      const framing = this.fishFraming.get(snapshot.catch.species)!;
      const scale = Math.min(1.5, width * (portrait ? 0.78 : 0.38) / framing.length);
      this.trophy.scale.setScalar(scale);
      this.q.set(0, 0, framing.center).applyQuaternion(this.trophy.quaternion);
      this.trophy.position.addScaledVector(this.q, -scale);
    }
    this.trophyLight.visible = this.trophy.visible;
    this.p.set(-1.5, 2.4, 4).applyQuaternion(this.camera.quaternion);
    this.trophyLight.position.copy(this.trophy.position).add(this.p);
    this.renderer.render(this.scene, this.camera);
  }

  resize(): void {
    if (this.disposed) return;
    const parent = this.canvas.parentElement;
    const width = Math.max(1, parent?.clientWidth ?? window.innerWidth);
    const height = Math.max(1, parent?.clientHeight ?? window.innerHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.fov = width < height ? 58 : 48;
    this.camera.updateProjectionMatrix();
  }

  setQuality(quality: Quality): void {
    if (this.disposed) return;
    this.quality = quality;
    const ratios = { low: 1, medium: 1.4, high: 1.8 };
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, ratios[quality]));
    this.renderer.shadowMap.enabled = quality !== 'low';
    this.sun.castShadow = quality !== 'low';
    const mapSize = quality === 'high' ? 2048 : 1024;
    if (this.sun.shadow.mapSize.x !== mapSize) {
      this.sun.shadow.mapSize.set(mapSize, mapSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.water.uniforms.effects.value = quality === 'low' ? 0.3 : quality === 'medium' ? 0.7 : 1;
    this.fineDetail.visible = quality !== 'low';
    this.resize();
  }

  orbit(deltaYaw: number, deltaPitch: number): void {
    this.orbitYaw = THREE.MathUtils.clamp(this.orbitYaw + deltaYaw, -Math.PI * 0.92, Math.PI * 0.92);
    this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + deltaPitch, -0.35, 0.8);
  }

  resetCamera(): void {
    this.orbitYaw = 0;
    this.orbitPitch = 0;
  }

  pickWater(clientX: number, clientY: number): Point | null {
    if (this.disposed || this.lost) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this.pointer.set((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    if (!this.raycaster.ray.intersectPlane(this.plane, this.hit)) return null;
    const { x, z } = this.hit;
    return isWater({ x, z }) ? { x, z } : null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    const skeletons = new Set<THREE.Skeleton>();
    this.scene.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) object.dispose();
      if (object instanceof THREE.SkinnedMesh) skeletons.add(object.skeleton);
      const drawable = object as THREE.Mesh;
      if (drawable.geometry) geometries.add(drawable.geometry);
      if (drawable.material) {
        for (const material of Array.isArray(drawable.material) ? drawable.material : [drawable.material]) {
          materials.add(material);
          for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
        }
      }
    });
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
    textures.add(this.grain);
    textures.forEach((texture) => texture.dispose());
    skeletons.forEach((skeleton) => skeleton.dispose());
    this.sun.shadow.map?.dispose();
    this.renderer.dispose();
    this.scene.clear();
    this.canvas.remove();
  }
}
