import * as THREE from 'three';
import {
  type BitaxeRackParams,
  type BoardSlotPlacement,
  type FilamentFinishId,
  type RackLayoutSolution,
} from './bitaxeRackSpec';

export interface BitaxeRackSceneParts {
  root: THREE.Group;
  printableTray: THREE.Group;
  trayLeftHalf: THREE.Group;
  trayRightHalf: THREE.Group;
  upperTrayLeftHalf: THREE.Group;
  upperTrayRightHalf: THREE.Group;
  boardsGroup: THREE.Group;
  lowerBoardsGroup: THREE.Group;
  upperBoardsGroup: THREE.Group;
  wiresGroup: THREE.Group;
  lowerWiresGroup: THREE.Group;
  upperWiresGroup: THREE.Group;
  psuGroup: THREE.Group;
  rackRailsGroup: THREE.Group;
  upperDeckBaseYMm: number;
  tiers: 1 | 2;
  fanHubs: THREE.Object3D[];
  dispose: () => void;
}

const FINISH_MATERIALS: Record<
  FilamentFinishId,
  { color: number; roughness: number; metalness: number; label: string }
> = {
  'pctg-carbon': { color: 0x1c2128, roughness: 0.44, metalness: 0.08, label: '3D-Fuel PCTG Obsidian' },
  'pctg-slate': { color: 0x3b4454, roughness: 0.48, metalness: 0.06, label: '3D-Fuel PCTG Slate' },
  'pctg-amber': { color: 0xd97706, roughness: 0.38, metalness: 0.05, label: '3D-Fuel PCTG Signal Amber' },
  'pctg-white': { color: 0xdbe2ea, roughness: 0.42, metalness: 0.03, label: '3D-Fuel PCTG Arctic White' },
};

export function getFinishSwatches() {
  return FINISH_MATERIALS;
}

function addRoundedRectPath(
  path: THREE.Shape | THREE.Path,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  clockwise = false,
) {
  const rad = Math.min(r, w / 2, h / 2);
  if (!clockwise) {
    path.moveTo(x + rad, y);
    path.lineTo(x + w - rad, y);
    path.quadraticCurveTo(x + w, y, x + w, y + rad);
    path.lineTo(x + w, y + h - rad);
    path.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    path.lineTo(x + rad, y + h);
    path.quadraticCurveTo(x, y + h, x, y + h - rad);
    path.lineTo(x, y + rad);
    path.quadraticCurveTo(x, y, x + rad, y);
  } else {
    path.moveTo(x + rad, y);
    path.quadraticCurveTo(x, y, x, y + rad);
    path.lineTo(x, y + h - rad);
    path.quadraticCurveTo(x, y + h, x + rad, y + h);
    path.lineTo(x + w - rad, y + h);
    path.quadraticCurveTo(x + w, y + h, x + w, y + h - rad);
    path.lineTo(x + w, y + rad);
    path.quadraticCurveTo(x + w, y, x + w - rad, y);
    path.lineTo(x + rad, y);
  }
}

function createOledTexture(slotIndex: number, tier: 0 | 1, tiers: 1 | 2): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#050912';
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = tier === 1 ? '#b45309' : '#1e3a5f';
    ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, 248, 120);

    ctx.fillStyle = tier === 1 ? '#fbbf24' : '#38bdf8';
    ctx.font = 'bold 34px monospace';
    ctx.fillText('1.28 TH/s', 16, 46);

    const tierTag = tiers === 2 ? (tier === 0 ? 'BTM' : 'TOP') : '602';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '20px monospace';
    ctx.fillText(`${tierTag} #${slotIndex + 1}  54C  19W`, 16, 82);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '16px monospace';
    ctx.fillText('AxeOS · SOLO P910', 16, 110);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Adds deck-level features shared by both the Lower Chassis Deck (tier 0)
 * and the Removable Upper Mezzanine Deck (tier 1) in local Y >= 0 coordinates.
 */
