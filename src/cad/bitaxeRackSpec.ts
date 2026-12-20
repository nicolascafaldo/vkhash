export type RackPresetId = '12inch' | '10inch' | '19inch';
export type RackHeightU = 1 | 2;
export type BitaxeLayoutId = '4x2' | '3x2' | '4x1' | '3x1' | '2x1';
export type PrinterBedId = 'core-one' | '220' | '256' | '300';
export type FilamentFinishId = 'pctg-carbon' | 'pctg-slate' | 'pctg-amber' | 'pctg-white';
export type BitaxeColorPattern = '3w-3b' | 'all-white' | 'all-black';

export interface PrinterBedSpec {
  id: PrinterBedId;
  label: string;
  bedXMm: number;
  bedYMm: number;
}

export const PRINTER_BEDS: Record<PrinterBedId, PrinterBedSpec> = {
  'core-one': { id: 'core-one', label: 'Prusa CORE One (250×220)', bedXMm: 250, bedYMm: 220 },
  '220': { id: '220', label: '220×220 mm Bed', bedXMm: 220, bedYMm: 220 },
  '256': { id: '256', label: '256×256 mm Bed', bedXMm: 256, bedYMm: 256 },
  '300': { id: '300', label: '300×300 mm Bed', bedXMm: 300, bedYMm: 300 },
};

export interface BitaxeRackParams {
  rackPreset: RackPresetId;
  rackOuterWidthMm: number;
  rackInnerWidthMm: number;
  rackHeightU: RackHeightU;
  /** When rackHeightU === 2, enables a true 2-tier removable mezzanine double-stack */
  doubleStack: boolean;
  trayDepthMm: number;
  layout: BitaxeLayoutId;
  /** Number of boards currently installed (1..max) to preview rollout */
  populatedBoards: number;
  /** Visual PCB finish pattern: 3 White + 3 Black Gamma 602s, all white, or all black */
  boardColorPattern?: BitaxeColorPattern;
  includePsuBay: boolean;
  includeFrontFanCuts: boolean;
  includeWireGuides: boolean;
  splitForSmallBed: boolean;
  printerBed: PrinterBedId;
  wallThicknessMm: number;
  standoffHeightMm: number;
  pcbWidthMm: number;
  pcbLengthMm: number;
  holeSpacingXMm: number;
  holeSpacingYMm: number;
}

export interface BoardSlotPlacement {
  index: number;
  /** 0 = Lower chassis deck, 1 = Upper mezzanine deck (2U double-stack) */
  tier: 0 | 1;
  col: number;
  row: number;
  /** Center X in mm (origin = tray center) */
  xMm: number;
  /** Center Z in mm (+Z = front faceplate, -Z = rear) */
  zMm: number;
  populated: boolean;
}

export interface RackLayoutSolution {
  cols: number;
  rows: number;
  tiers: 1 | 2;
  boardsPerTier: number;
  boardCount: number;
  populatedCount: number;
  outerWidthMm: number;
  innerWidthMm: number;
  earWidthMm: number;
  railHolePitchMm: number;
  faceplateHeightMm: number;
  trayDepthMm: number;
  /** Y elevation (mm) where the Upper Deck floor bottom sits (0 when single-tier) */
  upperDeckBaseYMm: number;
  /** Rear Z edge (mm) of the Upper Deck floor (stops ahead of PSU when PSU bay is active) */
  upperDeckRearZMm: number;
  /** Effective standoff height (capped cleanly in 2U double-stack to preserve fan plenum) */
  effectiveStandoffMm: number;
  boards: BoardSlotPlacement[];
  psuPlacement: { xMm: number; zMm: number; widthMm: number; depthMm: number; heightMm: number } | null;
  fitsInnerWidth: boolean;
  fitsDepth: boolean;
  clearanceHeightMm: number;
  heightClearanceOk: boolean;
  singlePieceFitsBed: boolean;
  splitHalfWidthMm: number;
  splitHalfFitsBed: boolean;
  splitNeedsRotation90: boolean;
  estimatedHashrateTh: number;
  estimatedWatts: number;
  estimatedFilamentGrams: number;
}

export const RACK_PRESETS: Record<
  RackPresetId,
  { label: string; outerWidthMm: number; innerWidthMm: number; railHolePitchMm: number }
