import React from 'react';
import type { FrameStats } from '../engine/frameTelemetry';
import type { WebGLContextInfo } from '../engine/WorldRenderer';
import { QUALITY_TIERS, type QualityState } from '../engine/qualityController';

interface PerfOverlayProps {
  stats: FrameStats | null;
  quality: QualityState | null;
  bakedActive: boolean;
  context?: WebGLContextInfo | null;
}

const integerFormat = new Intl.NumberFormat('fr-FR');

export const PerfOverlay: React.FC<PerfOverlayProps> = ({ stats, quality, bakedActive, context = null }) => (
  <div className="pointer-events-none fixed top-14 right-4 z-30 w-[min(250px,80vw)] rounded-lg border border-[#e9eadf]/20 bg-[#10161f]/90 p-3 font-mono text-[11px] text-[#e9eadf] shadow-2xl">
    <div className="mb-1.5 uppercase tracking-wider text-[#7cc4ff]">Budget d'image</div>
    <div className="tabular-nums">
      Moyenne {stats ? stats.meanMs.toFixed(1) : '—'} ms · p95 {stats ? stats.p95Ms.toFixed(1) : '—'} ms
    </div>
    <div className="tabular-nums">
      Appels de rendu {stats ? integerFormat.format(stats.drawCalls) : '—'} · Triangles{' '}
      {stats ? integerFormat.format(stats.triangles) : '—'}
    </div>
    <div className="tabular-nums">Tuiles en attente {stats ? integerFormat.format(stats.pendingTiles) : '—'}</div>
    <div className="tabular-nums">Rendu {bakedActive ? 'chunks cuits' : 'procédural'}</div>
    <div className="tabular-nums" title={context ? `${context.version} · ${context.renderer}` : undefined}>
      Profondeur near {context?.nearM ?? '—'} / far {context?.farM ?? '—'} m · DEPTH_BITS {context?.depthBits ?? '—'}
    </div>
    {context && (
      <div className="tabular-nums truncate" title={context.unmaskedRenderer ?? context.renderer}>
        GL {context.unmaskedRenderer ?? context.renderer}
      </div>
    )}
    <div className="tabular-nums">
      Palier{' '}
      {quality ? `${quality.mode === 'manual' ? 'manuel' : 'auto'} ${quality.tier + 1}/${QUALITY_TIERS.length}` : '—'}
    </div>
    <div className="mt-1.5 text-[10px] text-[#e9eadf]/60">[ / ] palier · M auto · F4 masquer</div>
  </div>
);
