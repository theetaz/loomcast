// Studio projects hold one production each: its sources, the tool runs on them and what they
// produced, notes, comments and the pipeline of ten stages. These caps are shared by the API, the
// database checks, MCP and the web app.

export const STUDIO_LIMITS = {
  title: 200,
  brief: 20_000,
  note: 50_000,
  noteTitle: 200,
  comment: 4_000,
  sourceTitle: 300,
  sourceNote: 2_000,
  role: 80,
  artifactTitle: 300,
  /** Inline text of one artifact, in UTF-8 bytes. */
  artifactText: 512 * 1024,
  runsPerDetail: 100,
  artifactsPerRun: 200,
  sourcesPerProject: 50,
  /** Lines of a run's log kept for "Details". */
  logLines: 200,
  stageNote: 500,
  stageError: 1_000,
  localPath: 300,
  search: 200,
} as const;
