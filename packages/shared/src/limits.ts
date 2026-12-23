/** Limits every part of the product respects. Tests may inject smaller values. */
export const LIMITS = {
  maxBodyBytes: 5 * 1024 * 1024,
  maxTextFiles: 300, // source and css files; assets don't count
  maxFileBytes: 512 * 1024, // each text file
  maxAssetPaths: 5_000, // assets an API request may name
  maxAliases: 100, // path aliases in an API request
  maxResponseBytes: 16 * 1024 * 1024, // the analysis answer, as JSON
  maxProjectBytes: 10 * 1024 * 1024, // the serialized project, assets included
  maxNodes: 2_000, // per screen
  maxDepth: 64,
  workLimitMs: 10_000,
  workerHeapMb: 160,
  // The rest of a worker's heap. Unbounded, Node gives each one a 96 MB young generation, and two
  // at-the-limits jobs take the server past the 512 MB it has to stay under.
  workerYoungHeapMb: 16,
  workerCodeRangeMb: 64, // compiled code; TypeScript's needs well under this
  requestsPerMinute: 60,
  maxRunningJobs: 2,
  maxQueuedJobs: 8,
} as const;
