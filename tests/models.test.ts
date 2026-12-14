import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { SPECIES } from '../src/contracts';
import { animateFish, makeAngler, makeFish, poseAngler } from '../src/models';

function bodyOf(model: THREE.Object3D): THREE.SkinnedMesh {
  const body = model.getObjectByName('body');
  if (!(body instanceof THREE.SkinnedMesh)) throw new Error('Fish body must have its own skeleton.');
  return body;
}

describe('procedural fish models', () => {
  it.each(SPECIES)('builds a closed, smoothly shaded $id body with valid skin weights', ({ id }) => {
    const body = bodyOf(makeFish(id));
    const geometry = body.geometry;
    const positions = geometry.getAttribute('position'), normals = geometry.getAttribute('normal');
    const weights = geometry.getAttribute('skinWeight'), bones = geometry.getAttribute('skinIndex');
    const uv = geometry.getAttribute('uv');
    const vertices: string[] = [];
    const seam = new Map<string, THREE.Vector3>();
    for (let i = 0; i < positions.count; i++) {
      const position = new THREE.Vector3().fromBufferAttribute(positions, i);
      const normal = new THREE.Vector3().fromBufferAttribute(normals, i);
      expect(position.toArray().every(Number.isFinite)).toBe(true);
      expect(normal.length()).toBeCloseTo(1, 5);
      const key = position.toArray().map(value => Math.round(value * 1e5)).join(',');
      vertices.push(key);
      if (uv.getY(i) === 0 || uv.getY(i) === 1) {
        const opposite = seam.get(key);
        if (opposite) expect(normal.distanceTo(opposite)).toBeLessThan(1e-6);
        else seam.set(key, normal);
      }
      let total = 0;
      for (let component = 0; component < 4; component++) {
        const weight = weights.getComponent(i, component), bone = bones.getComponent(i, component);
        expect(weight).toBeGreaterThanOrEqual(0);
        expect(bone).toBeLessThan(body.skeleton.bones.length);
        total += weight;
      }
      expect(total).toBeCloseTo(1, 6);
    }
    const index = geometry.getIndex()!;
    const edges = new Map<string, number>();
    for (let i = 0; i < index.count; i += 3) {
      const triangle = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
      const a = new THREE.Vector3().fromBufferAttribute(positions, triangle[0]);
      const b = new THREE.Vector3().fromBufferAttribute(positions, triangle[1]);
      const c = new THREE.Vector3().fromBufferAttribute(positions, triangle[2]);
      expect(b.sub(a).cross(c.sub(a)).lengthSq()).toBeGreaterThan(1e-12);
      for (let j = 0; j < 3; j++) {
        const edge = [vertices[triangle[j]], vertices[triangle[(j + 1) % 3]]].sort().join('|');
        edges.set(edge, (edges.get(edge) ?? 0) + 1);
      }
    }
    expect([...edges.values()].every(count => count === 2)).toBe(true);
  });

  it('bends the rear body with the tail while keeping the head still and trophies independent', () => {
    const fish = makeFish('trout'), trophy = cloneSkeleton(fish);
    const body = bodyOf(fish), trophyBody = bodyOf(trophy);
    expect(trophyBody.geometry).toBe(body.geometry);
    expect(trophyBody.material).toBe(body.material);
    for (let i = 0; i < body.skeleton.bones.length; i++) {
      expect(trophyBody.skeleton.bones[i]).not.toBe(body.skeleton.bones[i]);
    }
    const tip = body.geometry.getAttribute('position').count - 1;
    fish.updateMatrixWorld(true); trophy.updateMatrixWorld(true);
    const restTail = body.getVertexPosition(tip, new THREE.Vector3());
    const restHead = body.getVertexPosition(0, new THREE.Vector3());
    animateFish(fish, 0.7, 1.4, false);
    fish.updateMatrixWorld(true); trophy.updateMatrixWorld(true);
    const movingTail = body.getVertexPosition(tip, new THREE.Vector3());
    expect(movingTail.distanceTo(restTail)).toBeGreaterThan(0.01);
    expect(body.getVertexPosition(0, new THREE.Vector3()).distanceTo(restHead)).toBeLessThan(1e-6);
    expect(trophyBody.getVertexPosition(tip, new THREE.Vector3()).distanceTo(restTail)).toBeLessThan(1e-6);
    expect(fish.getObjectByName('tailFan')!.getWorldPosition(new THREE.Vector3()).distanceTo(movingTail)).toBeLessThan(1e-6);
    animateFish(fish, 90, 1.4, true);
    fish.updateMatrixWorld(true);
    expect(body.getVertexPosition(tip, new THREE.Vector3()).distanceTo(restTail)).toBeLessThan(1e-6);
    expect(fish.getObjectByName('finLeft')!.rotation.z).toBeCloseTo(0);
  });

  it('keeps animated body vertices inside their culling bounds throughout a strong tail stroke', () => {
    const fish = makeFish('king'), body = bodyOf(fish);
    const point = new THREE.Vector3();
    for (let step = 0; step < 12; step++) {
      animateFish(fish, step * 0.1, 1.4, false);
      fish.updateMatrixWorld(true);
      for (let i = 0; i < body.geometry.getAttribute('position').count; i++) {
        expect(body.boundingSphere!.containsPoint(body.getVertexPosition(i, point))).toBe(true);
      }
    }
  });

  it('bakes repeatable species markings into the skin rather than detached spot meshes', () => {
    const fish = makeFish('trout'), other = makeFish('trout');
    const material = bodyOf(fish).material;
    const otherMaterial = bodyOf(other).material;
    if (!(material instanceof THREE.MeshPhysicalMaterial) || !(otherMaterial instanceof THREE.MeshPhysicalMaterial)) {
      throw new Error('Fish skin must use the generated surface material.');
    }
    if (!(material.map instanceof THREE.DataTexture) || !(otherMaterial.map instanceof THREE.DataTexture)) {
      throw new Error('Species markings must be baked into local data textures.');
    }
    expect(material.map.image.data).toEqual(otherMaterial.map.image.data);
    expect(new Set(material.map.image.data).size).toBeGreaterThan(100);
    let drawables = 0;
    fish.traverse(object => { if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) drawables++; });
    expect(drawables).toBeLessThan(40);
  });
});

describe('angler posing', () => {
  it('keeps hands with the equipped rod through casts without translating the camera anchor', () => {
    const angler = makeAngler(), rod = new THREE.Group();
    rod.position.set(0.28, 0.94, -0.42);
    angler.add(rod);
    poseAngler(angler, rod, 1, 1, false);
    const hand = angler.getObjectByName('hand1')!;
    const grip = rod.worldToLocal(hand.getWorldPosition(new THREE.Vector3()));
    const origin = angler.position.clone();
    rod.rotation.set(-0.75, 1.1, 0);
    rod.scale.setScalar(1.2);
    poseAngler(angler, rod, 2, 1, false);
    const expected = rod.localToWorld(grip.clone());
    expect(hand.getWorldPosition(new THREE.Vector3()).distanceTo(expected)).toBeLessThan(1e-6);
    expect(angler.position.equals(origin)).toBe(true);
    const left = angler.getObjectByName('legLeft')!, right = angler.getObjectByName('legRight')!;
    expect(left.rotation.x).not.toBe(0);
    expect(left.rotation.x).toBe(-right.rotation.x);
    poseAngler(angler, rod, 2, 1, true);
    expect(left.rotation.x).toBe(0);
    expect(right.rotation.x).toBe(0);
    expect(hand.getWorldPosition(new THREE.Vector3()).distanceTo(expected)).toBeLessThan(1e-6);
  });
});
