# Undesired Content Presets

Verbatim preset strings for NovelAI's built-in Undesired Content options, plus what the Quality Tags setting appends.

## How presets behave

Presets **stack** with user-typed Undesired Content. Selecting a preset injects it *in addition* to whatever the user writes — typing your own does not replace it unless the preset is set to "None."

Practical consequence for the compiler: when the user has a preset active, only emit UC tags that aren't already in it. Duplicating preset tags is harmless but wasteful.

*Added 2026-11-15.* Two things the web UI does that nothing else does for you. Per Anlatan staff — in a thread where a user asked whether V5's Undesired Content and Quality Tags match V4.5's — you can check a preset's contents in the UI itself: "just mouse over the drop down." And through the API none of it is applied: a regular's reminder to someone driving V5 from another app was that the quality tags and the UC preset "are being automatically added to your prompts, and aren't in the API" — "you have to add them yourself manually, or better yet come up with your own". For API or third-party-app use, append the preset string and the quality tags from this doc explicitly; that is the one case where copying a preset string into your own UC is right.

---

## V5 presets — documented

*Updated 2026-10-20. NovelAI's Undesired Content docs (docs.novelai.net/en/image/undesiredcontent) now list V5-specific presets, transcribed below entry by entry. V5 Curated's presets are identical to V5 Full's.*

### Heavy V5

```
lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page
```

Identical to V4.5 Full's Heavy (17 entries). As users copied it from the UI (Aug 30 and Oct 1), the string the app sends starts with `nsfw,` — the preset adds it when the main prompt lacks it.

### Light V5

```
lowres, bad hands, bad anatomy, artistic error, sepia, white haze, worst quality, very displeasing, jpeg artifacts, 0::ai-generated::
```

**Not** V4.5's Light list. It matches the launch-day capture this document used to flag as unverified (that capture had dropped the closing `::`). It has no `multiple views`, no `logo` and no watermark entry. Its `0::ai-generated::` entry isn't inert: per Anlatan staff a zero-weighted tag "will still have an effect on the generated image" (see Weighting syntax in the project instructions).

### Human Focus V5

```
lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page, @_@, mismatched pupils, glowing eyes, bad anatomy
```

Heavy V5 plus four eye/anatomy entries; identical to V4.5 Full's Human Focus.

### Furry Focus V5 (new)

```
{worst quality}, distracting watermark, unfinished, bad quality, {widescreen}, upscale, {sequence}, {{grandfathered content}}, blurred foreground, chromatic aberration, sketch, everyone, [sketch background], simple, [flat colors], ych (character), outline, multiple scenes, [[horror (theme)]], comic
```

