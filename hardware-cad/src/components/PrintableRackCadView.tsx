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
  Grid2x2,
  Layers,
  Package,
  Puzzle,
  RotateCcw,
  Shield,
  Wrench,
} from 'lucide-react';
import { getFinishSwatches } from '../cad/bitaxeRackGeometry';
import { type FilamentFinishId } from '../cad/bitaxeRackSpec';
import {
  buildFlatPrintableRackPart,
  buildPrintableRackAssembly,
  type PrintableRackSceneParts,
  type PrintableRackStlPartId,
} from '../cad/printableRackGeometry';
import {
  DEFAULT_PRINTABLE_RACK_PARAMS,
  generatePrintableRackBomMarkdown,
  generatePrintableRackOpenScad,
  RACK_ACCENT_SWATCHES,
  solvePrintableRack,
  type PrintableRackParams,
  type PrintableRackUnits,
  type RackAccentColorId,
  type RackPopulatePreset,
  type RackSideStyle,
  type RackTopStyle,
} from '../cad/printableRackSpec';
import { exportObjectToBinaryStl } from '../cad/stlExporter';
import { buildBinaryTarArchive, triggerFileDownload } from '../utils/tarBuilder';

type DockTab = 'config' | 'parts' | 'view';
type CameraPreset = 'iso' | 'front' | 'side' | 'rear' | 'bed';

const SCENE_SCALE = 0.01; // 1 mm = 0.01 scene units

const CAMERA_PRESETS: Record<
  CameraPreset,
  { pos: [number, number, number]; target: [number, number, number]; label: string }
> = {
  iso: { pos: [4.5, 3.0, 4.9], target: [0, 1.58, 0], label: 'Isometric' },
  front: { pos: [0, 1.68, 6.1], target: [0, 1.58, 0], label: 'Front' },
  side: { pos: [5.5, 1.75, 0.35], target: [0, 1.58, 0], label: 'Hex Side' },
  rear: { pos: [3.2, 2.45, -5.0], target: [0, 1.48, -0.2], label: 'Rear PSU' },
  bed: { pos: [0.02, 4.2, 2.2], target: [0, 0.1, 0], label: 'CORE One Bed' },
};

