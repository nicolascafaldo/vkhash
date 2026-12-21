import * as THREE from 'three';

/**
 * Exports a Three.js Group/Mesh (authored in millimeter units with +Y up)
 * to a standard binary STL file rotated to Z-up (+Z vertical) so slicers
 * (PrusaSlicer, Bambu Studio, Cura, OrcaSlicer) drop the tray flat on the build plate.
 *
 * Optional `halfClip` filters triangles cleanly by X-coordinate side for 2-piece split-bed export.
 */
export function exportObjectToBinaryStl(
  root: THREE.Object3D,
  unitToMmScale = 1,
  halfClip: 'full' | 'left' | 'right' = 'full',
): Uint8Array {
  root.updateMatrixWorld(true);

  const triangles: number[] = []; // 9 floats per triangle (x1,y1,z1, x2,y2,z2, x3,y3,z3)
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();

  // Convert Three.js Y-up -> Slicer Z-up: (x, y, z) -> (x, -z, y)
  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    triangles.push(
      a.x * unitToMmScale,
      -a.z * unitToMmScale,
      a.y * unitToMmScale,
      b.x * unitToMmScale,
      -b.z * unitToMmScale,
      b.y * unitToMmScale,
      c.x * unitToMmScale,
      -c.z * unitToMmScale,
      c.y * unitToMmScale,
    );
  };

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
    if (obj.userData.excludeFromStl) return;
    if (halfClip === 'left' && obj.userData.splitSide === 'right') return;
    if (halfClip === 'right' && obj.userData.splitSide === 'left') return;

    const geom = obj.geometry;
    const pos = geom.getAttribute('position');
    if (!pos) return;

    const mat = obj.matrixWorld;
    const index = geom.getIndex();

    const triCount = index ? index.count / 3 : pos.count / 3;
    for (let t = 0; t < triCount; t++) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

      vA.fromBufferAttribute(pos, i0).applyMatrix4(mat);
      vB.fromBufferAttribute(pos, i1).applyMatrix4(mat);
      vC.fromBufferAttribute(pos, i2).applyMatrix4(mat);

      if (halfClip === 'left' && !obj.userData.splitSide) {
        const cx = (vA.x + vB.x + vC.x) / 3;
        if (cx > 0.001) continue;
      } else if (halfClip === 'right' && !obj.userData.splitSide) {
        const cx = (vA.x + vB.x + vC.x) / 3;
        if (cx < -0.001) continue;
      }

      pushTri(vA, vB, vC);
    }
  });

  const triCount = triangles.length / 9;
  const byteLength = 84 + triCount * 50;
  const buffer = new ArrayBuffer(byteLength);
  const view = new DataView(buffer);

  // 80-byte ASCII STL header
  const header = 'VkHash Parametric Bitaxe Gamma 602 Rack Tray STL (mm, Z-up)';
  for (let i = 0; i < 80; i++) {
    view.setUint8(i, i < header.length ? header.charCodeAt(i) : 0x20);
  }
  view.setUint32(80, triCount, true);

  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const p3 = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const n = new THREE.Vector3();

  let offset = 84;
  for (let t = 0; t < triCount; t++) {
    const base = t * 9;
    p1.set(triangles[base], triangles[base + 1], triangles[base + 2]);
    p2.set(triangles[base + 3], triangles[base + 4], triangles[base + 5]);
    p3.set(triangles[base + 6], triangles[base + 7], triangles[base + 8]);

    e1.subVectors(p2, p1);
    e2.subVectors(p3, p1);
    n.crossVectors(e1, e2).normalize();

    view.setFloat32(offset, n.x, true);
    view.setFloat32(offset + 4, n.y, true);
    view.setFloat32(offset + 8, n.z, true);
    view.setFloat32(offset + 12, p1.x, true);
    view.setFloat32(offset + 16, p1.y, true);
    view.setFloat32(offset + 20, p1.z, true);
    view.setFloat32(offset + 24, p2.x, true);
    view.setFloat32(offset + 28, p2.y, true);
    view.setFloat32(offset + 32, p2.z, true);
    view.setFloat32(offset + 36, p3.x, true);
    view.setFloat32(offset + 40, p3.y, true);
    view.setFloat32(offset + 44, p3.z, true);
    view.setUint16(offset + 48, 0, true);
    offset += 50;
  }

  return new Uint8Array(buffer);
}
