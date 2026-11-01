# Type 6: Text-centric quote

## Summary
A full-bleed, rough-paper background in either off-white or saturated cobalt blue. Two large quotation marks bracket the centre of the frame, and a short cinematic line writes itself in word by word between them. The editor uses it when the narration is a quoted thought or a self-talk line ("What is this trying to teach me?", "Yeah, okay, I can deal with this."). The words themselves are the visual: there is no illustration, line or camera move, just a pause that lets one sentence land.

## Frame log
Times are absolute tutorial timestamps.

| Time | On screen | Change since previous |
|---|---|---|
| 03:59.5 | Roadmap board: card 5 "Line + illustrations" (with a crack overlay), card 6 dim on the right | — |
| 04:00.0 | Same board, motion-blurred | Pan right and up toward card 6 |
| 04:00.5 | Card 6 "Text-centric scenes" centred. Thumbnail: blue textured square, white slanted quotes, "Yeah, okay, / I can deal / with this." Card 7 "Center illustrations" dim. | Pan settles |
| 04:01.0–04:02.0 | Two blank 9:16 reels side by side on a dark grid: L pure white #ffffff, R flat blue #0b34ec. Each about 252×448 px in a 960 frame, with a soft drop shadow and rounded corners (tutorial chrome). | Cut |
| 04:02.5–04:03.5 | A tutorial UI pill "fx Rough texture" is dragged from the right onto the gap between the reels | UI only |
| 04:04.0–04:04.5 | Texture applied. L becomes warm light-grey speckled paper (mean #d1cecb with grey flecks #a8a8a8). R becomes mottled, felted blue paper (mean #0f31d9, dark blotches #0018b8, pale fibres) with a darker vignette. | Radial dissolve from the drop point, about 300 ms (tutorial effect) |
| 04:05.0 | L: a blurred blue blob where the left quote will be | The quote mark is blurring in |
| 04:05.5–04:07.0 | Quotes in place, no text. L: blue serif "66" quote at (5%, 43%) and "99" quote at (91%, 48%). R: white slanted sans quotes at (13%, 44%) and (88%, 44%). | Static |
| 04:07.0–04:08.0 | UI pill "Aa Cinematic text" dragged in | UI only |
| 04:08.3–04:09.4 | Text writes in on both reels at once. L: "What is this trying to" (small blue sans), then "teach me?"" (large blue serif bold italic). R: "Yeah, okay," (small white sans), then "I can deal" (huge white sans ExtraBold), then "with this." (small, right-aligned). | Word-by-word blur-in at about 125 ms stagger |
| 04:09.5–04:10.0 | Final text. Slight push-in (reels 260 → 268 px wide) at 04:10.0. | Hold |
| 04:10.5–04:11.5 | Talking head | Cut, end of section |

## Anatomy
**Layout.** Positions are % of the 9:16 reel (x from the left, y from the top).
- The text block is vertically centred: it occupies about 41–57% of height, so its centre sits just below 50%.
- The quotes are placed first as fixed bookends and do not move. The text is set to fit between them.

*White variant ("teach me?")*
- Opening quote: x 5–12%, top at y 41%. It hangs left of the text column.
- Secondary line "What is this trying to": x 15–65%, baseline y 44.4%.
- Main line "teach me?": x 14.5–86%, baseline y 53.6%.
- Closing quote: tucked right after "?", top aligned to the main x-height (x 86–95%, y 47–49%).
- The text column is left-aligned at about 15% and the horizontal margin is only about 5%, so the block is wide.

*Blue variant ("I can deal")*
- Opening quote: x 10–16%, top at y 43.5%. It is level with the top of the secondary line.
- "Yeah, okay,": x 19%, baseline 46.5%.
- "I can deal": x 19–83%, baseline 53.6%.
- "with this.": right-aligned to x 82%, baseline 56.5%.
- Closing quote: x 84–90%, top at y 43%. It is raised to the secondary line's height, not the main line's.

**Layers, back to front.**
1. Base colour fill.
2. Paper texture (multiply on white; overlay or soft-light plus dark mottling on blue).
3. Vignette (blue only, edges about 20–25% darker: centre #1137e4, corners #0d2bae).
4. Quote marks.
5. Text.

There is no illustration, no line and no grain animation (the texture is a still).

**Typography.**

*White variant*
- Secondary: neo-grotesk sans Medium (Inter or SF Pro Text), about 56 px at 1080 wide (cap height ≈ 2.2% of reel height), blue.
- Emphasis: high-contrast didone serif Bold Italic, about 160 px (x-height ≈ 4.3% of reel height). Playfair Display Bold Italic is the closest free match: ball terminals, curly "t" and "a", heavy contrast. Tracking −0.01 em, blue.
- Quotes: Playfair Display Black, about 120 px, blue, curly 66/99 shapes.

*Blue variant*
- Secondary: sans Medium about 56 px.
- Emphasis: sans ExtraBold or Black about 140 px (cap height ≈ 5.4% of reel height), tracking −0.05 em (very tight; counters nearly touch).
- Tertiary "with this.": Medium about 46 px.
- Quotes: the straight, slanted double marks (″) from Inter Black Italic, about 150 px, white.

*Shared rules*
- Emphasis words are 2.5–3x the secondary size and carry the meaning ("teach me?", "I can deal").
- The secondary words are the soft lead-in or tail.
- Sentence case, no caps. Natural punctuation is kept (commas, full stops, question marks).
- Leading is extremely tight: the gap between the secondary baseline and the top of the main cap is about 0.2 em of the main size. Line-height is about 0.85 for the main line.
- A serif emphasis pairs with serif quotes; a sans emphasis pairs with sans quotes. The two schemes are never mixed.

**Palette.**

| Element | Hex |
|---|---|
| White paper base (warm light grey, not pure white) | #d1cecb |
| White paper flecks | #a8a8a8 |
| Ink blue (text and quotes on white) | #0a42f5 |
| Blue paper base | #0f31d9 |
| Blue paper, centre (lighter) | #1137e4 |
| Blue paper, edges | #0d2bae |
| Blue paper, dark mottling | #0018b8 |
| Blue paper, light fibres | #8aa4ff at low opacity |
| Text on blue | #ffffff |
| Pre-texture flat blue, for reference | #0b34ec |

**Texture.** Strength: luminance standard deviation is about 7 (white) and about 14 (blue) on 0–255.
- **White paper:** fine dense speckle, like granite or recycled card. Flecks are 1–4 px at 1080 and irregular, with no large-scale mottling. There is a faint warm tint and an almost invisible vignette.
- **Blue paper:** the texture is coarser and more visible. It looks like felt or blotting paper: low-frequency cloudy mottling (patches about 60–150 px), high-frequency pale fibres and a clear vignette.
- Neither texture animates.

## Motion
1. **Background.** Already present when the scene starts. The scene's own in/out transition is not shown in the tutorial; in the series it is likely a hard cut on the narration beat.
2. **Quote marks first.** The left quote blurs in (04:05.0, blurred blob → 04:05.5 sharp), about 300–400 ms: opacity 0 → 1 and blur about 12 px → 0, with no movement. The right quote follows within about 100–200 ms. Both hold, empty, before the words start (the tutorial shows about 2.5 s; in a real reel about 0.3–0.6 s, or simply as the speaker starts).
3. **Words write in place, one word at a time** (not letter by letter):
   - Measured stagger about 125 ms: L "What" 248.28 s, "is" 248.53, "this" 248.65, "trying" 248.78, "to" 248.90, "teach" 249.03, "me?"" 249.15.
   - Each word goes from opacity 0 → 1 with blur about 8–10 px → 0 over about 200–250 ms (ease-out). New words read as faint and blurred for 1–2 frames at 8 fps.
   - No translate, scale or letter-spacing animation is visible.
   - The big emphasis word blurs in more heavily (it is visibly soft at 249.03 s) and takes about 250 ms.
4. **Both reels write at the same pace.** The whole line (9 and 7 words) takes about 1.1 s, probably accelerated about 2x. In production, key each word to its narration timestamp.
5. **Hold.** The finished quote holds with no secondary motion. The tutorial adds a tiny push-in (scale about 1.00 → 1.03 over about 500 ms) at the end; a slow 2–3% scale drift over the hold is optional.
6. **Out.** Not shown. Recommended: cut on the next beat, or blur the whole block out (opacity 1 → 0, blur 0 → 10 px, 250 ms).

## Variants
1. **Light paper, serif emphasis.**
   - Warm off-white speckled paper, all-blue ink, curly serif quotes.
   - A small sans lead-in, then a huge Playfair-style bold italic phrase.
   - Introspective and literary in tone ("What is this trying to teach me?"). The asymmetric layout hangs left, with the closing quote tucked on the emphasis word.
2. **Blue paper, sans emphasis.**
   - Saturated cobalt felted paper with a vignette, all-white type, slanted straight quotes.
   - A small sans lead-in, a massive ExtraBold sans phrase and a small right-aligned tail.
   - Assertive, internal-monologue tone ("Yeah, okay, I can deal with this."). The layout is more centred, with both quotes raised to the top line.

Both share the same structure: bookend quotes, then three tiers (small lead-in, huge emphasis, optional small tail), with the emphasis on the middle tier.

## Recreate recipe
Canvas is 1080×1920. Fonts: Inter 500/800/900 (plus Black Italic for the quotes) and Playfair Display 700i/900.

1. **Root.** `#stage{width:1080px;height:1920px;position:relative;overflow:hidden}`, with class `.paper-white{background:#d6d3cf}` or `.paper-blue{background:#0f31d9}`.
2. **Texture layer** (`<svg class="tex" width=1080 height=1920>` absolutely positioned, `pointer-events:none`).
   - **White speckle:** `<filter id="speck"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7"/><feColorMatrix type="matrix" values="0 0 0 0 0.62  0 0 0 0 0.62  0 0 0 0 0.62  0 0 0 -9 6.2"/></filter>`, then `<rect width=100% height=100% filter="url(#speck)"/>`. The alpha threshold keeps only sparse flecks. Layer CSS: `mix-blend-mode:multiply; opacity:.55`. Add a second rect at baseFrequency 0.012 with very low alpha (about 0.04) for slight warmth variation.
   - **Blue felt:**
     - Mottling rect: `feTurbulence fractalNoise baseFrequency=0.008 numOctaves=3`, `feColorMatrix` to dark blue #0018b8 with alpha = noise × 0.5; `mix-blend-mode:multiply`.
     - Fibre rect: `feTurbulence turbulence baseFrequency=0.65 numOctaves=3`, `feColorMatrix` to #8aa4ff with an alpha threshold (`0 0 0 -7 4.6` style); `mix-blend-mode:screen; opacity:.35`.
     - Vignette: `.vig{position:absolute;inset:0;background:radial-gradient(ellipse 75% 60% at 50% 45%, transparent 40%, rgba(5,15,90,.35) 100%)}`.
   - Bake the textures to a PNG once if render speed matters. They are static.
3. **Quote marks** (absolute, placed before the text):
   - White variant: `.q{font:900 120px/1 'Playfair Display';color:#0a42f5}`. Left at `left:54px; top:787px` (“). Right (”) at `left:930px; top:905px`, the final position after "me?". Tune to the measured width of "teach me?".
   - Blue variant: `.q{font:italic 900 150px/1 Inter;color:#fff}`, glyph `"`. Left at `left:108px; top:835px`, right at `left:908px; top:825px`.
4. **Text block** (absolute, left-aligned column):
   - White variant: `left:162px; top:800px`.
     - `.lead{font:500 56px/1 Inter;color:#0a42f5;letter-spacing:-0.01em}`
     - `.hero{font:italic 700 160px/0.85 'Playfair Display';color:#0a42f5;letter-spacing:-0.01em;margin-top:6px}`
   - Blue variant: `left:205px; top:830px`.
     - `.lead{font:500 56px/1 Inter;color:#fff}`
     - `.hero{font:800 140px/0.86 Inter;letter-spacing:-0.05em;color:#fff;margin-top:4px}`
     - `.tail{font:500 46px/1 Inter;text-align:right;width:fit-content;margin-left:auto}`. Its right edge aligns to the hero's right edge (wrap hero and tail in an inline-block).
   - Split every word into `<span class="w" style="display:inline-block">`. Keep the real spaces outside the spans.
5. **Fit check.** The hero line must sit between the two quotes. Measure `hero.getBoundingClientRect().width` and shrink the font-size until hero width ≤ 0.78 × 1080 (white) or 0.66 × 1080 (blue). Then position the closing quote relative to the hero's right edge (white) or keep it fixed (blue).
6. **GSAP timeline.**
   ```js
   const tl = gsap.timeline({paused:true});
   gsap.set('.w',{opacity:0, filter:'blur(9px)'});
   tl.fromTo('.q',{opacity:0, filter:'blur(14px)'},
                 {opacity:1, filter:'blur(0px)', duration:0.35, ease:'power2.out', stagger:0.15}, 0)
     // word timings: from narration (t[i]); fallback stagger 0.22s at real speed
     .to('.w',{opacity:1, filter:'blur(0px)', duration:0.24, ease:'power2.out',
               stagger:(i)=> wordTimes ? wordTimes[i]-wordTimes[0] : i*0.22}, 0.45)
     .to('.hero .w',{duration:0.32}, '<') // emphasis words: slightly longer blur-in
     .to('#block, .q',{scale:1.025, transformOrigin:'50% 50%', duration:3, ease:'none'}, 0.45); // optional hold drift
   // exit (if not hard cut):
   tl.to('#block, .q',{opacity:0, filter:'blur(10px)', duration:0.25, ease:'power1.in'}, '+=0.4');
   ```
   For HyperFrames, keep it deterministic: no random seeds at runtime and a fixed `seed` in `feTurbulence`.
7. **Duration.** Roughly the spoken length of the quote plus 0.6–1.0 s of hold. The whole scene is typically 2.5–4 s.

## Do / Don't
- Do use only two colours per scene: the paper and one ink (blue on off-white, or white on blue).
- Do make the paper visibly rough. The texture is what makes it read as a premium print rather than a flat slide. Keep it static.
- Do keep the off-white warm grey (#d1cecb–#d6d3cf), never pure #ffffff, and give the blue a vignette.
- Do place the quotes first, then write the words between them on speech timing with opacity plus blur only.
- Do stack three tiers: a small lead-in, one huge emphasis phrase and an optional small tail. Use tight leading so the tiers lock together into one shape.
- Do match the quote style to the emphasis typeface: serif quotes with the serif italic, slanted sans quotes with the heavy sans.
- Don't type letter by letter with a cursor, slide words in or bounce them. Avoid word-colour karaoke here.
- Don't centre-justify every line or give all lines the same size. The size contrast is the design.
- Don't add illustrations, lines, emojis, boxes, outlines or drop shadows on text.
- Don't animate the texture (no boiling noise) or add camera shake. Only a near-imperceptible push-in is allowed.
- Don't exceed about 10 words. If the quote is longer, cut it down to the emotional core.

## Key moments

Each link opens the tutorial at that moment.

- [04:00.5](https://www.youtube.com/watch?v=g9xoKm5DEeU&t=240s) — roadmap card 6 thumbnail (blue variant reference)
- [04:04.5](https://www.youtube.com/watch?v=g9xoKm5DEeU&t=244s) — both paper textures, blank (texture reference)
- [04:06.0](https://www.youtube.com/watch?v=g9xoKm5DEeU&t=246s) — quotes placed, no text (bookend positions)
- [04:09.0](https://www.youtube.com/watch?v=g9xoKm5DEeU&t=249s) — mid-write: emphasis words still blurred
- [04:09.5](https://www.youtube.com/watch?v=g9xoKm5DEeU&t=249s) — final state, both variants
