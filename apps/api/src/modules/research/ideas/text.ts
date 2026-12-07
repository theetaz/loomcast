// Words for the daily ideas: tokens, light stemming and a small concept lexicon, so posts and
// threads about the same thing meet even when they word it differently ("motor" and "engine",
// "reactor" and "fission"). Pure functions; the rules' clustering and the niche fit build on them.

/** Words that say nothing about a topic: English function words and social-media filler. */
const STOPWORDS = new Set(
  `a about above after again against all almost also am an and any are around as at away back be
because been before being below between both but by can cannot could did do does doing done down
during each even ever every few for from further get gets getting go goes going gone got had has
have having he her here hers herself him himself his how however i if in into is it its itself
just know like make makes making many may me might more most much must my myself never new no nor
not now of off often on once one only or other our ours ourselves out over own really right same
say says see seen she should show shows so some still such take than that the their theirs them
themselves then there these they thing things think this those through to too under until up upon
us use used uses using very want was way ways we well were what when where which while who whom
whose why will with without would yes yet you your yours yourself yourselves actually
basically literally simply ever here's that's it's what's there's don't doesn't didn't can't won't
isn't aren't wasn't weren't i'm you're we're they're i've you've we've they've let's
comment comments commenting follow following followers subscribe like likes share shares save
link bio dm dms send sent guide guides step steps video videos reel reels short shorts post posts
part watch watching full episode clip channel page today tomorrow day days week weeks year years
first last next time times people person guy guys man woman thanks thank please check click
tiktok instagram youtube fyp foryou foryoupage viral trending explore explorepage reelsinstagram
til eli5 til today learned look looks looking feel amazing awesome incredible insane crazy cool
best worst real true fact facts lot lots bit little big huge small kind sort type work works
working worked hn ask via vs per let lets made build built open data`
    .split(/\s+/)
    .filter((word) => word !== ""),
);

/**
 * Concepts: each canonical word stands for the stems listed with it. A token whose stem is listed
 * also adds the concept, weighted like a word of its own, so "motor" and "piston" posts share
 * "engine". Kept to science, engineering, machines and war machines; ambiguous words (lift, power)
 * are left out on purpose.
 */
const CONCEPTS: Readonly<Record<string, readonly string[]>> = {
  engine: ["engine", "motor", "piston", "crankshaft", "combustion", "cylinder", "camshaft", "v8"],
  nuclear: ["nuclear", "reactor", "fission", "uranium", "plutonium", "fusion", "radioactiv"],
  tank: ["tank", "armor", "armour", "antitank", "apfsds", "sabot", "abram", "leopard", "t72"],
  missile: ["missile", "rocket", "warhead", "icbm", "hypersonic", "javelin", "stinger"],
  aircraft: ["aircraft", "airplane", "plane", "fighter", "airliner", "boeing", "airbus", "stealth"],
  helicopter: ["helicopter", "rotor", "chopper"],
  submarine: ["submarine", "sonar", "torpedo"],
  ship: ["ship", "hull", "carrier", "vessel", "boat", "propeller"],
  elevator: ["elevator", "escalator"],
  electricity: ["electricity", "electric", "voltage", "circuit", "electron", "battery"],
  touch: ["touch", "touching", "repulsion", "pauli"],
  light: ["light", "photon", "laser", "optic", "lens", "prism"],
  sound: ["sound", "acoustic", "echo", "ultrasound", "sonic"],
  gravity: ["gravity", "gravitational", "orbit", "orbital"],
  space: ["space", "nasa", "astronaut", "satellite", "spacex", "starship", "moon", "mar", "planet"],
  heat: ["heat", "thermal", "temperature", "boil", "boiling", "steam"],
  water: ["water", "fluid", "liquid", "droplet", "drip", "splash"],
  bridge: ["bridge", "suspension", "truss"],
  car: ["car", "vehicle", "automobile", "gearbox", "transmission", "clutch"],
  gun: ["gun", "rifle", "bullet", "cartridge", "barrel", "artillery", "howitzer", "cannon"],
  drone: ["drone", "quadcopter", "uav"],
  computer: ["computer", "cpu", "chip", "transistor", "semiconductor", "processor"],
  brain: ["brain", "neuron", "neural"],
};

/** Stem → its concepts. */
const CONCEPT_OF = (() => {
  const map = new Map<string, string[]>();
  for (const [concept, stems] of Object.entries(CONCEPTS)) {
    for (const word of stems) {
      const key = stem(word);
      map.set(key, [...(map.get(key) ?? []), concept]);
    }
  }
  return map;
})();