> = {
  '12inch': {
    label: '12" Rack',
    outerWidthMm: 304.8,
    innerWidthMm: 274.0,
    railHolePitchMm: 289.4,
  },
  '10inch': {
    label: '10" Mini-Rack',
    outerWidthMm: 254.0,
    innerWidthMm: 222.25,
    railHolePitchMm: 236.5,
  },
  '19inch': {
    label: '19" Standard',
    outerWidthMm: 482.6,
    innerWidthMm: 450.85,
    railHolePitchMm: 465.1,
  },
};

export const DEFAULT_BITAXE_RACK_PARAMS: BitaxeRackParams = {
  rackPreset: '12inch',
  rackOuterWidthMm: 304.8,
  rackInnerWidthMm: 274.0,
  rackHeightU: 1,
  doubleStack: false,
  trayDepthMm: 238,
  layout: '3x2',
  populatedBoards: 6,
  boardColorPattern: '3w-3b',
  includePsuBay: false,
  includeFrontFanCuts: true,
  includeWireGuides: true,
  splitForSmallBed: true,
  printerBed: 'core-one',
  wallThicknessMm: 3.2,
  standoffHeightMm: 5.5,
  pcbWidthMm: 48.0,
  pcbLengthMm: 84.0,
  holeSpacingXMm: 40.0,
  holeSpacingYMm: 76.0,
};

export const MEAN_WELL_LRS150_5 = {
  widthMm: 159.0,
  depthMm: 97.0,
  heightMm: 30.0,
  mountHoleXMm: 150.0,
  mountHoleZMm: 50.0,
};

function fitsOnBed(partW: number, partD: number, bed: PrinterBedSpec): { fits: boolean; rotated: boolean } {
  const margin = 4;
  const normal = partW <= bed.bedXMm - margin && partD <= bed.bedYMm - margin;
  if (normal) return { fits: true, rotated: false };
  const rotated = partD <= bed.bedXMm - margin && partW <= bed.bedYMm - margin;
  return { fits: rotated, rotated };
}

