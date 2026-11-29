export interface MinimapCrop {
  px: number;
  py: number;
  cropR: number;
  scale: number;
}

/** Fenêtre de minicarte, dérivée de la taille réelle du monde. */
export function minimapCrop(
  focusX: number,
  focusZ: number,
  hw: number,
  km: number,
  srcSize: number,
  spanMeters: number,
  outputSize: number,
): MinimapCrop {
  const worldSpan = (hw - 1) * km;
  const worldHalf = worldSpan * 0.5;
  const px = ((focusX + worldHalf) / worldSpan) * srcSize;
  const py = ((focusZ + worldHalf) / worldSpan) * srcSize;
  const cropR = srcSize * (spanMeters / worldSpan);
  const scale = outputSize / (((cropR * 2) / srcSize) * worldSpan);
  return { px, py, cropR, scale };
}
