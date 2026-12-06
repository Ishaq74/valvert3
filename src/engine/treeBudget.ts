export interface TreeDiagnostics {
  osmOutside: number;
  generatedOutside: number;
  quotaRejected: number;
  duplicates: number;
}

/** Budget déterministe des arbres générés : 90 par tuile de 500 m et par nature. */
export const TREE_BUCKET_QUOTA = 90;

export function treeBucketKey(x: number, z: number, kind: number): string {
  return `${Math.floor(x / 500)}:${Math.floor(z / 500)}:${kind}`;
}

export function allowGeneratedTree(buckets: Map<string, number>, x: number, z: number, kind: number): boolean {
  const key = treeBucketKey(x, z, kind);
  const count = buckets.get(key) ?? 0;
  if (count >= TREE_BUCKET_QUOTA) return false;
  buckets.set(key, count + 1);
  return true;
}
