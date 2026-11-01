# Type 3: Painting and text

## Summary
A classical (or AI-painted, in the classical manner) painting that literally depicts the sentence fills the 9:16 frame. It gets a brush-stroke "paint" texture, a dark rough-paper overlay and a heavy vignette, so it reads as a physical canvas. Then 2-4 words of cinematic type sit in the negative space next to the main subject, and the shot is revealed with a fast horizontal camera slide-in. Arthur uses it for philosophical or emotional statements and small personal stories ("And I fell in love with a girl in San Diego", "adored by their husbands", "it's vipassana"), where a literal B-roll clip would look cheap. The painting carries the mood and the type carries the key word.

## Frame log
| Timestamp | On screen | Change since previous |
|---|---|---|
| 02:29.0-02:29.5 | Tutorial overview board: dark grid canvas (#2d2e32, teal/blue corner glow) with rounded-square cards linked by dotted lines: 1 "On-screen captions", 2 "B-roll + text" (both with a glowing blue outline and white crack lines, marking them as done), 3 "Paintings" (St Thomas Aquinas portrait with grey "St Thomas Aquinas" caption), 4 at the right edge. | Start of section. |
| 02:30.0 | Same board, Gaussian-blurred, camera mid-pan right and down. | Blurred camera move (~500 ms). |
| 02:30.5 | Card 3 "Paintings" centred. Card 4 "Line + text" ("The work of art / *already exists*") and 5 are visible. | Pan settled. |
| 02:31.0-02:34.0 | Presenter on the right. On the left, three 9:16 reels side by side (each ~13% of the 16:9 width, y 29-70%), all playing. (a) Dicksee's *Romeo and Juliet*: "adored" bold white sans plus "by their husbands." small. (b) A golden meditating monk: "it's" small plus "*vipassana,*" large serif italic. (c) A warm family-dinner painting: "a" small, "conversation" bold sans filled with a blue sky/water image, and "with ... them" small. | Words build one at a time: "by" 02:31.5, "their husbands." 02:32.0-02:32.5, "with" 02:33.0, "them" 02:33.5. Reel (c) blur-cuts from "and you're having" to "a conversation" at about 02:31.0. |
| 02:34.5 | Same three reels, larger, with horizontal motion blur. The presenter is pushed right. | Transition: zoom and slide toward the board. |
| 02:35.0-02:36.5 | The three reels fill the board (each ~20% width, y 17-83%) with final text, static. | Slow push-in (reels grow ~5% over 1.5 s). |
| 02:37.0 | Presenter, heavily blurred (~40 px). | Blur transition. |
| 02:37.5-02:38.0 | Presenter full frame, sharp. | Blur resolves (~300 ms). |
| 02:38.5 | Board: untextured reel of Hayez's *The Kiss* (x 15-40% of the 16:9 frame). On the right: grey label "Arthur's script" and "And I *fell in love* / with a girl in San Diego." (white sans, "fell in love" in blue serif italic). | New board state. |
| 02:39.0-02:39.5 | A thin white curved arrow draws from the script toward the painting. The reel shifts right ~4%. | Arrow draws (~500 ms). |
| 02:40.0 | Script and arrow blur out. The reel moves toward the centre. | Blur and slide. |
| 02:40.5-02:41.5 | Reel centred (x 36-63%). Two white pill chips, "fx Paint texture" and "fx Rough paper texture" (blue rounded fx icon, drop shadow), sit on the right. The cursor drags "Paint texture" onto the painting. | Chips fade in, then the drag. |
| 02:42.0 | Paint texture applied: the stone wall, hat and dress gain swirly embossed brush strokes. Colours are unchanged. | Chip consumed. |
| 02:42.5-02:43.0 | "Rough paper texture" chip dragged onto the painting. | Drag. |
| 02:43.5 | Painting much darker (est. -35% luminance), desaturated toward olive and brown, with coarse paper grit and a heavy vignette (top-left and bottom corners almost black). | Rough paper applied. |
| 02:44.0-02:44.5 | Text block in a selection box at the board's right (x 82-94%): "And I fell in love / with a girl in / *San* / *Diego.*" | Block appears. |
| 02:45.0-02:45.5 | Block dragged onto the wall area right of the hat (reel x 53-95%, y 24-42%). | Drag. |
| 02:46.0-02:49.5 | Final composite holds. The cursor leaves. | Static. Board camera pushes in very slowly. |
| 02:50.0 | Reel content smeared horizontally (strong motion blur). Text streaks at the right edge. | Reel plays its camera slide-in. |
| 02:50.5-02:52.5 | Settled composite. The tutorial camera pushes in (reel height 86% to 96% of the frame). | Push-in. |
| 02:53.0-02:54.5 | Cut to the presenter talking. | Hard cut. |

Fine timing of the slide-in (30 fps extraction, 02:50.0-02:50.6): 170.00-170.10 s is pure black (3 frames). At 170.13 s the first image frame is very blurred, the subject sits ~17% of the reel width right of its final position, and "San Dieg" is clipped at the right edge. By 170.37 s it is nearly settled and by 170.50 s fully sharp. The painting then holds still until a blur-out at 172.8-172.9 s.

## Anatomy
**Layout (% of the 9:16 reel)**
- The painting is a full-bleed cover crop. The main subject (faces or torso) sits in the lower-left two-thirds, or centred for single figures.
- The text goes in the largest calm area beside the subject's head or chest, never over a face.
  - *The Kiss*: block at x 55-93%, y 24-42%, right edge ~7% from the frame edge, on the bare wall.
  - *vipassana*: x 20-90%, y 51-60%, across the chest, under the face.
  - *adored*: x 27-70%, y 46-55%, over the white sleeve.
  - *conversation*: x 16-85%, y 50-58%, over the table.
- Safe margins: at least 6% left and right. Text stays inside y 20-60%, clear of the platform UI zones.

**Layers, back to front**
1. Painting (cover).
2. Paint/brush-stroke texture (emboss/displacement, ~30-40% strength).
3. Rough paper texture (multiply, dark and gritty).
4. Vignette (radial; corners drop to ~#100e0b).
5. Text: small lead-in words, then the big emphasis word, then small trailing words.

**Typography**
- Lead-in and trailing words: neo-grotesk sans (Inter, Helvetica Neue or SF Pro; double-storey a, flat terminals), weight 500-600, white #F4F2EC.
  - Size about 2.0-2.6% of reel height, which is 38-50 px at 1920.
  - Sentence case, tracking about -0.01em, line-height ~1.1.
- Emphasis word, three styles seen:
  - **Heavy didone italic** ("San Diego."): high contrast, ball terminals, black/bold weight. Playfair Display Black Italic, or Bodoni Moda Bold Italic as a guess. Cap height ~6% of reel height; font size ~8-8.5% (150-165 px). Line-height ~0.85, two stacked lines.
  - **Regular serif italic** ("vipassana,"): moderate contrast, light-to-regular weight. Instrument Serif Italic or Editorial New Italic. ~7.5% of height (~145 px).
  - **Bold neo-grotesk** ("adored", "conversation"): Helvetica Neue Bold or Inter Bold, tracking -0.03em, ~7% (~135 px). It can be image-filled (sky-blue to deep blue, #9cc8f0 to #1f4fc0) through background-clip.
- Size ratio between the big word and the small words is about 3.5-4 to 1.
- Composition is staggered: small words hang at the corners of the big word, top-left ("a", "it's", "And I fell in love") and bottom-left or bottom-right ("by their husbands.", "with ... them"). Line 2 of the small text is indented ("with a girl in" starts ~12% right of line 1). Trailing punctuation (comma, period) is kept for a spoken feel.

**Colour (estimated)**
- Textured *Kiss*:
  - Wall: lit area #7a6f52, shadowed area #3a3428.
  - Corners: #14120e.
  - Dress (desaturated blue): #8796a8.
  - Red cloak: #5a1f17.
- Warm paintings: gold #c08a3a, umber #5a3a1c, cream #e8d6b0.
- Text: #F4F2EC with no stroke. Possibly a very faint shadow, rgba(0,0,0,.25), blur 12 px.
- Blue emphasis (script highlight, image fill): ~#3D7FE0.

**Textures**
- Paint texture: visible swirly brush ridges, strongest in flat areas (wall, sky), about 30-40% visible.
- Rough paper: coarse mottled grit, multiplied. It darkens the image ~30-40% and lowers contrast in the highlights.
- Vignette: strong. Corners about -70%, centre untouched, radius ~65%.
- No chromatic aberration.

**Imagery treatment**
- Use real or AI oil paintings with warm, low-key lighting. Grade warm or olive, saturation ~0.85.
- The image fills the whole reel; there are no borders.

## Motion
- **Camera slide-in (the signature reveal).**
  - The reel opens on ~100 ms of black (3 frames).
  - The whole composite (painting plus text, as one group) enters right to left from about +20-25% of the reel width.
  - Horizontal motion blur is strong on the first 2 frames (~60 px at 1080 wide), then fades.
  - It settles in ~330 ms (first visible frame to rest). The feel is a hard expo/quart ease-out: most of the distance is covered in the first 100 ms.
  - Possibly a slight overscale, about 1.06 to 1.0 (estimated).
- **Hold.** Static or near static for the rest of the line (~2.3 s in the example). Optionally add a 1-2% slow push.
- **Text.**
  - Small words reveal word by word in sync with the voice: each word fades from 0 to 100% opacity (passing through grey), ~150-200 ms per word, stagger equal to the speech timing.
  - The big emphasis word arrives on its spoken syllable with a ~200 ms fade and a slight blur (8 px to 0).
  - In the slide-in example the text was already present and rode in with the painting.
- **Between paintings.** Blur-dissolve cuts: the outgoing frame blurs (~150 ms, Gaussian ~20-30 px), then a cut or cross-blur to the next painting. Seen on reel (c) at 02:31.0 and at the end of *The Kiss* at 02:52.8.
- **Out.** Blur-out (~150-200 ms) into the next scene, or a hard cut to the talking head.

## Variants
1. ***Romeo and Juliet* (Dicksee)**: bold white sans "adored" with "by their husbands." small under-left, over the white sleeve, mid-frame. Bright, saturated painting with a lighter texture.
2. **Meditating monk (golden, AI-style)**: small "it's" plus large regular serif italic "*vipassana,*" over the chest. Monochrome warm gold.
3. **Family dinner**: "a" small top-left, "conversation" bold sans **image-filled with a blue texture** (cool accent against the warm painting), "with" bottom-left, "them" bottom-right. The small words spread to the width of the big word.
4. ***The Kiss* (Hayez), the worked example**:
   - Heavy treatment: paint, rough paper and vignette.
   - Right-aligned stacked block: small "And I fell in love / with a girl in" plus heavy didone italic "San / Diego.".
   - Revealed with the horizontal slide-in.

## Recreate recipe
1. **Stage.** Use a 1080x1920 `#scene` with `overflow:hidden; background:#000`. Inside it, `#cam` (the transformed group) holds `#painting`, `#paint-fx`, `#paper`, `#vignette` and `#type`.
2. **Painting.** Use `<img id="painting">` with `width:1080px; height:1920px; object-fit:cover; object-position:<subject-focus>` and `filter: brightness(.78) contrast(1.06) saturate(.85) sepia(.12)`.
3. **Paint texture.** Option A is an SVG filter on the image:
   ```html
   <filter id="paint"><feTurbulence type="fractalNoise" baseFrequency="0.012 0.045" numOctaves="3" seed="7" result="n"/>
   <feDisplacementMap in="SourceGraphic" in2="n" scale="9" xChannelSelector="R" yChannelSelector="G" result="d"/>
   <feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves="2" seed="3" result="n2"/>
   <feDiffuseLighting in="n2" surfaceScale="2.2" lighting-color="#fff" result="emb"><feDistantLight azimuth="235" elevation="55"/></feDiffuseLighting>
   <feBlend in="d" in2="emb" mode="soft-light"/></filter>
   ```
   Option B, better quality: a pre-made oil brush-stroke texture PNG over the painting with `mix-blend-mode:overlay; opacity:.35`.
4. **Rough paper.** `#paper` is a full-frame div with a dark crumpled-paper texture (or an SVG `feTurbulence baseFrequency="0.9" numOctaves="4"`, converted to grey with `feColorMatrix`), using `mix-blend-mode:multiply; opacity:.55`. Add a second grain layer: `baseFrequency 1.4`, `mix-blend-mode:overlay; opacity:.12`. Bake both statically. Do not animate the noise seed.
5. **Vignette.** `#vignette { background: radial-gradient(ellipse 75% 65% at 50% 45%, transparent 35%, rgba(12,10,8,.55) 75%, rgba(8,7,5,.85) 100%); }`
6. **Type block.** Absolutely position it in the empty area beside the subject (for the *Kiss* layout: `right:72px; top:460px; text-align:left`).
   - `.lead { font:500 42px/1.1 Inter, "Helvetica Neue", sans-serif; letter-spacing:-.01em; color:#F4F2EC; }`
   - `.lead.l2 { margin-left:130px; }` (staggered indent)
   - `.hero { font:900 italic 160px/.84 "Playfair Display", "Bodoni Moda", serif; letter-spacing:-.02em; color:#F4F2EC; }`
   - Alternative heroes: `font:400 italic 150px/.9 "Instrument Serif"`, or `font:700 140px/.9 Inter; letter-spacing:-.03em`.
   - For an image-filled word: `background:url(sky.jpg) center/cover; -webkit-background-clip:text; color:transparent`.
   - Optional legibility shadow: `text-shadow:0 2px 18px rgba(0,0,0,.25)`.
7. **Split** the lead text into `<span class="w">` per word for the voice-synced reveal.
8. **GSAP timeline**, paused and seeked by HyperFrames:
   ```js
   const tl = gsap.timeline({paused:true});
   tl.set('#cam',{opacity:0})
     .set('#cam',{opacity:1, x:240, scale:1.06}, 0.10)                    // after 100 ms black
     .to('#cam',{x:0, scale:1, duration:0.34, ease:'expo.out'}, 0.10)
     .fromTo('#mblur feGaussianBlur',{attr:{stdDeviation:'60 0'}},{attr:{stdDeviation:'0 0'}, duration:0.22, ease:'power2.out'}, 0.10) // SVG filter on #cam
     .from('.lead .w',{opacity:0, duration:0.18, ease:'power1.out', stagger:{each:0.16}}, 0.25)        // or per-word times from the word timings
     .from('.hero',{opacity:0, filter:'blur(8px)', duration:0.22, ease:'power2.out'}, heroTime)
     .to('#cam',{scale:1.02, duration:sceneDur, ease:'none'}, 0.45)        // optional slow push
     .to('#scene',{filter:'blur(24px)', duration:0.16, ease:'power2.in'}, sceneDur-0.16);   // blur-out
   ```
   Apply directional motion blur with an SVG `filter:url(#mblur)` on `#cam` (`<feGaussianBlur stdDeviation="60 0"/>`). CSS `blur()` is not directional.
9. **Word timing.** Put each word's reveal at its timestamp from the voice word timings (the katha timing JSON). The hero word lands on its stressed syllable.

## Do / Don't
- **Do** choose a painting that literally shows the sentence (lovers for love, a monk for meditation). The image does the explaining.
- **Do** darken it and texture it heavily. The rough-paper darkening plus vignette is what makes it read as premium, and it also gives white type contrast without a scrim.
- **Do** put text in the subject's negative space with an asymmetric, staggered block, and keep only 1-2 hero words big.
- **Do** mix one sans voice (small words) with one dramatic serif italic, or one bold sans. One hero style per scene.
- **Do** make the slide-in fast (≈330 ms) with real directional blur, then hold still.
- **Don't** put text over faces, centre-justify everything, or add boxes, strokes or drop-shadow plates behind the text.
- **Don't** use clean, bright, high-saturation museum scans as they are. Untextured, they look like a stock slideshow.
- **Don't** Ken-Burns pan slowly across the painting. The motion is one quick slide, then stillness.
- **Don't** use more than one accent colour. The blue fill appears only on a single emphasis word, as a cool counterpoint to the warm painting. For Loomcast, swap it to Thread #4a52d1 if brand rules apply.
- **Don't** animate the grain. Keep the texture static, like a physical canvas.

## Key moments

Each link opens the tutorial at that moment.

- [02:35.5](https://www.youtube.com/watch?v=g9xoKm5DEeU&t=155s) (three variants side by side, typography styles)
- [02:41.0](https://www.youtube.com/watch?v=g9xoKm5DEeU&t=161s) (untextured painting plus effect chips, the "before")
- [02:43.5](https://www.youtube.com/watch?v=g9xoKm5DEeU&t=163s) (after paint and rough paper, the darkened look)
- [02:47.0](https://www.youtube.com/watch?v=g9xoKm5DEeU&t=167s) (final composite: stacked "San Diego." block)
- [02:50.0](https://www.youtube.com/watch?v=g9xoKm5DEeU&t=170s) (slide-in mid-motion blur)
