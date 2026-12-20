import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Download,
  Eye,
  FileCode2,
  Layers,
  Package,
  RotateCcw,
  Scissors,
  Sliders,
  Wrench,
} from 'lucide-react';
import {
  buildBitaxeRackAssembly,
  getFinishSwatches,
  type BitaxeRackSceneParts,
} from '../cad/bitaxeRackGeometry';
import {
  computeRackBom,
  DEFAULT_BITAXE_RACK_PARAMS,
  generateBitaxeOpenScadSource,
  generateBuildGuideMarkdown,
  PRINTER_BEDS,
  RACK_PRESETS,
  solveRackLayout,
  type BitaxeLayoutId,
  type BitaxeRackParams,
  type FilamentFinishId,
  type PrinterBedId,
  type RackPresetId,
} from '../cad/bitaxeRackSpec';
import { exportObjectToBinaryStl } from '../cad/stlExporter';
import { buildBinaryTarArchive, triggerFileDownload } from '../utils/tarBuilder';

type DockTab = 'layout' | 'bom' | 'export' | 'dims' | 'view';
type CameraPreset = 'iso' | 'top' | 'front' | 'rear';

const SCENE_SCALE = 0.01; // 1 mm = 0.01 scene units (100 mm = 1.0 unit)

const CAMERA_PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number]; label: string }> = {
  iso: { pos: [3.0, 2.35, 3.1], target: [0, 0.45, 0], label: 'Isometric' },
  top: { pos: [0.01, 4.9, 0.25], target: [0, 0.35, 0], label: 'Top Plan' },
  front: { pos: [0, 0.65, 4.3], target: [0, 0.45, 0], label: 'Front Rack' },
  rear: { pos: [2.3, 1.75, -3.3], target: [0, 0.42, -0.15], label: 'Rear Cable' },
};