function addSharedDeckFeatures(opts: {
  group: THREE.Group;
  side: 'left' | 'right';
  tier: 0 | 1;
  deckBoards: BoardSlotPlacement[];
  deckMinZ: number;
  deckMaxZ: number;
  hasRearComb: boolean;
  params: BitaxeRackParams;
  sol: RackLayoutSolution;
  trayMat: THREE.Material;
  track: <T extends THREE.BufferGeometry>(g: T) => T;
  addPart: (geom: THREE.BufferGeometry, x: number, y: number, z: number, rotX?: number, rotY?: number) => THREE.Mesh;
}) {
  const { group, side, tier, deckBoards, deckMinZ, deckMaxZ, hasRearComb, params, sol, trayMat, track, addPart } = opts;
  const isLeft = side === 'left';
  const sign = isLeft ? -1 : 1;
  const halfInnerW = sol.innerWidthMm / 2;
  const wallT = params.wallThicknessMm;

  // A. Split-Bed Center M3 Bolt-Join Spine (flange flush at X = 0 for rigid 2-piece assembly)
  const spineThickness = 5.5;
  const spineHeight = 11;
  const spineStartZ = deckMinZ + (hasRearComb ? wallT : 0);
  const spineLength = Math.max(24, deckMaxZ - spineStartZ);
  const spineCenterZ = (spineStartZ + deckMaxZ) / 2;

  const spineShape = new THREE.Shape();
  spineShape.moveTo(-spineLength / 2, 0);
  spineShape.lineTo(spineLength / 2, 0);
  spineShape.lineTo(spineLength / 2, spineHeight);
  spineShape.lineTo(-spineLength / 2, spineHeight);
  spineShape.closePath();

  const boltCount = spineLength > 150 ? 5 : 3;
  for (let i = 0; i < boltCount; i++) {
    const t = boltCount > 1 ? i / (boltCount - 1) : 0.5;
    const hx = -spineLength / 2 + 16 + t * (spineLength - 32);
    const hole = new THREE.Path();
    hole.absarc(hx, spineHeight / 2, 1.75, 0, Math.PI * 2, true);
    spineShape.holes.push(hole);
  }
  const spineGeom = new THREE.ExtrudeGeometry(spineShape, {
    depth: spineThickness,
    bevelEnabled: false,
    curveSegments: 12,
  });
  const spineX = isLeft ? -spineThickness : 0;
  addPart(spineGeom, spineX, wallT, spineCenterZ, 0, Math.PI / 2);

  // Keyed self-aligning registration pins on the Left split spine so Left & Right lock dead-flat before bolting
  if (isLeft && params.splitForSmallBed) {
    const pegGeom = new THREE.CylinderGeometry(1.6, 2.0, 2.6, 12);
    for (const frac of [-0.28, 0.28]) {
      const pegZ = spineCenterZ + frac * spineLength;
      const pegMesh = new THREE.Mesh(track(pegGeom), trayMat);
      pegMesh.position.set(1.3, wallT + spineHeight / 2, pegZ);
      pegMesh.rotation.z = -Math.PI / 2;
      pegMesh.castShadow = true;
      pegMesh.userData.splitSide = side;
      group.add(pegMesh);
    }
  }

  // B. Rear Cable-Comb & 5V Strain-Relief Bar — notches aligned EXACTLY with every board jack & outer side trunk
  if (hasRearComb) {
    const rearWallH = 16;
    const outerMargin = tier === 1 ? wallT + 0.4 : wallT;
    const rxMin = isLeft ? -halfInnerW + outerMargin : 0;
    const rxMax = isLeft ? 0 : halfInnerW - outerMargin;
    const rearSpan = rxMax - rxMin;
    const notchSillY = 3.5;

    const rawNotches: Array<[number, number]> = [];
    const halfNotchW = 5.8;

    // Outer side-trunk exit notch (only needed when 2 rows route front-row cables down outer trunks)
    const trunkExitX = sign * (halfInnerW - wallT - 6.2);
    if (sol.rows > 1 || params.includeWireGuides) {
      rawNotches.push([trunkExitX - halfNotchW, trunkExitX + halfNotchW]);
    }

    // Every unique board column jack exit X (aligned to b.xMm + 12)
    const seenColX = new Set<number>();
    for (const b of deckBoards) {
      const jx = Math.round((b.xMm + 12) * 10) / 10;
      if (seenColX.has(jx)) continue;
      seenColX.add(jx);
      rawNotches.push([jx - halfNotchW, jx + halfNotchW]);
    }

    const spineGuard = 6.2;
    const minAllowed = isLeft ? rxMin + 1.2 : rxMin + spineGuard;
    const maxAllowed = isLeft ? rxMax - spineGuard : rxMax - 1.2;
    const clipped = rawNotches
      .map(([a, b]): [number, number] => [Math.max(a, minAllowed), Math.min(b, maxAllowed)])
      .filter(([a, b]) => b - a >= 5.0)
      .sort((a, b) => b[0] - a[0]);

    const mergedNotches: Array<[number, number]> = [];
    for (const [a, b] of clipped) {
      const prev = mergedNotches[mergedNotches.length - 1];
      if (prev && b >= prev[0] - 3.0) {
        prev[0] = Math.min(prev[0], a);
        prev[1] = Math.max(prev[1], b);
      } else {
        mergedNotches.push([a, b]);
      }
    }

    const rearShape = new THREE.Shape();
    rearShape.moveTo(rxMin, 0);
    rearShape.lineTo(rxMax, 0);
    rearShape.lineTo(rxMax, rearWallH);
    for (const [nStart, nEnd] of mergedNotches) {
      rearShape.lineTo(nEnd, rearWallH);
      rearShape.lineTo(nEnd, notchSillY);
      rearShape.lineTo(nStart, notchSillY);
      rearShape.lineTo(nStart, rearWallH);
    }
    rearShape.lineTo(rxMin, rearWallH);
    rearShape.closePath();

    if (rearSpan > 10) {
      const rearGeom = new THREE.ExtrudeGeometry(rearShape, { depth: wallT, bevelEnabled: false });
      addPart(rearGeom, 0, wallT, deckMinZ);
    }
  }

  // C. Hollow M3 Standoff Bosses for every Bitaxe Gamma 602 mounting hole on this tier & half
  const standoffShape = new THREE.Shape();
  standoffShape.absarc(0, 0, 3.2, 0, Math.PI * 2, false);
  const standoffHole = new THREE.Path();
  standoffHole.absarc(0, 0, 1.85, 0, Math.PI * 2, true);
  standoffShape.holes.push(standoffHole);
  const standoffBaseGeom = track(
    new THREE.ExtrudeGeometry(standoffShape, {
      depth: sol.effectiveStandoffMm,
      bevelEnabled: false,
      curveSegments: 16,
    }),
  );

  for (const b of deckBoards) {
    for (const dx of [-params.holeSpacingXMm / 2, params.holeSpacingXMm / 2]) {
      const hx = b.xMm + dx;
      if ((isLeft && hx > 0.01) || (!isLeft && hx < -0.01)) continue;
      for (const dz of [-params.holeSpacingYMm / 2, params.holeSpacingYMm / 2]) {
        const hz = b.zMm + dz;
        const mesh = new THREE.Mesh(standoffBaseGeom, trayMat);
        mesh.position.set(hx, wallT, hz);
        mesh.rotation.x = -Math.PI / 2;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData.splitSide = side;
        group.add(mesh);
      }
    }
  }

  // D. Printable 16 AWG 5V DC Wire Management Guides (zero-support PCTG snap-in C-clips & side trunks)
  if (params.includeWireGuides) {
    // D1. Outer Side-Wall Cable Trunk Channels (9mm raceway right inside left & right stiffener walls)
    const trunkWallX = sign * (halfInnerW - wallT - 11.5);
    for (let gz = deckMinZ + 22; gz <= deckMaxZ - 16; gz += 42) {
      addPart(new THREE.BoxGeometry(2.8, 14.0, 15), trunkWallX, wallT + 7.0, gz);
      addPart(
        new THREE.BoxGeometry(5.6, 2.2, 9),
        trunkWallX + sign * 1.6,
        wallT + 13.0,
        gz,
      );
    }

    // D2. Per-Board Rear DC Barrel Strain-Relief C-Clips (12mm behind each Gamma 602 rear edge)
    for (const b of deckBoards) {
      const clipX = b.xMm + 12;
      const clipZ = b.zMm - params.pcbLengthMm / 2 - 12.0;
      if (clipZ <= deckMinZ + (hasRearComb ? wallT + 4.5 : 3.5)) continue;
      const belongsToHalf = isLeft ? clipX < -7.5 : clipX > 7.5;
      if (belongsToHalf) {
        addPart(new THREE.BoxGeometry(2.4, 11.5, 5.0), clipX - 4.4, wallT + 5.75, clipZ);
        addPart(new THREE.BoxGeometry(2.4, 11.5, 5.0), clipX + 4.4, wallT + 5.75, clipZ);
        addPart(new THREE.BoxGeometry(3.2, 1.8, 4.0), clipX - 3.8, wallT + 10.6, clipZ);
        addPart(new THREE.BoxGeometry(3.2, 1.8, 4.0), clipX + 3.8, wallT + 10.6, clipZ);
      }
      const lugX = b.xMm - 10;
      if ((isLeft && lugX < -9) || (!isLeft && lugX > 9)) {
        addPart(new THREE.BoxGeometry(2.4, 6.5, 4.2), lugX - 4.2, wallT + 3.25, clipZ);
        addPart(new THREE.BoxGeometry(2.4, 6.5, 4.2), lugX + 4.2, wallT + 3.25, clipZ);
      }
    }

    // D3. Inter-Row Transverse Cable Raceway (sits cleanly behind Row 0 C-clips when 2 rows deep)
    if (sol.rows > 1) {
      const row0 = deckBoards.find((b) => b.row === 0);
      const row1 = deckBoards.find((b) => b.row === 1);
      if (row0 && row1) {
        const aisleBackZ = row1.zMm + params.pcbLengthMm / 2 + 6.0;
        const aisleSpanStart = isLeft ? -halfInnerW + wallT + 20 : 16;
        const aisleSpanEnd = isLeft ? -16 : halfInnerW - wallT - 20;
        for (let ax = aisleSpanStart; ax <= aisleSpanEnd; ax += 40) {
          addPart(new THREE.BoxGeometry(9, 10.5, 2.0), ax, wallT + 5.25, aisleBackZ - 3.5);
          addPart(new THREE.BoxGeometry(9, 10.5, 2.0), ax, wallT + 5.25, aisleBackZ + 3.5);
        }
      }
    }

    // D4. Rear 5V Bus-Bar / Wago 221-415 Distribution Block Cradle (strictly in open bays clear of every board jack exit)
    if (hasRearComb && !sol.psuPlacement) {
      const candidates = isLeft ? [-49, -26] : [73, 46];
      const chosenX = candidates.find(
        (cx) =>
          Math.abs(cx) < halfInnerW - wallT - 20 &&
          deckBoards.every((b) => Math.abs(cx - (b.xMm + 12)) > 14),
      );
      if (chosenX !== undefined) {
        const cradleZ = deckMinZ + wallT + 10;
        addPart(new THREE.BoxGeometry(2.6, 10, 12), chosenX - 7, wallT + 5, cradleZ);
        addPart(new THREE.BoxGeometry(2.6, 10, 12), chosenX + 7, wallT + 5, cradleZ);
      }
    }
  }
}

