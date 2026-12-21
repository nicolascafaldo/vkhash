# Bitaxe Mining Setup

This repository contains two completely separate standalone applications:

- **`vkhash/`** — **VkHash** (Local Bitcoin Wallet, Bitcoin Core Node & Stratum controller, and Bitaxe LAN Fleet manager). Has no Three.js or CAD dependencies and does not include or build any hardware CAD views.
- **`hardware-cad/`** — **ThinkRack CAD Studio** (3D viewer and STL/OpenSCAD exporter for the 12" ThinkRack SR12 printable rack and 6-bay Bitaxe Gamma 602 tray).

## Building VkHash Only (Recommended)

You can build VkHash directly from its standalone directory without installing or building the Hardware CAD studio:

```bash
cd vkhash
npm install
npm run build
```

Or from the repository root (default scripts target `vkhash` only):

```bash
npm install
npm run dev      # Start VkHash dev server (port 3000)
npm run build    # Build VkHash only -> vkhash/dist
npm run lint     # Type-check VkHash only
```

## Building Hardware CAD Separately

```bash
cd hardware-cad
npm install
npm run build
```

Or from the repository root:

```bash
npm run dev:cad    # Start Hardware CAD dev server (port 3001)
npm run build:cad  # Build Hardware CAD only -> hardware-cad/dist
npm run lint:cad   # Type-check Hardware CAD only
```