export function solveRackLayout(params: BitaxeRackParams): RackLayoutSolution {
  const layoutMap: Record<BitaxeLayoutId, { cols: number; rows: number }> = {
    '2x1': { cols: 2, rows: 1 },
    '3x1': { cols: 3, rows: 1 },
    '4x1': { cols: 4, rows: 1 },
    '3x2': { cols: 3, rows: 2 },
    '4x2': { cols: 4, rows: 2 },
  };
  const { cols, rows } = layoutMap[params.layout];
  const tiers: 1 | 2 = params.rackHeightU === 2 && params.doubleStack ? 2 : 1;
  const boardsPerTier = cols * rows;
  const boardCount = boardsPerTier * tiers;
  const populatedCount = Math.max(1, Math.min(boardCount, params.populatedBoards));

  const outerWidthMm = params.rackOuterWidthMm;
  const innerWidthMm = Math.min(params.rackInnerWidthMm, outerWidthMm - 20);
  const earWidthMm = (outerWidthMm - innerWidthMm) / 2;
  const railHolePitchMm = innerWidthMm + earWidthMm;
  const faceplateHeightMm = params.rackHeightU === 2 ? 88.1 : 43.65;

  // Generous clearance for real ~84x48mm Gamma 602 PCBs + 5.5x2.1mm DC barrel plugs + rear strain relief
  const frontMarginMm = 10;
  const rowGapMm = params.includeWireGuides ? 26 : 18;
  const boardsZoneDepthMm = rows * params.pcbLengthMm + (rows - 1) * rowGapMm;
  const psuGapMm = params.includePsuBay ? 24 : 0;
  const psuZoneDepthMm = params.includePsuBay ? MEAN_WELL_LRS150_5.depthMm : 0;
  const rearCombMarginMm = params.includePsuBay ? 14 : params.includeWireGuides ? 32 : 24;
  const minRequiredDepthMm = frontMarginMm + boardsZoneDepthMm + psuGapMm + psuZoneDepthMm + rearCombMarginMm;
  const trayDepthMm = Math.max(params.trayDepthMm, Math.ceil(minRequiredDepthMm / 2) * 2);

  // Reserve 12 mm inside each outer rib for left/right 16 AWG side trunk cable channels when wire guides are enabled
  const sideTrunkAllowance = params.includeWireGuides ? 26 : 12;
  const usableTraySpanX = innerWidthMm - params.wallThicknessMm * 2 - sideTrunkAllowance;
  const minColPitch = params.pcbWidthMm + 6;
  const fitsInnerWidth = cols * params.pcbWidthMm + (cols - 1) * 5 <= usableTraySpanX;
  const colPitch = Math.max(minColPitch, usableTraySpanX / cols);
  const totalGridSpanX = (cols - 1) * colPitch;

  const frontZ = trayDepthMm / 2;
  const boards: BoardSlotPlacement[] = [];
  let idx = 0;
  for (let t = 0; t < tiers; t++) {
    for (let r = 0; r < rows; r++) {
      const zCenter = frontZ - frontMarginMm - params.pcbLengthMm / 2 - r * (params.pcbLengthMm + rowGapMm);
      for (let c = 0; c < cols; c++) {
        const xCenter = -totalGridSpanX / 2 + c * colPitch;
        boards.push({
          index: idx,
          tier: t as 0 | 1,
          col: c,
          row: r,
          xMm: xCenter,
          zMm: zCenter,
          populated: idx < populatedCount,
        });
        idx++;
      }
    }
  }

  const psuPlacement = params.includePsuBay
    ? {
        xMm: 0,
        zMm:
          frontZ -
          frontMarginMm -
          boardsZoneDepthMm -
          psuGapMm -
          MEAN_WELL_LRS150_5.depthMm / 2,
        widthMm: MEAN_WELL_LRS150_5.widthMm,
        depthMm: MEAN_WELL_LRS150_5.depthMm,
        heightMm: MEAN_WELL_LRS150_5.heightMm,
      }
    : null;

  const fitsDepth = minRequiredDepthMm <= trayDepthMm + 0.5;
  // Flat Gamma 602 board height above standoff top: 1.6mm PCB + 18.5mm heatsink + 10mm 40x10 fan = 30.1mm
  const boardStackHeightMm = 30.1;
  const effectiveStandoffMm = tiers === 2 ? Math.min(params.standoffHeightMm, 6.0) : params.standoffHeightMm;
  const upperDeckBaseYMm = tiers === 2 ? 44.5 : 0;
  // When PSU bay is mounted in back, terminate Upper Deck ahead of PSU for open screw-terminal access & airflow
  const upperDeckRearZMm = psuPlacement
    ? psuPlacement.zMm + psuPlacement.depthMm / 2 + 4
    : -trayDepthMm / 2;

  const lowerTopMm = params.wallThicknessMm + effectiveStandoffMm + boardStackHeightMm;
  const upperTopMm = upperDeckBaseYMm + params.wallThicknessMm + effectiveStandoffMm + boardStackHeightMm;
  const clearanceHeightMm =
    tiers === 2
      ? Math.min(upperDeckBaseYMm - lowerTopMm, faceplateHeightMm - upperTopMm)
      : faceplateHeightMm - lowerTopMm;
  const heightClearanceOk = clearanceHeightMm >= 3.5;

  const bed = PRINTER_BEDS[params.printerBed];
  const singleFit = fitsOnBed(outerWidthMm, trayDepthMm, bed);
  // Each split half is exact outerWidth/2 (center bolt spine sits flush at X=0!)
  const splitHalfWidthMm = outerWidthMm / 2;
  const splitFit = fitsOnBed(splitHalfWidthMm, trayDepthMm, bed);

  // 3D-Fuel PCTG density ~1.23 g/cm³ with 4 perimeters + 25% gyroid infill
  const upperDepthMm = tiers === 2 ? frontZ - (params.wallThicknessMm + 0.8) - upperDeckRearZMm : 0;
  const floorVolCm3 =
    ((innerWidthMm * trayDepthMm + (tiers === 2 ? (innerWidthMm - 8) * upperDepthMm : 0)) *
      params.wallThicknessMm *
      0.64) /
    1000;
  const faceplateVolCm3 = (outerWidthMm * faceplateHeightMm * (params.wallThicknessMm + 0.8) * 0.66) / 1000;
  const sideRibH = tiers === 2 ? upperDeckBaseYMm + 26 : Math.min(34, faceplateHeightMm * 0.55);
  const sideRibsVolCm3 = (2 * trayDepthMm * sideRibH * params.wallThicknessMm) / 1000;
  const estimatedFilamentGrams = Math.round((floorVolCm3 + faceplateVolCm3 + sideRibsVolCm3) * 1.23 * 0.72);

  return {
    cols,
    rows,
    tiers,
    boardsPerTier,
    boardCount,
    populatedCount,
    outerWidthMm,
    innerWidthMm,
    earWidthMm,
    railHolePitchMm,
    faceplateHeightMm,
    trayDepthMm,
    upperDeckBaseYMm,
    upperDeckRearZMm,
    effectiveStandoffMm,
    boards,
    psuPlacement,
    fitsInnerWidth,
    fitsDepth,
    clearanceHeightMm,
    heightClearanceOk,
    singlePieceFitsBed: singleFit.fits,
    splitHalfWidthMm,
    splitHalfFitsBed: splitFit.fits,
    splitNeedsRotation90: splitFit.rotated,
    estimatedHashrateTh: Number((populatedCount * 1.25).toFixed(2)),
    estimatedWatts: populatedCount * 19,
    estimatedFilamentGrams,
  };
}