/**
 * Builds one side ('left' = X <= 0, 'right' = X >= 0) of the Lower Chassis (Tier 0)
 * including full faceplate, rack ears, side stiffener walls, and 45-deg self-supporting
 * upper-deck mezzanine ledges when 2U Double-Stack is enabled.
 */
function buildLowerChassisHalf(
  side: 'left' | 'right',
  params: BitaxeRackParams,
  sol: RackLayoutSolution,
  trayMat: THREE.Material,
  disposables: Array<{ dispose: () => void }>,
): THREE.Group {
  const group = new THREE.Group();
  const isLeft = side === 'left';
  const sign = isLeft ? -1 : 1;

  const halfInnerW = sol.innerWidthMm / 2;
  const halfOuterW = sol.outerWidthMm / 2;
  const halfD = sol.trayDepthMm / 2;
  const wallT = params.wallThicknessMm;
  const faceT = wallT + 0.8;
  const isDouble = sol.tiers === 2;
  const ribH = isDouble ? sol.upperDeckBaseYMm + 26 : Math.min(34, sol.faceplateHeightMm * 0.55);
  const tier0Boards = sol.boards.filter((b) => b.tier === 0);

  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const addPart = (geom: THREE.BufferGeometry, x: number, y: number, z: number, rotX = 0, rotY = 0) => {
    const mesh = new THREE.Mesh(track(geom), trayMat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rotX, rotY, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.splitSide = side;
    group.add(mesh);
    return mesh;
  };

  // 1. Vented Base Floor Plate (ExtrudeGeometry in XY rotated flat into XZ)
  const floorShape = new THREE.Shape();
  const xMin = isLeft ? -halfInnerW : 0;
  const xMax = isLeft ? 0 : halfInnerW;
  floorShape.moveTo(xMin, -halfD);
  floorShape.lineTo(xMax, -halfD);
  floorShape.lineTo(xMax, halfD);
  floorShape.lineTo(xMin, halfD);
  floorShape.closePath();

  // Punch underside VR cooling slots under each Tier 0 Bitaxe board
  for (const b of tier0Boards) {
    const slotW = Math.max(14, params.pcbWidthMm - 20);
    const bLeft = b.xMm - slotW / 2;
    const bRight = b.xMm + slotW / 2;
    const clampedLeft = Math.max(bLeft, xMin + 6);
    const clampedRight = Math.min(bRight, xMax - 6);
    if (clampedRight - clampedLeft >= 8) {
      for (const vz of [-28, -10, 10, 28]) {
        const yShape = -(b.zMm + vz);
        if (yShape - 4 > -halfD + 8 && yShape + 4 < halfD - faceT - 6) {
          const hole = new THREE.Path();
          addRoundedRectPath(hole, clampedLeft, yShape - 3.4, clampedRight - clampedLeft, 6.8, 2.0, true);
          floorShape.holes.push(hole);
        }
      }
    }
  }

  // Punch PSU underside ventilation slots if PSU bay enabled
  if (sol.psuPlacement) {
    const psu = sol.psuPlacement;
    const pLeft = Math.max(-psu.widthMm / 2 + 12, xMin + 8);
    const pRight = Math.min(psu.widthMm / 2 - 12, xMax - 8);
    if (pRight - pLeft >= 14) {
      for (const vz of [-24, 0, 24]) {
        const yShape = -(psu.zMm + vz);
        const hole = new THREE.Path();
        addRoundedRectPath(hole, pLeft, yShape - 5, pRight - pLeft, 10, 2.5, true);
        floorShape.holes.push(hole);
      }
    }
  }

  // Punch floor zip-tie anchor slots along side trunks & behind each board
  if (params.includeWireGuides) {
    const trunkSlotX = sign * (halfInnerW - wallT - 6.5);
    for (let gz = -halfD + 22; gz <= halfD - faceT - 16; gz += 42) {
      const yShape = -gz;
      const ztHole = new THREE.Path();
      addRoundedRectPath(ztHole, trunkSlotX - 2.0, yShape - 3.5, 4.0, 7.0, 1.0, true);
      floorShape.holes.push(ztHole);
    }
    for (const b of tier0Boards) {
      const ztX = b.xMm - 10;
      const ztZ = b.zMm - params.pcbLengthMm / 2 - 12;
      if (
        ((isLeft && ztX + 3 < -6) || (!isLeft && ztX - 3 > 6)) &&
        ztZ > -halfD + wallT + 5
      ) {
        const yShape = -ztZ;
        const ztHole = new THREE.Path();
        addRoundedRectPath(ztHole, ztX - 3.0, yShape - 1.8, 6.0, 3.6, 0.8, true);
        floorShape.holes.push(ztHole);
      }
    }
  }

  const floorGeom = new THREE.ExtrudeGeometry(floorShape, {
    depth: wallT,
    bevelEnabled: false,
    curveSegments: 8,
  });
  addPart(floorGeom, 0, 0, 0, -Math.PI / 2, 0);

  // 2. Front Faceplate + Integral Rack Ear with M6 mounting slots & 1- or 2-tier cooling intake louvers
  const faceShape = new THREE.Shape();
  const fxMin = isLeft ? -halfOuterW : 0;
  const fxMax = isLeft ? 0 : halfOuterW;
  faceShape.moveTo(fxMin, 0);
  faceShape.lineTo(fxMax, 0);
  faceShape.lineTo(fxMax, sol.faceplateHeightMm);
  faceShape.lineTo(fxMin, sol.faceplateHeightMm);
  faceShape.closePath();

  const earCenterX = sign * (sol.innerWidthMm / 2 + sol.earWidthMm / 2);
  const slotHeights =
    sol.faceplateHeightMm > 60
      ? [12, sol.faceplateHeightMm / 2, sol.faceplateHeightMm - 12]
      : [11, sol.faceplateHeightMm - 11];
  for (const sy of slotHeights) {
    const slot = new THREE.Path();
    addRoundedRectPath(slot, earCenterX - 5.2, sy - 3.25, 10.4, 6.5, 3.2, true);
    faceShape.holes.push(slot);
  }

  if (params.includeFrontFanCuts) {
    const ventStart = isLeft ? -halfInnerW + 14 : 10;
    const ventEnd = isLeft ? -10 : halfInnerW - 14;
    const slotPitch = 13.5;
    const slotW = 7.0;
    for (let vx = ventStart; vx + slotW <= ventEnd; vx += slotPitch) {
      if (isDouble) {
        // Two independent louvered intake tiers split cleanly by the Y = 44.5 mm structural mezzanine mid-bar
        const lowerVent = new THREE.Path();
        addRoundedRectPath(lowerVent, vx, 9, slotW, 30, 2.5, true);
        faceShape.holes.push(lowerVent);

        const upperVent = new THREE.Path();
        addRoundedRectPath(upperVent, vx, 51, slotW, 30, 2.5, true);
        faceShape.holes.push(upperVent);
      } else {
        const ventBottom = 11;
        const ventHeight = Math.max(18, sol.faceplateHeightMm - 22);
        const vent = new THREE.Path();
        addRoundedRectPath(vent, vx, ventBottom, slotW, ventHeight, 2.5, true);
        faceShape.holes.push(vent);
      }
    }
  }

  const faceGeom = new THREE.ExtrudeGeometry(faceShape, {
    depth: faceT,
    bevelEnabled: false,
    curveSegments: 10,
  });
  addPart(faceGeom, 0, 0, halfD - faceT);

  // 3. Outer Side Stiffener Wall
  const ribDepth = sol.trayDepthMm - faceT;
  const ribX = sign * (halfInnerW - wallT / 2);
  addPart(new THREE.BoxGeometry(wallT, ribH, ribDepth), ribX, wallT + ribH / 2, -faceT / 2);

  // 4. 2U Double-Stack Zero-Support Chamfered Mezzanine Support Ledges + Center Rear Bridge Column
  if (isDouble) {
    const ledgeDepth = 5.5;
    const ledgeTopY = sol.upperDeckBaseYMm;
    const ledgeSpanZ = halfD - faceT - sol.upperDeckRearZMm;
    // 45-degree chamfered triangle profile on inner wall face -> prints flat with ZERO supports!
    const ledgeProfile = new THREE.Shape();
    if (isLeft) {
      const innerFaceX = -halfInnerW + wallT;
      ledgeProfile.moveTo(innerFaceX, ledgeTopY - ledgeDepth - 2.0);
      ledgeProfile.lineTo(innerFaceX + ledgeDepth, ledgeTopY - 2.0);
      ledgeProfile.lineTo(innerFaceX + ledgeDepth, ledgeTopY);
      ledgeProfile.lineTo(innerFaceX, ledgeTopY);
      ledgeProfile.closePath();
    } else {
      const innerFaceX = halfInnerW - wallT;
      ledgeProfile.moveTo(innerFaceX, ledgeTopY);
      ledgeProfile.lineTo(innerFaceX - ledgeDepth, ledgeTopY);
      ledgeProfile.lineTo(innerFaceX - ledgeDepth, ledgeTopY - 2.0);
      ledgeProfile.lineTo(innerFaceX, ledgeTopY - ledgeDepth - 2.0);
      ledgeProfile.closePath();
    }
    const ledgeGeom = new THREE.ExtrudeGeometry(ledgeProfile, {
      depth: ledgeSpanZ,
      bevelEnabled: false,
    });
    addPart(ledgeGeom, 0, 0, sol.upperDeckRearZMm);

    // Front Faceplate Mid-Rail Support Cleat (45-deg self-supporting lip behind the horizontal mid-beam)
    const cleatW = halfInnerW - wallT - 6;
    const cleatProfile = new THREE.Shape();
    cleatProfile.moveTo(0, ledgeTopY - 6.5);
    cleatProfile.lineTo(4.5, ledgeTopY - 2.0);
    cleatProfile.lineTo(4.5, ledgeTopY);
    cleatProfile.lineTo(0, ledgeTopY);
    cleatProfile.closePath();
    const cleatGeom = new THREE.ExtrudeGeometry(cleatProfile, {
      depth: cleatW,
      bevelEnabled: false,
    });
    // Rotate -PI/2 around Y so profile X (+4.5) points inward along -Z and extrude depth runs along X
    const cleatX = isLeft ? -halfInnerW + wallT + 3 : 3;
    addPart(cleatGeom, cleatX, 0, halfD - faceT, 0, Math.PI / 2);

    // Center Rear Support Bridge Pillar rising from the center spine (X = -5.5..+5.5, clear of all wire notches!)
    if (!sol.psuPlacement) {
      const pillarH = ledgeTopY - (wallT + 11);
      const pillarX = isLeft ? -2.75 : 2.75;
      addPart(
        new THREE.BoxGeometry(5.5, pillarH, 9.0),
        pillarX,
        wallT + 11 + pillarH / 2,
        -halfD + 4.5,
      );
    }

    // Rear M3 Thumbscrew Drawer-Lock Bosses on Outer Side Walls (clear above side-trunk cables; loosen 2 thumbscrews to slide upper deck out)
    const lockBossX = sign * (halfInnerW - wallT - 2.6);
    addPart(
      new THREE.BoxGeometry(5.2, 6.5, 11.0),
      lockBossX,
      ledgeTopY + 19.5,
      -halfD + 12.0,
    );
  }

  // 5. Shared Tier-0 Deck Features (center spine, rear cable comb, standoffs, wire guides)
  addSharedDeckFeatures({
    group,
    side,
    tier: 0,
    deckBoards: tier0Boards,
    deckMinZ: -halfD,
    deckMaxZ: halfD - faceT,
    hasRearComb: true,
    params,
    sol,
    trayMat,
    track,
    addPart,
  });

  // 6. Mean Well LRS-150-5 PSU Corner Retention Cradles (if enabled)
  if (sol.psuPlacement) {
    const psu = sol.psuPlacement;
    const cradleX = sign * (psu.widthMm / 2 + 2.5);
    for (const sz of [-1, 1]) {
      const cradleZ = psu.zMm + sz * (psu.depthMm / 2 - 12);
      addPart(new THREE.BoxGeometry(5, 16, 14), cradleX, wallT + 8, cradleZ);
    }
    const backStopX = sign * (psu.widthMm / 4);
    addPart(new THREE.BoxGeometry(28, 12, 4), backStopX, wallT + 6, psu.zMm - psu.depthMm / 2 - 2.5);
  }

  return group;
}

/**
 * Builds one side ('left' = X <= 0, 'right' = X >= 0) of the Removable Drop-In Upper Mezzanine Deck (Tier 1)
 * in local Y >= 0 coordinates so exporting it to STL drops it 100% flat on the CORE One build plate!
 */
function buildUpperDeckHalf(
  side: 'left' | 'right',
  params: BitaxeRackParams,
  sol: RackLayoutSolution,
  trayMat: THREE.Material,
  disposables: Array<{ dispose: () => void }>,
): THREE.Group {
  const group = new THREE.Group();
  if (sol.tiers < 2) return group;

  const isLeft = side === 'left';
  const sign = isLeft ? -1 : 1;
  const halfInnerW = sol.innerWidthMm / 2;
  const halfD = sol.trayDepthMm / 2;
  const wallT = params.wallThicknessMm;
  const faceT = wallT + 0.8;
  const deckMinZ = sol.upperDeckRearZMm;
  const deckMaxZ = halfD - faceT - 0.4;
  const tier1Boards = sol.boards.filter((b) => b.tier === 1);

  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const addPart = (geom: THREE.BufferGeometry, x: number, y: number, z: number, rotX = 0, rotY = 0) => {
    const mesh = new THREE.Mesh(track(geom), trayMat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rotX, rotY, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.splitSide = side;
    group.add(mesh);
    return mesh;
  };

  // 1. Vented Upper Mezzanine Floor Plate (0.4mm slip tolerance inside lower chassis outer side walls)
  const floorShape = new THREE.Shape();
  const xMin = isLeft ? -(halfInnerW - wallT - 0.4) : 0;
  const xMax = isLeft ? 0 : halfInnerW - wallT - 0.4;
  // Note: ExtrudeGeometry in XY rotated -PI/2 around X maps shape +Y -> -Z, so shape Y runs [-deckMaxZ, -deckMinZ]
  floorShape.moveTo(xMin, -deckMaxZ);
  floorShape.lineTo(xMax, -deckMaxZ);
  floorShape.lineTo(xMax, -deckMinZ);
  floorShape.lineTo(xMin, -deckMinZ);
  floorShape.closePath();

  // Underside VR & cross-tier airflow slots beneath each Upper-Tier Bitaxe
  for (const b of tier1Boards) {
    const slotW = Math.max(14, params.pcbWidthMm - 20);
    const bLeft = b.xMm - slotW / 2;
    const bRight = b.xMm + slotW / 2;
    const clampedLeft = Math.max(bLeft, xMin + 6);
    const clampedRight = Math.min(bRight, xMax - 6);
    if (clampedRight - clampedLeft >= 8) {
      for (const vz of [-28, -10, 10, 28]) {
        const zPos = b.zMm + vz;
        if (zPos - 4 > deckMinZ + 6 && zPos + 4 < deckMaxZ - 5) {
          const yShape = -zPos;
          const hole = new THREE.Path();
          addRoundedRectPath(hole, clampedLeft, yShape - 3.4, clampedRight - clampedLeft, 6.8, 2.0, true);
          floorShape.holes.push(hole);
        }
      }
    }
  }

  // Floor zip-tie slots along side trunks & behind upper boards
  if (params.includeWireGuides) {
    const trunkSlotX = sign * (halfInnerW - wallT - 6.5);
    for (let gz = deckMinZ + 22; gz <= deckMaxZ - 16; gz += 42) {
      const yShape = -gz;
      const ztHole = new THREE.Path();
      addRoundedRectPath(ztHole, trunkSlotX - 2.0, yShape - 3.5, 4.0, 7.0, 1.0, true);
      floorShape.holes.push(ztHole);
    }
    for (const b of tier1Boards) {
      const ztX = b.xMm - 10;
      const ztZ = b.zMm - params.pcbLengthMm / 2 - 12;
      if (
        ((isLeft && ztX + 3 < -6) || (!isLeft && ztX - 3 > 6)) &&
        ztZ > deckMinZ + wallT + 5
      ) {
        const yShape = -ztZ;
        const ztHole = new THREE.Path();
        addRoundedRectPath(ztHole, ztX - 3.0, yShape - 1.8, 6.0, 3.6, 0.8, true);
        floorShape.holes.push(ztHole);
      }
    }
  }

  const floorGeom = new THREE.ExtrudeGeometry(floorShape, {
    depth: wallT,
    bevelEnabled: false,
    curveSegments: 8,
  });
  addPart(floorGeom, 0, 0, 0, -Math.PI / 2, 0);

  // Subtle front stiffening lip along the upper deck leading edge (keeps upper deck rigid when lifted out)
  const frontLipW = xMax - xMin;
  addPart(
    new THREE.BoxGeometry(frontLipW, 5.0, 2.4),
    (xMin + xMax) / 2,
    wallT + 2.5,
    deckMaxZ - 1.2,
  );

  // Center Rear Slide-Out Pull Handle Tab (sits on X = -5.5..+5.5 behind the center spine, clear of all wire notches)
  const handleHalfX = isLeft ? -2.75 : 2.75;
  addPart(new THREE.BoxGeometry(5.5, wallT, 11.0), handleHalfX, wallT / 2, deckMinZ - 5.5);
  addPart(new THREE.BoxGeometry(5.5, 6.5, 2.6), handleHalfX, 3.25, deckMinZ - 10.2);

  // 2. Shared Tier-1 Deck Features (center spine, rear cable comb when !PSU, standoffs, wire guides)
  addSharedDeckFeatures({
    group,
    side,
    tier: 1,
    deckBoards: tier1Boards,
    deckMinZ,
    deckMaxZ,
    hasRearComb: !sol.psuPlacement,
    params,
    sol,
    trayMat,
    track,
    addPart,
  });

  return group;
}

/**
 * Builds a rich multi-part procedural flat Bitaxe Gamma 602 hardware mockup (9 sub-parts)
 * for accurate clearance inspection (excluded from printable STL export).
 */
function buildBitaxeGamma602Mockup(
  slot: BoardSlotPlacement,
  tiers: 1 | 2,
  params: BitaxeRackParams,
  materials: {
    pcb: THREE.Material;
    copperGold: THREE.Material;
    heatsinkAl: THREE.Material;
    fanShroud: THREE.Material;
    fanBlade: THREE.Material;
    darkIc: THREE.Material;
    barrelMetal: THREE.Material;
  },
  disposables: Array<{ dispose: () => void }>,
  fanHubs: THREE.Object3D[],
): THREE.Group {
  const board = new THREE.Group();
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const markVisual = (m: THREE.Object3D) => {
    m.userData.excludeFromStl = true;
    return m;
  };

  const w = params.pcbWidthMm;
  const l = params.pcbLengthMm;
  const pcbT = 1.6;

  // 1. Main PCB (white/matte Gamma 602 board)
  const pcbMesh = markVisual(new THREE.Mesh(track(new THREE.BoxGeometry(w, pcbT, l)), materials.pcb));
  pcbMesh.position.y = pcbT / 2;
  pcbMesh.castShadow = true;
  pcbMesh.receiveShadow = true;
  board.add(pcbMesh);

  // 2. 4× Gold-plated M3 corner mounting rings
  const ringGeom = track(new THREE.CylinderGeometry(2.8, 2.8, pcbT + 0.3, 14));
  for (const dx of [-params.holeSpacingXMm / 2, params.holeSpacingXMm / 2]) {
    for (const dz of [-params.holeSpacingYMm / 2, params.holeSpacingYMm / 2]) {
      const ring = markVisual(new THREE.Mesh(ringGeom, materials.copperGold));
      ring.position.set(dx, pcbT / 2, dz);
      board.add(ring);
    }
  }

  // 3. BM1370 ASIC substrate + extruded aluminum finned heatsink (11 real fins)
  const hsY = pcbT;
  const hsZ = 1;
  const hsBase = markVisual(new THREE.Mesh(track(new THREE.BoxGeometry(40, 3.5, 40)), materials.heatsinkAl));
  hsBase.position.set(0, hsY + 1.75, hsZ);
  hsBase.castShadow = true;
  board.add(hsBase);

  const finGeom = track(new THREE.BoxGeometry(1.4, 15, 39));
  for (let i = 0; i < 11; i++) {
    const fx = -18 + i * 3.6;
    const fin = markVisual(new THREE.Mesh(finGeom, materials.heatsinkAl));
    fin.position.set(fx, hsY + 3.5 + 7.5, hsZ);
    fin.castShadow = true;
    board.add(fin);
  }

  // 4. 40×40×10mm Axial Cooling Fan Shroud + Rotating Hub/Blades
  const fanY = hsY + 18.5;
  const shroudShape = new THREE.Shape();
  addRoundedRectPath(shroudShape, -20, -20, 40, 40, 3.5, false);
  const fanCut = new THREE.Path();
  fanCut.absarc(0, 0, 18, 0, Math.PI * 2, true);
  shroudShape.holes.push(fanCut);
  const shroudGeom = track(
    new THREE.ExtrudeGeometry(shroudShape, { depth: 10, bevelEnabled: false, curveSegments: 20 }),
  );
  const shroudMesh = markVisual(new THREE.Mesh(shroudGeom, materials.fanShroud));
  shroudMesh.position.set(0, fanY, hsZ);
  shroudMesh.rotation.x = -Math.PI / 2;
  shroudMesh.castShadow = true;
  board.add(shroudMesh);

  const hubGroup = markVisual(new THREE.Group());
  hubGroup.position.set(0, fanY + 5, hsZ);
  const hubCyl = markVisual(new THREE.Mesh(track(new THREE.CylinderGeometry(6.5, 6.5, 6, 16)), materials.fanBlade));
  hubGroup.add(hubCyl);
  const bladeGeom = track(new THREE.BoxGeometry(11, 1.2, 4.2));
  for (let b = 0; b < 7; b++) {
    const angle = (b / 7) * Math.PI * 2;
    const blade = markVisual(new THREE.Mesh(bladeGeom, materials.fanBlade));
    blade.position.set(Math.cos(angle) * 10.5, 0, Math.sin(angle) * 10.5);
    blade.rotation.set(0.35, -angle, 0);
    hubGroup.add(blade);
  }
  board.add(hubGroup);
  fanHubs.push(hubGroup);

  // 5. 0.96" OLED Display Module near the front edge (+Z)
  const oledTex = createOledTexture(slot.index, slot.tier, tiers);
  disposables.push(oledTex);
  const oledMat = new THREE.MeshStandardMaterial({
    map: oledTex,
    roughness: 0.25,
    metalness: 0.1,
    emissive: new THREE.Color(slot.tier === 1 ? 0x78350f : 0x164e63),
    emissiveIntensity: 0.45,
  });
  disposables.push(oledMat);

  const oledBase = markVisual(new THREE.Mesh(track(new THREE.BoxGeometry(27, 3.2, 15)), materials.darkIc));
  oledBase.position.set(0, pcbT + 5.5, l / 2 - 10);
  board.add(oledBase);
  const oledScreen = markVisual(new THREE.Mesh(track(new THREE.PlaneGeometry(24, 11.5)), oledMat));
  oledScreen.position.set(0, pcbT + 7.25, l / 2 - 10);
  oledScreen.rotation.x = -Math.PI / 2;
  board.add(oledScreen);

  // 6. ESP32-S3 Wi-Fi RF Shield Can + Buck Inductor
  const espCan = markVisual(new THREE.Mesh(track(new THREE.BoxGeometry(16, 3.2, 16)), materials.heatsinkAl));
  espCan.position.set(-10, pcbT + 1.6, -l / 2 + 11);
  board.add(espCan);

  const inductor = markVisual(new THREE.Mesh(track(new THREE.BoxGeometry(9, 5.5, 8)), materials.darkIc));
  inductor.position.set(12, pcbT + 2.75, -l / 2 + 18);
  board.add(inductor);

  // 7. Rear 5V DC 5.5×2.1mm Barrel Jack pointing toward the rear cable comb (-Z)
  const jackBody = markVisual(new THREE.Mesh(track(new THREE.BoxGeometry(9, 10.5, 14)), materials.darkIc));
  jackBody.position.set(12, pcbT + 5.25, -l / 2 + 7);
  board.add(jackBody);
  const jackSleeve = markVisual(new THREE.Mesh(track(new THREE.CylinderGeometry(3.2, 3.2, 3, 14)), materials.barrelMetal));
  jackSleeve.position.set(12, pcbT + 5.5, -l / 2 - 0.5);
  jackSleeve.rotation.x = Math.PI / 2;
  board.add(jackSleeve);

  return board;
}

/**
 * Builds the Mean Well LRS-150-5 (159×97×30mm) PSU visual mockup.
 */
function buildMeanWellPsuMockup(
  psu: { xMm: number; zMm: number; widthMm: number; depthMm: number; heightMm: number },
  disposables: Array<{ dispose: () => void }>,
): THREE.Group {
  const group = new THREE.Group();
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    metalness: 0.82,
    roughness: 0.28,
  });
  const darkTermMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    metalness: 0.1,
    roughness: 0.65,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    metalness: 0.9,
    roughness: 0.2,
  });
  disposables.push(steelMat, darkTermMat, brassMat);

  const body = new THREE.Mesh(track(new THREE.BoxGeometry(psu.widthMm - 14, psu.heightMm, psu.depthMm)), steelMat);
  body.position.set(-7, psu.heightMm / 2, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  body.userData.excludeFromStl = true;
  group.add(body);

  const termBlock = new THREE.Mesh(track(new THREE.BoxGeometry(14, 16, psu.depthMm - 10)), darkTermMat);
  termBlock.position.set(psu.widthMm / 2 - 7, 10, 0);
  termBlock.userData.excludeFromStl = true;
  group.add(termBlock);

  const screwGeom = track(new THREE.CylinderGeometry(2.6, 2.6, 2, 10));
  for (let i = 0; i < 7; i++) {
    const screw = new THREE.Mesh(screwGeom, brassMat);
    screw.position.set(psu.widthMm / 2 - 6, 18.5, -33 + i * 11);
    screw.userData.excludeFromStl = true;
    group.add(screw);
  }

  group.position.set(psu.xMm, 0, psu.zMm);
  return group;
}

