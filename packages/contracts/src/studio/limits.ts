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
  /** What a stage review asks the owner to look at, markdown. */
  reviewSummary: 20_000,
  /** The note of a review's decision. */
  reviewNote: 4_000,
  /** Artifacts one stage review lists. */
  reviewArtifacts: 50,
  search: 200,
  /** Queued or running runs of one project. */
  activeRunsPerProject: 5,
  /** Queued or running `skill` runs of one workspace (each is a producer session). */
  activeSkillRunsPerWorkspace: 3,
  /** "What should change?" of a skill run, and the notes for a skill draft's author. */
  instruction: 2_000,
  /** Artifacts a skill run reads. */
  contextArtifacts: 20,
  /** Warnings kept on one run. */
  warnings: 50,
  /** A run waiting this long for its offline Mac offers "Run on any Mac" first. */
  offlineAffinityHintMs: 24 * 60 * 60_000,
} as const;
