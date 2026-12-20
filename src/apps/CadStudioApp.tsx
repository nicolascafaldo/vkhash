import { useState } from 'react';
import { ArrowUpRight, Box, Layers } from 'lucide-react';
import { BitaxeRackCadView } from '../components/BitaxeRackCadView';
import { PrintableRackCadView } from '../components/PrintableRackCadView';

type CadModelId = 'printable-rack' | 'bitaxe-tray';

const CAD_MODELS: Array<{
  id: CadModelId;
  label: string;
  breadcrumb: string;
  subtitle: string;
  icon: typeof Box;
}> = [
  {
    id: 'printable-rack',
    label: '12" ThinkRack SR12',
    breadcrumb: '12" ThinkRack SR12 · Printable Rack',
    subtitle: 'Slot-Fit · Prusa CORE One',
    icon: Layers,
  },
  {
    id: 'bitaxe-tray',
    label: '6-Bay Bitaxe Tray',
    breadcrumb: '12" Bitaxe Gamma 602 Tray (3 White + 3 Black)',
    subtitle: '1U 3×2 · Expandable to 2U',
    icon: Box,
  },
];

interface CadStudioAppProps {
  onOpenWalletApp: () => void;
}

export default function CadStudioApp({ onOpenWalletApp }: CadStudioAppProps) {
  const [activeModel, setActiveModel] = useState<CadModelId>('printable-rack');
  const currentModel = CAD_MODELS.find((m) => m.id === activeModel) ?? CAD_MODELS[0];

  return (
    <div className="min-h-screen flex bg-[#090B0F] text-zinc-100">
      {/* Standalone Hardware CAD & 3D Printing Sidebar (Zero Wallet/Node UI) */}
      <aside className="hidden md:flex md:flex-col w-[240px] shrink-0 border-r border-zinc-800/90 bg-[#0D1016]">
        <div className="h-14 px-5 flex items-center border-b border-zinc-800/90">
          <span className="text-base font-bold tracking-tight text-zinc-100 whitespace-nowrap">
            ThinkRack CAD
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1.5" aria-label="Printable 3D CAD models">
          {CAD_MODELS.map((item) => {
            const Icon = item.icon;
            const active = activeModel === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveModel(item.id)}
                className={`w-full text-left flex items-start gap-3 px-3 py-2.5 rounded-md transition-colors cursor-pointer ${
                  active
                    ? 'bg-zinc-800/90 text-white'
                    : 'text-zinc-400 hover:bg-zinc-800/40 hover:text-zinc-200'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0 mt-0.5 text-[#ff5a52]" />
                <div className="min-w-0">
                  <div className="text-xs font-medium truncate">{item.label}</div>
                  <div className="text-[11px] text-zinc-500 truncate mt-0.5">{item.subtitle}</div>
                </div>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-zinc-800/90 space-y-3 text-[11px] text-zinc-400">
          <div className="space-y-0.5">
            <div className="text-zinc-200 font-medium">Prusa CORE One</div>
            <div className="font-mono tabular-nums text-zinc-500">
              250 × 220 × 270 mm · PCTG
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenWalletApp}
            className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer"
          >
            <span>Open VkHash Wallet App</span>
            <ArrowUpRight className="w-3 h-3" />
          </button>
        </div>
      </aside>

      {/* Main CAD Viewport Column */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 px-5 flex items-center justify-between gap-6 border-b border-zinc-800/90 bg-[#090B0F] sticky top-0 z-20">
          <div className="flex items-center gap-2 text-xs min-w-0">
            <span className="font-semibold text-zinc-400 whitespace-nowrap">CAD Studio</span>
            <span className="text-zinc-600" aria-hidden="true">/</span>
            <h1 className="font-semibold text-zinc-100 truncate">{currentModel.breadcrumb}</h1>
          </div>

          <button
            type="button"
            onClick={onOpenWalletApp}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-zinc-800 bg-[#11141B] text-zinc-300 hover:text-white hover:border-zinc-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>VkHash App</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </header>

        {/* Mobile Model Selector */}
        <div className="flex md:hidden items-center gap-1 overflow-x-auto px-4 py-2 border-b border-zinc-800/90 bg-[#0D1016]">
          {CAD_MODELS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveModel(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                activeModel === item.id ? 'bg-zinc-800 text-white' : 'text-zinc-400'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className="flex-1 p-4 lg:p-5 overflow-y-auto">
          {activeModel === 'printable-rack' ? <PrintableRackCadView /> : <BitaxeRackCadView />}
        </main>
      </div>
    </div>
  );
}