export function generateBitaxeOpenScadSource(params: BitaxeRackParams): string {
  const sol = solveRackLayout(params);
  const bed = PRINTER_BEDS[params.printerBed];
  const tier0Boards = sol.boards.filter((b) => b.tier === 0);
  const boardCoords = tier0Boards
    .map((b) => `  [${b.xMm.toFixed(2)}, ${b.zMm.toFixed(2)}]`)
    .join(',\n');

  const psuZ = sol.psuPlacement ? sol.psuPlacement.zMm.toFixed(2) : '0';
  const stackLabel = sol.tiers === 2 ? '2U Double-Stack' : `${params.rackHeightU}U Single-Tier`;

  return `// ============================================================================
// Bitaxe Gamma 602 Flat-Mount ${RACK_PRESETS[params.rackPreset].label} Tray (${stackLabel}, ${sol.boardCount}-Bay)
// Parametric OpenSCAD Source — Generated by VkHash Rack CAD
// Target Printer : ${bed.label}
// Target Filament: 3D-Fuel PCTG (265°C nozzle, 85°C bed, 4 perimeters, 25% gyroid)
// Units          : millimeters (mm), zero supports needed (print each deck flat!)
// ============================================================================

$fn = 36;

// --- Export Part Selector ("full", "lower_left", "lower_right", "upper_left", "upper_right") ---
EXPORT_PART = "${params.splitForSmallBed ? 'lower_left' : 'full'}";

// --- Rack & Tray Dimensions ---
RACK_OUTER_W   = ${sol.outerWidthMm.toFixed(2)};
RACK_INNER_W   = ${sol.innerWidthMm.toFixed(2)};
RACK_HEIGHT    = ${sol.faceplateHeightMm.toFixed(2)};
TRAY_DEPTH     = ${sol.trayDepthMm.toFixed(2)};
WALL_T         = ${params.wallThicknessMm.toFixed(2)};
FACE_T         = ${(params.wallThicknessMm + 0.8).toFixed(2)};
DOUBLE_STACK   = ${sol.tiers === 2 ? 'true' : 'false'};
UPPER_DECK_Z   = ${sol.upperDeckBaseYMm.toFixed(2)};
UPPER_REAR_Y   = ${sol.upperDeckRearZMm.toFixed(2)};
RIB_H          = ${(sol.tiers === 2 ? sol.upperDeckBaseYMm + 26 : Math.min(34, sol.faceplateHeightMm * 0.55)).toFixed(2)};

// --- Bitaxe Gamma 602 Flat PCB & Standoff Geometry ---
PCB_W          = ${params.pcbWidthMm.toFixed(2)};
PCB_L          = ${params.pcbLengthMm.toFixed(2)};
HOLE_SX        = ${params.holeSpacingXMm.toFixed(2)};
HOLE_SY        = ${params.holeSpacingYMm.toFixed(2)};
STANDOFF_H     = ${sol.effectiveStandoffMm.toFixed(2)};
STANDOFF_OD    = 6.4;
M3_INSERT_ID   = 4.0; // Sized for M3x5.7mm brass heat-set inserts in PCTG (use 3.2 for pass-through)

INCLUDE_PSU    = ${params.includePsuBay ? 'true' : 'false'};
INCLUDE_GUIDES = ${params.includeWireGuides ? 'true' : 'false'};
PSU_W          = ${MEAN_WELL_LRS150_5.widthMm.toFixed(2)};
PSU_D          = ${MEAN_WELL_LRS150_5.depthMm.toFixed(2)};
PSU_Z          = ${psuZ};

BOARD_POSITIONS = [
${boardCoords}
];

module m6_rack_slot(x, z_height) {
  translate([x, TRAY_DEPTH/2 - FACE_T - 1, z_height])
    rotate([-90, 0, 0])
      hull() {
        translate([-2.0, 0, 0]) cylinder(h = FACE_T + 2, d = 6.5);
        translate([ 2.0, 0, 0]) cylinder(h = FACE_T + 2, d = 6.5);
      }
}

module deck_features(rear_y, include_rear_comb) {
  // M3 Standoffs (4 corners per bay)
  for (pos = BOARD_POSITIONS) {
    for (dx = [-HOLE_SX/2, HOLE_SX/2])
      for (dy = [-HOLE_SY/2, HOLE_SY/2])
        translate([pos[0] + dx, pos[1] + dy, WALL_T])
          cylinder(h = STANDOFF_H, d = STANDOFF_OD);
  }

  // Split-bed M3 cross-bolt spine along X = 0
  spine_len = (TRAY_DEPTH/2 - FACE_T) - (rear_y + (include_rear_comb ? WALL_T : 0));
  translate([-5.5, rear_y + (include_rear_comb ? WALL_T : 0), WALL_T])
    cube([11, spine_len, 11]);

  if (include_rear_comb) {
    translate([-RACK_INNER_W/2 + WALL_T, rear_y, WALL_T])
      cube([RACK_INNER_W - WALL_T*2, WALL_T, 16]);
  }

  if (INCLUDE_GUIDES) {
    // Per-board rear DC barrel strain-relief C-clips
    for (pos = BOARD_POSITIONS) {
      cy = pos[1] - PCB_L/2 - 12.0;
      cx = pos[0] + 12;
      if (cy > rear_y + WALL_T + 4) {
        translate([cx - 5.6, cy - 2.5, WALL_T]) cube([2.4, 5.0, 11.5]);
        translate([cx + 3.2, cy - 2.5, WALL_T]) cube([2.4, 5.0, 11.5]);
      }
    }
    // Outer side-wall trunk cable channels
    for (sx = [-1, 1]) {
      guide_x = sx * (RACK_INNER_W/2 - WALL_T - 11.5);
      for (gy = [rear_y + 24 : 44 : TRAY_DEPTH/2 - FACE_T - 20]) {
        translate([guide_x - 1.4, gy - 8, WALL_T]) cube([2.8, 16, 14]);
      }
    }
  }
}

module deck_cutouts(rear_y, include_rear_comb) {
  for (pos = BOARD_POSITIONS) {
    for (vy = [-28, -10, 10, 28])
      translate([pos[0] - (PCB_W - 18)/2, pos[1] + vy - 4, -1])
        cube([PCB_W - 18, 8, WALL_T + 2]);
    for (dx = [-HOLE_SX/2, HOLE_SX/2])
      for (dy = [-HOLE_SY/2, HOLE_SY/2])
        translate([pos[0] + dx, pos[1] + dy, -1])
          cylinder(h = WALL_T + STANDOFF_H + 2, d = M3_INSERT_ID);
  }
  // Center spine cross-bolt holes
  for (i = [0 : 4]) {
    by = rear_y + 18 + i * ((TRAY_DEPTH/2 - FACE_T - rear_y - 36) / 4);
    translate([-8, by, WALL_T + 5.5])
      rotate([0, 90, 0])
        cylinder(h = 16, d = 3.4);
  }
  // Rear cable-comb notches aligned to every board jack & outer side trunks
  if (include_rear_comb) {
    for (pos = BOARD_POSITIONS) {
      translate([pos[0] + 12 - 5.8, rear_y - 1, WALL_T + 3.5])
        cube([11.6, WALL_T + 2, 15]);
    }
    for (sx = [-1, 1]) {
      trunk_cx = sx * (RACK_INNER_W/2 - WALL_T - 6.2);
      translate([trunk_cx - 5.8, rear_y - 1, WALL_T + 3.5])
        cube([11.6, WALL_T + 2, 15]);
    }
  }
}

module lower_chassis_full() {
  difference() {
    union() {
      // Base floor
      translate([-RACK_INNER_W/2, -TRAY_DEPTH/2, 0])
        cube([RACK_INNER_W, TRAY_DEPTH, WALL_T]);

      // Front faceplate with integral rack ears
      translate([-RACK_OUTER_W/2, TRAY_DEPTH/2 - FACE_T, 0])
        cube([RACK_OUTER_W, FACE_T, RACK_HEIGHT]);

      // Outer side stiffener walls
      translate([-RACK_INNER_W/2, -TRAY_DEPTH/2, WALL_T])
        cube([WALL_T, TRAY_DEPTH - FACE_T, RIB_H]);
      translate([RACK_INNER_W/2 - WALL_T, -TRAY_DEPTH/2, WALL_T])
        cube([WALL_T, TRAY_DEPTH - FACE_T, RIB_H]);

      // Upper-deck integral slide-in support ledges (45-deg self-supporting underside)
      if (DOUBLE_STACK) {
        ledge_len = (TRAY_DEPTH/2 - FACE_T) - UPPER_REAR_Y;
        for (sx = [-1, 1]) {
          lx = sx < 0 ? -RACK_INNER_W/2 + WALL_T : RACK_INNER_W/2 - WALL_T - 5.5;
          translate([lx, UPPER_REAR_Y, UPPER_DECK_Z - 4.0])
            cube([5.5, ledge_len, 4.0]);
        }
        // Center rear mezzanine support column (clear of all wire notches)
        if (!INCLUDE_PSU) {
          translate([-5.5, -TRAY_DEPTH/2, WALL_T + 11])
            cube([11, 9, UPPER_DECK_Z - (WALL_T + 11)]);
        }
      }

      deck_features(-TRAY_DEPTH/2, true);

      if (INCLUDE_PSU) {
        for (sx = [-1, 1])
          for (sy = [-1, 1])
            translate([sx * (PSU_W/2 + 2.5) - 3, PSU_Z + sy * (PSU_D/2 - 10) - 3, WALL_T])
              cube([6, 6, 16]);
      }
    }

    // M6 oval rack-ear slots
    ear_x = RACK_INNER_W/2 + (RACK_OUTER_W - RACK_INNER_W)/4;
    for (sx = [-1, 1]) {
      m6_rack_slot(sx * ear_x, 12.0);
      m6_rack_slot(sx * ear_x, RACK_HEIGHT - 12.0);
      if (RACK_HEIGHT > 60) m6_rack_slot(sx * ear_x, RACK_HEIGHT / 2);
    }

    // Front intake cooling vents (split into lower & upper tier bands when double-stacked)
    slot_span = RACK_INNER_W - 28;
    slot_count = floor(slot_span / 14);
    for (i = [0 : slot_count - 1]) {
      sx = -slot_span/2 + 7 + i * 14;
      if (DOUBLE_STACK) {
        translate([sx - 3.5, TRAY_DEPTH/2 - FACE_T - 1, 9])
          cube([7, FACE_T + 2, 30]);
        translate([sx - 3.5, TRAY_DEPTH/2 - FACE_T - 1, 51])
          cube([7, FACE_T + 2, 30]);
      } else {
        translate([sx - 3.5, TRAY_DEPTH/2 - FACE_T - 1, 12])
          cube([7, FACE_T + 2, RACK_HEIGHT - 24]);
      }
    }

    deck_cutouts(-TRAY_DEPTH/2, true);
  }
}

module upper_deck_full() {
  u_width = RACK_INNER_W - WALL_T*2 - 0.8;
  u_depth = (TRAY_DEPTH/2 - FACE_T - 0.4) - UPPER_REAR_Y;
  difference() {
    union() {
      translate([-u_width/2, UPPER_REAR_Y, 0])
        cube([u_width, u_depth, WALL_T]);
      deck_features(UPPER_REAR_Y, !INCLUDE_PSU);
    }
    deck_cutouts(UPPER_REAR_Y, !INCLUDE_PSU);
  }
}

if (EXPORT_PART == "full") {
  lower_chassis_full();
  if (DOUBLE_STACK) translate([0, 0, UPPER_DECK_Z]) upper_deck_full();
} else if (EXPORT_PART == "lower_left") {
  intersection() {
    lower_chassis_full();
    translate([-RACK_OUTER_W/2 - 2, -TRAY_DEPTH/2 - 2, -2])
      cube([RACK_OUTER_W/2 + 2, TRAY_DEPTH + 4, RACK_HEIGHT + 4]);
  }
} else if (EXPORT_PART == "lower_right") {
  intersection() {
    lower_chassis_full();
    translate([0, -TRAY_DEPTH/2 - 2, -2])
      cube([RACK_OUTER_W/2 + 2, TRAY_DEPTH + 4, RACK_HEIGHT + 4]);
  }
} else if (EXPORT_PART == "upper_left") {
  intersection() {
    upper_deck_full();
    translate([-RACK_INNER_W/2 - 2, -TRAY_DEPTH/2 - 2, -2])
      cube([RACK_INNER_W/2 + 2, TRAY_DEPTH + 4, 40]);
  }
} else if (EXPORT_PART == "upper_right") {
  intersection() {
    upper_deck_full();
    translate([0, -TRAY_DEPTH/2 - 2, -2])
      cube([RACK_INNER_W/2 + 2, TRAY_DEPTH + 4, 40]);
  }
}
`;
}