/**
 * Builds dark steel 12"/10"/19" ghost rack vertical L-rails for spatial context.
 */
function buildGhostRackRails(
  sol: RackLayoutSolution,
  disposables: Array<{ dispose: () => void }>,
): THREE.Group {
  const group = new THREE.Group();
  const railMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    metalness: 0.72,
    roughness: 0.35,
    transparent: true,
    opacity: 0.55,
  });
  disposables.push(railMat);

  const railH = sol.faceplateHeightMm + 80;
  const railW = sol.earWidthMm;
  const halfD = sol.trayDepthMm / 2;

  const frontFlangeGeom = new THREE.BoxGeometry(railW, railH, 2.5);
  const sideFlangeGeom = new THREE.BoxGeometry(2.5, railH, 24);
  disposables.push(frontFlangeGeom, sideFlangeGeom);

  for (const sign of [-1, 1]) {
    const flange = new THREE.Mesh(frontFlangeGeom, railMat);
    flange.position.set(sign * (sol.innerWidthMm / 2 + railW / 2), sol.faceplateHeightMm / 2, halfD + 2.2);
    flange.userData.excludeFromStl = true;
    group.add(flange);

    const side = new THREE.Mesh(sideFlangeGeom, railMat);
    side.position.set(sign * (sol.outerWidthMm / 2 + 1.25), sol.faceplateHeightMm / 2, halfD - 9);
    side.userData.excludeFromStl = true;
    group.add(side);
  }

  return group;
}

