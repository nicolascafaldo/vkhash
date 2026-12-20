import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  buildBitaxeRackAssembly,
  getFinishSwatches,
} from './bitaxeRackGeometry';
import {
  DEFAULT_BITAXE_RACK_PARAMS,
  solveRackLayout,
} from './bitaxeRackSpec';
import {
  PRUSA_CORE_ONE_BED,
  RACK_ACCENT_SWATCHES,
  type PrintableRackParams,
  type PrintableRackSolution,
} from './printableRackSpec';

export interface PrintableRackSceneParts {
  root: THREE.Group;
  rackAssemblyGroup: THREE.Group;
  postsGroup: THREE.Group;
  baseFrameGroup: THREE.Group;
  topFrameGroup: THREE.Group;
  leftSideGroup: THREE.Group;
  rightSideGroup: THREE.Group;
  topCapGroup: THREE.Group;
  frontBezelGroup: THREE.Group;
  feetGroup: THREE.Group;
  rearPsuGroup: THREE.Group;
  gearGroup: THREE.Group;
  coreOneBedGroup: THREE.Group;
  dispose: () => void;
}

export type PrintableRackStlPartId =
  | 'corner-post'
  | 'width-crossbar'
  | 'side-rail'
  | 'side-panel'
  | 'top-cap'
  | 'front-bezel'
  | 'accent-trim'
  | 'base-foot';

function rbox(w: number, h: number, d: number, radius = 2.5, segments = 4): THREE.BufferGeometry {
  const safeR = Math.min(radius, w * 0.45, h * 0.45, d * 0.45);
  return new RoundedBoxGeometry(w, h, d, segments, Math.max(0.2, safeR));
}

/**
 * Builds a 45° self-supporting trapezoidal sliding dovetail prism (extruded along Z, centered at origin).
 */
function createDovetailPrism(lengthZ: number, baseW: number, topW: number, heightY: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-baseW / 2, -heightY / 2);
  shape.lineTo(baseW / 2, -heightY / 2);
  shape.lineTo(topW / 2, heightY / 2);
  shape.lineTo(-topW / 2, heightY / 2);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: lengthZ,
    bevelEnabled: true,
    bevelThickness: 0.4,
    bevelSize: 0.4,
    bevelSegments: 2,
  });
  geom.translate(0, 0, -lengthZ / 2);
  return geom;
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

function addCircularHole(shape: THREE.Shape, cx: number, cy: number, radius: number) {
  const hole = new THREE.Path();
  hole.absarc(cx, cy, radius, 0, Math.PI * 2, true);
  shape.holes.push(hole);
}

function addSoftHexHole(shape: THREE.Shape, cx: number, cy: number, radius: number) {
  const hex = new THREE.Path();
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < 6; i++) {
    const ang = -Math.PI / 2 - (i * Math.PI) / 3;
    pts.push({
      x: cx + Math.cos(ang) * radius,
      y: cy + Math.sin(ang) * radius,
    });
  }
  const roundFrac = 0.22;
  for (let i = 0; i < 6; i++) {
    const prev = pts[(i + 5) % 6];
    const curr = pts[i];
    const next = pts[(i + 1) % 6];
    const p1x = curr.x + (prev.x - curr.x) * roundFrac;
    const p1y = curr.y + (prev.y - curr.y) * roundFrac;
    const p2x = curr.x + (next.x - curr.x) * roundFrac;
    const p2y = curr.y + (next.y - curr.y) * roundFrac;
    if (i === 0) hex.moveTo(p1x, p1y);
    else hex.lineTo(p1x, p1y);
    hex.quadraticCurveTo(curr.x, curr.y, p2x, p2y);
  }
  hex.closePath();
  shape.holes.push(hex);
}

function createCoreOnePeiTexture(accentHex: string, isSlotFit: boolean, totalScrews: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 900;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#14171d';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const dx = canvas.width / 25;
    const dy = canvas.height / 22;
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.08)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 25; i++) {
      ctx.beginPath();
      ctx.moveTo(i * dx, 0);
      ctx.lineTo(i * dx, canvas.height);
      ctx.stroke();
    }
    for (let j = 1; j < 22; j++) {
      ctx.beginPath();
      ctx.moveTo(0, j * dy);
      ctx.lineTo(canvas.width, j * dy);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(226, 35, 26, 0.28)';
    ctx.lineWidth = 2;
    for (let i = 5; i < 25; i += 5) {
      ctx.beginPath();
      ctx.moveTo(i * dx, 0);
      ctx.lineTo(i * dx, canvas.height);
      ctx.stroke();
    }
    for (let j = 5; j < 22; j += 5) {
      ctx.beginPath();
      ctx.moveTo(0, j * dy);
      ctx.lineTo(canvas.width, j * dy);
      ctx.stroke();
    }

    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 4;
    ctx.strokeRect(10, 10, canvas.width - 20, canvas.height - 20);

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText('PRUSA CORE ONE  ·  250 × 220 mm PEI PLATE', 28, canvas.height - 28);
    ctx.fillStyle = accentHex;
    ctx.fillRect(28, 22, 8, 28);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 21px monospace';
    ctx.fillText(
      isSlotFit
        ? `THINKRACK 12" · SLOT-FIT DOVETAILS (${totalScrews} SCREWS) · ZERO SUPPORTS`
        : `THINKRACK 12" · FULL-BOLTED (${totalScrews} SCREWS) · ZERO SUPPORTS`,
      48,
      44,
    );
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function createThinkBadgeTexture(rackUnits: number, accentHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 512, 0);
    grad.addColorStop(0, '#14171d');
    grad.addColorStop(0.5, '#1d222b');
    grad.addColorStop(1, '#14171d');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 96);

    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    for (let y = 0; y < 96; y += 3) {
      ctx.fillRect(0, y, 512, 1);
    }

    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 0, 10, 96);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 44px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText('Th', 28, 63);
    ctx.fillRect(85, 36, 7, 27);
    ctx.fillStyle = accentHex;
    ctx.beginPath();
    ctx.arc(88.5, 25, 5.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f8fafc';
    ctx.fillText('nkRack', 97, 63);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 22px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`SR12 · ${rackUnits}U`, 488, 44);
    ctx.fillStyle = '#64748b';
    ctx.font = '500 17px monospace';
    ctx.fillText('VKHASH EDGE', 488, 70);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function createRackDisplayTexture(
  title: string,
  line1: string,
  line2: string,
  accentHex = '#E2231A',
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#06080c';
    ctx.fillRect(0, 0, 256, 96);
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 0, 6, 96);
    ctx.strokeStyle = '#1f242e';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, 254, 94);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 19px monospace';
    ctx.fillText(title, 16, 28);
    ctx.fillStyle = accentHex;
    ctx.beginPath();
    ctx.arc(236, 21, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '16px monospace';
    ctx.fillText(line1, 16, 56);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '14px monospace';
    ctx.fillText(line2, 16, 80);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds a smoothly filleted ThinkStation honeycomb, louver, or X-truss side panel.
 * In 'slot-fit' mode: ZERO perimeter screw holes — slides cleanly into captive post U-channels & H-belt grooves!
 */
function createSidePanelGeometry(
  spanW: number,
  heightH: number,
  thickness: number,
  style: PrintableRackParams['sideStyle'],
  isSlotFit: boolean,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  addRoundedRectPath(shape, -spanW / 2, -heightH / 2, spanW, heightH, isSlotFit ? 5.5 : 9.5, false);

  const borderX = isSlotFit ? 12 : 14;
  const borderY = isSlotFit ? 12 : 14;
  const iw = spanW / 2 - borderX;
  const ih = heightH / 2 - borderY;

  if (!isSlotFit) {
    for (const bx of [-spanW / 2 + 8.5, 0, spanW / 2 - 8.5]) {
      for (const by of [-heightH / 2 + 8.5, heightH / 2 - 8.5]) {
        if (bx === 0 && by > 0) {
          addCircularHole(shape, -22, by, 2.2);
          addCircularHole(shape, 22, by, 2.2);
        } else {
          addCircularHole(shape, bx, by, 2.2);
        }
      }
    }
  }

  if (style === 'think-hex' && iw > 20 && ih > 20) {
    const hexR = 8.6;
    const dx = 20.6;
    const dy = 17.8;
    const rows = Math.floor((ih * 2 - 4) / dy);
    const startY = -((rows - 1) * dy) / 2;
    for (let r = 0; r < rows; r++) {
      const cy = startY + r * dy;
      const stagger = r % 2 === 1 ? dx / 2 : 0;
      const cols = Math.floor((iw * 2 - 8) / dx);
      const startX = -((cols - 1) * dx) / 2;
      for (let c = 0; c < cols; c++) {
        const cx = startX + c * dx + stagger;
        const inTopLatchZone = cy > ih - 14 && Math.abs(cx) < 28;
        if (!inTopLatchZone && Math.abs(cx) <= iw - hexR * 0.9 && Math.abs(cy) <= ih - hexR * 0.9) {
          addSoftHexHole(shape, cx, cy, hexR);
        }
      }
    }
  } else if (style === 'think-slat' && iw > 20 && ih > 20) {
    const slotH = 6.2;
    const pitchY = 12.4;
    const count = Math.floor((ih * 2 - 14) / pitchY);
    const startY = -((count - 1) * pitchY) / 2 - 3;
    const halfSlotW = iw - 6;
    for (let i = 0; i < count; i++) {
      const sy = startY + i * pitchY;
      if (sy > ih - 14) continue;
      for (const side of [-1, 1]) {
        const sx = side < 0 ? -iw : 6;
        const hole = new THREE.Path();
        addRoundedRectPath(hole, sx, sy - slotH / 2, halfSlotW, slotH, 3.1, true);
        shape.holes.push(hole);
      }
    }
  } else if (style === 'x-truss' && iw > 24 && ih > 24) {
    const strutHalf = 8.0;
    const bot = new THREE.Path();
    bot.moveTo(-iw + 14, -ih);
    bot.lineTo(iw - 14, -ih);
    bot.lineTo(0, -strutHalf);
    bot.closePath();
    shape.holes.push(bot);

    const top = new THREE.Path();
    top.moveTo(-iw + 14, ih);
    top.lineTo(0, strutHalf);
    top.lineTo(iw - 14, ih);
    top.closePath();
    shape.holes.push(top);

    const left = new THREE.Path();
    left.moveTo(-iw, -ih + 12);
    left.lineTo(-strutHalf * 1.4, 0);
    left.lineTo(-iw, ih - 12);
    left.closePath();
    shape.holes.push(left);

    const right = new THREE.Path();
    right.moveTo(iw, -ih + 12);
    right.lineTo(iw, ih - 12);
    right.lineTo(strutHalf * 1.4, 0);
    right.closePath();
    shape.holes.push(right);
  }

  return new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(2.0, thickness - 2.6),
    bevelEnabled: true,
    bevelThickness: 1.4,
    bevelSize: 1.4,
    bevelSegments: 4,
    curveSegments: 14,
  });
}