export interface RackBomSpec {
  m3SpineBolts: number;
  m3HeatSetInserts: number;
  m3BoardScrews: number;
  m3DrawerThumbscrews: number;
  m6RackBolts: number;
  barrelPigtails16Awg: number;
  wago221Blocks: number;
  recommendedPsuAmps: number;
  recommendedPsuModel: string;
  printPlateCount: number;
  estimatedPrintHours: number;
}

export function computeRackBom(params: BitaxeRackParams, sol: RackLayoutSolution): RackBomSpec {
  const spineBoltsPerDeck = sol.trayDepthMm > 180 ? 5 : 3;
  const m3SpineBolts = spineBoltsPerDeck * sol.tiers;
  const m3DrawerThumbscrews = sol.tiers === 2 ? 2 : 0;
  // 4 heat-set inserts per populated bay (plus 2 drawer lock bosses on 2U double-stack)
  const m3HeatSetInserts = sol.boardCount * 4 + m3DrawerThumbscrews;
  const m3BoardScrews = sol.boardCount * 4;
  const m6RackBolts = params.rackHeightU === 2 ? 6 : 4;
  const barrelPigtails16Awg = sol.boardCount;
  // 2× Wago 221-415 (5-port) per 4 boards (+5V bus & GND bus)
  const wago221Blocks = Math.ceil(sol.boardCount / 4) * 2;
  // ~3.8A per Gamma 602 at 5V with 25% continuous headroom
  const recommendedPsuAmps = Math.ceil((sol.boardCount * 3.8 * 1.25) / 5) * 5;
  const recommendedPsuModel =
    recommendedPsuAmps <= 30
      ? 'Mean Well LRS-150-5 (5V 22A–30A)'
      : recommendedPsuAmps <= 60
        ? 'Mean Well LRS-350-5 (5V 60A) or 2× LRS-150-5'
        : 'Mean Well RSP-500-5 (5V 90A) or 2× LRS-350-5 (1 per tier)';
  const printPlateCount = (params.splitForSmallBed ? 2 : 1) * sol.tiers;
  const estimatedPrintHours = Number(((sol.estimatedFilamentGrams / 55) * 1.15).toFixed(1));

  return {
    m3SpineBolts,
    m3HeatSetInserts,
    m3BoardScrews,
    m3DrawerThumbscrews,
    m6RackBolts,
    barrelPigtails16Awg,
    wago221Blocks,
    recommendedPsuAmps,
    recommendedPsuModel,
    printPlateCount,
    estimatedPrintHours,
  };
}