Its entries read as e621 vocabulary (an inference — the docs don't say so), with bracket emphasis. It negates `comic`, `multiple scenes` and `{sequence}`, so keep it away from comics and sequence work.

### None

Shown in the docs as "No Default UC".

---

## Quality Tags setting — what V5 appends (documented)

From docs.novelai.net/en/image/qualitytags, which still calls it a toggle (on by default, at the bottom of the prompt box); one user reports the current UI showing a "Quality Tags: Standard" picker. The two V5 tag sets:

- **Standard:** `, very aesthetic, masterpiece, no text`
- **Light:** `, very aesthetic, amazing quality, no text`

Both are appended to the end of the prompt. They never appear in the prompt box but still count toward the maximum prompt size, and NovelAI notes the setting may bias results toward anime-style characters. Don't type these tags yourself when the setting is on. (For comparison, V4.5 Full appended `, location, very aesthetic, masterpiece, no text`.)

Staff notes (added 2026-11-25): "quality tags have a very large impact though", and the `no text` is deliberate — a developer's reasoning was that "if you don't specify what the text should say, it's gonna be pretty bad to have the model draw random goopy text you didn't ask for". The same developer's summary of the defaults: quality tags and the UC preset "improve coherence but do massively steer it towards a common, high-quality style".

---

## V4.5 presets — legacy reference

For V4.5 only. Don't use these strings on V5.

### V4.5 Full

Heavy:

```
lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page
```

Light:

```
lowres, artistic error, scan artifacts, worst quality, bad quality, jpeg artifacts, multiple views, very displeasing, too many watermarks, negative space, blank page
```

Human Focus:

```
lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page, @_@, mismatched pupils, glowing eyes, bad anatomy
```

### V4.5 Curated

Curated presets add `blurry` and `upscaled` and drop `dithering` / `screentone`.

Heavy:

```
blurry, lowres, upscaled, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, negative space, blank page
```

Light:

```
blurry, lowres, upscaled, artistic error, scan artifacts, jpeg artifacts, logo, too many watermarks, negative space, blank page
```

Human Focus:

```
blurry, lowres, upscaled, artistic error, film grain, scan artifacts, bad anatomy, bad hands, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, @_@, mismatched pupils, glowing eyes, negative space, blank page
```

---

## Compiler defaults

*Updated 2026-10-20 for the documented V5 presets; additions dated 2026-10-31 below.*

- **Default: UC Preset = Human Focus, custom UC field empty** (for SFW, `nsfw` only — the presets add it anyway when it isn't in the main prompt).
- **Never paste a preset string into the custom UC** in the web UI. The preset is already applied; the two concatenate. (API use is the exception — see How presets behave.)
- **Add only what you've watched go wrong**, and keep it only if an A/B test shows it fixes the problem. Start from the smallest UC possible. Even eye-related entries can backfire on eyes.
- **Heavy and Human Focus are the same list** apart from Human Focus's four eye/anatomy entries. What users say against Heavy — that it imposes a noticeable style, and that its `logo` and `too many watermarks` entries work against lettering you want — therefore applies to Human Focus too. Light V5 is the genuinely different preset; switch to it when a style or wanted text seems suppressed.
- **Comics, reference sheets, multi-view images:** Heavy and Human Focus negate `multiple views`; Light V5 doesn't, so switching to Light is the clean way to rule the preset out when panels or views won't form. Furry Focus negates `comic` outright. Preset switching is a High Effort option only — Medium is fixed to Heavy (staff-confirmed), which negates `multiple views`.
- **Scene/landscape work with no characters:** the eye/anatomy entries in Human Focus are irrelevant there; Light V5 is the lighter option (it does carry `bad hands`, `bad anatomy`, `sepia` and `white haze`).
- **Medium Effort has no UC field** (added 2026-10-15). Per NovelAI's Effort docs, on Medium you can't "specify a custom Undesired Content prompt, or change it's preset" — and staff have since said what runs instead (updated 2026-11-25): "iirc it's hardcoded to UC Heavy for medium effort". It isn't applied as text at all — "there is no wiring for UC (no text conditioning, no diffusion prediction)"; "it was taught during training to always guide away from UC Heavy implicitly". kurumuz's rule of thumb: "if you don't need UC just use medium honestly". Everything above applies to High Effort only. On Medium, move anything essential into negative emphasis in the prompt (`-3::hat::` is NovelAI's own example) and keep it short. Medium may also be where a session starts (added 2026-11-15): a regular reports that V5 Full now "starts on Medium effort by default when you first load" it — the Effort docs don't say which level is the default — and two users in one November week found their UC field gone because they were on Medium — one straight after loading the page, the other mid-session (he was told he had switched by accident). When a user says the UC box has vanished, check the Effort toggle first. Medium also rules out Precise Reference — it "Only works in High Effort", users found at its V5 release (2026-11-24), and staff explained that Medium "is not just settings change, its a different model".
- **Negative weights inside UC are contested** — one user reports they just produce odd results, another runs `-50::` there as a deliberate double negative. Default to plain entries here and put inversions in the prompt.
- **UC set to None is legitimate** (corrected 2026-11-25; this doc used to say never to leave UC empty). A developer's advice for full control over style is to "turn both of those off (disable quality tags and set UC to None)", and another of his suggestions is to "use a bare UC to unlock the true v5". None drops every guard at once, so add back only entries you've watched go wrong.
- **Why UC can't remove what the prompt implies** (added 2026-11-25; a developer's account). Guidance amplifies the difference between the prompt's prediction and the UC's, so "where C and UC agree: CFG actually does nothing" — by his reasoning `hatsune miku` with `twintails` in UC doesn't lose the twintails, since the character tag implies them (one user found the hair pushed out of view instead). UC steers among the options the prompt leaves open: "what CFG helps with is collapsing the distribution when C permits degrees of freedom". His demonstration: a bare `1girl` with no quality tags or preset came out with large breasts about 75% of the time, and "kinda 0%~25%" with `large breasts` in UC; `1girl, blonde hair` leans hard toward blue eyes, and `blue eyes` in UC steers away — "it was only possible because the distribution has degrees of freedom which allow this". To change something the prompt implies, change the prompt.
- **Long UCs are mostly wasted, not harmful** (added 2026-11-25). The same developer suspects a UC of every bad outcome you can think of is "not actually harmful", "just a waste of time": "whatever's the highest-signal / most-relevant conditioning will win the softmax", and probably much of the rest has little effect.
- **An untested idea: a vague copy of the prompt in UC** (added 2026-11-25). Set the preset to None and type a vague version of the positive prompt into UC — "like, if UC just said 1girl, character name and not much else" — so guidance amplifies only the extra detail in the prompt, the developer "hoping this would mostly give us the coherence benefit of CFG, without deepfrying as easily". Nobody has reported trying it.
- **Canonical spellings in UC** (added 2026-11-25). `grainy` is an alias of `film grain` (26,697 posts): one user cleared fuzzy colour noise with it in UC, and another notes that `grain` (not a tag) had the same effect but "also blocked wheat". `error` is an alias of `artistic error` (9,775), which one user finds reduces duplicated words in rendered text without changing the art.
- **3D renders** (added 2026-11-25): "For good 3d stuff", one user keeps `custom maid 3d 2, koikatsu (medium)` in UC (meta tags, 244 and 1,299 posts; his third entry, `custom maid 3d`, isn't in the Danbooru file).
- **Extra panels, views, or a giant head behind the figure** (added 2026-11-25): look for a contradiction in the prompt first — per staff, some combinations are "essentially impossible without multiple views" — before negating `multiple views`, or `zoom layer` (39,862 posts), staff's name for the big head silhouette behind a figure.
- **Against the empty-space halo** — subject marooned in a white circle or vignette, most often on square canvases — Anlatan's own suggestion is `diorama` in UC. Aimed at V4.5, but the effect appears on V5 too.
- **UC is a bigger lever in V5 than in V4.5.** Several experienced users treat it as a soft second prompt for style and direction, and some things (a stray white border) respond to it poorly while responding to a prompt-side negative. The people running 500-token UCs built them entry by entry on locked seeds; another regular caps his at ~50 tokens because past that you can't tell what is doing what. Grow it by testing, never by inheriting someone else's list. It reads prose, too: one user strips a medium's look with an entry along the lines of "any aspect of anime".
- **Titles and other wanted lettering** (added 2026-10-31): `copyright logo` (14,823 posts) is the tag suggested in the channel for a title on the image, and Heavy's and Human Focus's `logo` entry works against it — use Light, or None with a short custom UC. The Quality Tags presets also append `no text`; one suggestion in the channel is to turn Quality Tags off and type `very aesthetic, amazing quality,` (or `very aesthetic, masterpiece,`) at the start of the prompt to keep the quality tags without it.
- **Bleed and overload** (added 2026-10-31): one regular's suspects when traits swap between characters include a heavy preset and lots of negative emphasis in the prompt — test without them before adding them. Another regular, who says he rarely does multi-character work, points to each character box's own UC as the targeted fix: negate there whatever is bleeding in from the other. That second regular's broader view is that the default quality tags and UC presets eventually start working against you, and that you should learn to build your own.
- **"The model changed" is often a leftover UC** (added 2026-10-31): asked whether something had been censored, Anlatan staff answered "We have not changed anything", and the cause turned out to be the user's own custom UC carried over from another character's prompt. Check for one before diagnosing the prompt.
- **Lighting through UC** (added 2026-10-31): one regular gets consistent lighting by fixing a few lighting tags and negating others in UC, warning that going overboard makes the prompt less compatible with some scenes or backgrounds. `vibrant colors` and `warm lighting` have been suggested as UC entries; neither is a Danbooru tag, so they act as prose if at all.
- **Fencing a style in from the UC side** (added 2026-11-15): one regular's method is to describe the style positively in the prompt — Danbooru tags, NovelAI's own tags and prose together — "and then in the negative cut off neighboring artstyles that might cause noise." When he first tested excluding neighbouring styles in UC, he "was surprised to find that it helped make the gens way more consistent", to the point that "I don't think you even need artist hooking with this"; for a 2.5D look it is "pretty cut and dry to exclude the stylistic 2D artstyles". His caveats: the prompt that results is big and so hard to change, and "order matters, and coverage matters". He posted it as image metadata, not text, so there is no string to copy — add a UC entry for each neighbouring style you actually see leaking in, and A/B each one. Note that, going by the file name of the image he posted, his prompt opens "masterpiece_best_quality_very_aesthetic_absurdres_ultra_detailed…" — `masterpiece`, `best quality` and `absurdres` are three of the five tags in the old quality stack the project instructions advise against — and that of another of his style prompts he says "I have the presets turned off"; if that holds here too, his results say nothing about the default setup.
- **UC versus negative weight, one regular's framing** (added 2026-11-15): UC is a more "gentle" if "rather hard to understand" process of removal, negative weight "a smack to the face" for everything the tag is associated with. He would keep negative weight for something "super targeted" — "granted, I just UC them and I don't really have problems" — and treats a big `-6` or beyond in someone's prompt as a magic prompt its author has faith in, since "the difference between -1 and -6 is way harder to validate than 1 and 6".
- **`negative space` as a positive tag fights the default preset** (added 2026-11-24). `negative space` (1,735 posts) is a Heavy and Human Focus entry. One regular places a lone character off to one side with `standing on the far right side of the image, negative space,`, warning that "without `negative space`, it likes filling that empty area with headshots." — so for that prompt switch to Light, or to None with a short custom UC.
- **`stitched` for a stitched, panning-screenshot look** (added 2026-11-24): a regular's suggestion is `stitched` (3,482 posts, a meta tag) in UC, raised to `2::` or `3::` until it stops (no result reported; the user was on V4.5, and another regular's usual suspects for that effect are an overstuffed UC, odd prompting or high emphasis). Per Anlatan staff it is "also far less likely to do that if you generate at (close to) the actual expected aspect ratio of anime".
- **UC what you expect to see** (added 2026-11-24): another regular's rule is to UC "against things you know to expect, not just everything you do not want in general" — entries for aspects "that wouldn't even naturally show up in the image to begin with" are the classic waste. His advice to a beginner with a long custom UC: "clear your custom UC and stick with either Heavy or Light on its own for now".
- **A leaking word can need a UC counterweight** (added 2026-11-15): a user who leaned on "realistic shading" and "realistic lighting" on V4.5 finds that on V5 the word "realistic" sometimes gives characters realistic faces; "realistic face" in UC — prose, not a tag — "kinda worked".

---

## Recheck trigger

The V5 presets are documented (checked 2026-10-20; unchanged on re-checks 2026-10-31 and 2026-11-15, when the Quality Tags strings were also unchanged; on 2026-11-24 the presets' openings read the same and no new preset had appeared). Re-check the docs page when NovelAI ships a model or preset update. The preset Medium Effort applies is still undocumented in NovelAI's docs (re-checked 2026-11-25), though staff confirm it is Heavy.