function createFrontBezelHalfGeometry(
  side: 'left' | 'right',
  halfW: number,
  heightH: number,
  isSlotFit: boolean,
): THREE.BufferGeometry {
  const isLeft = side === 'left';
  const w = halfW - 3;
  const xMin = isLeft ? -w : 0;
  const xMax = isLeft ? 0 : w;
  const r = 10.0;
  const halfH = heightH / 2;

  const shape = new THREE.Shape();
  if (isLeft) {
    shape.moveTo(xMin + r, -halfH);
    shape.lineTo(xMax, -halfH);
    shape.lineTo(xMax, halfH);
    shape.lineTo(xMin + r, halfH);
    shape.quadraticCurveTo(xMin, halfH, xMin, halfH - r);
    shape.lineTo(xMin, -halfH + r);
    shape.quadraticCurveTo(xMin, -halfH, xMin + r, -halfH);
  } else {
    shape.moveTo(xMin, -halfH);
    shape.lineTo(xMax - r, -halfH);
    shape.quadraticCurveTo(xMax, -halfH, xMax, -halfH + r);
    shape.lineTo(xMax, halfH - r);
    shape.quadraticCurveTo(xMax, halfH, xMax - r, halfH);
    shape.lineTo(xMin, halfH);
    shape.closePath();
  }

  const outerHoleX = isLeft ? xMin + 10 : xMax - 10;
  if (isSlotFit) {
    // Only top outer thumbscrew hole; bottom drops into lower brow slot & center uses dovetail key!
    addCircularHole(shape, outerHoleX, halfH - 10, 2.2);
  } else {
    const innerHoleX = isLeft ? xMax - 7 : xMin + 7;
    for (const hy of [-halfH + 10, halfH - 10]) {
      addCircularHole(shape, outerHoleX, hy, 2.2);
      addCircularHole(shape, innerHoleX, hy, 2.2);
    }
  }

  const hexR = 7.2;
  const dx = 17.6;
  const dy = 15.2;
  const rows = Math.floor((heightH - 22) / dy);
  const startY = -((rows - 1) * dy) / 2;

  const usableLeft = isLeft ? xMin + 24 : xMin + 12;
  const usableRight = isLeft ? xMax - 12 : xMax - 22;

  for (let rIdx = 0; rIdx < rows; rIdx++) {
    const cy = startY + rIdx * dy;
    const stagger = rIdx % 2 === 1 ? dx / 2 : 0;
    for (let cx = usableLeft + stagger; cx <= usableRight; cx += dx) {
      if (cx - hexR > usableLeft - 5 && cx + hexR < usableRight + 5) {
        addSoftHexHole(shape, cx, cy, hexR);
      }
    }
  }

  return new THREE.ExtrudeGeometry(shape, {
    depth: 5.0,
    bevelEnabled: true,
    bevelThickness: 2.2,
    bevelSize: 2.2,
    bevelSegments: 5,
    curveSegments: 12,
  });
}

function createTopCapHalfGeometry(
  side: 'left' | 'right',
  halfW: number,
  capDepth: number,
  style: PrintableRackParams['topStyle'],
  isSlotFit: boolean,
): THREE.BufferGeometry {
  const isLeft = side === 'left';
  const xMin = isLeft ? -halfW : 0;
  const xMax = isLeft ? 0 : halfW;
  const halfD = capDepth / 2;
  const r = 11.0;

  const shape = new THREE.Shape();
  if (isLeft) {
    shape.moveTo(xMin + r, -halfD);
    shape.lineTo(xMax, -halfD);
    shape.lineTo(xMax, halfD);
    shape.lineTo(xMin + r, halfD);
    shape.quadraticCurveTo(xMin, halfD, xMin, halfD - r);
    shape.lineTo(xMin, -halfD + r);
    shape.quadraticCurveTo(xMin, -halfD, xMin + r, -halfD);
  } else {
    shape.moveTo(xMin, -halfD);
    shape.lineTo(xMax - r, -halfD);
    shape.quadraticCurveTo(xMax, -halfD, xMax, -halfD + r);
    shape.lineTo(xMax, halfD - r);
    shape.quadraticCurveTo(xMax, halfD, xMax - r, halfD);
    shape.lineTo(xMin, halfD);
    shape.closePath();
  }

  const outerBoltX = isLeft ? xMin + 11 : xMax - 11;
  const centerBoltX = isLeft ? xMax - 9.5 : xMin + 9.5;
  if (isSlotFit) {
    // Slide-in top lid: ONLY 1 rear M5 lock hole per half! (Front & center lock into 45° slide grooves!)
    addCircularHole(shape, centerBoltX, -halfD + 12, 2.65);
  } else {
    for (const bz of [-halfD + 12, 0, halfD - 12]) {
      addCircularHole(shape, outerBoltX, bz, 2.2);
      addCircularHole(shape, centerBoltX, bz, 2.2);
    }
  }

  const cx = isLeft ? -halfW / 2 : halfW / 2;
  if (style === 'dual-120mm-fans') {
    addCircularHole(shape, cx, 0, 55);
    for (const dx of [-52.5, 52.5]) {
      for (const dy of [-52.5, 52.5]) {
        addCircularHole(shape, cx + dx, dy, 2.2);
      }
    }
  } else if (style === 'vented-lid') {
    for (let vy = -halfD + 26; vy <= halfD - 26; vy += 15) {
      const slot = new THREE.Path();
      addRoundedRectPath(slot, xMin + 22, vy - 3.6, halfW - 44, 7.2, 3.6, true);
      shape.holes.push(slot);
    }
  }

  return new THREE.ExtrudeGeometry(shape, {
    depth: 4.0,
    bevelEnabled: true,
    bevelThickness: 2.2,
    bevelSize: 2.2,
    bevelSegments: 5,
    curveSegments: 24,
  });
}

function createSculptedHandleGeometry(lengthZ: number, heightY: number, widthX: number): THREE.BufferGeometry {
  const halfL = lengthZ / 2;
  const legRun = 26;
  const topBarT = 9.0;
  const rOut = 9.0;
  const rIn = 6.5;

  const shape = new THREE.Shape();
  shape.moveTo(-halfL, 0);
  shape.quadraticCurveTo(-halfL + 4, 2, -halfL + legRun - rOut * 0.5, heightY - rOut * 0.4);
  shape.quadraticCurveTo(-halfL + legRun, heightY, -halfL + legRun + rOut, heightY);
  shape.lineTo(halfL - legRun - rOut, heightY);
  shape.quadraticCurveTo(halfL - legRun, heightY, halfL - legRun + rOut * 0.5, heightY - rOut * 0.4);
  shape.quadraticCurveTo(halfL - 4, 2, halfL, 0);
  shape.lineTo(halfL - 15, 0);
  shape.quadraticCurveTo(halfL - legRun + 2, heightY - topBarT, halfL - legRun - rIn, heightY - topBarT);
  shape.lineTo(-halfL + legRun + rIn, heightY - topBarT);
  shape.quadraticCurveTo(-halfL + legRun - 2, heightY - topBarT, -halfL + 15, 0);
  shape.closePath();

  const innerW = Math.max(4, widthX - 4.4);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: innerW,
    bevelEnabled: true,
    bevelThickness: 2.4,
    bevelSize: 2.4,
    bevelSegments: 5,
    curveSegments: 16,
  });
  geom.translate(0, 0, -innerW / 2);
  geom.rotateY(Math.PI / 2);
  return geom;
}

function createPlinthSkidGeometry(lengthZ: number, heightY: number, widthX: number): THREE.BufferGeometry {
  const halfL = lengthZ / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-halfL + 4, 0);
  shape.lineTo(halfL - 4, 0);
  shape.quadraticCurveTo(halfL, 0, halfL - 3, heightY * 0.55);
  shape.quadraticCurveTo(halfL - 6, heightY, halfL - 13, heightY);
  shape.lineTo(-halfL + 13, heightY);
  shape.quadraticCurveTo(-halfL + 6, heightY, -halfL + 3, heightY * 0.55);
  shape.quadraticCurveTo(-halfL, 0, -halfL + 4, 0);
  shape.closePath();

  const innerW = Math.max(8, widthX - 4.0);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: innerW,
    bevelEnabled: true,
    bevelThickness: 2.0,
    bevelSize: 2.0,
    bevelSegments: 5,
    curveSegments: 14,
  });
  geom.translate(0, 0, -innerW / 2);
  geom.rotateY(Math.PI / 2);
  return geom;
}

/**
 * Builds a single flat-oriented printable ThinkRack component resting on Y = 0 for direct Prusa CORE One STL export!
 * Reflects the active Joinery Mode (dovetails & tongues in Slot-Fit vs M5/M4 bolt holes in Full-Bolted).
 */