const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 22, 128, 128, 122);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.82)');
    grad.addColorStop(0.62, 'rgba(0, 0, 0, 0.36)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function PrintableRackCadView() {
  const [params, setParams] = useState<PrintableRackParams>(DEFAULT_PRINTABLE_RACK_PARAMS);
  const [explodeAmount, setExplodeAmount] = useState<number>(0);
  const [showBedPreview, setShowBedPreview] = useState<boolean>(false);
  const [dockTab, setDockTab] = useState<DockTab>('config');
  const [dockOpen, setDockOpen] = useState<boolean>(true);
  const [activeCam, setActiveCam] = useState<CameraPreset>('iso');
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  const solution = useMemo(() => solvePrintableRack(params), [params]);
  const swatches = useMemo(() => getFinishSwatches(), []);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const partsRef = useRef<PrintableRackSceneParts | null>(null);
  const requestRenderRef = useRef<() => void>(() => {});
  const camTransitionRef = useRef<{ active: boolean; pos: THREE.Vector3; target: THREE.Vector3 }>({
    active: false,
    pos: new THREE.Vector3(...CAMERA_PRESETS.iso.pos),
    target: new THREE.Vector3(...CAMERA_PRESETS.iso.target),
  });
  const explodeTargetRef = useRef<number>(0);
  const explodeCurrentRef = useRef<number>(0);

  useEffect(() => {
    explodeTargetRef.current = explodeAmount;
    requestRenderRef.current();
  }, [explodeAmount]);

  // Initialize sleek Lenovo studio Three.js WebGL renderer once with software-GL fence pacing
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
      setWebglError(
        'WebGL is unavailable in this browser context. You can still configure and download all printable STL and OpenSCAD files below.',
      );
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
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
    scene.background = new THREE.Color(0x090b0f);
    scene.fog = new THREE.FogExp2(0x090b0f, 0.038);
    sceneRef.current = scene;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.05, 80);
    camera.position.set(...CAMERA_PRESETS.iso.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAMERA_PRESETS.iso.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 1.8;
    controls.maxDistance = 16;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.update();

    // Crisp industrial studio lighting tuned to sculpt matte obsidian chamfers & gunmetal trims
    const hemi = new THREE.HemisphereLight(0xe2e8f0, 0x111318, 0.96);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 2.55);
    keyLight.position.set(5.4, 8.5, 5.6);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 22;
    keyLight.shadow.camera.left = -4.5;
    keyLight.shadow.camera.right = 4.5;
    keyLight.shadow.camera.top = 4.5;
    keyLight.shadow.camera.bottom = -4.5;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xcbd5e1, 1.35);
    rimLight.position.set(-5.6, 4.6, -4.6);
    scene.add(rimLight);

    // Subtle dark architectural floor grid
    const gridHelper = new THREE.GridHelper(12, 24, 0x272c35, 0x151820);
    gridHelper.position.y = -0.025;
    scene.add(gridHelper);

    const shadowTex = createContactShadowTexture();
    const contactMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.65,
    });
    const contactGeo = new THREE.PlaneGeometry(5.6, 5.2);
    const contactPlane = new THREE.Mesh(contactGeo, contactMat);
    contactPlane.rotation.x = -Math.PI / 2;
    contactPlane.position.y = -0.015;
    scene.add(contactPlane);

    const floorShadowGeo = new THREE.PlaneGeometry(12, 12);
    const floorShadowMat = new THREE.ShadowMaterial({ opacity: 0.38 });
    const floorShadow = new THREE.Mesh(floorShadowGeo, floorShadowMat);
    floorShadow.rotation.x = -Math.PI / 2;
    floorShadow.position.y = -0.005;
    floorShadow.receiveShadow = true;
    scene.add(floorShadow);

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

        const expTarget = explodeTargetRef.current;
        if (Math.abs(explodeCurrentRef.current - expTarget) > 0.002) {
          explodeCurrentRef.current = THREE.MathUtils.damp(explodeCurrentRef.current, expTarget, 8, dt);
          needsMoreFrames = true;
        } else {
          explodeCurrentRef.current = expTarget;
        }

        const parts = partsRef.current;
        if (parts) {
          const e = explodeCurrentRef.current;
          parts.feetGroup.position.y = -e * 22;
          parts.baseFrameGroup.position.y = -e * 10;
          parts.leftSideGroup.position.x = -e * 58;
          parts.rightSideGroup.position.x = e * 58;
          parts.topFrameGroup.position.y = e * 38;
          parts.topCapGroup.position.y = e * 76;
          parts.frontBezelGroup.position.z = e * 145;
          parts.rearPsuGroup.position.z = -e * 56;
          parts.gearGroup.position.z = e * 96;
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

  // Rebuild parametric 3D ThinkRack whenever params or bed-preview toggle change
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (partsRef.current) {
      scene.remove(partsRef.current.root);
      partsRef.current.dispose();
      partsRef.current = null;
    }

    const assembled = buildPrintableRackAssembly(params, solution);
    assembled.root.scale.setScalar(SCENE_SCALE);
    assembled.rackAssemblyGroup.visible = !showBedPreview;
    assembled.coreOneBedGroup.visible = showBedPreview;

    const e = explodeCurrentRef.current;
    assembled.feetGroup.position.y = -e * 22;
    assembled.baseFrameGroup.position.y = -e * 10;
    assembled.leftSideGroup.position.x = -e * 58;
    assembled.rightSideGroup.position.x = e * 58;
    assembled.topFrameGroup.position.y = e * 38;
    assembled.topCapGroup.position.y = e * 76;
    assembled.frontBezelGroup.position.z = e * 145;
    assembled.rearPsuGroup.position.z = -e * 56;
    assembled.gearGroup.position.z = e * 96;

    scene.add(assembled.root);
    partsRef.current = assembled;
    requestRenderRef.current();
  }, [params, solution, showBedPreview]);

  const handleCameraPreset = useCallback(
    (preset: CameraPreset) => {
      setActiveCam(preset);
      if (preset === 'bed') {
        setShowBedPreview(true);
      } else if (showBedPreview) {
        setShowBedPreview(false);
      }
      const p = CAMERA_PRESETS[preset];
      camTransitionRef.current = {
        active: true,
        pos: new THREE.Vector3(...p.pos),
        target: new THREE.Vector3(...p.target),
      };
      requestRenderRef.current();
    },
    [showBedPreview],
  );

  const handleToggleBedPreview = useCallback(() => {
    setShowBedPreview((prev) => {
      const next = !prev;
      const presetKey: CameraPreset = next ? 'bed' : 'iso';
      setActiveCam(presetKey);
      const p = CAMERA_PRESETS[presetKey];
      camTransitionRef.current = {
        active: true,
        pos: new THREE.Vector3(...p.pos),
        target: new THREE.Vector3(...p.target),
      };
      requestRenderRef.current();
      return next;
    });
  }, []);

  const handleExportSinglePart = useCallback(
    (partId: PrintableRackStlPartId) => {
      const built = buildFlatPrintableRackPart(partId, params, solution);
      const bytes = exportObjectToBinaryStl(built.group, 1, 'full');
      built.dispose();

      const fileName = `thinkrack-12in-${params.rackUnits}u-${partId}.stl`;
      triggerFileDownload(fileName, bytes, 'application/sla');
      setExportStatus(`Exported ${fileName} (${(bytes.byteLength / 1024).toFixed(1)} KiB, flat Z-up mm)`);
    },
    [params, solution],
  );

  const handleExportScad = useCallback(() => {
    const scad = generatePrintableRackOpenScad(params);
    const fileName = `thinkrack-12in-${params.rackUnits}u.scad`;
    triggerFileDownload(fileName, new TextEncoder().encode(scad), 'text/plain;charset=utf-8');
    setExportStatus(`Exported parametric OpenSCAD source: ${fileName}`);
  }, [params]);

  const handleExportFullRackKit = useCallback(() => {
    const partList: Array<{ id: PrintableRackStlPartId; file: string }> = [
      { id: 'corner-post', file: '01-chamfered-post-module.stl' },
      { id: 'width-crossbar', file: '02-eyebrow-header-half.stl' },
      { id: 'side-rail', file: '03-side-depth-rail-1pc.stl' },
      { id: 'side-panel', file: '04-think-hex-side-panel.stl' },
      { id: 'top-cap', file: '05-top-shroud-lid-half.stl' },
      { id: 'front-bezel', file: '06-magnetic-hex-front-bezel-half.stl' },
      { id: 'accent-trim', file: '07-crimson-accent-trim-kit.stl' },
      { id: 'base-foot', file: '08-architectural-plinth-skid.stl' },
    ];

    const entries: Array<{ path: string; data: Uint8Array | string }> = partList.map((item) => {
      const built = buildFlatPrintableRackPart(item.id, params, solution);
      const bytes = exportObjectToBinaryStl(built.group, 1, 'full');
      built.dispose();
      return { path: item.file, data: bytes };
    });

    entries.push(
      { path: 'thinkrack-12in-parametric.scad', data: generatePrintableRackOpenScad(params) },
      { path: 'THINKRACK_BUILD_GUIDE_AND_BOM.md', data: generatePrintableRackBomMarkdown(params) },
      { path: 'rack-preset.json', data: JSON.stringify(params, null, 2) },
    );

    const rootName = `thinkrack-12in-${params.rackUnits}u-core-one-kit`;
    const tar = buildBinaryTarArchive(rootName, entries);
    triggerFileDownload(`${rootName}.tar`, tar, 'application/x-tar');
    setExportStatus(
      `Exported complete CORE One Kit ${rootName}.tar (${entries.length} files: 8 flat STLs + .SCAD + BOM)`,
    );
  }, [params, solution]);

  return (
    <div className="relative w-full h-[calc(100vh-116px)] min-h-[600px] rounded-lg border border-zinc-800 bg-[#090B0F] overflow-hidden select-none">
      {/* Isolated 3D WebGL Viewport */}
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {webglError && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#090B0F]/95 p-6 text-center z-10">
          <div className="max-w-md space-y-2">
            <p className="text-sm font-semibold text-zinc-200">3D Viewport Unavailable</p>
            <p className="text-xs text-zinc-400 leading-relaxed">{webglError}</p>
          </div>
        </div>
      )}

      {/* Minimal Lenovo ThinkSystem-Styled Top Header */}
      <div className="pointer-events-none absolute top-4 left-4 right-4 flex flex-wrap items-start justify-between gap-4 z-10">
        <div className="pointer-events-auto bg-[#11141B]/95 border border-zinc-800 rounded-md px-3.5 py-2.5 space-y-1 max-w-xl border-l-2 border-l-[#E2231A]">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100 tracking-tight">
            <span>ThinkRack SR12 · Prusa CORE One 12" Rack</span>
            <span className="text-zinc-600" aria-hidden="true">·</span>
            <span className="text-[#ff4d42] font-mono tabular-nums">
              {solution.rackUnits}U ({solution.verticalModules}× {solution.moduleUnits}U)
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-zinc-400 font-mono tabular-nums">
            <span>
              {solution.outerWidthMm} × {solution.outerDepthMm} × {solution.totalHeightMm} mm
            </span>
            <span className="text-zinc-600" aria-hidden="true">·</span>
            <span>~{solution.estimatedFilamentGrams}g 3D-Fuel PCTG</span>
            <span className="text-zinc-600" aria-hidden="true">·</span>
            <span>
              {solution.totalPlatesCoreOne} Flat Plates (~{solution.estimatedPrintHours}h)
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 text-[11px]">
            <span className={solution.allPartsFitCoreOne ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
              {solution.allPartsFitCoreOne
                ? solution.joineryMode === 'slot-fit'
                  ? `100% CORE One flat-bed fit · Slot-Fit Dovetails (ONLY ${solution.totalStructuralScrews} structural screws) · Zero glue`
                  : `100% CORE One flat-bed fit · Full-Bolted (${solution.totalStructuralScrews} structural screws: ${solution.m5Bolts}× M5 + ${solution.m4Screws}× M4)`
                : 'Depth exceeds 250 mm CORE One bed — reduce depth'}
            </span>
          </div>
        </div>

        {/* Top-Right Compact Joinery, Bezel, Bed Fit & Camera Switcher */}
        <div className="pointer-events-auto flex items-center gap-1 bg-[#11141B]/95 border border-zinc-800 rounded-md p-1">
          <button
            type="button"
            title="Switch between minimal-screw 45° sliding dovetail joinery and full-bolted joinery"
            onClick={() =>
              setParams((prev) => ({
                ...prev,
                joineryMode: prev.joineryMode === 'slot-fit' ? 'full-bolted' : 'slot-fit',
              }))
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
              params.joineryMode === 'slot-fit'
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
                : 'bg-zinc-800 text-zinc-200 border border-zinc-700'
            }`}
          >
            {params.joineryMode === 'slot-fit' ? (
              <Puzzle className="w-3.5 h-3.5" />
            ) : (
              <Wrench className="w-3.5 h-3.5" />
            )}
            <span className="font-mono tabular-nums">
              {params.joineryMode === 'slot-fit'
                ? `Slot-Fit · ${solution.totalStructuralScrews} Screws`
                : `Full-Bolted · ${solution.totalStructuralScrews}`}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setParams((prev) => ({ ...prev, includeFrontBezel: !prev.includeFrontBezel }))}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
              params.includeFrontBezel
                ? 'bg-[#E2231A]/20 text-[#ff5a52] border border-[#E2231A]/50'
                : 'text-zinc-300 hover:text-zinc-100'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            <span>{params.includeFrontBezel ? 'Hex Bezel: On' : 'Hex Bezel'}</span>
          </button>
          <button
            type="button"
            onClick={handleToggleBedPreview}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
              showBedPreview
                ? 'bg-[#E2231A]/20 text-[#ff5a52] border border-[#E2231A]/50'
                : 'text-zinc-300 hover:text-zinc-100'
            }`}
          >
            <Grid2x2 className="w-3.5 h-3.5" />
            <span>{showBedPreview ? '3D Rack' : 'CORE One Bed'}</span>
          </button>
          <span className="h-3.5 w-px bg-zinc-800 mx-0.5" aria-hidden="true" />
          {(['iso', 'front', 'side', 'rear'] as const).map((camKey) => (
            <button
              key={camKey}
              type="button"
              onClick={() => handleCameraPreset(camKey)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                activeCam === camKey && !showBedPreview
                  ? 'bg-zinc-800 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {CAMERA_PRESETS[camKey].label}
            </button>
          ))}
        </div>
      </div>

      {/* Unified Collapsible Bottom Control Dock (Zero Mid-Screen Occlusion, No backdrop-filter) */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-[min(980px,95%)] z-20 flex flex-col items-center">
        <button
          type="button"
          onClick={() => setDockOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-medium text-zinc-300 bg-[#11141B] border border-b-0 border-zinc-700 rounded-t-md hover:text-white transition-colors cursor-pointer"
        >
          {dockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          <span>{dockOpen ? 'Hide ThinkRack Controls' : 'Show ThinkRack Controls & STL Kit'}</span>
        </button>

        {dockOpen && (
          <div className="w-full bg-[#11141B] border border-zinc-700/90 rounded-lg shadow-2xl overflow-hidden">
            {/* Dock Tab Bar + Primary Full Kit Export */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-zinc-800 bg-[#0B0D12]">
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'config', label: 'Chassis & Mesh', icon: Layers },
                    { id: 'parts', label: 'CORE One Plates & BOM', icon: ClipboardList },
                    { id: 'view', label: 'Explode, Trim & PCTG', icon: Eye },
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
                          ? 'bg-zinc-800 text-white border-b-2 border-[#E2231A]'
                          : 'text-zinc-400 hover:text-zinc-200'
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
                  onClick={handleExportFullRackKit}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#E2231A] text-white hover:bg-[#c81e16] transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Package className="w-3.5 h-3.5" />
                  <span>Full ThinkRack Kit .TAR</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportScad}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-zinc-500 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  <span>.SCAD</span>
                </button>
              </div>
            </div>

            <div className="p-3.5">
              {dockTab === 'config' && (
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5 text-xs">
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-medium text-zinc-400">Rack Height</label>
                    <div className="grid grid-cols-3 gap-1">
                      {([4, 6, 8] as PrintableRackUnits[]).map((u) => (
                        <button
                          key={u}
                          type="button"
                          onClick={() => setParams((prev) => ({ ...prev, rackUnits: u }))}
                          className={`py-1.5 px-2 rounded text-[11px] font-mono border transition-colors cursor-pointer ${
                            params.rackUnits === u
                              ? 'border-[#E2231A]/70 bg-[#E2231A]/15 text-white'
                              : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {u}U
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[11px] font-medium text-zinc-400">Side Grille Architecture</label>
                    <div className="grid grid-cols-4 gap-1">
                      {(
                        [
                          { id: 'think-hex', label: 'Hex' },
                          { id: 'think-slat', label: 'Louver' },
                          { id: 'x-truss', label: 'Truss' },
                          { id: 'open-rails', label: 'Open' },
                        ] as Array<{ id: RackSideStyle; label: string }>
                      ).map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setParams((prev) => ({ ...prev, sideStyle: s.id }))}
                          className={`py-1.5 px-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                            params.sideStyle === s.id
                              ? 'border-[#E2231A]/70 bg-[#E2231A]/15 text-white'
                              : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[11px] font-medium text-zinc-400">Top Shroud Exhaust</label>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { id: 'dual-120mm-fans', label: '2× 120mm' },
                          { id: 'vented-lid', label: 'Louver' },
                          { id: 'open-frame', label: 'Open' },
                        ] as Array<{ id: RackTopStyle; label: string }>
                      ).map((top) => (
                        <button
                          key={top.id}
                          type="button"
                          onClick={() => setParams((prev) => ({ ...prev, topStyle: top.id }))}
                          className={`py-1.5 px-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                            params.topStyle === top.id
                              ? 'border-[#E2231A]/70 bg-[#E2231A]/15 text-white'
                              : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {top.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[11px] font-medium text-zinc-400">Installed Hardware</label>
                    <div className="grid grid-cols-4 gap-1">
                      {(
                        [
                          { id: 'my-6x-fleet', label: '6× 3W+3B' },
                          { id: 'starter-6u', label: '16×' },
                          { id: 'dual-bitaxe', label: '32×' },
                          { id: 'empty-frame', label: 'Empty' },
                        ] as Array<{ id: RackPopulatePreset; label: string }>
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setParams((prev) => ({ ...prev, populatePreset: p.id }))}
                          className={`py-1.5 px-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                            params.populatePreset === p.id
                              ? 'border-[#E2231A]/70 bg-[#E2231A]/15 text-white'
                              : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {dockTab === 'parts' && (
                <div className="space-y-2.5 text-xs">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                    {solution.parts
                      .filter((p) =>
                        [
                          'corner-post',
                          'width-crossbar',
                          'side-rail',
                          'side-panel',
                          'top-cap',
                          'front-bezel',
                          'accent-trim',
                          'base-foot',
                        ].includes(p.id),
                      )
                      .map((part) => (
                        <div
                          key={part.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-zinc-800 bg-zinc-900/70"
                        >
                          <div className="min-w-0">
                            <div className="text-[11px] font-medium text-zinc-200 truncate">
                              {part.qty}× {part.name}
                            </div>
                            <div className="text-[10px] font-mono text-zinc-400 tabular-nums">
                              {part.lengthMm} × {part.widthMm} mm · Flat
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleExportSinglePart(part.id as PrintableRackStlPartId)}
                            title={`Download ${part.name} STL`}
                            className="p-1.5 rounded border border-zinc-700 text-zinc-200 hover:border-[#E2231A] hover:text-[#ff5a52] cursor-pointer shrink-0"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-zinc-400 pt-1 border-t border-zinc-800/80">
                    {solution.joineryMode === 'slot-fit' ? (
                      <>
                        <span>
                          Slot-Fit BOM (ONLY {solution.totalStructuralScrews} structural screws): {solution.m5Bolts}× M5 master clamp/lock bolts ({solution.m5HeatSetInserts} inserts) + {solution.m4Screws}× M4 aux · {solution.m6RailInserts}× M6 rack-ear inserts
                        </span>
                        <span className="text-emerald-400">
                          0-screw slide-in side panels, 45° dovetail brows, handles &amp; skids · Optional {solution.optionalThreadedRods}× M6 vertical rods
                        </span>
                      </>
                    ) : (
                      <>
                        <span>
                          Full-Bolted BOM ({solution.totalStructuralScrews} structural screws): {solution.m5Bolts}× M5 SHCS ({solution.m5HeatSetInserts} inserts) + {solution.m4Screws}× M4 SHCS ({solution.m4HeatSetInserts} inserts) · {solution.m6RailInserts}× M6 rail inserts
                        </span>
                        <span className="text-zinc-200">
                          Every seam, panel, handle &amp; skid individually bolted into brass inserts
                        </span>
                      </>
                    )}
                  </div>
                </div>
              )}

              {dockTab === 'view' && (
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5 text-xs items-center">
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-zinc-400">Exploded Assembly</span>
                      <span className="font-mono text-[#ff5a52] tabular-nums">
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
                      className="w-full accent-[#E2231A] cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-zinc-400">Rack Depth (1-Piece Rail)</span>
                      <span className="font-mono text-zinc-200 tabular-nums">{solution.outerDepthMm} mm</span>
                    </div>
                    <input
                      type="range"
                      min={248}
                      max={288}
                      step={2}
                      value={params.rackDepthMm}
                      onChange={(e) => setParams((prev) => ({ ...prev, rackDepthMm: Number(e.target.value) }))}
                      className="w-full accent-[#E2231A] cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <span className="text-[11px] text-zinc-400">Think Accent Trim Color</span>
                    <div className="grid grid-cols-4 gap-1">
                      {(Object.keys(RACK_ACCENT_SWATCHES) as RackAccentColorId[]).map((id) => {
                        const sw = RACK_ACCENT_SWATCHES[id];
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setParams((prev) => ({ ...prev, accentColor: id }))}
                            className={`flex items-center justify-center gap-1 py-1 px-1 rounded text-[10px] font-medium border transition-colors cursor-pointer ${
                              params.accentColor === id
                                ? 'border-white bg-zinc-800 text-white'
                                : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: sw.hex }}
                            />
                            <span className="truncate">{sw.label.split(' ')[0]}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 justify-end flex-wrap">
                    <select
                      aria-label="3D-Fuel PCTG Chassis Finish"
                      value={params.finish}
                      onChange={(e) => setParams((prev) => ({ ...prev, finish: e.target.value as FilamentFinishId }))}
                      className="px-2 py-1.5 rounded text-[11px] bg-zinc-900 border border-zinc-700 text-zinc-200 cursor-pointer"
                    >
                      {(Object.keys(swatches) as FilamentFinishId[]).map((id) => (
                        <option key={id} value={id}>
                          PCTG: {id.replace('pctg-', '')}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setParams((prev) => ({ ...prev, includeCarryHandles: !prev.includeCarryHandles }))}
                      className={`px-2 py-1.5 rounded text-[11px] font-medium border whitespace-nowrap cursor-pointer ${
                        params.includeCarryHandles
                          ? 'border-[#E2231A]/60 bg-[#E2231A]/15 text-white'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                      }`}
                    >
                      Rails
                    </button>
                    <button
                      type="button"
                      onClick={() => setParams((prev) => ({ ...prev, includeRearPsuBracket: !prev.includeRearPsuBracket }))}
                      className={`px-2 py-1.5 rounded text-[11px] font-medium border whitespace-nowrap cursor-pointer ${
                        params.includeRearPsuBracket
                          ? 'border-[#E2231A]/60 bg-[#E2231A]/15 text-white'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                      }`}
                    >
                      PSU
                    </button>
                    <button
                      type="button"
                      title="Reset ThinkRack defaults"
                      onClick={() => {
                        setParams(DEFAULT_PRINTABLE_RACK_PARAMS);
                        setExplodeAmount(0);
                      }}
                      className="p-1.5 rounded border border-zinc-700 text-zinc-400 hover:text-white cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {exportStatus && (
                <div className="mt-2.5 pt-2 border-t border-zinc-800/80 flex items-center justify-between text-[11px] text-emerald-400 font-mono">
                  <span>{exportStatus}</span>
                  <button
                    type="button"
                    onClick={() => setExportStatus(null)}
                    className="text-zinc-500 hover:text-zinc-300 cursor-pointer"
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
