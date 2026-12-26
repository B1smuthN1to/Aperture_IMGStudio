# V5 Character Positioning

## Format

Normalized floats in the range **[0.0, 1.0]**.

- **x** — 0.0 is the left edge, 1.0 is the right edge
- **y** — 0.0 is the top edge, 1.0 is the bottom edge

V5 replaced V4.5's discrete 5×5 grid with free positioning, so **arbitrary continuous values are accepted**. You are not limited to the old five steps per axis.

## Prose → coordinate mapping

| Horizontal | x | Vertical | y |
|---|---|---|---|
| far left | 0.10 | top | 0.15 |
| left third | 0.25 | upper | 0.30 |
| left of center | 0.35 | slightly above center | 0.40 |
| center | 0.50 | middle | 0.50 |
| right of center | 0.65 | slightly below center | 0.60 |
| right third | 0.75 | lower | 0.70 |
| far right | 0.90 | bottom | 0.85 |

These are starting points, not fixed values. Interpolate freely.

## Anchor point

*Corrected 2026-10-20.* Per Anlatan staff, the point marks "not necessarily the center of the body. Center of what's depicted" — the middle of whatever part of the character is in frame. Earlier versions of this doc said it lands on the shoulders / upper body; that was a community guess and is superseded.

Practical effect: put the point where you want the middle of the visible figure. A full-body standing figure is centred on the whole figure, so y≈0.5 centres it vertically; for a bust, the point sits on the head and shoulders. What counts as "depicted" comes from the prompt, not the point — one regular notes that a character described only by their face will "still probably" come out as a head wherever you place it, even with `full body`.

In the UI, a character box starts on **AI's Choice**; switch it to **Custom** before positions apply (NovelAI's multi-character docs). Left on AI's Choice, subjects tend to land in the middle — "letting ai choose usually just results in very centered composition", per one user — and another gets anatomy errors and clones with four or more characters until positions are set. Box labels can be renamed and aren't part of the prompt (users).

## Emitting positions

On the label line, give coordinates plus a prose gloss:

```
Character 1 — Position: x≈0.25 y≈0.55 (left third, mid-height)
Character 2 — Position: x≈0.72 y≈0.38 (right third, upper body)
```

Keep coordinate order consistent with character-box order — character 1's coordinates go in the first character slot in the UI. NovelAI's multi-character docs add a tip (noted 2026-11-15): positions work best when they "do not conflict with the order of your character prompt boxes" and are reinforced in natural language. The docs don't spell out which order they mean, so by default number the boxes in reading order — left to right, top to bottom — and treat box order as a lever when placement slips.

**Reinforce placement in natural language** in the base prompt as well: "the witch on the left, the boy kneeling on the right." Positioning is a strong nudge, not a hard constraint, and the redundancy helps. A developer finds "character position conditioning via the character boxes seems to be very strong", and his starting advice for several characters is to "use the character prompt boxes and specify their positions" (added 2026-11-25).

**Distance drives bleed** (added 2026-10-31). Among one regular's causes of traits swapping between characters, the first he listed is placement: the closer two characters' points — or the tighter a canvas forces them together — the more they bleed. Space characters apart before reaching for per-character UC.

**Object boxes are an experiment.** A box usually adds a person, so the default is to keep objects in the base prompt and place them with prose. Positioned object boxes have been reported working, though — in late October one user placed a chalkboard with its own box and posted the position grid. Others treat boxes as general placement tools — "theyre more placement boxes"; "I've used it for text and inanimate objects" — one of them putting `no humans` in such a box (added 2026-11-25).

**Placing against a reference layout** (added 2026-11-15). One user's trick, in their words: "upload the image as select img2img, then do character selection and prompt the number", "then remove the img2img if you're done prompting" — apparently using the loaded image as a visual guide while setting each numbered position. The person it was offered to hadn't tried it.

**The `|` form has no positions** (added 2026-11-15). Writing character prompts after a `|` in the base prompt instead of using boxes gives up the position grid, and on V5 it is not a seed-for-seed substitute either: a user who got identical images from the two forms on V4.5 finds V5's "similar" but "not 1:1", and a regular who reproduced it reports them identical on Medium Effort and different on High. Use boxes whenever placement matters. Staff treat the pipe form as a test feature rather than something to use: "Positions you just can't set. It's not intended for regular user use. It's a testing thing" (2026-08-26), and a developer asked about it in November said "no idea, never used it" (added 2026-11-25).

**Start each box with its subject word** (added 2026-11-15). The UI pre-fills a character box with `girl,` or `boy,`; one regular gets "different (not bad, but different)" results when that leading word is missing, so keep it first. The box's `other` option is, per staff, "just to create one with nothing already filled in"; you can type `other` yourself, "but there's nuance to that tag" (added 2026-11-25).