export function buildFlatPrintableRackPart(
  partId: PrintableRackStlPartId,
  params: PrintableRackParams,
  sol: PrintableRackSolution,
): { group: THREE.Group; dispose: () => void } {
  const isSlotFit = params.joineryMode === 'slot-fit';
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const accentCfg = RACK_ACCENT_SWATCHES[params.accentColor];
  const mat = new THREE.MeshStandardMaterial({
    color: partId === 'accent-trim' ? accentCfg.threeHex : 0x1b1f27,
    roughness: partId === 'accent-trim' ? 0.3 : 0.48,
    metalness: 0.1,
  });
  disposables.push(mat);

  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const add = (geom: THREE.BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0) => {
    const mesh = new THREE.Mesh(track(geom), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, 0);
    group.add(mesh);
    return mesh;
  };

  const modH = sol.moduleUnits * 44.45;

  if (partId === 'corner-post') {
    const flangeShape = new THREE.Shape();
    addRoundedRectPath(flangeShape, -modH / 2, -sol.postWidthMm / 2, modH, sol.postWidthMm, 3.0, false);

    for (let u = 0; u < sol.moduleUnits; u++) {
      const uBase = -modH / 2 + u * 44.45;
      for (const off of [6.35, 22.225, 38.1]) {
        addCircularHole(flangeShape, uBase + off, sol.postWidthMm / 2 - 7.7, 3.2);
      }
    }
    if (!isSlotFit) {
      addCircularHole(flangeShape, -modH / 2 + 6.5, -2, 2.65);
      addCircularHole(flangeShape, modH / 2 - 6.5, -2, 2.65);
    }

    const baseGeom = new THREE.ExtrudeGeometry(flangeShape, { depth: 6.0, bevelEnabled: false, curveSegments: 12 });
    add(baseGeom, 0, 0, 0, -Math.PI / 2, 0);
    add(rbox(modH, sol.postDepthMm - 6, 6.5, 2.4, 4), 0, 6 + (sol.postDepthMm - 6) / 2, sol.postWidthMm / 2 - 3.2);
    // Keyed stacking mortise tenon on +X end (longer & self-locking in Slot-Fit mode!)
    add(rbox(isSlotFit ? 11.0 : 8.0, 12.0, 12.0, 1.4, 3), modH / 2 + (isSlotFit ? 5.5 : 4), 12.0, 0);
    if (isSlotFit) {
      // Inner U-channel lip rail trapping the zero-screw slide-in side panel
      add(rbox(modH, 3.2, 5.0, 0.8, 2), 0, sol.postDepthMm - 2.0, sol.postWidthMm / 2 - 11.5);
    }
  } else if (partId === 'width-crossbar') {
    const halfW = sol.outerWidthMm / 2;
    const h = sol.baseFrameHeightMm;
    const barShape = new THREE.Shape();
    addRoundedRectPath(barShape, -(halfW - 12) / 2, -12, halfW - 12, 24, 3.5, false);
    addCircularHole(barShape, -(halfW - 12) / 2 + 12, 0, 2.65);
    add(new THREE.ExtrudeGeometry(barShape, { depth: h, bevelEnabled: false, curveSegments: 12 }), -6, 0, 0, -Math.PI / 2, 0);

    if (isSlotFit) {
      // 45° Sliding Dovetail Key protruding from center seam (ZERO center screws!)
      const dove = createDovetailPrism(h, 11.0, 15.0, 8.0);
      add(dove, (halfW - 12) / 2 - 2, h / 2, 0, -Math.PI / 2, Math.PI / 2);
    } else {
      const lapShape = new THREE.Shape();
      lapShape.moveTo(-12, -11);
      lapShape.lineTo(12, -11);
      lapShape.lineTo(12, 11);
      lapShape.lineTo(-12, 11);
      lapShape.closePath();
      addCircularHole(lapShape, -6, 0, 2.65);
      addCircularHole(lapShape, 6, 0, 2.65);
      add(new THREE.ExtrudeGeometry(lapShape, { depth: h / 2, bevelEnabled: false, curveSegments: 12 }), halfW / 2 - 6, 0, 0, -Math.PI / 2, 0);
    }
  } else if (partId === 'side-rail') {
    const h = sol.baseFrameHeightMm;
    const railShape = new THREE.Shape();
    addRoundedRectPath(railShape, -sol.sideSpanMm / 2, -11, sol.sideSpanMm, 22, 3.5, false);
    if (!isSlotFit) {
      for (const vx of [-sol.sideSpanMm / 2 + 20, 0, sol.sideSpanMm / 2 - 20]) {
        addCircularHole(railShape, vx, 0, 2.65);
      }
    }
    add(new THREE.ExtrudeGeometry(railShape, { depth: h, bevelEnabled: false, curveSegments: 12 }), 0, 0, 0, -Math.PI / 2, 0);
    if (isSlotFit) {
      // 45° Male Dovetail Tenons on BOTH ends sliding into front & rear brows/posts!
      for (const sx of [-1, 1]) {
        const dove = createDovetailPrism(h - 1, 10.5, 14.2, 7.2);
        add(dove, sx * (sol.sideSpanMm / 2 + 3.4), h / 2, 0, -Math.PI / 2, sx > 0 ? Math.PI / 2 : -Math.PI / 2);
      }
    }
  } else if (partId === 'side-panel') {
    const style = params.sideStyle === 'open-rails' ? 'think-hex' : params.sideStyle;
    const geom = createSidePanelGeometry(sol.sideSpanMm, modH, 5.5, style, isSlotFit);
    add(geom, 0, 1.4, 0, -Math.PI / 2, 0);
  } else if (partId === 'top-cap') {
    const capD = Math.min(sol.outerDepthMm - 12, 244);
    const geom = createTopCapHalfGeometry(
      'right',
      sol.outerWidthMm / 2,
      capD,
      params.topStyle === 'open-frame' ? 'vented-lid' : params.topStyle,
      isSlotFit,
    );
    add(geom, -sol.outerWidthMm / 4, 2.2, 0, -Math.PI / 2, 0);
  } else if (partId === 'front-bezel') {
    const geom = createFrontBezelHalfGeometry('right', sol.outerWidthMm / 2, modH, isSlotFit);
    add(geom, -sol.outerWidthMm / 4, 2.2, 0, -Math.PI / 2, 0);
  } else if (partId === 'accent-trim') {
    add(rbox(modH, 2.4, 2.4, 1.0, 3), 0, 1.2, -16);
    add(rbox(modH, 2.4, 2.4, 1.0, 3), 0, 1.2, -8);
    add(rbox(34, 4.2, 12, 1.8, 4), -24, 2.1, 10);
    add(rbox(34, 4.2, 12, 1.8, 4), 24, 2.1, 10);
    add(new THREE.CylinderGeometry(3.2, 3.2, 2.5, 20), 54, 1.25, 10);
  } else if (partId === 'base-foot') {
    const skidLen = Math.min(sol.outerDepthMm - 24, 240);
    const h = Math.max(9, sol.footHeightMm);
    const geom = createPlinthSkidGeometry(skidLen, h, 26);
    add(geom, 0, 0, 0, 0, Math.PI / 2);
    if (isSlotFit) {
      // Full-length sliding dovetail rail on top of plinth skid (0 extra skid screws!)
      const dove = createDovetailPrism(skidLen - 34, 9.5, 13.0, 4.6);
      add(dove, 0, h + 1.8, 0, 0, Math.PI / 2);
    }
  }

  return {
    group,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

function buildMiniPcNodeShelfMockup(
  sol: PrintableRackSolution,
  accentHex: string,
  accentThreeHex: number,
  disposables: Array<{ dispose: () => void }>,
): THREE.Group {
  const group = new THREE.Group();
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const faceMat = new THREE.MeshStandardMaterial({ color: 0x14171d, roughness: 0.48, metalness: 0.28 });
  const gunmetalMat = new THREE.MeshStandardMaterial({ color: 0x363d4a, roughness: 0.24, metalness: 0.85 });
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentThreeHex,
    roughness: 0.28,
    metalness: 0.1,
    emissive: new THREE.Color(accentThreeHex),
    emissiveIntensity: 0.35,
  });
  const oledTex = createRackDisplayTexture('ThinkNode', 'bitcoind · SYNC 100%', 'public-pool · 16/16 OK', accentHex);
  const oledMat = new THREE.MeshStandardMaterial({
    map: oledTex,
    roughness: 0.18,
    metalness: 0.1,
    emissive: new THREE.Color(0x1f2937),
    emissiveIntensity: 0.45,
  });
  const slotMat = new THREE.MeshStandardMaterial({ color: 0x07090d, roughness: 0.85, metalness: 0.05 });
  const boltMat = new THREE.MeshStandardMaterial({ color: 0x525b6a, roughness: 0.25, metalness: 0.92 });
  disposables.push(faceMat, gunmetalMat, accentMat, oledTex, oledMat, slotMat, boltMat);

  const add = (geom: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(track(geom), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    m.userData.excludeFromStl = true;
    group.add(m);
    return m;
  };

  add(rbox(sol.faceplateWidthMm, 42.8, 4.4, 1.6, 4), faceMat, 0, 21.6, 2.0);
  add(rbox(sol.innerWidthMm - 8, 1.8, 1.2, 0.7, 3), gunmetalMat, 0, 3.2, 4.1);
  add(rbox(sol.innerWidthMm - 6, 3.0, 160, 1.0, 3), faceMat, 0, 1.5, -80);
  add(rbox(178, 34, 148, 3.0, 4), faceMat, -36, 20.0, -76);

  for (const sx of [-1, 1]) {
    for (const sy of [6.35, 38.1]) {
      add(new THREE.CylinderGeometry(3.6, 3.6, 2.2, 14), boltMat, sx * (sol.railHolePitchMm / 2), sy, 4.4).rotation.x = Math.PI / 2;
    }
  }

  add(rbox(144, 24, 1.8, 2.5, 3), slotMat, -50, 22, 3.7);
  for (let i = 0; i < 6; i++) {
    add(rbox(138, 1.6, 1.4, 0.6, 2), gunmetalMat, -50, 13 + i * 3.6, 4.3);
  }
  add(rbox(2.8, 25, 1.6, 1.0, 3), accentMat, -124, 22, 4.2);
  add(new THREE.CylinderGeometry(2.3, 2.3, 1.2, 18), accentMat, -133, 22, 4.1).rotation.x = Math.PI / 2;

  const scr = add(new THREE.PlaneGeometry(58, 22), oledMat, 76, 22, 4.35);
  scr.castShadow = false;
  add(rbox(8, 3.4, 1.4, 1.2, 3), slotMat, 34, 18, 4.1);
  add(rbox(8, 3.4, 1.4, 1.2, 3), slotMat, 34, 26, 4.1);

  return group;
}

function buildSwitch1uMockup(
  sol: PrintableRackSolution,
  accentThreeHex: number,
  disposables: Array<{ dispose: () => void }>,
): THREE.Group {
  const group = new THREE.Group();
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const chassisMat = new THREE.MeshStandardMaterial({ color: 0x171b22, roughness: 0.44, metalness: 0.45 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x363d4a, roughness: 0.24, metalness: 0.86 });
  const portMat = new THREE.MeshStandardMaterial({ color: 0x06080c, roughness: 0.7, metalness: 0.1 });
  const accentMat = new THREE.MeshStandardMaterial({ color: accentThreeHex, roughness: 0.28, metalness: 0.1 });
  const boltMat = new THREE.MeshStandardMaterial({ color: 0x525b6a, roughness: 0.25, metalness: 0.92 });
  const greenLed = new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    emissive: new THREE.Color(0x22c55e),
    emissiveIntensity: 0.65,
  });
  const whiteLed = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    emissive: new THREE.Color(0x94a3b8),
    emissiveIntensity: 0.55,
  });
  disposables.push(chassisMat, trimMat, portMat, accentMat, boltMat, greenLed, whiteLed);

  const add = (geom: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(track(geom), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.userData.excludeFromStl = true;
    group.add(m);
    return m;
  };

  add(rbox(sol.faceplateWidthMm, 42.8, 4.4, 1.6, 4), chassisMat, 0, 21.6, 2.0);
  add(rbox(sol.innerWidthMm - 8, 40.2, 140, 2.2, 3), chassisMat, 0, 21.2, -70);
  add(rbox(224, 24, 1.6, 2.5, 3), trimMat, 0, 21.5, 3.7);
  add(rbox(2.8, 25, 1.6, 1.0, 3), accentMat, -124, 22, 4.2);

  for (const sx of [-1, 1]) {
    for (const sy of [6.35, 38.1]) {
      add(new THREE.CylinderGeometry(3.6, 3.6, 2.2, 14), boltMat, sx * (sol.railHolePitchMm / 2), sy, 4.4).rotation.x = Math.PI / 2;
    }
  }

  for (let i = 0; i < 8; i++) {
    const px = -96 + i * 19.5;
    add(rbox(13.5, 11.5, 1.6, 1.2, 2), portMat, px, 20, 4.1);
    add(rbox(2.8, 2.2, 1.0, 0.6, 2), i < 6 ? greenLed : whiteLed, px - 4, 29, 4.5);
  }
  for (let s = 0; s < 2; s++) {
    add(rbox(15, 11, 1.6, 1.2, 2), portMat, 74 + s * 22, 20, 4.1);
  }

  return group;
}

