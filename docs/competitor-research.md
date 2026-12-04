# Competitor research

Competitor research is now part of **Research**: see [research.md](research.md).

A competitor is a followed research page. The Competitors routes still answer as a shim: a
competitor carries its `researchPageId`, following one follows its page, its notes are the page's,
and removing it archives the page. New scans happen on the page (`competitors.scan` answers
`409 moved_to_research`); scans started before still read, with their references and reports. See
[research.md, Competitors](research.md#competitors).

## Research data

Accounts and videos are research pages and posts, kept per workspace with their numbers over time
and, once extracted, how each post was made. The rules for listing, numbers, extraction, frames and
retention are in [research.md](research.md); the MCP tools in [mcp.md](mcp.md#research-tools).