**A lone character off to one side** (updated 2026-11-25). Custom positioning is weak with a single box: when one user's lone character landed nowhere near its dot, staff called it "not a bug" — "the model just isn't as good at the positions with only one", "just how the model is". One user's suggested workaround is a second box holding an object as an anchor, inpainted out afterwards. One regular places a lone character in prose instead — `standing on the far right side of the image, negative space,` — warning that "without `negative space`, it likes filling that empty area with headshots." `negative space` is in the Heavy and Human Focus presets' UC, so switch to Light (or None with a short custom UC) for that prompt.

**Distance also steers gaze** (added 2026-11-24). In a three-character scene, `looking at another` held for one user "as long as they are nearer to each other in comparison to the 3rd character in the scene" — place the looker and the target close together and the third character apart.

**Precise Reference doesn't map to boxes** (updated 2026-11-25). V5's Precise Reference applies each reference to the whole image, not to a character box: "you can use as many references as you want, and it sort of just mixes them" (mk, before release), the Character Reference in the pre-release teasers was "only trained for 1-char reference", and per-character references are research that "may or may not work" (mk). Release night bore it out — several character references blended ("I tried some simple things and got character blending"; another user's reference "bled into the second character"). Reference one character, describe and position the rest; for two characters together, one user got a better hug from one reference image showing both than from two separate references.

**Groups want space** (added 2026-11-25). For more than two characters, users recommend a landscape canvas — "Best is to always go with landscape if there are more than 2 chars", and one user's crowded square group shot was "Instantly fixed" by switching — though another finds landscape canvases lose more quality with several characters, especially with multi-panel tags.

**Panels by prose** (added 2026-11-25). For comic layouts one user writes the panels as labelled lines in the base prompt — `left-to-right manga, 4koma,` then `View 1: …`, `View 2: …` — which "Has worked for me all the time"; the per-appearance boxes still go inside their panels.

## API payload

For anyone driving the API directly rather than the web UI:

```json
{
  "params_version": 4,
  "v4_prompt": {
    "use_coords": true,
    "caption": {
      "base_caption": "1girl, 1boy, ...",
      "char_captions": [
        {
          "char_caption": "girl, witch, witch hat, blonde hair, ...",
          "centers": [{ "x": 0.28, "y": 0.40 }]
        },
        {
          "char_caption": "boy, armor, helmet, ...",
          "centers": [{ "x": 0.72, "y": 0.68 }]
        }
      ]
    }
  }
}
```

Notes:
- `params_version: 4` identifies V5. V4.5 and earlier use `3`.
- The conditioning structure (`v4_prompt` / `char_captions` / `use_coords`) is otherwise the same family as V4.5 — V5 changed the UI and the granularity, not the payload shape.
- `use_coords: true` must be set for positions to apply at all. If any character has a position, the whole group uses positioning.
- `v4_negative_prompt` mirrors this structure for per-character undesired content.
- The API applies none of the web UI's conveniences (added 2026-11-15): per a regular, the Quality Tags and the UC preset "are being automatically added to your prompts, and aren't in the API". Append them yourself — the strings are in the `v5-uc-presets` doc.
- Quoted text isn't turned into a text block outside the web app (added 2026-11-25): per staff, "The quoted text extraction is a frontend feature", so an API prompt with lettering ends its base caption with `Text:` and the words.

## Legacy grid equivalence

V4.5's 5×5 grid (cells A1–E5) corresponds to cell centers at **0.1 / 0.3 / 0.5 / 0.7 / 0.9** on each axis. Columns A–E map left to right on x; rows 1–5 map top to bottom on y. So B2 ≈ (0.3, 0.3), C3 ≈ (0.5, 0.5), D4 ≈ (0.7, 0.7).

This mapping is inferred from standard cell-center math and SDK usage rather than confirmed from NovelAI source. It only matters if you're porting V4.5 prompts — for new V5 work, use precise values instead.

## Character count

NovelAI's docs say V5 can go up to **22 distinct characters** (V4 up to six), reported from internal testing using positioning — and finetune has since "gotten 31 to work", on Full, noting that "the blog post wasn't updated" (added 2026-11-25). That is the developers' result under favorable conditions, not a practical working ceiling: one user's ceiling was 12 named characters, with or without positions — a 13th never worked, and even at 12 one was sometimes swapped for a duplicate — and fewer once each is described in detail. Another user says the UI now takes up to 32 character prompts (unverified), and that on mobile the custom-position dots become unusable past about ten characters. Start at 1–4 and add. Consistency degrades as character count rises, and small resolutions make it noticeably worse.