function buildMeteredPdu1uMockup(
  sol: PrintableRackSolution,
  accentHex: string,
  accentThreeHex: number,
  disposables: Array<{ dispose: () => void }>,
  minerCount = 16,
): THREE.Group {
  const group = new THREE.Group();
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const panelMat = new THREE.MeshStandardMaterial({ color: 0x13161c, roughness: 0.5, metalness: 0.25 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x363d4a, roughness: 0.26, metalness: 0.85 });
  const brushMat = new THREE.MeshStandardMaterial({ color: 0x07090d, roughness: 0.92, metalness: 0.0 });
  const boltMat = new THREE.MeshStandardMaterial({ color: 0x525b6a, roughness: 0.25, metalness: 0.92 });
  const switchRedMat = new THREE.MeshStandardMaterial({
    color: accentThreeHex,
    roughness: 0.24,
    emissive: new THREE.Color(accentThreeHex),
    emissiveIntensity: 0.4,
  });
  const totalWatts = Math.round(minerCount * 19.2);
  const totalAmps = (totalWatts / 5.04).toFixed(1);
  const oledTex = createRackDisplayTexture(
    '5V DC BUS',
    `5.04 V · ${totalAmps} A`,
    `${totalWatts} W · ${minerCount} BITAXE`,
    accentHex,
  );
  const oledMat = new THREE.MeshStandardMaterial({
    map: oledTex,
    roughness: 0.18,
    emissive: new THREE.Color(0x1f2937),
    emissiveIntensity: 0.45,
  });
  disposables.push(panelMat, trimMat, brushMat, boltMat, switchRedMat, oledTex, oledMat);

  const add = (geom: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(track(geom), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.userData.excludeFromStl = true;
    group.add(m);
    return m;
  };

  add(rbox(sol.faceplateWidthMm, 42.8, 4.4, 1.6, 4), panelMat, 0, 21.6, 2.0);
  for (const sx of [-1, 1]) {
    for (const sy of [6.35, 38.1]) {
      add(new THREE.CylinderGeometry(3.6, 3.6, 2.2, 14), boltMat, sx * (sol.railHolePitchMm / 2), sy, 4.4).rotation.x = Math.PI / 2;
    }
  }
  add(rbox(132, 22, 1.8, 4.0, 3), trimMat, -50, 22, 3.6);
  add(rbox(126, 16, 2.0, 3.0, 3), brushMat, -50, 22, 3.9);
  add(rbox(20, 26, 2.6, 3.0, 3), trimMat, 112, 22, 3.7);
  add(rbox(13, 19, 5.2, 2.2, 4), switchRedMat, 112, 22, 4.7);
  add(new THREE.PlaneGeometry(58, 22), oledMat, 56, 22, 4.35);

  return group;
}

/**
 * Assembles the Lenovo ThinkRack 12" Server Rack supporting BOTH:
 * - 'slot-fit' (default): Interlocking 45° sliding dovetails, H-channel panel slots & keyed mortise tenons (ONLY 8–12 master screws!)
 * - 'full-bolted': 100% bolted structural M5/M4 joinery across every seam.
 */
export function buildPrintableRackAssembly(
  params: PrintableRackParams,
  sol: PrintableRackSolution,
): PrintableRackSceneParts {
  const isSlotFit = params.joineryMode === 'slot-fit';
  const disposables: Array<{ dispose: () => void }> = [];
  const childDisposables: Array<() => void> = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };

  const swatches = getFinishSwatches();
  const finishCfg = swatches[params.finish];
  const accentCfg = RACK_ACCENT_SWATCHES[params.accentColor];

  const baseColor =
    params.finish === 'pctg-carbon'
      ? new THREE.Color(0x161920)
      : new THREE.Color(finishCfg.color);

  const frameMat = new THREE.MeshPhysicalMaterial({
    color: baseColor,
    roughness: params.finish === 'pctg-carbon' ? 0.5 : finishCfg.roughness,
    metalness: params.finish === 'pctg-carbon' ? 0.08 : finishCfg.metalness,
    clearcoat: 0.14,
    clearcoatRoughness: 0.45,
  });
  const panelMat = new THREE.MeshStandardMaterial({
    color: baseColor.clone().offsetHSL(0, 0, params.finish === 'pctg-white' ? -0.04 : 0.025),
    roughness: Math.min(0.6, finishCfg.roughness + 0.03),
    metalness: 0.12,
  });
  const gunmetalMat = new THREE.MeshPhysicalMaterial({
    color: params.finish === 'pctg-white' ? 0x64748b : 0x3b4250,
    roughness: 0.22,
    metalness: 0.86,
    clearcoat: 0.3,
    clearcoatRoughness: 0.2,
  });
  // Contrasting machined graphite/titanium highlight for interlocking dovetail wedges & H-channel slot tracks!
  const dovetailMat = new THREE.MeshStandardMaterial({
    color: params.finish === 'pctg-white' ? 0x475569 : 0x2c3340,
    roughness: 0.34,
    metalness: 0.42,
  });
  const accentMat = new THREE.MeshPhysicalMaterial({
    color: accentCfg.threeHex,
    roughness: 0.24,
    metalness: params.accentColor === 'titanium' ? 0.72 : 0.06,
    clearcoat: 0.6,
    clearcoatRoughness: 0.16,
    emissive: new THREE.Color(accentCfg.emissiveHex),
    emissiveIntensity: 0.22,
  });
  const boltHeadMat = new THREE.MeshStandardMaterial({
    color: 0x566070,
    roughness: 0.24,
    metalness: 0.92,
  });
  const boltSocketMat = new THREE.MeshStandardMaterial({
    color: 0x090b0f,
    roughness: 0.85,
    metalness: 0.1,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xb47b38,
    roughness: 0.28,
    metalness: 0.88,
  });
  const rubberMat = new THREE.MeshStandardMaterial({
    color: 0x0a0c10,
    roughness: 0.88,
    metalness: 0.02,
  });
  const fanDarkMat = new THREE.MeshStandardMaterial({
    color: 0x0f1218,
    roughness: 0.5,
    metalness: 0.12,
  });
  const badgeTex = createThinkBadgeTexture(params.rackUnits, accentCfg.hex);
  const badgeMat = new THREE.MeshStandardMaterial({
    map: badgeTex,
    roughness: 0.26,
    metalness: 0.6,
  });
  disposables.push(
    frameMat,
    panelMat,
    gunmetalMat,
    dovetailMat,
    accentMat,
    boltHeadMat,
    boltSocketMat,
    brassMat,
    rubberMat,
    fanDarkMat,
    badgeTex,
    badgeMat,
  );

  const m5HeadGeo = track(new THREE.CylinderGeometry(4.1, 4.1, 2.2, 16));
  const m5HexGeo = track(new THREE.CylinderGeometry(2.0, 2.0, 2.4, 6));
  const m4HeadGeo = track(new THREE.CylinderGeometry(3.3, 3.3, 1.8, 16));
  const m4HexGeo = track(new THREE.CylinderGeometry(1.6, 1.6, 2.0, 6));
  const thumbHeadGeo = track(new THREE.CylinderGeometry(5.2, 5.2, 4.2, 20));
  const thumbCollarGeo = track(new THREE.CylinderGeometry(3.4, 3.4, 2.4, 16));

  const addFastener = (
    parent: THREE.Group,
    x: number,
    y: number,
    z: number,
    axis: 'x' | 'y' | 'z',
    kind: 'm5' | 'm4' | 'thumb' = 'm5',
  ) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    if (axis === 'x') g.rotation.z = Math.PI / 2;
    else if (axis === 'z') g.rotation.x = Math.PI / 2;

    if (kind === 'thumb') {
      const head = new THREE.Mesh(thumbHeadGeo, boltHeadMat);
      head.userData.excludeFromStl = true;
      const collar = new THREE.Mesh(thumbCollarGeo, accentMat);
      collar.position.y = -1.6;
      collar.userData.excludeFromStl = true;
      g.add(head, collar);
    } else {
      const head = new THREE.Mesh(kind === 'm5' ? m5HeadGeo : m4HeadGeo, boltHeadMat);
      head.userData.excludeFromStl = true;
      const hex = new THREE.Mesh(kind === 'm5' ? m5HexGeo : m4HexGeo, boltSocketMat);
      hex.userData.excludeFromStl = true;
      g.add(head, hex);
    }
    parent.add(g);
    return g;
  };

  const root = new THREE.Group();
  const rackAssemblyGroup = new THREE.Group();
  const postsGroup = new THREE.Group();
  const baseFrameGroup = new THREE.Group();
  const topFrameGroup = new THREE.Group();
  const leftSideGroup = new THREE.Group();
  const rightSideGroup = new THREE.Group();
  const topCapGroup = new THREE.Group();
  const frontBezelGroup = new THREE.Group();
  const feetGroup = new THREE.Group();
  const rearPsuGroup = new THREE.Group();
  const gearGroup = new THREE.Group();

  const halfInnerW = sol.innerWidthMm / 2;
  const halfOuterW = sol.outerWidthMm / 2;
  const halfD = sol.outerDepthMm / 2;
  const footH = sol.footHeightMm;
  const baseH = sol.baseFrameHeightMm;
  const railStartY = footH + baseH;
  const railTopY = railStartY + sol.railZoneHeightMm;
  const topFrameTopY = railTopY + sol.topFrameHeightMm;
  const modH = sol.moduleUnits * 44.45;

  const addMesh = (
    parent: THREE.Group,
    geom: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    excludeFromStl = false,
  ) => {
    const m = new THREE.Mesh(track(geom), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0);
    m.castShadow = true;
    m.receiveShadow = true;
    if (excludeFromStl) m.userData.excludeFromStl = true;
    parent.add(m);
    return m;
  };

  // 1. Architectural Plinth Skids (Slot-Fit: full-length sliding dovetail rail, 0 extra screws!)
  if (params.includeBaseFeet) {
    const skidLen = Math.min(sol.outerDepthMm - 24, 240);
    const skidGeom = track(createPlinthSkidGeometry(skidLen, footH - 1.2, 26));
    const skidDoveGeom = isSlotFit ? track(createDovetailPrism(skidLen - 34, 9.5, 13.0, 5.2)) : null;

    for (const sx of [-1, 1]) {
      const xPos = sx * (halfOuterW - 16);
      const skid = new THREE.Mesh(skidGeom, frameMat);
      skid.position.set(xPos, 0, 0);
      skid.castShadow = true;
      skid.receiveShadow = true;
      feetGroup.add(skid);

      addMesh(feetGroup, rbox(21, 1.8, skidLen - 22, 0.8, 3), accentMat, xPos, footH - 0.5, 0);
      addMesh(feetGroup, rbox(20, 0.9, skidLen - 12, 0.4, 2), rubberMat, xPos, 0.45, 0, 0, 0, true);

      if (isSlotFit && skidDoveGeom) {
        // Visible 45° Sliding Dovetail Key riding straight into the bottom side beam track! (Zero skid bolts!)
        const doveMesh = new THREE.Mesh(skidDoveGeom, dovetailMat);
        doveMesh.position.set(xPos, footH + 2.2, 0);
        feetGroup.add(doveMesh);
      } else {
        for (const bz of [-skidLen / 2 + 22, 0, skidLen / 2 - 22]) {
          addFastener(feetGroup, xPos, 0.9, bz, 'y', 'm5');
        }
      }
    }
  }

  // 2. Upper & Lower Perimeter Frames (Slot-Fit: 45° Sliding Dovetail Brows + Only 4 Master Corner Clamp Bolts!)
  const buildPerimeterFrame = (target: THREE.Group, yBase: number, isTop: boolean) => {
    const h = baseH;
    const cy = yBase + h / 2;

    // Front Eyebrow Header
    const frontZ = halfD - 9.5;
    addMesh(target, rbox(sol.outerWidthMm, h + 0.4, 25, 6.5, 6), frameMat, 0, cy, frontZ);

    if (isSlotFit) {
      // Visible 45° Sliding Dovetail Wedge Key locking Left & Right brow halves at X = 0 (ZERO center screws!)
      addMesh(target, createDovetailPrism(h + 1.0, 11.5, 15.5, 14.0), dovetailMat, 0, cy, frontZ - 5.0, Math.PI / 2, 0);
    } else {
      for (const bx of [-6, 6]) {
        addFastener(target, bx, isTop ? yBase + h - 0.4 : yBase + 0.4, frontZ - 2, 'y', 'm5');
      }
    }

    addMesh(
      target,
      rbox(sol.outerWidthMm - 24, 2.2, 1.8, 0.9, 3),
      gunmetalMat,
      0,
      isTop ? yBase + 3.4 : yBase + h - 3.4,
      halfD + 2.4,
    );

    if (isTop) {
      const badgeW = 92;
      const badgeH = 14.0;
      addMesh(target, rbox(badgeW + 3, badgeH + 2.2, 2.0, 2.2, 4), gunmetalMat, -halfOuterW + 62, cy + 0.5, halfD + 2.2, 0, 0, true);
      const badgePlane = addMesh(target, new THREE.PlaneGeometry(badgeW, badgeH), badgeMat, -halfOuterW + 62, cy + 0.5, halfD + 3.3, 0, 0, true);
      badgePlane.castShadow = false;

      addMesh(target, rbox(26, 2.4, 1.8, 1.0, 3), accentMat, halfOuterW - 36, cy + 0.5, halfD + 2.6, 0, 0, true);
    }

    // Rear Crossbar
    const rearZ = -halfD + 11;
    addMesh(target, rbox(sol.outerWidthMm, h, 22, 6.0, 5), frameMat, 0, cy, rearZ);
    if (isSlotFit) {
      // Visible 45° Sliding Dovetail Wedge Key on rear crossbar center seam (ZERO center screws!)
      addMesh(target, createDovetailPrism(h + 1.0, 11.5, 15.5, 14.0), dovetailMat, 0, cy, rearZ + 2.0, Math.PI / 2, 0);
    } else {
      for (const bx of [-6, 6]) {
        addFastener(target, bx, isTop ? yBase + h - 0.3 : yBase + 0.3, rearZ, 'y', 'm5');
        addFastener(target, bx, cy, -halfD - 0.1, 'z', 'm5');
      }
    }

    // Left & Right 1-Piece Side Depth Beams
    for (const sx of [-1, 1]) {
      const xPos = sx * (halfOuterW - 11);
      addMesh(target, rbox(22, h, sol.sideSpanMm + 12, 5.5, 5), frameMat, xPos, cy, 0);
      addMesh(
        target,
        rbox(1.8, 2.2, sol.sideSpanMm + 22, 0.8, 3),
        gunmetalMat,
        sx * (halfOuterW + 0.1),
        isTop ? yBase + 3.4 : yBase + h - 3.4,
        0,
        0,
        0,
        true,
      );

      for (const sz of [-1, 1]) {
        if (isSlotFit) {
          // ONE single Master Corner M5 Clamp Bolt per corner (4 top + 4 bottom = ONLY 8 frame bolts total!)
          addFastener(target, sx * (halfOuterW - 12), isTop ? yBase + h - 0.1 : yBase + 0.1, sz * (halfD - 12), 'y', 'm5');
          // Visible dovetail lock tab where the 1-piece side beam drops into the corner brow socket!
          addMesh(target, createDovetailPrism(h - 2, 10.5, 14.0, 7.5), dovetailMat, xPos, cy, sz * (halfD - 20), Math.PI / 2, 0);
        } else {
          addFastener(target, sx * (halfOuterW + 0.1), cy, sz * (halfD - 12), 'x', 'm5');
          addFastener(target, sx * (halfOuterW + 0.1), cy, sz * (halfD - 26), 'x', 'm5');
          addFastener(target, sx * (halfOuterW - 12), isTop ? yBase + h - 0.2 : yBase + 0.2, sz * (halfD - 12), 'y', 'm5');
        }
      }
    }

    // 1-Piece Front-to-Back Center Spine Tie-Beam (X = 0)
    // In Slot-Fit mode: slides straight into T-slot dovetail pockets across both Front & Rear brows — ZERO screws!
    addMesh(target, rbox(28, h - 1.0, sol.sideSpanMm + 4, 4.0, 4), frameMat, 0, cy, 0);
    if (isSlotFit) {
      for (const sz of [-1, 1]) {
        addMesh(target, createDovetailPrism(h - 1.5, 13.0, 17.5, 9.0), dovetailMat, 0, cy, sz * (sol.sideSpanMm / 2 + 1), Math.PI / 2, 0);
      }
    } else {
      for (const sz of [-1, 1]) {
        for (const bx of [-7, 7]) {
          addFastener(target, bx, isTop ? yBase + h - 0.3 : yBase + 0.3, sz * (sol.sideSpanMm / 2 - 8), 'y', 'm5');
        }
      }
    }
  };

  buildPerimeterFrame(baseFrameGroup, footH, false);
  buildPerimeterFrame(topFrameGroup, railTopY, true);

  // 3. 4× Corner Columns (Slot-Fit: Keyed Mortise Tenons + Captive U-Channel Panel Grooves — ZERO splice bolts!)
  const insertGeom = track(new THREE.CylinderGeometry(3.3, 3.3, 6.2, 14));
  const holeDarkGeom = track(new THREE.CylinderGeometry(2.2, 2.2, 6.6, 12));

  for (let mIdx = 0; mIdx < sol.verticalModules; mIdx++) {
    const modBottomY = railStartY + mIdx * modH;
    const modCenterY = modBottomY + modH / 2;

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const postGroup = new THREE.Group();
        const isFront = sz > 0;

        const flangeX = sx * (halfInnerW + sol.postWidthMm / 2);
        const flangeZ = sz * (halfD - 3.0);
        addMesh(postGroup, rbox(sol.postWidthMm, modH - 0.3, 6.4, 2.0, 4), frameMat, flangeX, modCenterY, flangeZ);

        const sideX = sx * (halfOuterW - 4.0);
        const sideZ = sz * (halfD - sol.postDepthMm / 2);
        addMesh(postGroup, rbox(8.5, modH - 0.3, sol.postDepthMm + 2, 4.0, 5), frameMat, sideX, modCenterY, sideZ);

        if (isSlotFit) {
          // Machined inner U-channel lip rail trapping the zero-screw slide-in side panel!
          addMesh(
            postGroup,
            rbox(4.2, modH - 2.0, 6.5, 1.0, 2),
            dovetailMat,
            sx * (halfOuterW - 9.2),
            modCenterY,
            sz * (halfD - sol.postDepthMm + 1.5),
          );
        }

        if (isFront) {
          addMesh(
            postGroup,
            rbox(9.0, modH - 0.3, 10.5, 4.4, 5),
            frameMat,
            sx * (halfOuterW - 4.4),
            modCenterY,
            halfD - 1.2,
          );
          addMesh(
            postGroup,
            rbox(2.4, modH - 4.0, 2.6, 1.1, 4),
            accentMat,
            sx * (halfOuterW - 8.2),
            modCenterY,
            halfD + 2.8,
          );
        }

        // Mid-Height Post Stacking Joint
        if (mIdx === 1) {
          if (isSlotFit) {
            // Clean flush keyed mortise-tenon alignment collar (ZERO splice screws — clamped in compression by corner bolts!)
            addMesh(postGroup, rbox(9.0, 6.0, 25.5, 1.8, 3), gunmetalMat, sx * (halfOuterW - 4.1), modBottomY, sideZ);
            // Internal square stacking mortise tenon visible during inspection
            addMesh(postGroup, rbox(12.0, 16.0, 12.0, 1.5, 3), dovetailMat, sx * (halfOuterW - 12), modBottomY, sideZ);
          } else {
            addMesh(postGroup, rbox(9.4, 18.0, 26.2, 2.4, 4), gunmetalMat, sx * (halfOuterW - 4.1), modBottomY, sideZ);
            for (const dy of [-5.2, 5.2]) {
              addFastener(postGroup, sx * (halfOuterW + 0.6), modBottomY + dy, sideZ, 'x', 'm5');
              addFastener(postGroup, sx * (halfOuterW - 14), modBottomY + dy, sz * (halfD - 0.2), 'z', 'm5');
            }
          }
        }

        const holeX = sx * (sol.railHolePitchMm / 2);
        for (let u = 0; u < sol.moduleUnits; u++) {
          const uBaseY = modBottomY + u * 44.45;
          for (const off of [6.35, 22.225, 38.1]) {
            const ring = new THREE.Mesh(insertGeom, brassMat);
            ring.position.set(holeX, uBaseY + off, flangeZ);
            ring.rotation.x = Math.PI / 2;
            ring.userData.excludeFromStl = true;
            postGroup.add(ring);

            const bore = new THREE.Mesh(holeDarkGeom, rubberMat);
            bore.position.set(holeX, uBaseY + off, flangeZ);
            bore.rotation.x = Math.PI / 2;
            bore.userData.excludeFromStl = true;
            postGroup.add(bore);
          }
        }

        postsGroup.add(postGroup);
      }
    }
  }

  // 3B. Mid-Height Structural Tie-Belt (Slot-Fit: Sliding Dovetail H-Channel Side Belt & Mid-Rear Dovetail Tie-Bar — 0 screws!)
  const midBeltY =
    sol.verticalModules === 2 ? railStartY + modH : railStartY + sol.railZoneHeightMm / 2;

  addMesh(postsGroup, rbox(sol.outerWidthMm - 8, 22, 20, 4.5, 4), frameMat, 0, midBeltY, -halfD + 10);
  if (isSlotFit) {
    // 45° Sliding Dovetail center wedge on Mid-Rear Tie-Bar + dovetail end keys into rear posts (ZERO screws!)
    addMesh(postsGroup, createDovetailPrism(23.0, 11.0, 15.0, 13.0), dovetailMat, 0, midBeltY, -halfD + 10, Math.PI / 2, 0);
  } else {
    for (const bx of [-6, 6]) {
      addFastener(postsGroup, bx, midBeltY, -halfD - 0.2, 'z', 'm5');
      addFastener(postsGroup, bx, midBeltY + 11.0, -halfD + 10, 'y', 'm5');
    }
    for (const sx of [-1, 1]) {
      for (const dy of [-5.2, 5.2]) {
        addFastener(postsGroup, sx * (halfOuterW - 12), midBeltY + dy, -halfD - 0.2, 'z', 'm5');
      }
    }
  }

  if (sol.verticalModules === 2 || params.sideStyle !== 'open-rails') {
    for (const sx of [-1, 1]) {
      const beltX = sx * (halfOuterW - 13.5);
      addMesh(postsGroup, rbox(18, 24, sol.sideSpanMm + 8, 3.5, 4), frameMat, beltX, midBeltY, 0);
      if (isSlotFit) {
        // Captive H-channel side rail flanges gripping BOTH lower & upper honeycomb panels with ZERO screws!
        addMesh(postsGroup, rbox(4.0, 26, sol.sideSpanMm - 4, 1.0, 2), dovetailMat, sx * (halfOuterW - 6.0), midBeltY, 0);
        for (const sz of [-1, 1]) {
          // Dovetail end keys sliding straight into the front & rear corner posts!
          addMesh(postsGroup, createDovetailPrism(22, 10.5, 14.0, 8.0), dovetailMat, beltX, midBeltY, sz * (sol.sideSpanMm / 2 + 2), Math.PI / 2, 0);
        }
      } else {
        for (const sz of [-1, 1]) {
          addFastener(postsGroup, sx * (halfOuterW + 0.5), midBeltY - 5.2, sz * (halfD - 24), 'x', 'm5');
          addFastener(postsGroup, sx * (halfOuterW + 0.5), midBeltY + 5.2, sz * (halfD - 24), 'x', 'm5');
        }
      }
    }
  }

  // 4. ThinkStation Honeycomb / Louver Side Panels (Slot-Fit: ZERO SCREWS! Slides into captive post & H-belt grooves!)
  if (params.sideStyle !== 'open-rails') {
    const panelSpan = sol.sideSpanMm - 2.0;
    const panelH = modH - 2.4;
    const panelGeom = track(createSidePanelGeometry(panelSpan, panelH, 5.4, params.sideStyle, isSlotFit));
    for (let mIdx = 0; mIdx < sol.verticalModules; mIdx++) {
      const cy = railStartY + mIdx * modH + modH / 2;
      const latchY = railStartY + (mIdx + 1) * modH - 11.5;

      for (const sx of [-1, 1]) {
        const target = sx < 0 ? leftSideGroup : rightSideGroup;
        const mesh = new THREE.Mesh(panelGeom, panelMat);
        mesh.position.set(sx < 0 ? -halfOuterW + 1.8 : halfOuterW - 4.6, cy, 0);
        mesh.rotation.y = Math.PI / 2;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        target.add(mesh);

        // Sleek Lenovo crimson accent slide-pull tab
        addMesh(target, rbox(3.4, 9.2, 36, 3.2, 4), gunmetalMat, sx * (halfOuterW - 1.6), latchY, 0, 0, 0, true);
        addMesh(target, rbox(3.8, 5.4, 24, 2.2, 4), accentMat, sx * (halfOuterW - 0.6), latchY, 0);

        if (isSlotFit) {
          // Visible perimeter slide-in tongue bars that seat inside the post U-grooves & H-belt (visible on Explode!)
          addMesh(target, rbox(3.0, 5.0, panelSpan - 12, 0.8, 2), dovetailMat, sx * (halfOuterW - 5.2), cy - panelH / 2 - 2.0, 0);
          addMesh(target, rbox(3.0, 5.0, panelSpan - 12, 0.8, 2), dovetailMat, sx * (halfOuterW - 5.2), cy + panelH / 2 + 2.0, 0);
        } else {
          const boltX = sx * (halfOuterW + 0.1);
          for (const bz of [-panelSpan / 2 + 8.5, 0, panelSpan / 2 - 8.5]) {
            for (const dy of [-panelH / 2 + 8.5, panelH / 2 - 8.5]) {
              if (bz === 0 && dy > 0) {
                addFastener(target, boltX, cy + dy, -22, 'x', 'm4');
                addFastener(target, boltX, cy + dy, 22, 'x', 'm4');
              } else {
                addFastener(target, boltX, cy + dy, bz, 'x', 'm4');
              }
            }
          }
        }
      }
    }
  } else {
    for (const sx of [-1, 1]) {
      const target = sx < 0 ? leftSideGroup : rightSideGroup;
      addMesh(target, rbox(6.0, 14, sol.sideSpanMm, 2.5, 4), gunmetalMat, sx * (halfOuterW - 3.2), railStartY + sol.railZoneHeightMm / 2, 0);
      if (!isSlotFit) {
        for (const sz of [-1, 1]) {
          addFastener(target, sx * (halfOuterW + 0.2), railStartY + sol.railZoneHeightMm / 2, sz * (sol.sideSpanMm / 2 - 8), 'x', 'm5');
        }
      }
    }
  }

  // 5. Top Shroud Lid + Sculpted Top Carry Handles (Slot-Fit: Slide-Lock Lid with ONLY 2 rear bolts + Dovetail Handles!)
  if (params.topStyle !== 'open-frame') {
    const capD = Math.min(sol.outerDepthMm - 10, 244);
    const leftCapGeom = track(createTopCapHalfGeometry('left', halfOuterW - 2.5, capD, params.topStyle, isSlotFit));
    const rightCapGeom = track(createTopCapHalfGeometry('right', halfOuterW - 2.5, capD, params.topStyle, isSlotFit));

    const leftCap = new THREE.Mesh(leftCapGeom, frameMat);
    leftCap.position.set(0, topFrameTopY - 0.8, 0);
    leftCap.rotation.x = -Math.PI / 2;
    leftCap.castShadow = true;
    leftCap.receiveShadow = true;
    topCapGroup.add(leftCap);

    const rightCap = new THREE.Mesh(rightCapGeom, frameMat);
    rightCap.position.set(0, topFrameTopY - 0.8, 0);
    rightCap.rotation.x = -Math.PI / 2;
    rightCap.castShadow = true;
    rightCap.receiveShadow = true;
    topCapGroup.add(rightCap);

    addMesh(topCapGroup, rbox(4.4, 2.2, capD - 14, 1.0, 3), gunmetalMat, 0, topFrameTopY + 5.2, 0, 0, 0, true);

    if (isSlotFit) {
      // ONLY 2 Rear M5 Lock Bolts (front slides into brow lip, center locks onto T-slot ridge!)
      for (const sx of [-1, 1]) {
        addFastener(topCapGroup, sx * 9.5, topFrameTopY + 5.6, -capD / 2 + 12, 'y', 'm5');
      }
      // Visible front slide-in retention tongue on underside of top lid (seen during Explode!)
      addMesh(topCapGroup, rbox(sol.outerWidthMm - 42, 3.2, 8.0, 1.0, 2), dovetailMat, 0, topFrameTopY - 2.4, capD / 2 - 4);
    } else {
      for (const sx of [-1, 1]) {
        const ox = sx * (halfOuterW - 13.5);
        const cx = sx * 9.5;
        for (const bz of [-capD / 2 + 12, 0, capD / 2 - 12]) {
          addFastener(topCapGroup, ox, topFrameTopY + 5.6, bz, 'y', 'm4');
          addFastener(topCapGroup, cx, topFrameTopY + 5.6, bz, 'y', 'm4');
        }
      }
    }

    if (params.topStyle === 'dual-120mm-fans') {
      const ringGeom = track(new THREE.TorusGeometry(55.5, 2.2, 14, 40));
      const hubGeom = track(new THREE.CylinderGeometry(18, 18, 14, 24));
      const bladeGeom = track(rbox(36, 2.0, 11.5, 0.8, 2));
      for (const sx of [-1, 1]) {
        const fx = sx * ((halfOuterW - 2.5) / 2);
        const trimRing = new THREE.Mesh(ringGeom, gunmetalMat);
        trimRing.position.set(fx, topFrameTopY + 5.1, 0);
        trimRing.rotation.x = Math.PI / 2;
        trimRing.userData.excludeFromStl = true;
        topCapGroup.add(trimRing);

        for (const dx of [-52.5, 52.5]) {
          for (const dz of [-52.5, 52.5]) {
            addFastener(topCapGroup, fx + dx, topFrameTopY + 5.6, dz, 'y', 'm4');
          }
        }

        const fanGroup = new THREE.Group();
        fanGroup.position.set(fx, topFrameTopY - 6, 0);
        const hub = new THREE.Mesh(hubGeom, fanDarkMat);
        hub.userData.excludeFromStl = true;
        fanGroup.add(hub);
        const hubDot = new THREE.Mesh(track(new THREE.CylinderGeometry(5.0, 5.0, 14.6, 20)), accentMat);
        hubDot.userData.excludeFromStl = true;
        fanGroup.add(hubDot);
        for (let b = 0; b < 7; b++) {
          const ang = (b / 7) * Math.PI * 2;
          const bl = new THREE.Mesh(bladeGeom, fanDarkMat);
          bl.position.set(Math.cos(ang) * 34, 0, Math.sin(ang) * 34);
          bl.rotation.set(0.35, -ang, 0);
          bl.userData.excludeFromStl = true;
          fanGroup.add(bl);
        }
        topCapGroup.add(fanGroup);
      }
    }
  }

  if (params.includeCarryHandles) {
    const handleLen = Math.min(sol.outerDepthMm - 42, 210);
    const handleGeom = track(createSculptedHandleGeometry(handleLen, 22, 13.5));
    const handleDoveGeom = isSlotFit ? track(createDovetailPrism(handleLen - 22, 10.5, 7.5, 5.5)) : null;

    for (const sx of [-1, 1]) {
      const hx = sx * (halfOuterW - 12);
      const hMesh = new THREE.Mesh(handleGeom, frameMat);
      hMesh.position.set(hx, topFrameTopY + 3.2, 0);
      hMesh.castShadow = true;
      hMesh.receiveShadow = true;
      topCapGroup.add(hMesh);

      addMesh(topCapGroup, rbox(7.5, 2.0, handleLen - 54, 0.9, 3), gunmetalMat, hx, topFrameTopY + 27.4, 0, 0, 0, true);
      addMesh(topCapGroup, rbox(6.8, 2.6, handleLen - 64, 1.2, 3), accentMat, hx, topFrameTopY + 15.2, 0);

      if (isSlotFit && handleDoveGeom) {
        // Full-length sliding dovetail rail under each handle (pinned by the 4 shared top corner M5 bolts — 0 extra bolts!)
        const dove = new THREE.Mesh(handleDoveGeom, dovetailMat);
        dove.position.set(hx, topFrameTopY + 0.2, 0);
        topCapGroup.add(dove);
      } else {
        for (const sz of [-1, 1]) {
          const footZ = sz * (handleLen / 2 - 6);
          addFastener(topCapGroup, hx, topFrameTopY + 8.5, footZ, 'y', 'm5');
          addFastener(topCapGroup, sx * (halfOuterW - 4.5), topFrameTopY + 9.0, sz * (handleLen / 2 - 14), 'x', 'm5');
        }
      }
    }
  }

  // 6. Front Hex Security Bezel (Slot-Fit: Bottom Hook-Slots + Dovetail Seam + ONLY 2 Top Captive Thumbscrews!)
  if (params.includeFrontBezel) {
    for (let mIdx = 0; mIdx < sol.verticalModules; mIdx++) {
      const cy = railStartY + mIdx * modH + modH / 2;
      const leftBezelGeom = track(createFrontBezelHalfGeometry('left', halfOuterW - 3, modH - 2.0, isSlotFit));
      const rightBezelGeom = track(createFrontBezelHalfGeometry('right', halfOuterW - 3, modH - 2.0, isSlotFit));

      const lb = new THREE.Mesh(leftBezelGeom, frameMat);
      lb.position.set(0, cy, halfD + 5.5);
      lb.castShadow = true;
      lb.receiveShadow = true;
      frontBezelGroup.add(lb);

      const rb = new THREE.Mesh(rightBezelGeom, frameMat);
      rb.position.set(0, cy, halfD + 5.5);
      rb.castShadow = true;
      rb.receiveShadow = true;
      frontBezelGroup.add(rb);

      if (!isSlotFit) {
        for (const dy of [-(modH - 2) / 2 + 10, (modH - 2) / 2 - 10]) {
          addFastener(frontBezelGroup, -7, cy + dy, halfD + 13.0, 'z', 'm4');
          addFastener(frontBezelGroup, 7, cy + dy, halfD + 13.0, 'z', 'm4');
        }
      }
    }
    const totalBezelH = sol.railZoneHeightMm - 10;
    const midBezelY = railStartY + sol.railZoneHeightMm / 2;
    addMesh(frontBezelGroup, rbox(6.2, totalBezelH, 3.8, 2.2, 4), accentMat, -halfOuterW + 13, midBezelY, halfD + 12.2);
    addMesh(frontBezelGroup, rbox(4.6, totalBezelH, 2.6, 1.6, 4), gunmetalMat, halfOuterW - 11, midBezelY, halfD + 12.0, 0, 0, true);
    addMesh(frontBezelGroup, rbox(4.2, totalBezelH, 2.2, 1.2, 3), gunmetalMat, 0, midBezelY, halfD + 12.0, 0, 0, true);
    addMesh(frontBezelGroup, rbox(22, totalBezelH, 3.8, 1.4, 3), isSlotFit ? dovetailMat : frameMat, 0, midBezelY, halfD + 3.4);

    if (isSlotFit) {
      // Bottom drop-in hook tabs + ONLY 2 Top Captive Thumbscrews!
      for (const sx of [-1, 1]) {
        addMesh(frontBezelGroup, rbox(18, 6.0, 8.0, 1.2, 2), dovetailMat, sx * (halfOuterW - 24), railStartY + 1.0, halfD + 2.0);
        addFastener(frontBezelGroup, sx * (halfOuterW - 13), railTopY - 12, halfD + 14.5, 'z', 'thumb');
      }
    } else {
      for (const sx of [-1, 1]) {
        for (const sy of [railStartY + 12, railTopY - 12]) {
          addFastener(frontBezelGroup, sx * (halfOuterW - 13), sy, halfD + 14.5, 'z', 'thumb');
        }
      }
    }
  }

  // 7. Rear Mean Well PSU Cradle Brackets (Slot-Fit: Rear Dovetail Track + Just 1 M5 Lock Bolt per bracket!)
  if (params.includeRearPsuBracket) {
    const psuY = footH + 46;
    const psuZ = -halfD - 18;
    for (const sx of [-1, 1]) {
      addMesh(rearPsuGroup, rbox(14, 48, 36, 4.0, 4), frameMat, sx * 102, psuY, -halfD - 16);
      addMesh(rearPsuGroup, rbox(14.6, 4.2, 24, 1.8, 3), accentMat, sx * 102, psuY + 22, -halfD - 16);

      if (isSlotFit) {
        addMesh(rearPsuGroup, createDovetailPrism(44, 9.0, 12.5, 6.0), dovetailMat, sx * 102, psuY, -halfD + 1.0, Math.PI / 2, 0);
        addFastener(rearPsuGroup, sx * 102, psuY + 10, -halfD - 34.4, 'z', 'm5');
      } else {
        for (const dy of [-12, 10]) {
          addFastener(rearPsuGroup, sx * 102, psuY + dy, -halfD - 34.4, 'z', 'm5');
        }
      }
      for (const dz of [-10, -24]) {
        addFastener(rearPsuGroup, sx * 109.2, psuY + 6, -halfD + dz, 'x', 'm4');
      }
    }
    addMesh(rearPsuGroup, rbox(212, 108, 30, 3.5, 4), gunmetalMat, 0, psuY + 18, psuZ, 0, 0, true);
    addMesh(rearPsuGroup, rbox(180, 14, 16, 3.0, 3), rubberMat, 0, psuY + 74, psuZ, 0, 0, true);
  }

  // 8. Installed 12" Rack Gear Context
  if (params.populatePreset !== 'empty-frame') {
    const mountBitaxe1uSixAtU = (startU: number) => {
      const bitaxeParams = {
        ...DEFAULT_BITAXE_RACK_PARAMS,
        rackPreset: '12inch' as const,
        rackHeightU: 1 as const,
        doubleStack: false,
        layout: '3x2' as const,
        populatedBoards: 6,
        boardColorPattern: '3w-3b' as const,
      };
      const bitaxeSol = solveRackLayout(bitaxeParams);
      const assembled = buildBitaxeRackAssembly(bitaxeParams, bitaxeSol, params.finish);
      assembled.rackRailsGroup.visible = false;
      const faceT = bitaxeParams.wallThicknessMm + 0.8;
      assembled.root.position.set(0, railStartY + startU * 44.45 + 0.4, halfD - bitaxeSol.trayDepthMm / 2 + faceT);
      assembled.root.traverse((obj) => {
        obj.userData.excludeFromStl = true;
      });
      gearGroup.add(assembled.root);
      childDisposables.push(assembled.dispose);

      for (const sx of [-1, 1]) {
        for (const uOff of [6.35, 38.1]) {
          addFastener(gearGroup, sx * (sol.railHolePitchMm / 2), railStartY + startU * 44.45 + uOff, halfD + faceT + 0.6, 'z', 'm5');
        }
      }
    };

    const mountBitaxe2uAtU = (startU: number, populatedCount = 16) => {
      const bitaxeParams = {
        ...DEFAULT_BITAXE_RACK_PARAMS,
        rackPreset: '12inch' as const,
        rackHeightU: 2 as const,
        doubleStack: true,
        layout: '4x2' as const,
        populatedBoards: populatedCount,
        boardColorPattern: '3w-3b' as const,
      };
      const bitaxeSol = solveRackLayout(bitaxeParams);
      const assembled = buildBitaxeRackAssembly(bitaxeParams, bitaxeSol, params.finish);
      assembled.rackRailsGroup.visible = false;
      const faceT = bitaxeParams.wallThicknessMm + 0.8;
      assembled.root.position.set(0, railStartY + startU * 44.45 + 0.4, halfD - bitaxeSol.trayDepthMm / 2 + faceT);
      assembled.root.traverse((obj) => {
        obj.userData.excludeFromStl = true;
      });
      gearGroup.add(assembled.root);
      childDisposables.push(assembled.dispose);

      for (const sx of [-1, 1]) {
        for (const uOff of [6.35, 44.45 + 38.1]) {
          addFastener(gearGroup, sx * (sol.railHolePitchMm / 2), railStartY + startU * 44.45 + uOff, halfD + faceT + 0.6, 'z', 'm5');
        }
      }
    };

    if (params.populatePreset === 'my-6x-fleet') {
      // Exact purchased fleet: 1U 6-Bay Tray (3 White + 3 Black Gamma 602s) + 5V Bus + Mini PC Head + Switch
      mountBitaxe1uSixAtU(0);

      const pdu = buildMeteredPdu1uMockup(sol, accentCfg.hex, accentCfg.threeHex, disposables, 6);
      pdu.position.set(0, railStartY + 1 * 44.45 + 0.5, halfD);
      gearGroup.add(pdu);

      const node = buildMiniPcNodeShelfMockup(sol, accentCfg.hex, accentCfg.threeHex, disposables);
      node.position.set(0, railStartY + 2 * 44.45 + 0.5, halfD);
      gearGroup.add(node);

      const sw = buildSwitch1uMockup(sol, accentCfg.threeHex, disposables);
      sw.position.set(0, railStartY + 3 * 44.45 + 0.5, halfD);
      gearGroup.add(sw);
    } else if (params.populatePreset === 'dual-bitaxe' && params.rackUnits >= 4) {
      mountBitaxe2uAtU(0, 16);
      mountBitaxe2uAtU(2, 16);
      if (params.rackUnits >= 6) {
        const node = buildMiniPcNodeShelfMockup(sol, accentCfg.hex, accentCfg.threeHex, disposables);
        node.position.set(0, railStartY + 4 * 44.45 + 0.5, halfD);
        gearGroup.add(node);

        const sw = buildSwitch1uMockup(sol, accentCfg.threeHex, disposables);
        sw.position.set(0, railStartY + 5 * 44.45 + 0.5, halfD);
        gearGroup.add(sw);
      }
      if (params.rackUnits >= 8) {
        const pdu = buildMeteredPdu1uMockup(sol, accentCfg.hex, accentCfg.threeHex, disposables, 32);
        pdu.position.set(0, railStartY + 6 * 44.45 + 0.5, halfD);
        gearGroup.add(pdu);
      }
    } else {
      mountBitaxe2uAtU(0, 16);
      if (params.rackUnits === 4) {
        const node = buildMiniPcNodeShelfMockup(sol, accentCfg.hex, accentCfg.threeHex, disposables);
        node.position.set(0, railStartY + 2 * 44.45 + 0.5, halfD);
        gearGroup.add(node);

        const sw = buildSwitch1uMockup(sol, accentCfg.threeHex, disposables);
        sw.position.set(0, railStartY + 3 * 44.45 + 0.5, halfD);
        gearGroup.add(sw);
      } else {
        const pdu = buildMeteredPdu1uMockup(sol, accentCfg.hex, accentCfg.threeHex, disposables, 16);
        pdu.position.set(0, railStartY + 2 * 44.45 + 0.5, halfD);
        gearGroup.add(pdu);

        const node = buildMiniPcNodeShelfMockup(sol, accentCfg.hex, accentCfg.threeHex, disposables);
        node.position.set(0, railStartY + 3 * 44.45 + 0.5, halfD);
        gearGroup.add(node);

        const sw = buildSwitch1uMockup(sol, accentCfg.threeHex, disposables);
        sw.position.set(0, railStartY + 4 * 44.45 + 0.5, halfD);
        gearGroup.add(sw);

        if (params.rackUnits >= 8) {
          mountBitaxe2uAtU(5, 8);
        }
      }
    }
  }

  rackAssemblyGroup.add(
    feetGroup,
    baseFrameGroup,
    postsGroup,
    leftSideGroup,
    rightSideGroup,
    topFrameGroup,
    topCapGroup,
    frontBezelGroup,
    rearPsuGroup,
    gearGroup,
  );
  root.add(rackAssemblyGroup);

  // 9. Prusa CORE One 250 × 220 mm PEI Build Plate Verification Layout
  const coreOneBedGroup = new THREE.Group();
  coreOneBedGroup.visible = false;

  const peiTex = createCoreOnePeiTexture(accentCfg.hex, isSlotFit, sol.totalStructuralScrews);
  disposables.push(peiTex);
  const peiMat = new THREE.MeshStandardMaterial({ map: peiTex, roughness: 0.52, metalness: 0.16 });
  const sheetEdgeMat = new THREE.MeshStandardMaterial({ color: 0x2b313c, roughness: 0.35, metalness: 0.78 });
  disposables.push(peiMat, sheetEdgeMat);

  const sheetBase = new THREE.Mesh(
    track(rbox(PRUSA_CORE_ONE_BED.xMm, 2.0, PRUSA_CORE_ONE_BED.yMm, 0.8, 2)),
    sheetEdgeMat,
  );
  sheetBase.position.set(0, -1.0, 0);
  sheetBase.receiveShadow = true;
  coreOneBedGroup.add(sheetBase);

  const sheetTop = new THREE.Mesh(
    track(new THREE.PlaneGeometry(PRUSA_CORE_ONE_BED.xMm, PRUSA_CORE_ONE_BED.yMm)),
    peiMat,
  );
  sheetTop.rotation.x = -Math.PI / 2;
  sheetTop.position.set(0, 0.05, 0);
  sheetTop.receiveShadow = true;
  coreOneBedGroup.add(sheetTop);

  const sampleRail = buildFlatPrintableRackPart('side-rail', params, sol);
  sampleRail.group.position.set(0, 0.2, -84);
  coreOneBedGroup.add(sampleRail.group);
  childDisposables.push(sampleRail.dispose);

  const samplePost1 = buildFlatPrintableRackPart('corner-post', params, sol);
  samplePost1.group.position.set(-22, 0.2, -50);
  coreOneBedGroup.add(samplePost1.group);
  childDisposables.push(samplePost1.dispose);

  const samplePost2 = buildFlatPrintableRackPart('corner-post', params, sol);
  samplePost2.group.position.set(-22, 0.2, -18);
  coreOneBedGroup.add(samplePost2.group);
  childDisposables.push(samplePost2.dispose);

  const sampleCrossbar = buildFlatPrintableRackPart('width-crossbar', params, sol);
  sampleCrossbar.group.position.set(-24, 0.2, 18);
  coreOneBedGroup.add(sampleCrossbar.group);
  childDisposables.push(sampleCrossbar.dispose);

  const sampleTrim = buildFlatPrintableRackPart('accent-trim', params, sol);
  sampleTrim.group.position.set(-14, 0.2, 66);
  coreOneBedGroup.add(sampleTrim.group);
  childDisposables.push(sampleTrim.dispose);

  root.add(coreOneBedGroup);

  return {
    root,
    rackAssemblyGroup,
    postsGroup,
    baseFrameGroup,
    topFrameGroup,
    leftSideGroup,
    rightSideGroup,
    topCapGroup,
    frontBezelGroup,
    feetGroup,
    rearPsuGroup,
    gearGroup,
    coreOneBedGroup,
    dispose: () => {
      for (const fn of childDisposables) fn();
      for (const d of disposables) d.dispose();
    },
  };
}
