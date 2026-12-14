import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { SpeciesId } from './contracts';

const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);

export function surface(color: THREE.ColorRepresentation, roughness = 0.85): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 });
}

export function mesh(
  geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D,
  x = 0, y = 0, z = 0,
): THREE.Mesh {
  const result = new THREE.Mesh(geometry, material);
  result.position.set(x, y, z);
  result.castShadow = result.receiveShadow = true;
  parent.add(result);
  return result;
}

export function box(
  parent: THREE.Object3D, material: THREE.Material,
  x: number, y: number, z: number, w: number, h: number, d: number,
): THREE.Mesh {
  return mesh(new THREE.BoxGeometry(w, h, d), material, parent, x, y, z);
}

export function roundedBox(
  parent: THREE.Object3D, material: THREE.Material,
  x: number, y: number, z: number, w: number, h: number, d: number,
): THREE.Mesh {
  return mesh(new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * 0.22), material, parent, x, y, z);
}

export function beam(parent: THREE.Object3D, material: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, radius: number): THREE.Mesh {
  const part = mesh(new THREE.CylinderGeometry(radius, radius * 1.08, a.distanceTo(b), 10), material, parent);
  part.position.copy(a).add(b).multiplyScalar(0.5);
  part.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize());
  return part;
}

interface FishShape {
  flank: string; back: string; belly: string; fin: string; marking: string;
  length: number; width: number; height: number;
  breadth: number[]; depth: number[];
}

const FISH: Record<SpeciesId, FishShape> = {
  perch: {
    flank: '#c4ae53', back: '#53634a', belly: '#f0d7a0', fin: '#c87642', marking: '#425842',
    length: 1.65, width: 0.29, height: 0.43,
    breadth: [0.20, 0.63, 0.90, 1, 0.98, 0.89, 0.72, 0.53, 0.32, 0.16, 0.09],
    depth: [0.19, 0.54, 0.88, 1, 0.99, 0.88, 0.69, 0.49, 0.28, 0.13, 0.09],
  },
  trout: {
    flank: '#9abbb3', back: '#405f59', belly: '#e5e5ce', fin: '#8b9b8c', marking: '#304942',
    length: 2.10, width: 0.28, height: 0.34,
    breadth: [0.16, 0.56, 0.83, 0.98, 1, 0.94, 0.81, 0.63, 0.40, 0.19, 0.10],
    depth: [0.18, 0.53, 0.81, 0.98, 1, 0.95, 0.81, 0.61, 0.38, 0.17, 0.11],
  },
  bass: {
    flank: '#8b9f5e', back: '#3c543c', belly: '#e1d8a5', fin: '#8e9151', marking: '#354d35',
    length: 1.95, width: 0.38, height: 0.47,
    breadth: [0.48, 0.84, 0.97, 1, 0.97, 0.86, 0.69, 0.50, 0.30, 0.15, 0.10],
    depth: [0.42, 0.78, 0.95, 1, 0.95, 0.82, 0.64, 0.46, 0.27, 0.13, 0.10],
  },
  pike: {
    flank: '#81996a', back: '#3d5845', belly: '#e0dfb6', fin: '#ac975e', marking: '#d9d59a',
    length: 2.95, width: 0.25, height: 0.30,
    breadth: [0.48, 0.48, 0.60, 0.85, 1, 0.98, 0.90, 0.77, 0.55, 0.26, 0.10],
    depth: [0.18, 0.26, 0.43, 0.78, 0.98, 1, 0.92, 0.76, 0.49, 0.22, 0.12],
  },
  king: {
    flank: '#e2b64d', back: '#8b632b', belly: '#fff0bd', fin: '#cf8c38', marking: '#fff0a4',
    length: 3.05, width: 0.45, height: 0.62,
    breadth: [0.20, 0.60, 0.88, 1, 0.98, 0.88, 0.74, 0.56, 0.35, 0.17, 0.10],
    depth: [0.20, 0.57, 0.89, 1, 0.99, 0.90, 0.75, 0.55, 0.33, 0.15, 0.10],
  },
};

