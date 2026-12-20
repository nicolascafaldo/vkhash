import { Suspense, lazy, useCallback, useEffect, useState } from 'react';

const VkHashNodeApp = lazy(() => import('./apps/VkHashNodeApp'));
const CadStudioApp = lazy(() => import('./apps/CadStudioApp'));

type StandaloneAppRoute = 'vkhash' | 'cad';

function readRouteFromHash(): StandaloneAppRoute {
  const hash = window.location.hash.toLowerCase();
  return hash.startsWith('#/cad') ? 'cad' : 'vkhash';
}

export default function App() {
  const [route, setRoute] = useState<StandaloneAppRoute>(readRouteFromHash);

  useEffect(() => {
    const onHashChange = () => setRoute(readRouteFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    document.title =
      route === 'cad'
        ? 'ThinkRack CAD — 12" Printable Rack & Bitaxe 3D Studio'
        : 'VkHash — Local Bitcoin Wallet & Bitaxe Node GUI';
  }, [route]);

  const navigateTo = useCallback((target: StandaloneAppRoute) => {
    const nextHash = target === 'cad' ? '#/cad' : '#/';
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    }
    setRoute(target);
  }, []);

  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#0A0D12] flex items-center justify-center text-xs text-slate-400">
          Loading {route === 'cad' ? 'CAD Studio' : 'VkHash'}...
        </div>
      }
    >
      {route === 'cad' ? (
        <CadStudioApp onOpenWalletApp={() => navigateTo('vkhash')} />
      ) : (
        <VkHashNodeApp onOpenCadWorkspace={() => navigateTo('cad')} />
      )}
    </Suspense>
  );
}
