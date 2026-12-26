# V5 Artist Tag Shortlist

Well-attested artist tags for NovelAI Diffusion V5. Prefer these over arbitrary picks from the project's Danbooru CSV (category 1); treat anything outside this list as experimental.

**Syntax reminder:** emit as `artist:name` with the literal prefix (contested on V5, and it changes the image either way — see Usage notes). Keep parenthetical disambiguators — 97 artist tags in the Danbooru file carry an `(artist)` qualifier — and put no space after the colon (`artist:john smith` as a placeholder, not `artist: john smith`) — staff-confirmed: "no space after `:` btw". Underscores and spaces both work — spaces shown here to match V5 community convention.

**Confidence key**
- **V5** — appears in a V5-labelled gallery or comparison test
- **V4.5** — well-attested on V4.5, not yet verified on V5

Post counts are approximate magnitudes, not exact.

## V5-confirmed

| Tag | Style | Posts |
|---|---|---|
| `artist:yoshimizu kagami` | Simple clean moe (Lucky Star) | high |
| `artist:shiromanta` | Simple flat comedic (senpai/kouhai) | mid |
| `artist:mery (yangmalgage)` | Delicate detailed pretty-girl | mid |
| `artist:wagashi (dagashiya)` | Clean cute character style | mid |
| `artist:atahuta` | Painterly, detailed | mid |
| `artist:mx2j` | Soft rendered anime | mid |
| `artist:sumiyao (amam)` | Soft delicate illustration | mid |
| `artist:karameru` | Rendered social-media illustration style | mid |
| `artist:bee (deadflow)` | Detailed rendering | mid |
| `artist:ie (raarami)` | Soft clean anime | mid |

## V4.5-attested (likely carries to V5)

### Painterly / semi-realistic

| Tag | Style | Posts |
|---|---|---|
| `artist:wlop` | Painterly semi-realistic, cinematic soft glow | very high |
| `artist:ciloranko` | Vivid saturated, glossy rendering | high |
| `artist:ogipote` | Soft semi-realistic, muted watercolor feel | high |
| `artist:kawacy` | Western-influenced painterly, dramatic light | mid |
| `artist:kedama milk` | Lush painterly, rich color | mid |
| `artist:as109` | Glossy high-contrast, detailed | mid-high |
| `artist:cutesexyrobutts` | Bold thick-lined semi-realism | mid |
| `artist:tony taka` | Glossy semi-realistic bishoujo | high |

### Bright / vivid / pop

| Tag | Style | Posts |
|---|---|---|
| `artist:mika pikazo` | Bold neon color, pop character design | high |
| `artist:fuzichoco` | Bright fantasy, translucent color, sparkles | high |
| `artist:anmi` | Bright clean commercial illustration | high |
| `artist:atdan` | Flat vivid modern VTuber style | mid-high |
| `artist:wada arco` | Bright detailed (Fate) | high |

### Soft / moe / pastel

| Tag | Style | Posts |
|---|---|---|
| `artist:kantoku` | Soft moe, pastel light-novel | very high |
| `artist:hiten` | Delicate sparkly soft anime | high |
| `artist:ningen mame` | Detailed cute, warm painterly | high |
| `artist:mignon` | Soft glowing gradient shading | mid |
| `artist:kishida mel` | Soft translucent color | high |
| `artist:shigure ui` | Soft cute pastel | mid |
| `artist:rella` | Elegant flowing, soft-detailed | high |

### Clean lineart / modern anime

| Tag | Style | Posts |
|---|---|---|
| `artist:ask (askzy)` | Clean modern anime, crisp lineart | high |
| `artist:watanabe akio` | Distinctive rounded eyes (Monogatari) | high |
| `artist:40hara` | Retro-flavored clean anime | mid |
| `artist:tsukudani norio` | Soft comedic anime | mid |

### Manga / shounen / josei