function profile(values: number[], t: number): number {
  const position = THREE.MathUtils.clamp(t, 0, 1) * (values.length - 1);
  const index = Math.floor(position), f = position - index;
  const a = values[Math.max(0, index - 1)], b = values[index];
  const c = values[Math.min(index + 1, values.length - 1)], d = values[Math.min(index + 2, values.length - 1)];
  return 0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f * f + (3 * b - a - 3 * c + d) * f * f * f);
}

function skinTexture(species: SpeciesId, shape: FishShape): THREE.DataTexture {
  const width = 512, height = 256;
  const pixels = new Uint8Array(width * height * 4);
  const flank = new THREE.Color(shape.flank), back = new THREE.Color(shape.back);
  const belly = new THREE.Color(shape.belly), marking = new THREE.Color(shape.marking);
  const rose = new THREE.Color('#bb8089'), tint = new THREE.Color();
  const rgb = { r: 0, g: 0, b: 0 };
  const fract = (value: number) => value - Math.floor(value);
  const noise = (x: number, y: number) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
  const smooth = THREE.MathUtils.smoothstep;
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const vertical = Math.sin(v * TAU);
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const scaled = smooth(u, 0.15, 0.29) * (1 - smooth(u, 0.88, 1));
      const flankMask = (1 - smooth(Math.abs(vertical), 0.62, 0.96)) * scaled;
      tint.copy(flank).lerp(back, smooth(vertical, 0.05, 0.95)).lerp(belly, smooth(-vertical, 0.10, 0.90));
      if (species === 'perch') {
        const bars = smooth(Math.cos(u * TAU * 7 + vertical * 0.7), 0.42, 0.76);
        tint.lerp(marking, bars * scaled * (1 - smooth(-vertical, 0.35, 0.85)) * 0.82);
      } else if (species === 'bass') {
        const stripe = 1 - smooth(Math.abs(vertical - 0.04 - Math.sin(u * 39) * 0.035), 0.10, 0.21);
        tint.lerp(marking, stripe * scaled * (0.65 + noise(Math.floor(u * 47), 1) * 0.25));
      } else if (species === 'trout' || species === 'pike') {
        if (species === 'trout') tint.lerp(rose, Math.exp(-(((vertical + 0.07) / 0.22) ** 2)) * flankMask * 0.65);
        const cx = u * (species === 'trout' ? 29 : 23), cy = v * 20;
        const column = Math.floor(cx), row = Math.floor(cy);
        const dx = (fract(cx) - 0.3 - noise(column, row) * 0.4) / (species === 'trout' ? 0.17 : 0.27);
        const dy = (fract(cy) - 0.3 - noise(column + 13, row) * 0.4) / (species === 'trout' ? 0.21 : 0.18);
        const variation = 0.65 + noise(column + 7, row + 11) * 0.6;
        const spots = 1 - smooth((dx * dx + dy * dy) / variation, 0.45, 1.0);
        tint.lerp(marking, spots * scaled * (1 - smooth(-vertical, 0.2, 0.75)) * 0.85);
      }
      const row = Math.floor(v * 32);
      const sx = (fract(u * 54 + row % 2 * 0.5) - 0.5) * 2;
      const sy = fract(v * 32) * 1.2;
      const arc = Math.sqrt(sx * sx + sy * sy);
      const scaleEdge = Math.exp(-(((arc - 0.95) / 0.065) ** 2)) * scaled;
      tint.multiplyScalar(1 - scaleEdge * (species === 'king' ? 0.22 : 0.11) + (noise(x, y) - 0.5) * 0.035);
      if (species === 'king') tint.lerp(marking, Math.exp(-(((arc - 0.80) / 0.08) ** 2)) * flankMask * 0.27);
      tint.multiplyScalar(1 - Math.exp(-(((vertical + 0.05) / 0.024) ** 2)) * scaled * 0.09);
      tint.getRGB(rgb, THREE.SRGBColorSpace);
      const offset = (y * width + x) * 4;
      pixels[offset] = Math.round(THREE.MathUtils.clamp(rgb.r, 0, 1) * 255);
      pixels[offset + 1] = Math.round(THREE.MathUtils.clamp(rgb.g, 0, 1) * 255);
      pixels[offset + 2] = Math.round(THREE.MathUtils.clamp(rgb.b, 0, 1) * 255);
      pixels[offset + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function fishBody(shape: FishShape): THREE.BufferGeometry {
  const rings = 48, sides = 32;
  const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
  const skinIndices: number[] = [], skinWeights: number[] = [];
  const vertex = (x: number, y: number, z: number, u: number, v: number) => {
    positions.push(x, y, z);
    uvs.push(u, v);
    const bend = THREE.MathUtils.clamp((u - 0.45) / 0.55, 0, 1) * 2;
    const bone = Math.min(1, Math.floor(bend)), weight = bend - bone;
    skinIndices.push(bone, bone + 1, 0, 0);
    skinWeights.push(1 - weight, weight, 0, 0);
  };
  for (let ring = 0; ring <= rings; ring++) {
    const t = ring / rings;
    const breadth = profile(shape.breadth, t) * shape.width;
    const depth = profile(shape.depth, t) * shape.height;
    for (let side = 0; side <= sides; side++) {
      const a = side / sides * TAU;
      vertex(Math.cos(a) * breadth, Math.sin(a) * depth, (t - 0.5) * shape.length, t, side / sides);
      if (ring < rings && side < sides) {
        const i = ring * (sides + 1) + side;
        indices.push(i, i + 1, i + sides + 1, i + 1, i + sides + 2, i + sides + 1);
      }
    }
  }
  const front = positions.length / 3;
  vertex(0, 0, -shape.length / 2, 0, 0.5);
  const rear = positions.length / 3;
  vertex(0, 0, shape.length / 2, 1, 0.5);
  for (let side = 0; side < sides; side++) {
    const last = rings * (sides + 1) + side;
    indices.push(front, side + 1, side, rear, last, last + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // UVs need a duplicated seam, but its normals must still describe one smooth body.
  const normals = geometry.getAttribute('normal');
  const normal = new THREE.Vector3(), other = new THREE.Vector3();
  for (let ring = 0; ring <= rings; ring++) {
    const first = ring * (sides + 1), last = first + sides;
    normal.fromBufferAttribute(normals, first).add(other.fromBufferAttribute(normals, last)).normalize();
    normals.setXYZ(first, normal.x, normal.y, normal.z);
    normals.setXYZ(last, normal.x, normal.y, normal.z);
  }
  return geometry;
}

export function makeFish(species: SpeciesId): THREE.Group {
  const group = new THREE.Group();
  group.name = species;
  const shape = FISH[species], royal = species === 'king';
  const skin = new THREE.MeshPhysicalMaterial({
    map: skinTexture(species, shape), roughness: 0.40, metalness: royal ? 0.38 : 0.12,
    clearcoat: 0.48, clearcoatRoughness: 0.24,
  });
  const body = new THREE.SkinnedMesh(fishBody(shape), skin);
  body.name = 'body';
  body.castShadow = body.receiveShadow = true;
  // A fixed conservative envelope includes the full tail stroke without a per-frame bounds scan.
  body.boundingSphere = new THREE.Sphere(new THREE.Vector3(), shape.length);
  group.add(body);
  const root = new THREE.Bone(), spine = new THREE.Bone(), tail = new THREE.Bone();
  root.name = 'bodyRoot'; spine.name = 'spine'; tail.name = 'tail';
  spine.position.z = shape.length * 0.08;
  tail.position.z = shape.length * 0.30;
  root.add(spine); spine.add(tail); body.add(root);
  body.bind(new THREE.Skeleton([root, spine, tail]));

  const membrane = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.61, side: THREE.DoubleSide });
  const rays = new THREE.LineBasicMaterial({ color: royal ? '#ffe4a0' : shape.belly, transparent: true, opacity: 0.43 });
  const finColor = new THREE.Color(shape.fin), tipColor = new THREE.Color(shape.belly);
  const fin = (parent: THREE.Object3D, origin: THREE.Vector3, edge: THREE.Vector3[], name: string) => {
    const part = new THREE.Group();
    part.name = name;
    part.position.copy(origin);
    parent.add(part);
    const positions = [0, 0, 0], colors = [finColor.r * 0.65, finColor.g * 0.65, finColor.b * 0.65];
    const triangles: number[] = [], ribs: number[] = [];
    for (let i = 0; i < edge.length; i++) {
      const point = edge[i];
      positions.push(point.x, point.y, point.z);
      const tint = finColor.clone().lerp(tipColor, i % 2 ? 0.25 : 0.10);
      colors.push(tint.r, tint.g, tint.b);
      ribs.push(0, 0, 0, point.x, point.y, point.z);
      if (i) {
        triangles.push(0, i, i + 1);
        ribs.push(edge[i - 1].x, edge[i - 1].y, edge[i - 1].z, point.x, point.y, point.z);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(triangles);
    geometry.computeVertexNormals();
    mesh(geometry, membrane, part);
    const lines = new THREE.BufferGeometry();
    lines.setAttribute('position', new THREE.Float32BufferAttribute(ribs, 3));
    part.add(new THREE.LineSegments(lines, rays));
    return part;
  };
  const tailHeight = shape.height * (royal ? 1.75 : species === 'pike' ? 1.85 : 1.45);
  const tailLength = shape.length * (royal ? 0.40 : 0.28);
  const tailEdge = Array.from({ length: 17 }, (_, i) => {
    const t = i / 16, fork = Math.abs(t * 2 - 1);
    return new THREE.Vector3(Math.sin(t * Math.PI) * 0.025, (t * 2 - 1) * tailHeight,
      tailLength * (0.38 + Math.pow(fork, 0.7) * 0.62) + (royal ? Math.sin(t * Math.PI * 8) * 0.065 : 0));
  });
  fin(tail, new THREE.Vector3(0, 0, shape.length * 0.12), tailEdge, 'tailFan');
  const dorsalStart = species === 'pike' ? 0.11 : -0.29;
  const dorsalSpan = species === 'pike' ? 0.26 : 0.58;
  const dorsalOrigin = new THREE.Vector3(0, shape.height * 0.48, shape.length * (species === 'pike' ? 0.25 : 0.02));
  const dorsalEdge = Array.from({ length: 17 }, (_, i) => {
    const t = i / 16, along = dorsalStart + dorsalSpan * t;
    const crest = Math.sin(t * Math.PI) * shape.height * (royal ? 1.1 : species === 'trout' ? 0.65 : 0.9);
    const spines = (species === 'perch' || species === 'bass' || royal) && i % 2 === 1 ? 0.10 : 0;
    return new THREE.Vector3(0, profile(shape.depth, along + 0.5) * shape.height + crest + spines - dorsalOrigin.y, along * shape.length - dorsalOrigin.z);
  });
  fin(group, dorsalOrigin, dorsalEdge, 'dorsal');
  for (const side of [-1, 1]) {
    const origin = new THREE.Vector3(side * shape.width * 0.80, -shape.height * 0.22, -shape.length * 0.17);
    const edge = Array.from({ length: 9 }, (_, i) => {
      const t = i / 8;
      return new THREE.Vector3(side * Math.sin(t * Math.PI) * (royal ? 0.66 : 0.32),
        -Math.sin(t * Math.PI) * (royal ? 0.34 : 0.20), t * shape.length * (royal ? 0.70 : 0.30));
    });
    fin(group, origin, edge, side < 0 ? 'finLeft' : 'finRight');
    const pelvicY = -profile(shape.depth, 0.60) * shape.height * 0.88;
    const pelvicEnd = -profile(shape.depth, 0.60 + 0.28 / shape.length) * shape.height * 0.88;
    fin(group, new THREE.Vector3(side * profile(shape.breadth, 0.60) * shape.width * 0.38, pelvicY, shape.length * 0.10),
      [new THREE.Vector3(0, 0, -0.08), new THREE.Vector3(side * 0.16, -0.22, 0.15), new THREE.Vector3(0, pelvicEnd - pelvicY, 0.28)], `pelvic${side}`);
  }
  const iris = surface(royal ? '#f4c968' : '#cbb57a', 0.32);
  const pupil = surface('#102723', 0.16);
  const glint = new THREE.MeshBasicMaterial({ color: '#fff4da' });
  const eyeGeometry = new THREE.SphereGeometry(1, 14, 10);
  const gillMaterial = surface(shape.back, 0.58);
  for (const side of [-1, 1]) {
    const t = species === 'pike' ? 0.22 : 0.15;
    const eyeX = side * profile(shape.breadth, t) * shape.width * 0.96;
    const eyeY = profile(shape.depth, t) * shape.height * 0.34;
    const eyeZ = (t - 0.5) * shape.length;
    const radius = royal ? 0.083 : 0.057;
    mesh(eyeGeometry, iris, group, eyeX, eyeY, eyeZ).scale.set(radius * 0.48, radius, radius);
    mesh(eyeGeometry, pupil, group, eyeX + side * radius * 0.34, eyeY, eyeZ - radius * 0.08).scale.set(radius * 0.30, radius * 0.65, radius * 0.66);
    mesh(eyeGeometry, glint, group, eyeX + side * radius * 0.56, eyeY + radius * 0.23, eyeZ - radius * 0.25).scale.setScalar(radius * 0.17);
    const points = Array.from({ length: 13 }, (_, i) => {
      const a = -1.02 + i / 12 * 2.14;
      const u = (species === 'pike' ? 0.29 : 0.21) + Math.cos(a) * 0.065;
      return new THREE.Vector3(side * Math.cos(a) * profile(shape.breadth, u) * shape.width * 1.015,
        Math.sin(a) * profile(shape.depth, u) * shape.height, (u - 0.5) * shape.length);
    });
    mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 16, 0.008, 5), gillMaterial, group);
  }
  const mouth = mesh(new THREE.SphereGeometry(1, 16, 10), pupil, group, 0, -shape.height * 0.065, -shape.length * 0.502);
  mouth.scale.set(shape.width * shape.breadth[0] * 0.85, shape.height * shape.depth[0] * 0.48, 0.012);
  const lip = mesh(new THREE.TorusGeometry(1, 0.09, 6, 24), surface(shape.belly, 0.48), group, 0, mouth.position.y, mouth.position.z - 0.003);
  lip.scale.set(mouth.scale.x * 1.05, mouth.scale.y * 1.12, 0.08);

  if (royal) {
    const gold = new THREE.MeshStandardMaterial({ color: '#edc56b', metalness: 0.55, roughness: 0.29 });
    const jewel = new THREE.MeshPhysicalMaterial({ color: '#4ca89a', roughness: 0.20, metalness: 0.25, clearcoat: 0.7 });
    const crown = new THREE.Group();
    crown.position.set(0, shape.height * 0.77, -shape.length * 0.22);
    group.add(crown);
    mesh(new THREE.TorusGeometry(0.24, 0.036, 8, 24), gold, crown).rotation.x = Math.PI / 2;
    for (let i = 0; i < 5; i++) {
      const a = i / 5 * TAU, height = i === 0 ? 0.36 : 0.27;
      const x = Math.sin(a) * 0.23, z = Math.cos(a) * 0.23;
      mesh(new THREE.ConeGeometry(0.065, height, 5), gold, crown, x, height * 0.42, z);
      mesh(new THREE.IcosahedronGeometry(0.042, 1), jewel, crown, x, height * 0.94, z);
    }
  }
  return group;
}

export function animateFish(model: THREE.Object3D, time: number, effort: number, reducedMotion: boolean): void {
  const amplitude = reducedMotion ? 0 : effort;
  const phase = time * (3.4 + effort * 3);
  model.getObjectByName('spine')!.rotation.y = Math.sin(phase - 0.7) * 0.075 * amplitude;
  model.getObjectByName('tail')!.rotation.y = Math.sin(phase) * 0.30 * amplitude;
  for (const [name, side] of [['finLeft', -1], ['finRight', 1]] as const) {
    model.getObjectByName(name)!.rotation.z = Math.sin(time * 2.6) * side * 0.12 * amplitude;
  }
}

export function makeAngler(): THREE.Group {
  const angler = new THREE.Group();
  const jacket = surface('#b5824c'), canvas = surface('#d5b67b'), shirt = surface('#d6c9a7');
  const trousers = surface('#405e58'), leather = surface('#594938'), sole = surface('#303c35');
  const skin = surface('#d5a580', 0.72), hat = surface('#cdb784'), hair = surface('#51402e');
  const brass = new THREE.MeshStandardMaterial({ color: '#bdaa77', roughness: 0.43, metalness: 0.45 });
  roundedBox(angler, jacket, 0, 0.96, 0, 0.52, 0.58, 0.35);
  roundedBox(angler, trousers, 0, 0.66, 0, 0.45, 0.17, 0.29);
  mesh(new THREE.CylinderGeometry(0.095, 0.11, 0.14, 12), skin, angler, 0, 1.29, 0);
  mesh(new THREE.TorusGeometry(0.105, 0.035, 6, 16), shirt, angler, 0, 1.245, -0.015).rotation.x = Math.PI / 2;
  for (const side of [-1, 1]) {
    const leg = new THREE.Group();
    leg.name = side < 0 ? 'legLeft' : 'legRight';
    leg.position.set(side * 0.135, 0.66, 0);
    angler.add(leg);
    mesh(new THREE.CapsuleGeometry(0.105, 0.33, 4, 10), trousers, leg, 0, -0.27, 0);
    roundedBox(leg, leather, 0, -0.55, -0.055, 0.23, 0.19, 0.34);
    roundedBox(leg, sole, 0, -0.635, -0.055, 0.24, 0.05, 0.35);
    for (const z of [-0.12, -0.06]) box(leg, canvas, 0, -0.45, z, 0.12, 0.014, 0.022);
    roundedBox(angler, canvas, side * 0.13, 0.94, -0.187, 0.18, 0.23, 0.065);
    roundedBox(angler, jacket, side * 0.13, 1.025, -0.228, 0.19, 0.055, 0.035);
    mesh(new THREE.SphereGeometry(0.018, 6, 4), brass, angler, side * 0.13, 1.025, -0.25);
    beam(angler, leather, new THREE.Vector3(side * 0.17, 1.22, -0.15), new THREE.Vector3(side * 0.19, 0.74, -0.17), 0.024);
    mesh(new THREE.SphereGeometry(0.11, 12, 8), jacket, angler, side * 0.26, 1.15, 0);
    for (const part of ['upper', 'forearm']) {
      const sleeve = mesh(new THREE.CylinderGeometry(1, 0.90, 1, 12), part === 'upper' ? jacket : shirt, angler);
      sleeve.name = `${part}${side}`;
    }
    mesh(new THREE.SphereGeometry(0.082, 12, 8), shirt, angler).name = `elbow${side}`;
    const hand = mesh(new THREE.SphereGeometry(0.075, 12, 8), skin, angler, side * 0.28, 1.1, -0.22);
    hand.name = `hand${side}`;
    hand.scale.set(0.9, 1.12, 0.85);
  }
  mesh(new THREE.SphereGeometry(0.21, 20, 14), skin, angler, 0, 1.47, -0.015).scale.set(0.86, 1.06, 0.90);
  mesh(new THREE.SphereGeometry(0.212, 20, 12, 0, TAU, 0, Math.PI * 0.40), hair, angler, 0, 1.47, -0.015).scale.set(0.88, 1.08, 0.92);
  mesh(new THREE.SphereGeometry(0.045, 10, 7), skin, angler, 0, 1.46, -0.198).scale.set(0.72, 0.9, 1);
  for (const side of [-1, 1]) {
    mesh(new THREE.SphereGeometry(0.043, 10, 7), skin, angler, side * 0.18, 1.45, -0.01).scale.set(0.6, 1, 0.65);
    mesh(new THREE.SphereGeometry(0.018, 8, 6), sole, angler, side * 0.068, 1.515, -0.185).scale.z = 0.45;
  }
  const smile = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.032, 1.405, -0.194), new THREE.Vector3(0, 1.395, -0.197), new THREE.Vector3(0.032, 1.405, -0.194),
  ]);
  mesh(new THREE.TubeGeometry(smile, 10, 0.004, 5), leather, angler);
  const brim = mesh(new THREE.CylinderGeometry(0.34, 0.35, 0.045, 32), hat, angler, 0, 1.655, -0.025);
  brim.scale.z = 0.90;
  mesh(new THREE.CylinderGeometry(0.19, 0.235, 0.21, 24), hat, angler, 0, 1.775, 0);
  mesh(new THREE.CylinderGeometry(0.229, 0.239, 0.045, 24), leather, angler, 0, 1.695, 0);
  roundedBox(angler, brass, 0.239, 1.697, -0.015, 0.025, 0.06, 0.08);
  const pack = roundedBox(angler, canvas, 0, 0.95, 0.235, 0.37, 0.43, 0.22);
  roundedBox(pack, leather, 0, 0.15, 0.015, 0.39, 0.13, 0.24);
  for (const side of [-1, 1]) {
    box(pack, leather, side * 0.10, -0.01, 0.12, 0.035, 0.27, 0.025);
    roundedBox(pack, brass, side * 0.10, -0.07, 0.14, 0.065, 0.055, 0.02);
  }
  return angler;
}