/**
 * Builds realistic 16 AWG Red (+5V) & Black (GND) DC power cables for ONE deck tier
 * in local deck coordinates (Y = 0 at deck floor), guaranteeing zero clipping through
 * rear comb teeth, C-clips, center spine, or neighboring boards.
 */
function buildWireHarnessForTier(
  tier: 0 | 1,
  params: BitaxeRackParams,
  sol: RackLayoutSolution,
  disposables: Array<{ dispose: () => void }>,
): THREE.Group {
  const group = new THREE.Group();
  const tierBoards = sol.boards.filter((b) => b.tier === tier && b.populated);
  if (tierBoards.length === 0) return group;

  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };

  const redWireMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    roughness: 0.55,
    metalness: 0.05,
  });
  const blackWireMat = new THREE.MeshStandardMaterial({
    color: 0x18181b,
    roughness: 0.62,
    metalness: 0.08,
  });
  const plugBootMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.48,
    metalness: 0.12,
  });
  disposables.push(redWireMat, blackWireMat, plugBootMat);

  const halfInnerW = sol.innerWidthMm / 2;
  const halfD = sol.trayDepthMm / 2;
  const wallT = params.wallThicknessMm;
  const boardSeatY = wallT + sol.effectiveStandoffMm;
  const jackY = boardSeatY + 1.6 + 5.5;
  const channelY = wallT + 6.2;
  const trunkCenterOffset = halfInnerW - wallT - 6.2;

  const row0 = sol.boards.find((b) => b.tier === tier && b.row === 0);
  const row1 = sol.boards.find((b) => b.tier === tier && b.row === 1);
  const aisleRunZ = row0 && row1 ? row1.zMm + params.pcbLengthMm / 2 + 6.0 : 0;

  const plugGeom = track(new THREE.CylinderGeometry(3.6, 3.2, 9.5, 12));

  for (const slot of tierBoards) {
    const jackX = slot.xMm + 12;
    const boardRearZ = slot.zMm - params.pcbLengthMm / 2;

    const plug = new THREE.Mesh(plugGeom, plugBootMat);
    plug.position.set(jackX, jackY, boardRearZ - 5.2);
    plug.rotation.x = Math.PI / 2;
    plug.userData.excludeFromStl = true;
    group.add(plug);

    const sideSign = jackX < 0 ? -1 : 1;
    const trunkX = sideSign * trunkCenterOffset;

    const buildPathPoints = (lateralOffset: number, yBoost: number): THREE.Vector3[] => {
      const tailZ = boardRearZ - 9.8;
      const pts: THREE.Vector3[] = [
        new THREE.Vector3(jackX + lateralOffset, jackY, tailZ),
      ];

      if (slot.row === 0 && sol.rows > 1) {
        // Front row in a 2-row tray: C-clip -> transverse aisle -> outer side trunk -> aligned trunk comb notch
        const isInnerCol = slot.col > 0 && slot.col < sol.cols - 1;
        const laneZ = aisleRunZ + (isInnerCol ? -1.1 : 1.1);
        const trunkY = channelY + (isInnerCol ? 2.6 : 0) + yBoost;
        pts.push(new THREE.Vector3(jackX + lateralOffset, channelY + yBoost, boardRearZ - 12.2));
        pts.push(new THREE.Vector3(jackX + lateralOffset, trunkY, laneZ));
        pts.push(new THREE.Vector3(trunkX + lateralOffset * 0.55, trunkY, laneZ));
        pts.push(new THREE.Vector3(trunkX + lateralOffset * 0.55, trunkY, -halfD + wallT + 12));
        pts.push(new THREE.Vector3(trunkX + lateralOffset * 0.55, trunkY, -halfD + wallT / 2));
        pts.push(new THREE.Vector3(trunkX + lateralOffset * 0.55, trunkY - 0.5, -halfD - 18));
      } else if (sol.psuPlacement) {
        // Onboard Mean Well PSU: clear center spine and drop cleanly into PSU +X screw strip
        const psu = sol.psuPlacement;
        const psuFrontAisleZ = psu.zMm + psu.depthMm / 2 + 8;
        const termClearX = psu.xMm + psu.widthMm / 2 + 8;
        const termZ = psu.zMm + 24 - (slot.index % 6) * 9.5;
        const psuRunY = wallT + 13.8 + yBoost;
        const targetTermY = tier === 1 ? -sol.upperDeckBaseYMm + wallT + 17.5 : wallT + 17.5;
        pts.push(new THREE.Vector3(jackX + lateralOffset, channelY + yBoost, boardRearZ - 12.2));
        pts.push(new THREE.Vector3(jackX + lateralOffset, psuRunY, psuFrontAisleZ));
        pts.push(new THREE.Vector3(termClearX + lateralOffset * 0.5, psuRunY, psuFrontAisleZ));
        pts.push(new THREE.Vector3(termClearX + lateralOffset * 0.5, targetTermY + 4 + yBoost, termZ));
        pts.push(new THREE.Vector3(psu.xMm + psu.widthMm / 2 - 4, targetTermY, termZ));
      } else {
        // Straight through C-clip -> dead-center through aligned rear comb U-notch -> clean exit
        const exitY = channelY + 0.8 + yBoost;
        pts.push(new THREE.Vector3(jackX + lateralOffset, exitY, boardRearZ - 13));
        pts.push(new THREE.Vector3(jackX + lateralOffset, exitY, -halfD + wallT + 5));
        pts.push(new THREE.Vector3(jackX + lateralOffset, exitY, -halfD + wallT / 2));
        pts.push(new THREE.Vector3(jackX + lateralOffset, exitY - 0.5, -halfD - 18));
      }
      return pts;
    };

    const redCurve = new THREE.CatmullRomCurve3(buildPathPoints(-1.4, 0.15), false, 'catmullrom', 0.25);
    const blackCurve = new THREE.CatmullRomCurve3(buildPathPoints(1.4, 0), false, 'catmullrom', 0.25);

    const redMesh = new THREE.Mesh(track(new THREE.TubeGeometry(redCurve, 34, 1.25, 8, false)), redWireMat);
    redMesh.castShadow = true;
    redMesh.userData.excludeFromStl = true;
    group.add(redMesh);

    const blackMesh = new THREE.Mesh(track(new THREE.TubeGeometry(blackCurve, 34, 1.25, 8, false)), blackWireMat);
    blackMesh.castShadow = true;
    blackMesh.userData.excludeFromStl = true;
    group.add(blackMesh);
  }

  return group;
}

