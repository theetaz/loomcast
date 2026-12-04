import { type Message, RESEARCH_TASK_END_BLOCK } from "@loomcast/contracts";

// Which research posts and pages a chat message is about, so the thread can show them as cards:
// the `research_task_end` block of the event a research task writes when it ends, blocks that
// name a post or page (`research.post`, `research.page`, or a `research.get_post` /
// `research.get_page` tool call), and links to a post or page in the message's own words
// (`kb.search` hits carry their `/w/<workspace>/research/posts/<id>` path).

export interface ResearchRef {
  kind: "post" | "page";
  id: string;
}

/** At most this many cards under one message; the rest stay links in the text. */
export const RESEARCH_CARDS_MAX = 4;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const LINK = new RegExp(`/research/(posts|pages)/(${UUID})(?![0-9a-f-])`, "gi");
const ID = new RegExp(`^${UUID}$`, "i");

function idOf(value: unknown): string | null {
  return typeof value === "string" && ID.test(value) ? value.toLowerCase() : null;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

/** The post and page cards a message shows, in the order the message names them, once each. */
export function researchRefs(message: Pick<Message, "content">): ResearchRef[] {
  const refs: ResearchRef[] = [];
  const add = (kind: ResearchRef["kind"], id: string | null) => {
    if (id === null || refs.some((ref) => ref.kind === kind && ref.id === id)) return;
    refs.push({ kind, id });
  };
  for (const block of message.content.blocks ?? []) {
    const fields = block as Record<string, unknown>;
    const tool = fields.name ?? fields.tool;
    const input = { ...record(fields.input), ...record(fields.args) };
    if (block.type === RESEARCH_TASK_END_BLOCK) {
      // An extraction is about its post; a listing about its page.
      const post = idOf(fields.postId);
      if (post !== null) add("post", post);
      else add("page", idOf(fields.pageId));
    } else if (block.type === "research.post" || tool === "research.get_post") {
      add("post", idOf(fields.videoId) ?? idOf(fields.postId) ?? idOf(input.videoId));
    } else if (block.type === "research.page" || tool === "research.get_page") {
      add("page", idOf(fields.pageId) ?? idOf(input.pageId));
    }
  }
  for (const match of message.content.text.matchAll(LINK)) {
    add(match[1]?.toLowerCase() === "posts" ? "post" : "page", idOf(match[2]));
  }
  return refs.slice(0, RESEARCH_CARDS_MAX);
}