const shoulder = new THREE.Vector3(), elbow = new THREE.Vector3(), hand = new THREE.Vector3();
const limbDirection = new THREE.Vector3();

export function poseAngler(angler: THREE.Group, rod: THREE.Object3D, stride: number, walk: number, reducedMotion: boolean): void {
  rod.updateMatrix();
  for (const side of [-1, 1]) {
    shoulder.set(side * 0.26, 1.15, 0);
    hand.set(side > 0 ? 0 : -0.15, side > 0 ? 0.27 : 0.20, 0.12).applyMatrix4(rod.matrix);
    elbow.copy(shoulder).lerp(hand, 0.5);
    elbow.x += side * 0.10; elbow.y -= 0.19; elbow.z += 0.07;
    const limb = (name: string, a: THREE.Vector3, b: THREE.Vector3, radius: number) => {
      const part = angler.getObjectByName(`${name}${side}`)!;
      part.position.copy(a).add(b).multiplyScalar(0.5);
      part.scale.set(radius, a.distanceTo(b), radius);
      part.quaternion.setFromUnitVectors(UP, limbDirection.copy(b).sub(a).normalize());
    };
    limb('upper', shoulder, elbow, 0.088);
    limb('forearm', elbow, hand, 0.070);
    angler.getObjectByName(`elbow${side}`)!.position.copy(elbow);
    angler.getObjectByName(`hand${side}`)!.position.copy(hand);
    angler.getObjectByName(side < 0 ? 'legLeft' : 'legRight')!.rotation.x = reducedMotion ? 0 : Math.sin(stride) * side * walk * 0.42;
  }
}