const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 20, 128, 128, 122);
    grad.addColorStop(0, 'rgba(2, 6, 14, 0.65)');
    grad.addColorStop(0.65, 'rgba(2, 6, 14, 0.28)');
    grad.addColorStop(1, 'rgba(2, 6, 14, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function BitaxeRackCadView() {
  const [params, setParams] = useState<BitaxeRackParams>(DEFAULT_BITAXE_RACK_PARAMS);
  const [finish, setFinish] = useState<FilamentFinishId>('pctg-carbon');
  const [explodeAmount, setExplodeAmount] = useState<number>(0);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [showMockups, setShowMockups] = useState<boolean>(true);
  const [showWireHarness, setShowWireHarness] = useState<boolean>(true);
  const [showRackRails, setShowRackRails] = useState<boolean>(true);
  const [dockTab, setDockTab] = useState<DockTab>('layout');
  const [dockOpen, setDockOpen] = useState<boolean>(true);
  const [activeCam, setActiveCam] = useState<CameraPreset>('iso');
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  const solution = useMemo(() => solveRackLayout(params), [params]);
  const bom = useMemo(() => computeRackBom(params, solution), [params, solution]);
  const swatches = useMemo(() => getFinishSwatches(), []);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const partsRef = useRef<BitaxeRackSceneParts | null>(null);
  const requestRenderRef = useRef<() => void>(() => {});
  const camTransitionRef = useRef<{ active: boolean; pos: THREE.Vector3; target: THREE.Vector3 }>({
    active: false,
    pos: new THREE.Vector3(...CAMERA_PRESETS.iso.pos),
    target: new THREE.Vector3(...CAMERA_PRESETS.iso.target),
  });
  const explodeTargetRef = useRef<number>(0);
  const explodeCurrentRef = useRef<number>(0);
  const drawerTargetRef = useRef<number>(0);
  const drawerCurrentRef = useRef<number>(0);
  const splitEnabledRef = useRef<boolean>(params.splitForSmallBed);

  useEffect(() => {
    explodeTargetRef.current = explodeAmount;
    drawerTargetRef.current = drawerOpen && solution.tiers === 2 ? 1 : 0;
    splitEnabledRef.current = params.splitForSmallBed;
    requestRenderRef.current();
  }, [explodeAmount, drawerOpen, solution.tiers, params.splitForSmallBed]);

  // Initialize Three.js renderer, studio lighting, environment, and on-demand render loop once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('WebGL is unavailable in this browser context. You can still configure and download STL and OpenSCAD files below.');
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 320);
    renderer.setSize(width, height);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setWebglError('WebGL context lost. Switch tabs or reload to restore 3D preview.');
    };
    const onContextRestored = () => {
      setWebglError(null);
      requestRenderRef.current();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0c111b);
    scene.fog = new THREE.FogExp2(0x0c111b, 0.048);
    sceneRef.current = scene;

    // Procedural RoomEnvironment reflections for brushed aluminum & copper pads
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.05, 60);
    camera.position.set(...CAMERA_PRESETS.iso.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAMERA_PRESETS.iso.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 1.4;
    controls.maxDistance = 12;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.update();

    // 3-Point Warm/Cool Studio Rig + Grounding Contact Plane
    const hemi = new THREE.HemisphereLight(0xcbd5e1, 0x1e293b, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.2);
    keyLight.position.set(4.5, 6.5, 4.2);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 18;
    keyLight.shadow.camera.left = -3.6;
    keyLight.shadow.camera.right = 3.6;
    keyLight.shadow.camera.top = 3.6;
    keyLight.shadow.camera.bottom = -3.6;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.9);
    rimLight.position.set(-4.5, 3.2, -4.0);
    scene.add(rimLight);

    // Subtle CAD millimeter grid (10mm minor / 50mm major) + shadow catcher
    const gridHelper = new THREE.GridHelper(10, 20, 0x334155, 0x1e293b);
    gridHelper.position.y = -0.025;
    scene.add(gridHelper);

    const shadowTex = createContactShadowTexture();
    const contactMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.55,
    });
    const contactGeo = new THREE.PlaneGeometry(5.6, 4.4);
    const contactPlane = new THREE.Mesh(contactGeo, contactMat);
    contactPlane.rotation.x = -Math.PI / 2;
    contactPlane.position.y = -0.015;
    scene.add(contactPlane);

    const floorShadowGeo = new THREE.PlaneGeometry(10, 10);
    const floorShadowMat = new THREE.ShadowMaterial({ opacity: 0.35 });
    const floorShadow = new THREE.Mesh(floorShadowGeo, floorShadowMat);
    floorShadow.rotation.x = -Math.PI / 2;
    floorShadow.position.y = -0.005;
    floorShadow.receiveShadow = true;
    scene.add(floorShadow);

    // On-demand render scheduler with software-WebGL fence pacing
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;
    let lastTime = performance.now();

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const now = performance.now();
        const dt = Math.min((now - lastTime) / 1000, 0.05);
        lastTime = now;

        let needsMoreFrames = false;

        // Smooth camera preset glide
        if (camTransitionRef.current.active) {
          _camGoalPos.copy(camTransitionRef.current.pos);
          _camGoalTarget.copy(camTransitionRef.current.target);
          camera.position.x = THREE.MathUtils.damp(camera.position.x, _camGoalPos.x, 7, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, _camGoalPos.y, 7, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, _camGoalPos.z, 7, dt);
          controls.target.x = THREE.MathUtils.damp(controls.target.x, _camGoalTarget.x, 7, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, _camGoalTarget.y, 7, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, _camGoalTarget.z, 7, dt);
          if (
            camera.position.distanceTo(_camGoalPos) < 0.015 &&
            controls.target.distanceTo(_camGoalTarget) < 0.015
          ) {
            camera.position.copy(_camGoalPos);
            controls.target.copy(_camGoalTarget);
            camTransitionRef.current.active = false;
          } else {
            needsMoreFrames = true;
          }
        }

        // Smooth exploded-view & slide-out upper drawer interpolation
        const expTarget = explodeTargetRef.current;
        if (Math.abs(explodeCurrentRef.current - expTarget) > 0.002) {
          explodeCurrentRef.current = THREE.MathUtils.damp(
            explodeCurrentRef.current,
            expTarget,
            8,
            dt,
          );
          needsMoreFrames = true;
        } else {
          explodeCurrentRef.current = expTarget;
        }

        const drwTarget = drawerTargetRef.current;
        if (Math.abs(drawerCurrentRef.current - drwTarget) > 0.002) {
          drawerCurrentRef.current = THREE.MathUtils.damp(
            drawerCurrentRef.current,
            drwTarget,
            7,
            dt,
          );
          needsMoreFrames = true;
        } else {
          drawerCurrentRef.current = drwTarget;
        }

        const parts = partsRef.current;
        if (parts) {
          const e = explodeCurrentRef.current;
          const d = drawerCurrentRef.current;
          const splitOffset = splitEnabledRef.current ? e * 22 : 0;
          const drawerSlideZ = -d * 135;
          parts.trayLeftHalf.position.x = -splitOffset;
          parts.trayRightHalf.position.x = splitOffset;
          if (parts.tiers === 2) {
            parts.lowerBoardsGroup.position.y = e * 22;
            parts.lowerWiresGroup.position.y = e * 10;
            parts.upperTrayLeftHalf.position.x = -splitOffset;
            parts.upperTrayRightHalf.position.x = splitOffset;
            parts.upperTrayLeftHalf.position.y = parts.upperDeckBaseYMm + e * 54;
            parts.upperTrayRightHalf.position.y = parts.upperDeckBaseYMm + e * 54;
            parts.upperTrayLeftHalf.position.z = drawerSlideZ;
            parts.upperTrayRightHalf.position.z = drawerSlideZ;
            parts.upperBoardsGroup.position.y = parts.upperDeckBaseYMm + e * 84;
            parts.upperBoardsGroup.position.z = drawerSlideZ;
            parts.upperWiresGroup.position.y = parts.upperDeckBaseYMm + e * 68;
            parts.upperWiresGroup.position.z = drawerSlideZ;
          } else {
            parts.lowerBoardsGroup.position.y = e * 52;
            parts.lowerWiresGroup.position.y = e * 24;
          }
          parts.psuGroup.position.y = e * 28;
          parts.rackRailsGroup.position.z = e * 32;
        }

        const controlsMoved = controls.update();
        if (controlsMoved && !isSoftwareGl) {
          needsMoreFrames = true;
        }

        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty || needsMoreFrames) {
            requestRender();
          }
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    requestRenderRef.current = requestRender;

    const onControlStart = () => {
      camTransitionRef.current.active = false;
      requestRender();
    };
    const onControlChange = () => requestRender();
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('change', onControlChange);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(entry.contentRect.width, 320);
        const h = Math.max(entry.contentRect.height, 320);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      }
    });
    resizeObserver.observe(container);

    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('change', onControlChange);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      if (partsRef.current) {
        scene.remove(partsRef.current.root);
        partsRef.current.dispose();
        partsRef.current = null;
      }
      shadowTex.dispose();
      contactMat.dispose();
      contactGeo.dispose();
      floorShadowGeo.dispose();
      floorShadowMat.dispose();
      envRT.dispose();
      renderer.dispose();
      sceneRef.current = null;
    };
  }, []);

  // Rebuild parametric 3D CAD geometry whenever parameters or filament finish change
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (partsRef.current) {
      scene.remove(partsRef.current.root);
      partsRef.current.dispose();
      partsRef.current = null;
    }

    const assembled = buildBitaxeRackAssembly(params, solution, finish);
    assembled.root.scale.setScalar(SCENE_SCALE);
    assembled.boardsGroup.visible = showMockups;
    assembled.wiresGroup.visible = showMockups && showWireHarness;
    assembled.psuGroup.visible = showMockups && params.includePsuBay;
    assembled.rackRailsGroup.visible = showRackRails;

    // Apply current explode & slide-drawer offset immediately so switching params never snaps
    const e = explodeCurrentRef.current;
    const d = drawerCurrentRef.current;
    const splitOffset = params.splitForSmallBed ? e * 22 : 0;
    const drawerSlideZ = -d * 135;
    assembled.trayLeftHalf.position.x = -splitOffset;
    assembled.trayRightHalf.position.x = splitOffset;
    if (assembled.tiers === 2) {
      assembled.lowerBoardsGroup.position.y = e * 22;
      assembled.lowerWiresGroup.position.y = e * 10;
      assembled.upperTrayLeftHalf.position.x = -splitOffset;
      assembled.upperTrayRightHalf.position.x = splitOffset;
      assembled.upperTrayLeftHalf.position.y = assembled.upperDeckBaseYMm + e * 54;
      assembled.upperTrayRightHalf.position.y = assembled.upperDeckBaseYMm + e * 54;
      assembled.upperTrayLeftHalf.position.z = drawerSlideZ;
      assembled.upperTrayRightHalf.position.z = drawerSlideZ;
      assembled.upperBoardsGroup.position.y = assembled.upperDeckBaseYMm + e * 84;
      assembled.upperBoardsGroup.position.z = drawerSlideZ;
      assembled.upperWiresGroup.position.y = assembled.upperDeckBaseYMm + e * 68;
      assembled.upperWiresGroup.position.z = drawerSlideZ;
    } else {
      assembled.lowerBoardsGroup.position.y = e * 52;
      assembled.lowerWiresGroup.position.y = e * 24;
    }
    assembled.psuGroup.position.y = e * 28;
    assembled.rackRailsGroup.position.z = e * 32;

    scene.add(assembled.root);
    partsRef.current = assembled;
    requestRenderRef.current();
  }, [params, solution, finish, showMockups, showWireHarness, showRackRails]);

  const handleSelectPreset = useCallback((presetId: RackPresetId) => {
    const p = RACK_PRESETS[presetId];
    setParams((prev) => ({
      ...prev,
      rackPreset: presetId,
      rackOuterWidthMm: p.outerWidthMm,
      rackInnerWidthMm: p.innerWidthMm,
      layout: presetId === '10inch' ? '2x1' : prev.layout,
    }));
  }, []);

  const handleSelectLayout = useCallback((layout: BitaxeLayoutId) => {
    const perTierMap: Record<BitaxeLayoutId, number> = { '2x1': 2, '3x1': 3, '4x1': 4, '3x2': 6, '4x2': 8 };
    setParams((prev) => {
      const tiers = prev.rackHeightU === 2 && prev.doubleStack ? 2 : 1;
      const nextCount = perTierMap[layout] * tiers;
      const isTwoRow = layout === '3x2' || layout === '4x2';
      return {
        ...prev,
        layout,
        trayDepthMm: isTwoRow ? 238 : 146,
        populatedBoards: nextCount,
        includePsuBay: isTwoRow ? false : prev.includePsuBay,
      };
    });
  }, []);

  const handleCycleStackMode = useCallback(() => {
    setParams((prev) => {
      const perTierMap: Record<BitaxeLayoutId, number> = { '2x1': 2, '3x1': 3, '4x1': 4, '3x2': 6, '4x2': 8 };
      if (prev.rackHeightU === 2 && prev.doubleStack) {
        // 2U Double -> 2U Single
        const maxBoards = perTierMap[prev.layout];
        return {
          ...prev,
          rackHeightU: 2,
          doubleStack: false,
          populatedBoards: Math.min(prev.populatedBoards, maxBoards),
        };
      }
      if (prev.rackHeightU === 2 && !prev.doubleStack) {
        // 2U Single -> 1U Single
        const maxBoards = perTierMap[prev.layout];
        return {
          ...prev,
          rackHeightU: 1,
          doubleStack: false,
          populatedBoards: Math.min(prev.populatedBoards, maxBoards),
        };
      }
      // 1U Single -> 2U Double
      const maxBoards = perTierMap[prev.layout] * 2;
      return {
        ...prev,
        rackHeightU: 2,
        doubleStack: true,
        populatedBoards: maxBoards,
      };
    });
  }, []);

  const handleCameraPreset = useCallback((preset: CameraPreset) => {
    setActiveCam(preset);
    const p = CAMERA_PRESETS[preset];
    camTransitionRef.current = {
      active: true,
      pos: new THREE.Vector3(...p.pos),
      target: new THREE.Vector3(...p.target),
    };
    requestRenderRef.current();
  }, []);

  const handleExportStl = useCallback(
    (part: 'full' | 'lower-left' | 'lower-right' | 'upper-left' | 'upper-right') => {
      // Build a clean un-exploded 1:1 mm printable assembly for export
      const cleanAssembly = buildBitaxeRackAssembly(params, solution, finish);
      let targetObj: THREE.Object3D = cleanAssembly.printableTray;
      let clip: 'full' | 'left' | 'right' = 'full';

      if (part === 'lower-left') {
        targetObj = cleanAssembly.trayLeftHalf;
        clip = 'left';
      } else if (part === 'lower-right') {
        targetObj = cleanAssembly.trayRightHalf;
        clip = 'right';
      } else if (part === 'upper-left') {
        // Reset Y to 0 so the removable upper mezzanine drops flat on the Prusa CORE One build plate!
        cleanAssembly.upperTrayLeftHalf.position.y = 0;
        targetObj = cleanAssembly.upperTrayLeftHalf;
        clip = 'left';
      } else if (part === 'upper-right') {
        cleanAssembly.upperTrayRightHalf.position.y = 0;
        targetObj = cleanAssembly.upperTrayRightHalf;
        clip = 'right';
      }

      const bytes = exportObjectToBinaryStl(targetObj, 1, clip);
      cleanAssembly.dispose();

      const stackTag = solution.tiers === 2 ? '2u-dbl' : `${params.rackHeightU}u`;
      const fileName = `bitaxe-gamma602-${params.rackPreset}-${stackTag}-${params.layout}-${part}.stl`;
      triggerFileDownload(fileName, bytes, 'application/sla');
      setExportStatus(
        `Exported ${fileName} (${(bytes.byteLength / 1024).toFixed(1)} KiB, Z-up mm flat on build plate)`,
      );
    },
    [params, solution, finish],
  );

  const handleExportScad = useCallback(() => {
    const scad = generateBitaxeOpenScadSource(params);
    const bytes = new TextEncoder().encode(scad);
    const stackTag = solution.tiers === 2 ? '2u-dbl' : `${params.rackHeightU}u`;
    const fileName = `bitaxe-gamma602-${params.rackPreset}-${stackTag}-${params.layout}.scad`;
    triggerFileDownload(fileName, bytes, 'text/plain;charset=utf-8');
    setExportStatus(`Exported parametric OpenSCAD source: ${fileName}`);
  }, [params, solution.tiers]);

  const handleExportPrintKit = useCallback(() => {
    const clean = buildBitaxeRackAssembly(params, solution, finish);
    const entries: Array<{ path: string; data: Uint8Array | string }> = [
      { path: '01-lower-left.stl', data: exportObjectToBinaryStl(clean.trayLeftHalf, 1, 'left') },
      { path: '02-lower-right.stl', data: exportObjectToBinaryStl(clean.trayRightHalf, 1, 'right') },
    ];
    if (solution.tiers === 2) {
      clean.upperTrayLeftHalf.position.y = 0;
      clean.upperTrayRightHalf.position.y = 0;
      entries.push(
        { path: '03-upper-left.stl', data: exportObjectToBinaryStl(clean.upperTrayLeftHalf, 1, 'left') },
        { path: '04-upper-right.stl', data: exportObjectToBinaryStl(clean.upperTrayRightHalf, 1, 'right') },
      );
    }
    clean.dispose();

    entries.push(
      { path: 'bitaxe-rack-parametric.scad', data: generateBitaxeOpenScadSource(params) },
      { path: 'BUILD_GUIDE_AND_BOM.md', data: generateBuildGuideMarkdown(params, solution) },
      { path: 'cad-preset.json', data: JSON.stringify(params, null, 2) },
    );

    const stackTag = solution.tiers === 2 ? '2u-dbl' : `${params.rackHeightU}u`;
    const rootName = `bitaxe-${params.rackPreset}-${stackTag}-${params.layout}-kit`;
    const tarBytes = buildBinaryTarArchive(rootName, entries);
    triggerFileDownload(`${rootName}.tar`, tarBytes, 'application/x-tar');
    setExportStatus(
      `Exported complete print kit ${rootName}.tar (${entries.length} files: all flat STLs + .SCAD + BOM + JSON preset)`,
    );
  }, [params, solution, finish]);

  const activeBed = PRINTER_BEDS[params.printerBed];

  return (
    <div className="relative w-full h-[calc(100vh-116px)] min-h-[600px] rounded-lg border border-slate-800 bg-[#0C111B] overflow-hidden select-none">
      {/* Isolated 3D WebGL Viewport */}
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {webglError && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0C111B]/95 p-6 text-center z-10">
          <div className="max-w-md space-y-2">
            <p className="text-sm font-semibold text-slate-200">3D Viewport Unavailable</p>
            <p className="text-xs text-slate-400 leading-relaxed">{webglError}</p>
          </div>
        </div>
      )}

      {/* Minimal Top-Left CAD Spec Header (Zero Viewport Occlusion, Unboxed Metadata) */}
      <div className="pointer-events-none absolute top-4 left-4 right-4 flex flex-wrap items-start justify-between gap-4 z-10">
        <div className="pointer-events-auto bg-[#0E1420]/95 border border-slate-800 rounded-md px-3.5 py-2.5 space-y-1 max-w-xl">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
            <span>Bitaxe Gamma 602 Flat-Mount Rack Tray</span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className="text-amber-300 font-mono tabular-nums">
              {RACK_PRESETS[params.rackPreset].label} {params.rackHeightU}U{solution.tiers === 2 ? ' Double-Stack' : ''}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400 font-mono tabular-nums">
            <span>
              {solution.outerWidthMm.toFixed(1)} × {solution.trayDepthMm} × {solution.faceplateHeightMm.toFixed(1)} mm
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span>
              {solution.populatedCount}/{solution.boardCount} Boards ({solution.tiers === 2 ? `2× ${params.layout} · ` : ''}{solution.estimatedHashrateTh} TH/s · {solution.estimatedWatts}W)
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span>~{solution.estimatedFilamentGrams}g 3D-Fuel PCTG</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 text-[11px]">
            <span className={solution.splitHalfFitsBed ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
              {solution.singlePieceFitsBed
                ? `Fits 1-piece on ${activeBed.label}`
                : solution.splitHalfFitsBed
                  ? `2-Piece Split (${solution.splitHalfWidthMm.toFixed(1)} × ${solution.trayDepthMm} mm) fits ${activeBed.label}${solution.splitNeedsRotation90 ? ' rotated 90°' : ''}`
                  : `Exceeds ${activeBed.label} — reduce tray depth or remove PSU bay`}
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className={solution.heightClearanceOk ? 'text-slate-400' : 'text-amber-400'}>
              {solution.tiers === 2
                ? `Fan plenum ${solution.clearanceHeightMm.toFixed(1)} mm/tier`
                : `Fan clearance ${solution.clearanceHeightMm.toFixed(1)} mm`}
            </span>
          </div>
        </div>

        {/* Quick Camera View Switcher + Slide-Out Service Drawer Toggle (Top-Right Compact Bar) */}
        <div className="pointer-events-auto flex items-center gap-1 bg-[#0E1420]/95 border border-slate-800 rounded-md p-1">
          {solution.tiers === 2 && (
            <>
              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  drawerOpen
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    : 'text-slate-300 hover:text-amber-300'
                }`}
              >
                {drawerOpen ? 'Close Top Deck' : 'Slide Top Deck'}
              </button>
              <span className="h-3.5 w-px bg-slate-800 mx-0.5" aria-hidden="true" />
            </>
          )}
          {(Object.keys(CAMERA_PRESETS) as CameraPreset[]).map((camKey) => (
            <button
              key={camKey}
              type="button"
              onClick={() => handleCameraPreset(camKey)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                activeCam === camKey
                  ? 'bg-slate-800 text-amber-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {CAMERA_PRESETS[camKey].label}
            </button>
          ))}
        </div>
      </div>

      {/* Unified Collapsible Bottom Control Dock (Zero Mid-Screen Occlusion, No backdrop-filter) */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-[min(960px,95%)] z-20 flex flex-col items-center">
        <button
          type="button"
          onClick={() => setDockOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-medium text-slate-300 bg-[#0E1420] border border-b-0 border-slate-700 rounded-t-md hover:text-amber-300 transition-colors cursor-pointer"
        >
          {dockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          <span>{dockOpen ? 'Hide CAD Controls' : 'Show CAD Controls & Print Kit'}</span>
        </button>

        {dockOpen && (
          <div className="w-full bg-[#0E1420] border border-slate-700 rounded-lg shadow-2xl overflow-hidden">
            {/* Dock Tab Bar + Primary Print Kit & STL Export Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-800 bg-[#0B0F17]">
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'layout', label: 'Rack & Bays', icon: Layers },
                    { id: 'bom', label: 'Build & BOM', icon: ClipboardList },
                    { id: 'export', label: 'CORE One & STL', icon: Download },
                    { id: 'dims', label: 'Mod & Tolerances', icon: Sliders },
                    { id: 'view', label: 'Explode & PCTG', icon: Eye },
                  ] as const
                ).map((t) => {
                  const Icon = t.icon;
                  const active = dockTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setDockTab(t.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-slate-800 text-amber-300'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleExportPrintKit}
                  title="Download all flat STL plates, OpenSCAD source, Hardware BOM & Build Guide in one archive"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Package className="w-3.5 h-3.5" />
                  <span>Full Print Kit .TAR</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportStl('lower-left')}
                  className="inline-flex items-center gap-1.5 px-2 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-slate-900 text-slate-200 hover:border-amber-500/50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>Lower L</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportScad}
                  className="inline-flex items-center gap-1.5 px-2 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  <span>.SCAD</span>
                </button>
              </div>
            </div>

            {/* Dock Body */}
            <div className="p-3.5">
              {dockTab === 'layout' && (
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5 text-xs">
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-medium text-slate-400">Rack Width</label>
                    <div className="flex items-center gap-1">
                      {(['12inch', '10inch', '19inch'] as RackPresetId[]).map((id) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => handleSelectPreset(id)}
                          className={`flex-1 py-1.5 px-2 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                            params.rackPreset === id
                              ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                              : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {id === '12inch' ? '12"' : id === '10inch' ? '10"' : '19"'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[11px] font-medium text-slate-400">
                      {solution.tiers === 2 ? 'Per-Tier Grid (×2 Decks)' : 'Flat Gamma 602 Grid'}
                    </label>
                    <div className="grid grid-cols-4 gap-1">
                      {(
                        [
                          { id: '4x2', perTier: 8, tag: '4×2' },
                          { id: '3x2', perTier: 6, tag: '3×2' },
                          { id: '4x1', perTier: 4, tag: '4×1' },
                          { id: '3x1', perTier: 3, tag: '3×1' },
                        ] as const
                      ).map((l) => (
                        <button
                          key={l.id}
                          type="button"
                          onClick={() => handleSelectLayout(l.id)}
                          className={`py-1.5 px-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                            params.layout === l.id
                              ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                              : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {l.perTier * solution.tiers} ({l.tag})
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-slate-400">Weekly Rollout Preview</span>
                      <span className="font-mono text-amber-300 tabular-nums">
                        Week {solution.populatedCount} ({solution.populatedCount}/{solution.boardCount})
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={solution.boardCount}
                      step={1}
                      value={solution.populatedCount}
                      onChange={(e) =>
                        setParams((prev) => ({ ...prev, populatedBoards: Number(e.target.value) }))
                      }
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[11px] font-medium text-slate-400">Stack Mode & Features</label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={handleCycleStackMode}
                        title="Cycle 2U Double-Stack / 2U Single / 1U Single"
                        className={`px-2 py-1.5 rounded text-[11px] font-mono border transition-colors whitespace-nowrap cursor-pointer ${
                          solution.tiers === 2
                            ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-amber-500/50'
                        }`}
                      >
                        {solution.tiers === 2 ? '2U×2' : `${params.rackHeightU}U`}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setParams((prev) => ({ ...prev, includeWireGuides: !prev.includeWireGuides }))
                        }
                        className={`flex-1 py-1.5 px-1.5 rounded text-[11px] font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                          params.includeWireGuides
                            ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                            : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Wire Guides
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setParams((prev) => ({ ...prev, includePsuBay: !prev.includePsuBay }))
                        }
                        className={`flex-1 py-1.5 px-1.5 rounded text-[11px] font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                          params.includePsuBay
                            ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                            : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        PSU Bay
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {dockTab === 'bom' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-200">
                      Fasteners (Single 2.5 mm Hex Driver)
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono text-slate-300 tabular-nums">
                      <span>{bom.m3SpineBolts}× M3×16 Spine Bolts</span>
                      <span>{bom.m3HeatSetInserts}× M3×5.7 Inserts</span>
                      <span>{bom.m3BoardScrews}× M3×8 PCB Screws</span>
                      <span>{bom.m6RackBolts}× M6 Rack Screws</span>
                      {bom.m3DrawerThumbscrews > 0 && (
                        <span className="col-span-2 text-amber-300">
                          {bom.m3DrawerThumbscrews}× M3×10 Knurled Thumbscrews (drawer lock)
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-200">
                      5V Power & Tool-Free Wiring
                    </div>
                    <div className="space-y-1 text-[11px] font-mono text-slate-300 tabular-nums">
                      <div>
                        {bom.barrelPigtails16Awg}× 16 AWG 5.5×2.1mm Pigtails · {bom.wago221Blocks}× Wago 221-415
                      </div>
                      <div className="text-amber-300">{bom.recommendedPsuModel}</div>
                      <div className="text-slate-400">
                        Open-top rear comb U-notches — lift cables out without de-pinning.
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-200">
                      Phased Weekly Build & Service
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Print <span className="text-slate-200 font-mono">Lower L + R</span> first (~{Math.round(solution.estimatedFilamentGrams * 0.58)}g PCTG, zero supports) for Boards 1–{solution.boardsPerTier}. Keyed center pins align halves flat. Print{' '}
                      <span className="text-slate-200 font-mono">Upper L + R</span> whenever you expand past {solution.boardsPerTier} — slides out the rear on 45° rails after loosening 2 thumbscrews.
                    </p>
                  </div>
                </div>
              )}

              {dockTab === 'export' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  <div className="space-y-2">
                    <label className="text-[11px] font-medium text-slate-400">3D Printer Bed Profile</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(Object.keys(PRINTER_BEDS) as PrinterBedId[]).map((bedId) => (
                        <button
                          key={bedId}
                          type="button"
                          onClick={() => setParams((prev) => ({ ...prev, printerBed: bedId }))}
                          className={`py-1.5 px-2 rounded text-[11px] font-medium border text-left truncate cursor-pointer ${
                            params.printerBed === bedId
                              ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                              : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {bedId === 'core-one' ? 'Prusa CORE One' : `${bedId}×${bedId} mm`}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
                      <Wrench className="w-3.5 h-3.5 text-amber-400" />
                      <span>3D-Fuel PCTG · {bom.printPlateCount} Flat Plates (~{bom.estimatedPrintHours}h)</span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed font-mono">
                      Nozzle 265°C · Bed 85°C · 0.20mm STRUCTURAL · 4 perimeters · 25% gyroid · Zero supports (45° chamfered ledges + flat build-plate drop). Rotate halves 90° on CORE One.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label className="text-[11px] font-medium text-slate-400">Individual Flat Plates (mm, Z-up)</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleExportStl('lower-left')}
                        className="py-1.5 px-2 rounded text-[11px] font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer"
                      >
                        {solution.tiers === 2 ? 'Lower Left .STL' : 'Left Half .STL'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportStl('lower-right')}
                        className="py-1.5 px-2 rounded text-[11px] font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer"
                      >
                        {solution.tiers === 2 ? 'Lower Right .STL' : 'Right Half .STL'}
                      </button>
                      {solution.tiers === 2 ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handleExportStl('upper-left')}
                            className="py-1.5 px-2 rounded text-[11px] font-medium border border-amber-500/50 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                          >
                            Upper Left .STL
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExportStl('upper-right')}
                            className="py-1.5 px-2 rounded text-[11px] font-medium border border-amber-500/50 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                          >
                            Upper Right .STL
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => handleExportStl('full')}
                            className="py-1.5 px-2 rounded text-[11px] font-medium border border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500 cursor-pointer"
                          >
                            Full 1-Piece .STL
                          </button>
                          <button
                            type="button"
                            onClick={handleExportScad}
                            className="py-1.5 px-2 rounded text-[11px] font-medium border border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500 cursor-pointer"
                          >
                            OpenSCAD .SCAD
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {dockTab === 'dims' && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-2.5 text-xs">
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-400">Rack Inner Width</span>
                      <span className="font-mono text-slate-200 tabular-nums">{params.rackInnerWidthMm} mm</span>
                    </div>
                    <input
                      type="range"
                      min={215}
                      max={455}
                      step={1}
                      value={params.rackInnerWidthMm}
                      onChange={(e) =>
                        setParams((prev) => ({ ...prev, rackInnerWidthMm: Number(e.target.value) }))
                      }
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-400">Tray Depth</span>
                      <span className="font-mono text-slate-200 tabular-nums">{solution.trayDepthMm} mm</span>
                    </div>
                    <input
                      type="range"
                      min={140}
                      max={320}
                      step={2}
                      value={params.trayDepthMm}
                      onChange={(e) =>
                        setParams((prev) => ({ ...prev, trayDepthMm: Number(e.target.value) }))
                      }
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-400">PCB Width</span>
                      <span className="font-mono text-slate-200 tabular-nums">{params.pcbWidthMm} mm</span>
                    </div>
                    <input
                      type="range"
                      min={40}
                      max={62}
                      step={0.5}
                      value={params.pcbWidthMm}
                      onChange={(e) =>
                        setParams((prev) => ({ ...prev, pcbWidthMm: Number(e.target.value) }))
                      }
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-400">PCB Length</span>
                      <span className="font-mono text-slate-200 tabular-nums">{params.pcbLengthMm} mm</span>
                    </div>
                    <input
                      type="range"
                      min={72}
                      max={112}
                      step={1}
                      value={params.pcbLengthMm}
                      onChange={(e) =>
                        setParams((prev) => ({ ...prev, pcbLengthMm: Number(e.target.value) }))
                      }
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-400">M3 Pitch X</span>
                      <span className="font-mono text-slate-200 tabular-nums">{params.holeSpacingXMm} mm</span>
                    </div>
                    <input
                      type="range"
                      min={30}
                      max={54}
                      step={0.5}
                      value={params.holeSpacingXMm}
                      onChange={(e) =>
                        setParams((prev) => ({ ...prev, holeSpacingXMm: Number(e.target.value) }))
                      }
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-400">M3 Pitch Y</span>
                      <span className="font-mono text-slate-200 tabular-nums">{params.holeSpacingYMm} mm</span>
                    </div>
                    <input
                      type="range"
                      min={64}
                      max={106}
                      step={0.5}
                      value={params.holeSpacingYMm}
                      onChange={(e) =>
                        setParams((prev) => ({ ...prev, holeSpacingYMm: Number(e.target.value) }))
                      }
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-400">Wall Thickness</span>
                      <span className="font-mono text-slate-200 tabular-nums">{params.wallThicknessMm.toFixed(1)} mm</span>
                    </div>
                    <input
                      type="range"
                      min={2.4}
                      max={4.8}
                      step={0.2}
                      value={params.wallThicknessMm}
                      onChange={(e) =>
                        setParams((prev) => ({ ...prev, wallThicknessMm: Number(e.target.value) }))
                      }
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-400">Standoff H</span>
                      <span className="font-mono text-slate-200 tabular-nums">{solution.effectiveStandoffMm.toFixed(1)} mm</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={4}
                        max={12}
                        step={0.5}
                        value={params.standoffHeightMm}
                        onChange={(e) =>
                          setParams((prev) => ({ ...prev, standoffHeightMm: Number(e.target.value) }))
                        }
                        className="w-full accent-amber-500 cursor-pointer"
                      />
                      <button
                        type="button"
                        title="Reset all CAD dimensions to default"
                        onClick={() => setParams(DEFAULT_BITAXE_RACK_PARAMS)}
                        className="p-1 rounded border border-slate-700 text-slate-400 hover:text-slate-100 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {dockTab === 'view' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs items-center">
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-400">Exploded Assembly View</span>
                      <span className="font-mono text-amber-300 tabular-nums">
                        {Math.round(explodeAmount * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={explodeAmount}
                      onChange={(e) => setExplodeAmount(Number(e.target.value))}
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-[11px] text-slate-400">3D-Fuel PCTG Color</span>
                    <div className="flex items-center gap-1.5">
                      {(Object.keys(swatches) as FilamentFinishId[]).map((id) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setFinish(id)}
                          title={swatches[id].label}
                          className={`flex-1 py-1 px-2 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                            finish === id
                              ? 'border-amber-400 bg-slate-800 text-slate-100'
                              : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {id.replace('pctg-', '')}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 justify-end">
                    <button
                      type="button"
                      onClick={() => setShowMockups((v) => !v)}
                      className={`px-2 py-1.5 rounded text-[11px] font-medium border whitespace-nowrap cursor-pointer ${
                        showMockups
                          ? 'border-amber-500/50 bg-amber-500/10 text-amber-300'
                          : 'border-slate-800 bg-slate-900 text-slate-400'
                      }`}
                    >
                      Gamma 602s
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowWireHarness((v) => !v)}
                      className={`px-2 py-1.5 rounded text-[11px] font-medium border whitespace-nowrap cursor-pointer ${
                        showWireHarness
                          ? 'border-amber-500/50 bg-amber-500/10 text-amber-300'
                          : 'border-slate-800 bg-slate-900 text-slate-400'
                      }`}
                    >
                      5V Cables
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowRackRails((v) => !v)}
                      className={`px-2 py-1.5 rounded text-[11px] font-medium border whitespace-nowrap cursor-pointer ${
                        showRackRails
                          ? 'border-amber-500/50 bg-amber-500/10 text-amber-300'
                          : 'border-slate-800 bg-slate-900 text-slate-400'
                      }`}
                    >
                      12" Rails
                    </button>
                  </div>
                </div>
              )}

              {exportStatus && (
                <div className="mt-2.5 pt-2 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-emerald-400 font-mono">
                  <span>{exportStatus}</span>
                  <button
                    type="button"
                    onClick={() => setExportStatus(null)}
                    className="text-slate-500 hover:text-slate-300 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