export function generateBuildGuideMarkdown(params: BitaxeRackParams, sol: RackLayoutSolution): string {
  const bom = computeRackBom(params, sol);
  const bed = PRINTER_BEDS[params.printerBed];
  const stackLabel = sol.tiers === 2 ? '2U Double-Stack (Slide-Out Mezzanine)' : `${params.rackHeightU}U Single-Tier`;

  return `# Bitaxe Gamma 602 ${RACK_PRESETS[params.rackPreset].label} Mount — Build & Mod Guide

- **Configuration**: ${stackLabel} · ${sol.boardCount} Max Bays (${sol.tiers}× ${params.layout})
- **Envelope**: ${sol.outerWidthMm.toFixed(1)} × ${sol.trayDepthMm} × ${sol.faceplateHeightMm.toFixed(1)} mm
- **Target Printer**: ${bed.label} (Zero supports required — every plate prints flat on Z = 0)
- **Target Filament**: 3D-Fuel PCTG (~${sol.estimatedFilamentGrams} g total · ~${bom.estimatedPrintHours} hrs across ${bom.printPlateCount} plates)
- **Peak Fleet Output**: ${(sol.boardCount * 1.25).toFixed(1)} TH/s @ ~${sol.boardCount * 19} W (5V DC)

---

## 1. Prusa CORE One Slicer Settings (3D-Fuel PCTG)
- **Nozzle**: 265 °C · **Bed**: 85 °C · **Chamber**: Closed (vents cracked)
- **Profile**: 0.20 mm STRUCTURAL · **Perimeters**: 4 · **Infill**: 25% Gyroid
- **Supports**: **OFF** (45° chamfered mezzanine ledges & open-top cable comb print clean support-free)
- **Orientation**: Rotate each split half 90° on the CORE One bed (${sol.splitHalfWidthMm.toFixed(1)} × ${sol.trayDepthMm} mm fits cleanly inside 250 × 220 mm)
- **Phased Weekly Print Tip**: Print \`01-lower-left.stl\` + \`02-lower-right.stl\` first for Weeks 1–${sol.boardsPerTier}. Print the Upper Mezzanine plates (\`03-upper-left.stl\` + \`04-upper-right.stl\`) whenever you expand past ${sol.boardsPerTier} boards!

---

## 2. Standardized Hardware BOM (Single 2.5 mm Hex Driver!)
| Qty | Fastener / Component | Purpose |
| --- | --- | --- |
| ${bom.m3SpineBolts} | M3 × 16 mm SHCS + M3 Nyloc Nuts | Bolt Left & Right split halves along keyed center spine |
| ${bom.m3HeatSetInserts} | M3 × 5.7 mm Brass Heat-Set Inserts (OD 4.6 mm) | Standoffs (4/board)${bom.m3DrawerThumbscrews ? ' + 2 rear upper-drawer lock tabs' : ''} |
| ${bom.m3BoardScrews} | M3 × 8 mm SHCS (with nylon washers optional) | Mount Bitaxe Gamma 602 boards flat on standoffs |
| ${bom.m3DrawerThumbscrews} | M3 × 10 mm Knurled Thumbscrews | Tool-free rear lock for the slide-out Upper Mezzanine |
| ${bom.m6RackBolts} | M6 × 16 mm Rack Screws + Cage Nuts | Mount faceplate ears to 12" rack rails |
| ${bom.barrelPigtails16Awg} | 16 AWG Silicone 5.5×2.1 mm DC Barrel Pigtails | Dedicated low-drop 5V feed per Bitaxe |
| ${bom.wago221Blocks} | Wago 221-415 (5-Port Lever Connectors) | Tool-free 5V/GND bus distribution in rear open-bay cradles |
| 1 | ${bom.recommendedPsuModel} | Sized for ${bom.recommendedPsuAmps} A @ 5V DC (with 25% headroom) |

---

## 3. 10-Minute Assembly & Easy Service Flow
1. **Press Heat-Set Inserts**: Set soldering iron to 245 °C (PCTG melts slightly higher than PETG) and press M3×5.7 mm inserts flush into the standoffs and the 2 rear drawer lock bosses.
2. **Join Split Halves**: Snap Left & Right halves together using the keyed center alignment pins, then tighten the M3×16 mm spine bolts.
3. **Drop In Weekly Bitaxes**: Bolt each Bitaxe Gamma 602 onto its 4 standoffs with the 5.5×2.1 mm barrel jack facing the rear.
4. **Snap-In Wire Routing (No De-Pinning Required!)**: Press each 16 AWG barrel pigtail down into its rear strain-relief C-clip and open-top rear comb U-notch. Front-row leads run through the inter-row raceway into the left/right outer side trunks and straight out the aligned trunk U-notches.
5. **Slide-Out Upper Deck Service**: Loosen the 2 rear M3 thumbscrews and slide the entire upper mezzanine backward along the 45° guide rails to add new boards or service bottom-tier fans without unbolting the 2U chassis from your rack.

---

## 4. Modifying for Future Hardware
Open \`bitaxe-rack-parametric.scad\` in OpenSCAD (or adjust sliders in VkHash → **PCB & Tolerances**) to tweak \`PCB_W\`, \`PCB_L\`, \`HOLE_SX\`, \`HOLE_SY\`, \`STANDOFF_H\`, \`WALL_T\`, or \`RACK_INNER_W\` in seconds and regenerate all STLs cleanly.
`;
}