| Tag | Style | Posts |
|---|---|---|
| `artist:murata yuusuke` | Detailed shounen realism (One Punch Man) | high |
| `artist:yokoyari mengo` | Glossy sharp josei (Scum's Wish) | high |
| `artist:kishiro yukito` | Detailed sci-fi manga (Gunnm) | mid |
| `artist:oda tomohito` | Rounded comedic shounen (Komi-san) | mid |
| `artist:yoneyama mai` | Sketchy expressive, melancholic | high |

### Rounded / slice-of-life / chibi

| Tag | Style | Posts |
|---|---|---|
| `artist:namori` | Soft rounded slice-of-life (Yuru Yuri) | high |
| `artist:aoki ume` | Chibi-soft rounded (Hidamari Sketch) | mid |
| `artist:pochi (pochi-goya)` | Soft rounded ecchi | mid |

## Community-reported on V5 — western, comic and toon styles (channel, Sep 16–21)

Single-user reports, not tested here. Several sit below the ~100-post artist threshold on Danbooru or are absent from it; the reporter says they work, mostly inside mixes. Treat them as experimental.

| Tag | Report | Danbooru posts |
|---|---|---|
| `artist:tarakanovich` | Named among comic/animation/toon favourites; many of these need mixing | 551 |
| `artist:nvl` | Style comes through with the `artist:` prefix (plus `year 2026`); fails as a bare name | 483 |
| `artist:incase` | Distinct, but looks odd alone — mix it | 423 |
| `artist:obj shep` | Distinct, but looks odd alone — mix it | 316 |
| `artist:krystopher decker` | Looks bad raw; "a nice touch" at `0.4::` in a mix | 192 |
| `artist:dan mora` | Named among comic/animation/toon favourites | 146 |
| `artist:marceline2174` | Named among comic/animation/toon favourites | 100 |
| `artist:lesly oh` | Named among comic/animation/toon favourites | 78 |
| `artist:aleksandra skiba` | Named among comic/animation/toon favourites | 61 |
| `artist:emmanuel viola`, `artist:po-ar` | Reported working; `po-ar` odd alone | not on Danbooru |

## Community-reported on V5 — October

Single-user reports, not tested here.

| Tag | Report | Danbooru posts |
|---|---|---|
| `artist:wepwawet` | The most prominent artist in one user's mix (Oct 18); an artist-style classifier picked it out from that user's images | 103 |
| `artist:hans.b` | One user finds the former name `collagen` (now an alias in the file) works better than the current one | 569 |
| `artist:songchuan li` | Overexposed one user's images under the Standard and Light quality tags; it eased with guidance at 3–4, a lower weight on the artist and prose describing the light (Oct 22) | 363 |
| `artist:krekkov` | Brings its small robot-ball character along; one user removes them with `-2::krekkball::`, the character's own tag (98 posts) (Oct 28) | 711 |

## Community-reported on V5 — November (Oct 31 – Nov 15)

Single-user reports, not tested here. Counts are from the project's Danbooru file; under ~100 posts an artist is usually not in the model.

| Tag | Report | Danbooru posts |
|---|---|---|
| `artist:kaguyuzu` | In a regular's two mixes for a 2.5D, Korean-webtoon-leaning look (below). A second regular calls it "probably the best artist out of that", while noting the mix weights it about where it "generally stops activating" | 458 |
| `artist:love cacao` | Same mixes; "can hit certain aspects of that 2.5D style", "probably usable" | 483 |
| `artist:momentcorefly` | Same mixes; their author says it "has the most manwha/korean look. Sort of anyway", the second regular that it is "definitely super weak" | 237 |
| `artist:tarte (hodarake)`, `artist:daeho cha`, `artist:gijang`, `artist:runa (nori31291404)`, `artist:remsrar` | Same mixes; the second regular didn't assess them, thinking them not 2.5D-related | 137 / 215 / 456 / 247 / 487 |
| `artist:2b-ge` | "it'll override a lot of artists and they have very few" posts; a regular's own read is more measured — "he fades out about on average with most artists", which at this count "is to his credit" | 181 |
| `artist:asanagi` | One user runs it at 0.6 in a mix for one character and has to "seriously lower it" for another — an example of weights needing re-tuning per character | 1,628 |
| `artist:nyantcha`, `artist:idolmia`, `artist:solar (happymonk)`, `artist:inhoso` | A regular's suggestions for a look a user asked about (Nov 15), offered to "try them or look them up on danbooru" | 2,825 / 144 / 480 / 226 |
| `artist:raichiyo33` with `artist:ysoa26` | A regular's suggested pairing for one reference image, starting from `0.9::artist:ysoa26 ::, 0.6::artist:raichiyo33 ::`; `ysoa26` is under the ~100 floor | 389 / 74 |
| `artist:nyantcha` with `artist:geshkaw` | His suggested pairing for a second reference image | 2,825 / 100 |
| `artist:gufu (guffuumu)` | A regular's suggestion for a hand-painted-looking style ("If you like the narrowed eyes, just tag for that") | 123 |
| `artist:hitsuji kusa` | A regular recommended it as getting close to the asker's reference; it "doesnt seem to work" for the asker. The regular's next move was to make sure he was on V5 Full, not Curated, and the asker's answer (an image) can't be read in the export — one failed attempt under the ~100 line, not a clean test of it | 90 |

The two mixes, as posted (Nov 5):

```
0.7::artist:tarte (hodarake)::, 0.8::artist:daeho cha::, 0.9::artist:gijang::, 0.6::artist:kaguyuzu::, 0.5::artist:runa (nori31291404)::, 0.7::artist:momentcorefly::, 0.9::artist:love cacao::, 0.4::artist:remsrar:: -1::mixed media, multiple style parody, white outline, character outer glow::,
```

```
0.7::artist:tarte (hodarake)::, 0.8::artist:daeho cha::, 0.6::artist:kaguyuzu::, 0.4::artist:runa (nori31291404)::, 0.6::artist:momentcorefly::, 0.9::artist:love cacao::, 0.4::artist:remsrar:: -1::mixed media, multiple style parody, white outline, character outer glow::,
```

The trailing negative group mixes kinds: `mixed media` is a meta tag (4,739 posts), `multiple style parody` has 185, `white outline` 60,693, and `character outer glow` isn't in the Danbooru file. Every artist in these mixes sits in the low hundreds, which is the second regular's point: "they're pretty weak".

## Community-reported on V5 — late November (Nov 15 – 24)

Single-user reports, not tested here. Counts are from the project's Danbooru file.

| Tag | Report | Danbooru posts |
|---|---|---|
| `artist:4qw5` | Pixel art: a regular's suggestion alongside `artist:daisen (specialdaisen)` — not in the Danbooru file — noting "there are various styles of pixel art" and the two are very different; his suggestion against a green cast was `-1::green theme::` | 327 |
| `artist:runa (nori31291404)` | Suggested again by a regular (Nov 21) for similarity to a user's reference image | 247 |
| `artist:ratatatat74`, `artist:oldsickkim`, `artist:masoq`, `artist:genyaky` | "This is a version 5 artist blend example", posted by the low-weight-hook regular, who says he lifted it rather than built it; going by its file name it opens roughly `0.6::ratatatat74::, 0.4::oldsickkim::, 0.5::masoq::, 0.65::artist:genyaky::` (the rest is cut off) — bare names and a prefixed one side by side | 563 / 907 / 556 / 946 |

**Style Reference changes the picture** (added 2026-11-24). Since that day V5's Precise Reference includes a Style Reference — "Style Reference copies the style." — at "5 Anlas per reference image" on every generation, and NovelAI's tip is to raise strength first when it isn't coming through. One user got a consistent Hazbin Hotel look from it on the first night; another called it "a bit costly for just copying style for everyday use". It needs High Effort on V5 Full (staff-confirmed: Medium is a separate model), and the generation still draws on usage — "you pay the base in usage and the pr fee in anlas on top" (finetune). For a look you'll reuse daily, an artist hook or a built style still costs nothing extra; for one-off matching of a reference image, Style Reference is now the direct route. Details are in the Precise Reference section of the project instructions.

## Usage notes

*Updated 2026-10-05 to match the project instructions. Earlier versions of this doc said "blend 2–4" and "place early"; those predate the emphasis fix and no longer hold. (Corrected 2026-11-15: the fix was live in the early hours of 2026-08-22 UTC, a day to a day and a half after launch, not on 2026-08-24 as this note used to say.)*

- **A blend is one style, not several** (staff, recovered 2026-11-15 from the launch-week export): to a user who couldn't get several art styles each represented in one image, Anlatan staff answered "multiple won't work. mixing is a different thing, having multiple at the same time is diff".
- **Why V4.5 mixes don't port, and whether V5 mixes at all** (added 2026-11-25). A developer's list of what changed: "different data distribution, different text encoder, different architecture, different model size, different VAE, different training hyperparameters, different implementation of emphasis". Asked whether blends are harder on V5, kurumuz said "it was at the start, but not anymore" — "it might still be a bit harder idk. but mixing is definitely possible" — and per another staffer there's no one correct way to mix.
- **Emphasis is untrained** (added 2026-11-25). A developer "basically never" uses it — "it's not a behaviour we trained the model to do"; "it's just making numbers a different size and hoping you get an intuitive result". One more reason to keep artist weights in the tested bands below and move them in small steps.
- **Thin artists weren't removed, just not learned** (added 2026-11-25): "nothing is removed from the dataset" (kurumuz); "if anything doesn't work that used to work, it's because the model failed to learn it" (finetune). One user finds low-count artists much weaker on V5 than on V4.5; a staffer's comment was "v5 has recency bias for some reason". And a consistent look from a thin tag is no proof the model knows the artist: "the text has to embed to something, so even undertrained conditions will do something consistent" (a developer).
- **Chibi and plush spam from big mixes** (added 2026-11-25): finetune's diagnosis was "the chibi spam is caused by having many styles mentioned somehow", with `-3::plushy, chibi, photo (object) ::` to try (`plushy` is an alias of `stuffed animal`).
- **A series' drawing quirks can be negated through its artist** (added 2026-11-25): when Bleach's series tag dragged in its way of drawing ears, eyes and eyebrows, one user fixed it by putting Kubo Tite's style in UC (`kubo tite`, 251 posts).
- **Blends work post-fix** — users report stable mixes of 6+ artists. Set every artist's weight explicitly; **0.35–0.85** is the common band, with one lead near 1. Most artist emphasis is downward.
- **Equal weights are the classic mistake.** At `1, 1, 1` whichever artist is inherently stronger wins at random, and no `artist collaboration` negative fixes it. One regular's shape is a lead at `1::` with the rest around `0.7::`, de-weighted further as artists are added.
- **How high to go is contested.** Two regulars never exceed 1.0–1.2; others run a lead at 5, and one reports individual tags surviving 60–80. Treat anything above ~1.5 as a deliberate experiment on a locked seed, and remember that a tag needing an absurd weight is usually in conflict with another tag.
- **One regular's three breakpoints** (added 2026-10-15): `1::` for the artist carrying the style, `0.7::` for sub-elements, `0.4::` for basic design elements such as body shape. Anything between those he treats as magic numbers, and he advises against overweighting artist tags at all. To place a new artist, add it alone on a locked seed and walk the weight up until something visibly changes. He also uses the low end on its own (added 2026-10-20): build the style from descriptive tags, then add one artist at about `0.4::`, chosen because they draw the same body type every time, to stabilise character shape without importing much of their style — his preferred alternative to a big blend.
- **Low-weight hooks, not blends** (added 2026-11-15). The same regular, more bluntly: V5 is "very good at using artists at low weighted hooks", "rather than complex blends or direct rips"; "an artist tag that doesn't retain influence at .5 or below is not worth using"; "putting it at like 2 or higher is a mistake"; and of a same-seed pair at 0.5 and 1, "a lot of artists in ver5 look worse the higher you weight them". He picks artists for consistency and a reusable effect rather than for liking them. A second user confirms the sensitivity — "from 0.4 to 0.6, the weight of an artist change everything" — but not the stability: for him one mix needs re-weighting for each character, because the character's series drags its own style in.
- **A style can be built without artists at all** (added 2026-11-15). That regular's method is to describe the style positively in the prompt "and then in the negative cut off neighboring artstyles that might cause noise"; with the exclusion in place, "I don't think you even need artist hooking with this". He finds webtoon and 2.5D looks the consistent ones on V5, anime 2D and stylised 2D harder. A different regular in the same thread: "I've gotten a very consistent style using only a dozen or so existant general tags. Artist tags aren't the only way."
- **Artists can split a look** (added 2026-10-31). Asked whether one artist could do the eyes and another the hair or body, one regular's answer was that weights and the artists' own strengths can produce that kind of split: he weighs an artist with strong, consistent body types against one with strong, consistent faces and gets both strengths in the blend. His general shape is one fairly strong artist (or a constructed primary style) with the others weighed down to somewhere between `0.4::` and `0.7::` depending on their strength.
- **Body type can need an artist** (added 2026-10-31): one user's stack of curvy tags kept producing simple, slim figures unless an artist tag was in the prompt.
- **Tags held art style better than prose** in one regular's A/B (added 2026-10-31): his tag-based style was more consistent than a prose version a chatbot wrote following the community's prose rules, and he rates prose "not that useful for artstyles" though "very useful for scenes".
- **V5's weights bite harder than V4.5's** — one user's rule of thumb is that `1.3::artist:name::` on V5 carries more than `2::artist:name::` did on V4.5. Another reason not to port a V4.5 mix, and a reason to start low.
- **Build the mix one artist at a time.** One mixer merges two artists, settles that, then adds the third against the result, so every name's contribution is known. The counter-example is a third-party blend tool's output — thirty or forty names at scattered weights: one regular argues those converge on a single generic AI look and can't be refined, because nobody can say what any entry does. A second user half-agrees on the unrefinability but notes that stability across images is exactly why those blends get used. Another regular caps himself at three artists, or describes the style in words instead. The first of those regulars has a shortcut for when a many-artist prompt turns up in an image's metadata (added 2026-11-15): of ten artists listed, "only like 2 of them are real" — find those two and hook them into a style of your own.
- **An artist that "refuses completely"** despite a solid Danbooru presence sometimes starts working when you add a few tags characteristic of that artist's own posts — their usual subject, medium or palette — before you raise emphasis further.
- **A list of artist tags can read as a list of people.** One user's mixes kept putting stray extra faces in the background until they added `solo` to the base prompt.
- **If the mix holds on one seed and flips on the next**, specify the style further — era, medium, lineart, shading — rather than raising emphasis.
- **Year tags select an artist's era** (staff, recovered 2026-11-15 from the launch-week export): when an artist looked different from V4.5, NovelAI's answer was that models change and "you need to use year tags to specify a year where the style was drawn like you wanted", or reduce a style's pull with emphasis, "like 0.5::style::" (2026-08-22, after the emphasis fix). One regular's caution: the year tag is "a general leader" — if the artist's style runs against that era, or the artist tag is weak, the year tag overwrites it.
- **Post count is a guide to strength, not a measure** (added 2026-11-15): "correlated but not absolute", in one regular's words — artists who have drawn the same way for years are "rock solid", while one whose style changed over time is weaker than the number suggests.
- **The case for big blends** (added 2026-11-24): for one user "the artist spam is largely for getting distinct, non-anime style. You are fighting the model so a lot more direction is required." Weigh that against the refinability argument above: a western or otherwise non-anime look may need the extra direction.
- **De-weight, and mind the rest of the prompt** (added 2026-11-24). The low-weight-hook regular: "I generally deweight artist prompts to .7 or below"; "version 5 is way more sensitive to high weights than 4.5" — a user's 1.6 was "pretty high" — and the less detailed the rest of the prompt, "the bigger the side effects": "many change bodytype proportions, accessories and outfits, etc." His own split is "a bit in UC, and a few very low weight in positive", and his no-artist 2.5D example puts in UC "the influential 4koma and chibi artists in the top end that influence general gens due to how many posts they have in the dataset".
- **Nonsense strings as style anchors** (added 2026-11-24): another regular gets "a very strong style" from a random string at high weight, `7:: JUZZFUGG ::`, or from a made-up artist at negative weight, `-6:: artist:PEANXMHG ::` — "randomized jargon with a consistent style". A lottery, not a lever: nobody can predict or refine what a string does.
- **One prefix for a whole list — a V4.5 finding** (added 2026-11-24): one user got his characters' styles much closer on V4.5, though not identical, by writing `artist:x and y and z` (or `artist:x y z`) instead of `artist:x, artist:y, artist:z`, which also changed how the artists were weighted. Untested on V5, which doesn't split styles between characters in the first place.
- **Copyrights as style tags** (added 2026-11-24): a regular names `blue archive` (452,922 posts) and `goddess of victory: nikke` (47,360) as "sometimes used to that effect" — remember a copyright tag also drags in its props (and, in one unconfirmed report, outfits — see Category policy in the project instructions).
- **Finish and region** (added 2026-11-15): don't expect an artist tag to carry a hand-made finish — one regular finds that even an artist who draws everything by hand comes out "closer to digital art", so add the medium on top. Where a western look has no usable artist tag, another regular's fallback is to describe the style in prose: "Sometimes it works out, sometimes it doesn't".
- **Prefixes** (updated 2026-10-20): `artist:` by default, since a bare name can read as content. It is argued repeatedly in the channel. Against: one user says V5 recognises bare names unaided and that prefixing every artist in a 4–5-artist mix "messes up the prompt structure"; another has run bare names since V4.5 without issues and tunes weights instead. For: a regular who has tested both finds the prefixed version "resolves cleaner". The with/without comparison posted in the thread showed a visible difference — its poster preferred the bare version's face, eyes and hair, while the prefix side replied that the tag "100% did something there" and that dropping it changes pose and body shape — so it isn't cosmetic. It plainly matters for names that are ordinary words, numbers or overlap other tags; one user's test cases are the real artist tags `119`, `147` and `3 small spiders`. Keep the prefix when compiling, leave a user's working bare-name mix alone, and treat dropping the prefixes as a cheap A/B when a mix won't fuse.
- **Renamed artists:** Danbooru renames artist tags, and the file lists the current name with old ones as aliases. One user finds the old name `collagen` works better than the current `hans.b` — so if an artist doesn't land, try the former name from the aliases column.
- **Finding artists:** one regular's method is to build a rough version of the style first, then test candidate artists against it at several weights, noting that higher-rated artists tend to be more consistent. Two third-party tools come up in the channel: BooruAtlas (find artists by look or subject, and similar artists) and a Kaloscope artist-style classifier on Hugging Face that guesses the artist behind an image — "sometimes it's right & sometimes it doesn't help." A regular's November notes (added 2026-11-15): BooruAtlas is "handy (for artists that have over 100 images)" — pick an artist and look for "Closest artists" on the right-hand side, or use the collage grid, where the nearest neighbours are the most similar; the percentage an artist classifier shows "is specifically the likelihood the artist is used in the picture, nothing more than that"; nax.moe is his "best bet" for browsing the styles NovelAI knows, "but it doesnt have all of them" (not checked here); and Danbooru's `toon (style)` tag (5,922 posts) is a way to find western-looking artists. When Danbooru itself was down (2026-11-08), a developer pointed out that "safebooru's still up", and users found Gelbooru up too.
- **Randomized mixing is a real workflow:** one user keeps a randomizer of ~300 favourite artists and repeats it six times to draw six at random.
- **Place late** in the base prompt, just before the quality tags — community practice, not a strength rule: per Anlatan there is no inherent "earlier tags are stronger" behaviour in V5. Order within a mix matters, but not in a fixed direction — test both ends. One user found a thin artist tag landed only when placed after the character tag. One regular's working model is that earlier *tends* to carry more but is outweighed by how much training data each artist has, so a heavily-represented artist dominates from either position; a second user cut one such artist's influence by moving it to the end of the list, while others (the same regular elsewhere) say order is a distraction and only weights are worth tuning.
- Use Danbooru's own spelling and word order, surname first for Japanese artists (`artist:takahashi rumiko`, not "rumiko takahashi"), and keep any parenthetical handle. An artist's tag is built from what they post themselves, so a famous mangaka can have a thin tag; stacking the series' copyright tag with the artist tag carries the look better than either alone. Some names also have a `<name> (style)` general tag with more posts than the artist tag — untested, but cheap to try.
- `artist collaboration` at negative weight is optional, not boilerplate (updated 2026-09-26). It fixed a V4.5 problem — different characters in one image each adopting a different artist's style — that V5 doesn't have. Some users still run `-6::artist collaboration::` in every mix; others argue it was never necessary. A/B it on a locked seed and keep it only if it changes something you wanted changed.
- Tune on a locked seed in 0.05 steps, then re-check on a different seed; mixes shift when the background changes.
- **Quality tags and the UC preset can overpower artist style.** Turn Add Quality Tags off; for western artists, one user also drops the UC preset — and a developer's own advice for full control over style is both: quality tags off, UC set to None (updated 2026-11-25).
- **Use numeric weights** (`1.5::artist:name::`, `0.5::artist:name::`) rather than brackets.
- **Complexity interacts with style:** `low complexity` for flat/stylized, `high complexity` for normal rendering.
- **Signature-character bleed:** an artist tag can summon that artist's recurring character. Negative-prompting the character name helps only weakly in general, though one user strips `artist:krekkov`'s robot balls with `-2::krekkball::` (added 2026-10-31).
- **Outside Danbooru:** per one user, classical painters' names work even though they aren't Danbooru artists (added 2026-10-31).
- **Curated vs Full:** Curated frequently recognizes characters and anime styles that Full misses — try both before concluding an artist is absent. The other direction came up in November: one of a regular's checks when a suggested artist tag did nothing was that the user was on V5 Full rather than Curated.
- **Furry mode:** most e621 artist tags reportedly don't work. Per one regular, e621's artist tags have been left out of the fur dataset since Furry V3 — NovelAI has never explained why, and a few e621-only names worked anyway on V4.5 — so artist style mostly comes through Danbooru data. The same regular's November account (added 2026-11-15): use the `artist:` prefix in Furry mode too, bearing in mind "there are no artists in the fur dataset"; Danbooru artists "still work for their style in furry mode (this applies to all non-fur dataset tags actually, since it's not separate models)". Another regular's recollection that `artist:` is switched off outright in the fur dataset was, by his own account, second-hand.

## Caveat on the evidence

The largest V5-specific artist comparison currently available is a single-seed, single-author test of roughly 1,900 tags, supplemented by community galleries. These establish relative tendencies, not definitive quality rankings. Everything marked V4.5 is an assumption that V5 inherited the same style knowledge — usually safe, occasionally not, since prompts tuned on V4.5 are widely reported to render differently on V5.