/**
 * Assembles the complete parametric Bitaxe Rack CAD scene graph in true millimeter coordinates.
 * Supports both 1-tier and 2U Double-Stack removable mezzanine builds.
 */
export function buildBitaxeRackAssembly(
  params: BitaxeRackParams,
  sol: RackLayoutSolution,
  finish: FilamentFinishId,
): BitaxeRackSceneParts {
  const disposables: Array<{ dispose: () => void }> = [];
  const fanHubs: THREE.Object3D[] = [];

  const finishCfg = FINISH_MATERIALS[finish];
  const trayMat = new THREE.MeshStandardMaterial({
    color: finishCfg.color,
    roughness: finishCfg.roughness,
    metalness: finishCfg.metalness,
  });
  const whitePcbMat = new THREE.MeshStandardMaterial({
    color: 0xf4f7fb,
    roughness: 0.46,
    metalness: 0.04,
  });
  const blackPcbMat = new THREE.MeshStandardMaterial({
    color: 0x161922,
    roughness: 0.44,
    metalness: 0.14,
  });
  const copperGoldMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    roughness: 0.22,
    metalness: 0.92,
  });
  const heatsinkAlMat = new THREE.MeshStandardMaterial({
    color: 0xb8c4d4,
    roughness: 0.24,
    metalness: 0.88,
  });
  const blackHeatsinkMat = new THREE.MeshStandardMaterial({
    color: 0x262c38,
    roughness: 0.3,
    metalness: 0.82,
  });
  const fanShroudMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    roughness: 0.58,
    metalness: 0.08,
  });
  const whiteFanShroudMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.48,
    metalness: 0.06,
  });
  const fanBladeMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.45,
    metalness: 0.12,
  });
  const darkIcMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.48,
    metalness: 0.15,
  });
  const barrelMetalMat = new THREE.MeshStandardMaterial({
    color: 0xd1d5db,
    roughness: 0.2,
    metalness: 0.95,
  });
  disposables.push(
    trayMat,
    whitePcbMat,
    blackPcbMat,
    copperGoldMat,
    heatsinkAlMat,
    blackHeatsinkMat,
    fanShroudMat,
    whiteFanShroudMat,
    fanBladeMat,
    darkIcMat,
    barrelMetalMat,
  );

  const root = new THREE.Group();
  const printableTray = new THREE.Group();

  // Lower Chassis (Tier 0)
  const trayLeftHalf = buildLowerChassisHalf('left', params, sol, trayMat, disposables);
  const trayRightHalf = buildLowerChassisHalf('right', params, sol, trayMat, disposables);
  printableTray.add(trayLeftHalf, trayRightHalf);

  // Removable Drop-In Upper Mezzanine Deck (Tier 1, positioned at upperDeckBaseYMm)
  const upperTrayLeftHalf = buildUpperDeckHalf('left', params, sol, trayMat, disposables);
  const upperTrayRightHalf = buildUpperDeckHalf('right', params, sol, trayMat, disposables);
  upperTrayLeftHalf.position.y = sol.upperDeckBaseYMm;
  upperTrayRightHalf.position.y = sol.upperDeckBaseYMm;
  printableTray.add(upperTrayLeftHalf, upperTrayRightHalf);

  root.add(printableTray);

  // Populated Bitaxe Gamma 602 boards seated flush atop Tier 0 & Tier 1 M3 standoffs
  const boardsGroup = new THREE.Group();
  const lowerBoardsGroup = new THREE.Group();
  const upperBoardsGroup = new THREE.Group();
  upperBoardsGroup.position.y = sol.upperDeckBaseYMm;

  const boardSeatLocalY = params.wallThicknessMm + sol.effectiveStandoffMm;
  const whiteBoardMats = {
    pcb: whitePcbMat,
    copperGold: copperGoldMat,
    heatsinkAl: heatsinkAlMat,
    fanShroud: whiteFanShroudMat,
    fanBlade: fanBladeMat,
    darkIc: darkIcMat,
    barrelMetal: barrelMetalMat,
  };
  const blackBoardMats = {
    pcb: blackPcbMat,
    copperGold: copperGoldMat,
    heatsinkAl: blackHeatsinkMat,
    fanShroud: fanShroudMat,
    fanBlade: fanBladeMat,
    darkIc: darkIcMat,
    barrelMetal: barrelMetalMat,
  };
  const colorPattern = params.boardColorPattern ?? '3w-3b';

  for (const slot of sol.boards) {
    if (!slot.populated) continue;
    const isWhiteUnit =
      colorPattern === 'all-white'
        ? true
        : colorPattern === 'all-black'
          ? false
          : sol.rows > 1
            ? slot.row % 2 === 0
            : slot.index < Math.ceil(sol.populatedCount / 2);
    const mockup = buildBitaxeGamma602Mockup(
      slot,
      sol.tiers,
      params,
      isWhiteUnit ? whiteBoardMats : blackBoardMats,
      disposables,
      fanHubs,
    );
    mockup.position.set(slot.xMm, boardSeatLocalY, slot.zMm);
    if (slot.tier === 0) {
      lowerBoardsGroup.add(mockup);
    } else {
      upperBoardsGroup.add(mockup);
    }
  }
  boardsGroup.add(lowerBoardsGroup, upperBoardsGroup);
  root.add(boardsGroup);

  // Tier-separated 16 AWG 5V DC cable harness preview
  const wiresGroup = new THREE.Group();
  const lowerWiresGroup = buildWireHarnessForTier(0, params, sol, disposables);
  const upperWiresGroup = buildWireHarnessForTier(1, params, sol, disposables);
  upperWiresGroup.position.y = sol.upperDeckBaseYMm;
  wiresGroup.add(lowerWiresGroup, upperWiresGroup);
  root.add(wiresGroup);

  // Optional Mean Well LRS-150-5 PSU seated flush on the lower tray floor
  const psuGroup = new THREE.Group();
  if (sol.psuPlacement) {
    const psuMockup = buildMeanWellPsuMockup(sol.psuPlacement, disposables);
    psuMockup.position.y = params.wallThicknessMm;
    psuGroup.add(psuMockup);
  }
  root.add(psuGroup);

  // Ghost 12"/10"/19" Rack Rails
  const rackRailsGroup = buildGhostRackRails(sol, disposables);
  root.add(rackRailsGroup);

  return {
    root,
    printableTray,
    trayLeftHalf,
    trayRightHalf,
    upperTrayLeftHalf,
    upperTrayRightHalf,
    boardsGroup,
    lowerBoardsGroup,
    upperBoardsGroup,
    wiresGroup,
    lowerWiresGroup,
    upperWiresGroup,
    psuGroup,
    rackRailsGroup,
    upperDeckBaseYMm: sol.upperDeckBaseYMm,
    tiers: sol.tiers,
    fanHubs,
    dispose: () => {
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}