/**
 * A light English stemmer: plural and verb endings only, so "engines", "engine's" and "engined"
 * meet without the over-cutting of a full stemmer.
 */
export function stem(word: string): string {
  let w = word.replace(/'s$/, "").replace(/'/g, "");
  if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && /(ches|shes|xes|sses|zes)$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us"))
    w = w.slice(0, -1);
  if (w.length > 6 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 5 && w.endsWith("ed") && !w.endsWith("eed")) w = w.slice(0, -2);
  // "running" → "run", "stopped" → "stop"; "fall" and "pass" keep theirs.
  if (/([b-df-hj-np-tv-z])\1$/.test(w) && !/(ll|ss|zz|ff)$/.test(w)) w = w.slice(0, -1);
  return w;
}

/** Removes links, mentions and "Comment X and I'll send…" calls to action. */
export function cleanText(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/(^|\s)@[\w.]+/g, " ")
    .replace(/\bcomment\s+["“']?[A-Za-z0-9 ]{1,30}["”']?\s+(and|&)\s+i('|’)?ll\s+[^.!?\n]*/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The topic words of `text`: lowercased, stopwords out, stemmed, at least 3 letters. */
export function tokens(text: string): string[] {
  const words = cleanText(text)
    .toLowerCase()
    .replace(/#/g, " ")
    .split(/[^\p{L}\p{N}']+/u)
    .map((word) => word.replace(/^'+|'+$/g, ""))
    .filter((word) => word.length >= 3 && !STOPWORDS.has(word) && !/^\d+$/.test(word));
  return words.map(stem).filter((word) => word.length >= 3 && !STOPWORDS.has(word));
}

/** The concepts `tokens` stand for, each once. */
export function concepts(words: readonly string[]): string[] {
  const found = new Set<string>();
  for (const word of words) for (const concept of CONCEPT_OF.get(word) ?? []) found.add(concept);
  return [...found];
}

/** Features of a text: its tokens, adjacent pairs (`car_engine`) and `concept:` entries. */
export function features(text: string): string[] {
  const words = tokens(text);
  const pairs = words.slice(1).map((word, index) => `${words[index]}_${word}`);
  return [...words, ...pairs, ...concepts(words).map((concept) => `concept:${concept}`)];
}

/** A sparse vector: feature → weight. */
export type Vector = Map<string, number>;

export function addTo(vector: Vector, feature: string, weight: number): void {
  vector.set(feature, (vector.get(feature) ?? 0) + weight);
}

export function norm(vector: Vector): number {
  let sum = 0;
  for (const value of vector.values()) sum += value * value;
  return Math.sqrt(sum);
}

/** Cosine similarity of two sparse vectors; 0 when either is empty. */
export function cosine(a: Vector, b: Vector): number {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let dot = 0;
  for (const [key, value] of small) dot += value * (large.get(key) ?? 0);
  const denominator = norm(a) * norm(b);
  return denominator === 0 ? 0 : dot / denominator;
}

/** Whether a title reads like an explainer question ("how", "why", "what happens"…). */
export function isExplainerPhrasing(text: string): boolean {
  return /\b(how|why|what happens|what if|inside|explained|science of|the reason)\b/i.test(text);
}

/** Whether `features` name any concept of the lexicon (science, engineering, machines). */
export function hasConcept(featureSet: ReadonlySet<string>): string[] {
  return [...featureSet].filter((feature) => feature.startsWith("concept:")).map(featureLabel);
}

/** The first sentence of `text`, cleaned, without hashtags, cut at a word to `max` characters. */
export function headline(text: string, max = 90): string {
  const clean = cleanText(text)
    .replace(/#[\p{L}\p{N}_]+/gu, " ")
    .replace(/^(til|today i learned)\s*(that|:|,)?\s*/i, "")
    .replace(/^(ask|show|tell|launch) hn\s*:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  const sentence = /^(.+?[.!?])(\s|$)/.exec(clean)?.[1] ?? clean;
  if (sentence.length <= max) return sentence.replace(/[.\s]+$/, "");
  const cut = sentence.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[,;:\s]+$/, "")}…`;
}

/** Display form of a feature: `car_engine` → "car engine", `concept:nuclear` → "nuclear". */
export function featureLabel(feature: string): string {
  return feature.replace(/^concept:/, "").replace(/_/g, " ");
}
