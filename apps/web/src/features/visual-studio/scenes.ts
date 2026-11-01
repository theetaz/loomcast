/**
 * The Visual Studio: a library of scene types for minimal, premium talking-head Reels. The text of
 * each page lives in `docs/visual-studio/*.md` so it also reads on GitHub; the app bundles it at
 * build time. No frames of the source video are stored: pages link to the moments they describe.
 */

/** The tutorial the scene types were studied from. */
export const SOURCE_VIDEO = "https://www.youtube.com/watch?v=g9xoKm5DEeU";

/** The source video at `seconds`. */
export function sourceAt(seconds: number): string {
  return `${SOURCE_VIDEO}&t=${Math.max(0, Math.floor(seconds))}s`;
}

/** `m:ss`, as the source video's player shows it. */
export function clockOf(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** The look of a scene's background, used to tint its preview and its stripe in the cut list. */
export type SceneTone = "dark" | "paper" | "blue" | "photo";

/** The ten scene types, by their number. */
export type SceneNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

export interface SceneType {
  /** The file name without `.md`, also the page's address (`/visual-studio/<slug>`). */
  slug: string;
  number: SceneNumber;
  title: string;
  /** When the narration calls for this scene. */
  useWhen: string;
  tone: SceneTone;
  /** Where the tutorial explains this type, in seconds. */
  watchAt: number;
  keywords: readonly string[];
}

export const SCENE_TYPES: readonly SceneType[] = [
  {
    slug: "captions",
    number: 1,
    title: "Cinematic captions",
    useWhen: "The speaker is on screen. One or two key words big, the rest tucked into the gaps.",
    tone: "photo",
    watchAt: 77,
    keywords: ["captions", "a-roll", "typography", "inter", "playfair"],
  },
  {
    slug: "b-roll-and-text",
    number: 2,
    title: "B-roll and text",
    useWhen: "The line describes an action or a feeling you could film.",
    tone: "photo",
    watchAt: 120,
    keywords: ["b-roll", "stock", "footage", "vignette", "paper texture"],
  },
  {
    slug: "paintings",
    number: 3,
    title: "Painting and text",
    useWhen: "A small story or a philosophical point that stock footage would cheapen.",
    tone: "photo",
    watchAt: 149,
    keywords: ["painting", "art", "slide-in", "paint texture", "rough paper"],
  },
  {
    slug: "line-and-text",
    number: 4,
    title: "Line and text",
    useWhen: "One thought links two or three ideas; the line carries the eye between them.",
    tone: "dark",
    watchAt: 175,
    keywords: ["line", "stroke", "camera follow", "draw"],
  },
  {
    slug: "line-and-illustrations",
    number: 5,
    title: "Line and illustrations",
    useWhen: "The narration walks through stages, phases or a progression.",
    tone: "dark",
    watchAt: 200,
    keywords: ["line", "zigzag", "illustration", "progression", "dot"],
  },
  {
    slug: "text-centric",
    number: 6,
    title: "Text-centric quote",
    useWhen: "A quotable sentence or a line of self-talk that should land on its own.",
    tone: "blue",
    watchAt: 239,
    keywords: ["quote", "quotation marks", "text", "statement"],
  },
  {
    slug: "centre-illustration",
    number: 7,
    title: "Centre illustration",
    useWhen: "One abstract idea, a metaphor or a person, drawn large in the middle.",
    tone: "paper",
    watchAt: 252,
    keywords: ["illustration", "figure", "brain", "spiral", "texture", "rough edges"],
  },
  {
    slug: "side-illustration",
    number: 8,
    title: "Side illustration and text",
    useWhen: "Two things side by side, or a numbered list counted round a half circle.",
    tone: "paper",
    watchAt: 299,
    keywords: ["side", "half circle", "list", "comparison", "rotating text"],
  },
  {
    slug: "object-and-text",
    number: 9,
    title: "Object and text",
    useWhen: "One real thing: a photo, a document, an instrument, a person's portrait.",
    tone: "paper",
    watchAt: 322,
    keywords: ["object", "photo", "callout", "archival", "portrait"],
  },
  {
    slug: "graphs",
    number: 10,
    title: "Graphs and statistics",
    useWhen: "A number, a trend or a rate; the camera rides the line as it grows.",
    tone: "dark",
    watchAt: 334,
    keywords: ["graph", "chart", "statistics", "numbers", "grid", "glow"],
  },
];

/** The two pages that are not a scene type. */
export const EXTRA_PAGES = {
  overview: {
    slug: "overview",
    title: "The style",
    summary: "The style in one paragraph, sequencing rules and how a producer learns a style.",
  },
  finishedEdit: {
    slug: "finished-edit",
    title: "The finished edit, cut by cut",
    summary: "A 57-second Reel built from these scenes: every cut, pacing, sound and the workflow.",
    watchAt: 1073,
  },
} as const;

const sources = import.meta.glob<string>("../../../../../docs/visual-studio/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

function slugOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");
  return name === "README" ? EXTRA_PAGES.overview.slug : name;
}

const markdownBySlug = new Map(Object.entries(sources).map(([path, text]) => [slugOf(path), text]));

/** A page's markdown, or undefined when its file is missing. */
export function visualStudioMarkdown(slug: string): string | undefined {
  return markdownBySlug.get(slug);
}

/** Scene types whose page exists, in number order. */
export const sceneTypes: readonly SceneType[] = SCENE_TYPES.filter((scene) =>
  markdownBySlug.has(scene.slug),
);

export function sceneType(slug: string): SceneType | undefined {
  return sceneTypes.find((scene) => scene.slug === slug);
}

/**
 * One scene of the finished edit: its place in the 57-second Reel (seconds) and its type, or
 * `null` for the speaker on camera with captions.
 */
export interface Cut {
  start: number;
  end: number;
  type: SceneNumber | null;
  line: string;
}

/** The finished edit's cut list, from `docs/visual-studio/finished-edit.md`. */
export const FINISHED_EDIT_CUTS: readonly Cut[] = [
  { start: 0, end: 2.03, type: null, line: "There's four career patterns, psychologically." },
  { start: 2.03, end: 6.0, type: 10, line: "There's linears who just go up and up…" },
  { start: 6.0, end: 7.77, type: null, line: "And they only change when something is better." },
  { start: 7.77, end: 11.13, type: null, line: "There are transitories who skip around…" },
  { start: 11.13, end: 12.2, type: 3, line: "I'm going to be a barista" },
  { start: 12.2, end: 14.07, type: 3, line: "and I fell in love with a girl in San Diego." },
  { start: 14.07, end: 15.13, type: null, line: "There are what's called" },
  { start: 15.13, end: 17.13, type: 10, line: "expert, which is like slow and steady." },
  { start: 17.13, end: 19.63, type: 9, line: "My dad had the same job for 42 years" },
  { start: 19.63, end: 23.8, type: 7, line: "because it was secure and low stress." },
  { start: 23.8, end: 25.5, type: null, line: "A lot of people who are watching this show" },
  { start: 25.5, end: 28.17, type: 7, line: "are spirals, for every 7 to 12 years." },
  { start: 28.17, end: 29.83, type: 2, line: "What they need is to take their career" },
  { start: 29.83, end: 31.57, type: 2, line: "down to the studs and start again." },
  { start: 31.57, end: 32.83, type: null, line: "The first turn is hardest." },
  { start: 32.83, end: 35.33, type: 9, line: "leaving the French horn and becoming a scientist," },
  { start: 35.33, end: 36.67, type: null, line: "that was brutal." },
  { start: 36.67, end: 39.5, type: 9, line: "Going back and getting a PhD…" },
  { start: 39.5, end: 43.53, type: null, line: "it was really, really, really hard…" },
  { start: 43.53, end: 47.2, type: 7, line: "Maybe in 10 years I'll be a circus clown…" },
  { start: 47.2, end: 48.67, type: null, line: "But the whole point is that" },
  {
    start: 48.67,
    end: 50.77,
    type: 6,
    line: "that's what it means to live an entrepreneurial life",
  },
  { start: 50.77, end: 54.83, type: 4, line: "your calling… the agility and the courage" },
  { start: 54.83, end: 57.27, type: null, line: "in the business of life." },
];
