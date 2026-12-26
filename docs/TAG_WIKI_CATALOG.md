# Image Generation Tag Wiki Catalog (Danbooru & Gelbooru)

Curated, SFW-safe canonical tag reference researched across **Danbooru** (`danbooru.donmai.us/wiki_pages/tag_groups`) and **Gelbooru** (`gelbooru.com`) wikis, aligned with **NovelAI Diffusion V5** canonical tag formatting (lowercase, space-separated) and official tag renames.

Runtime machine-readable catalog: [`shared/tag-catalog.js`](../shared/tag-catalog.js) (shared by both the frontend Tag Wiki Browser and the backend LLM Prompt Composer).

---

## Critical Cross-Booru Pitfalls, Deprecations & NovelAI V5 Renames

| Avoid / Non-Canonical | Use Canonical Tag Instead | Why |
| :--- | :--- | :--- |
| `v`, `double v`, `:|`, `;|`, `|_|`, `\||/`, `<|> <|>`, `tachi-e` | `peace sign`, `double peace`, `neutral face`, `bar eyes`, `open \m/`, `neco-arc eyes`, `character image` | Official NovelAI V5 tag renames (`|` breaks prompt syntax). |
| `detailed background` | `scenery`, `loaded interior`, `complex exterior` | Deprecated/ambiguous on Danbooru; naming concrete fixtures works best. |
| `multicolored background` | `colorful background`, `gradient background`, `two-tone background` | Deprecated on Danbooru & Gelbooru. |
| `glare` (for light) | `lens flare`, `bloom`, `overexposure` | `glare` aliases to `glaring` (angry facial expression). |
| `rim light` / `volumetric lighting` | `backlighting` / `light rays`, `sunbeam` | Not canonical Danbooru tags. |
| `wink` | `one eye closed` (+ `smile` or `;)`) | `wink` aliases to `one eye closed` on Danbooru. |
| `looking away` | `averting eyes` or `looking to the side` | Deprecated on Danbooru as ambiguous. |
| `blush` (for cheek makeup) | `rouge (makeup)` | `blush` is emotional flush; `rouge (makeup)` is cosmetic blush. |
| `dimples` | `dimple` | Plural `dimples` is ambiguous on Danbooru (`dimples of venus`). |
| `french braid` | `crown braid`, `half up braid`, `braided bangs` | Deprecated on Danbooru in favor of specific braid tags. |
| `twin tails` / `windswept hair` | `twintails` / `floating hair` + `wind` | Canonical spelling / alias rules. |
| `cel shading` / `lineless` | `anime coloring` (2D), `cel rendering` (3D) / `no lineart` | `cel shading` deprecated; `anime screenshot` degraded on NAI V5. |
| `crouching` / `hands on hips` / `looking over shoulder` | `squatting` / `hands on own hips` / `looking back` | Canonical Danbooru tag forms. |
| `vignette` / `bird's-eye view` / `worm's-eye view` | `vignetting` / `bird's eye view` / `worm's eye view` | Exact canonical spelling (no hyphens on eye views). |
| `mage` / `pirate` / `scholar` | `witch`, `wizard` / `pirate costume` / `librarian`, `alchemist` | Deprecated or missing on Danbooru. |
| `tall` / `athletic` / `slender` | `tall female`, `tall male` / `toned` / `skinny` | Deprecated or missing on Danbooru. |
| `white skin` / `black skin` (natural humans) | `pale skin` / `dark skin`, `very dark skin` | `white skin` & `black skin` implicate unnatural `colored skin` on Danbooru. |
| `elf ears` | `pointy ears` | `elf ears` drags elf genre/style baggage with it. |

---

## Catalog Structure (20 Categories · 457 Curated Entries)

### Group 1 — Environments & Lighting
1. **Backgrounds & Backdrop Styles** (`backgrounds` — 22 tags): `simple background`, `white background`, `black background`, `transparent background`, `gradient background`, `radial gradient background`, `two-tone background`, `colorful background`, `abstract background`, `blurry background`, `bokeh`, `depth of field`, `scenery`, `patterned background`, `striped background`, `checkered background`, `polka dot background`, `halftone background`, `floral background`, `sparkle background`, `watercolor background`, `dark background`
2. **Indoor Locations & Architecture** (`indoor_locations` — 22 tags): `indoors`, `loaded interior`, `bedroom`, `living room`, `kitchen`, `classroom`, `hallway`, `library`, `cafe`, `bar (place)`, `office`, `laboratory`, `spacecraft interior`, `cyberpunk`, `hologram`, `castle`, `throne room`, `dungeon`, `church`, `stained glass`, `shrine`, `tatami`
3. **Outdoor Environments & Biomes** (`outdoor_environments` — 23 tags): `outdoors`, `landscape`, `cityscape`, `street`, `alley`, `rooftop`, `bridge`, `ruins`, `complex exterior`, `forest`, `meadow`, `mountain`, `beach`, `ocean`, `desert`, `garden`, `train station`, `torii`, `amusement park`, `floating island`, `underwater`, `space`, `nebula`
4. **Time of Day, Sky & Weather** (`time_sky_weather` — 22 tags): `day`, `morning`, `sunrise`, `golden hour`, `sunset`, `twilight`, `night`, `blue sky`, `cloudy sky`, `overcast`, `gradient sky`, `starry sky`, `milky way`, `aurora`, `rain`, `storm`, `snow`, `snowing`, `fog`, `wind`, `cherry blossoms`, `falling petals`
5. **Lighting, Shading & Atmosphere** (`lighting_atmosphere` — 22 tags): `backlighting`, `sidelighting`, `overlighting`, `underlighting`, `chiaroscuro`, `dim lighting`, `sunlight`, `moonlight`, `light rays`, `sunbeam`, `dappled sunlight`, `window shadow`, `crack of light`, `spotlight`, `lens flare`, `bloom`, `neon lights`, `glowing`, `light particles`, `caustics`, `subsurface scattering`, `silhouette`

### Group 2 — Poses & Composition
6. **Body Postures & Full-Body Poses** (`body_postures` — 22 tags): `standing`, `sitting`, `kneeling`, `on one knee`, `squatting`, `lying`, `on back`, `on side`, `on stomach`, `reclining`, `seiza`, `wariza`, `leaning forward`, `leaning back`, `contrapposto`, `midair`, `floating`, `flying`, `jumping`, `dynamic pose`, `back-to-back`, `side-by-side`
7. **Arm, Hand & Head Gestures** (`arm_hand_head_gestures` — 22 tags): `crossed arms`, `arms behind back`, `arms behind head`, `arms up`, `hands on own hips`, `hand on own hip`, `outstretched arm`, `reaching`, `reaching towards viewer`, `waving`, `pointing`, `pointing at viewer`, `peace sign`, `double peace`, `clenched hand`, `holding`, `hand in pocket`, `salute`, `shushing`, `heart hands`, `head tilt`, `looking back`
8. **Actions & Multi-Character Interactions** (`actions_interactions` — 22 tags): `walking`, `running`, `fighting`, `fighting stance`, `casting spell`, `dual wielding`, `aiming`, `reading`, `eating`, `drinking`, `cooking`, `dancing`, `playing instrument`, `hug`, `hug from behind`, `group hug`, `holding hands`, `interlocked fingers`, `locked arms`, `princess carry`, `piggyback`, `headpat`
9. **Framing, Crop & Camera Angles** (`framing_camera_angles` — 22 tags): `portrait`, `close-up`, `upper body`, `cowboy shot`, `feet out of frame`, `full body`, `lower body`, `wide shot`, `very wide shot`, `straight-on`, `from above`, `from below`, `from behind`, `from side`, `profile`, `dutch angle`, `fisheye`, `foreshortening`, `pov`, `pov hands`, `bird's eye view`, `worm's eye view`
10. **Composition, Perspective & Visual Layout** (`composition_layout` — 22 tags): `depth of field`, `bokeh`, `motion blur`, `speed lines`, `emphasis lines`, `vignetting`, `border`, `letterboxed`, `picture frame`, `negative space`, `silhouette`, `reflection`, `symmetry`, `atmospheric perspective`, `vanishing point`, `isometric`, `split screen`, `multiple views`, `comic`, `4koma`, `reference sheet`, `turnaround`

### Group 3 — Archetypes & Attire
11. **Character Archetypes, Roles & Classes** (`character_archetypes` — 22 tags): `knight`, `paladin`, `witch`, `wizard`, `samurai`, `ninja`, `miko`, `maid`, `butler`, `idol`, `detective`, `pirate costume`, `cyborg`, `mecha pilot suit`, `angel`, `demon`, `vampire`, `elf`, `fairy`, `alchemist`, `librarian`, `punk`
12. **Subject Counts, Species & Fantasy Anatomy** (`subjects_species_anatomy` — 25 tags): `1girl`, `1boy`, `solo`, `solo focus`, `2girls`, `2boys`, `multiple girls`, `multiple others`, `no humans`, `bishounen`, `mature female`, `mature male`, `animal ears`, `cat ears`, `fox ears`, `wolf ears`, `rabbit ears`, `pointy ears`, `horns`, `halo`, `traditional halo`, `angel wings`, `demon wings`, `tail`, `android`
13. **Clothing Styles & Iconic Outfits** (`clothing_outfits` — 24 tags): `serafuku`, `school uniform`, `blazer`, `gakuran`, `suit`, `hoodie`, `kimono`, `yukata`, `hanfu`, `qipao`, `gothic lolita`, `sundress`, `evening gown`, `armor`, `plate armor`, `cloak`, `cape`, `trench coat`, `streetwear`, `techwear`, `casual`, `sportswear`, `formal clothes`, `military uniform`
14. **Accessories, Headwear, Props & Weapons** (`accessories_props_weapons` — 24 tags): `glasses`, `round eyewear`, `sunglasses`, `scarf`, `choker`, `ribbon`, `witch hat`, `beret`, `hood`, `crown`, `headphones`, `umbrella`, `sword`, `katana`, `staff`, `mage staff`, `bow (weapon)`, `lantern`, `book`, `guitar`, `backpack`, `earrings`, `necklace`, `gloves`
15. **Skin Tones & Body Proportions** (`skin_body_proportions` — 20 tags): `pale skin`, `tan`, `dark skin`, `very dark skin`, `albino`, `white skin`, `black skin`, `colored skin`, `tall female`, `tall male`, `petite`, `skinny`, `toned`, `muscular`, `abs`, `broad shoulders`, `freckles`, `scar`, `tattoo`, `vitiligo`

### Group 4 — Face, Hair & Art Style
16. **Facial Expressions & Emotions** (`facial_expressions` — 24 tags): `smile`, `light smile`, `grin`, `smirk`, `laughing`, `happy`, `expressionless`, `serious`, `frown`, `angry`, `annoyed`, `crying`, `tears`, `surprised`, `blush`, `embarrassed`, `shy`, `sleepy`, `smug`, `determined`, `sad`, `pensive`, `crazy smile`, `pout`
17. **Eyes, Gaze & Eye Details** (`eyes_and_gaze` — 24 tags): `looking at viewer`, `averting eyes`, `looking to the side`, `looking back`, `looking down`, `looking up`, `looking afar`, `sideways glance`, `half-closed eyes`, `narrowed eyes`, `wide-eyed`, `closed eyes`, `one eye closed`, `tsurime`, `tareme`, `jitome`, `sanpaku`, `heterochromia`, `gradient eyes`, `slit pupils`, `constricted pupils`, `glowing eyes`, `long eyelashes`, `bags under eyes`
18. **Facial Features, Mouth & Makeup** (`face_mouth_makeup` — 23 tags): `open mouth`, `parted lips`, `closed mouth`, `pursed lips`, `fang`, `sharp teeth`, `tongue out`, `clenched teeth`, `mole`, `mole under eye`, `freckles`, `scar`, `scar on face`, `dimple`, `lipstick`, `lipgloss`, `rouge (makeup)`, `eyeshadow`, `eyeliner`, `mascara`, `facial hair`, `beard`, `mustache`
19. **Hair Lengths, Styles, Bangs & Textures** (`hair_styles_and_textures` — 25 tags): `short hair`, `medium hair`, `long hair`, `very long hair`, `bob cut`, `pixie cut`, `ponytail`, `high ponytail`, `twintails`, `single braid`, `crown braid`, `messy hair`, `wavy hair`, `curly hair`, `straight hair`, `floating hair`, `ahoge`, `hair intakes`, `sidelocks`, `blunt bangs`, `parted bangs`, `swept bangs`, `hair over one eye`, `multicolored hair`, `gradient hair`
20. **Art Styles, Mediums, Lineart & Color Palettes** (`art_styles_mediums_color` — 25 tags): `anime coloring`, `cel rendering`, `painterly`, `traditional media`, `oil painting (medium)`, `watercolor (medium)`, `ink (medium)`, `sketch`, `impasto`, `lineart`, `thick lineart`, `no lineart`, `flat color`, `retro artstyle`, `1990s (style)`, `concept art`, `visual novel cg`, `monochrome`, `greyscale`, `pastel colors`, `muted colors`, `colorful`, `high contrast`, `limited palette`, `chiaroscuro`

---

## Primary Wiki Sources Consulted
- Danbooru Tag Groups Index & Group Pages: `tag_groups`, `tag_group:backgrounds`, `tag_group:locations`, `tag_group:lighting`, `tag_group:image_composition`, `tag_group:posture`, `tag_group:gestures`, `tag_group:hands`, `tag_group:holding_tags`, `tag_group:verbs_and_gerunds`, `tag_group:focus_tags`, `tag_group:attire`, `tag_group:headwear`, `tag_group:accessories`, `tag_group:eyewear`, `tag_group:fashion_style`, `tag_group:jobs`, `tag_group:character_count`, `tag_group:ears_tags`, `tag_group:wings`, `tag_group:skin_color`, `tag_group:legendary_creatures`, `tag_group:face_tags`, `tag_group:eyes_tags`, `tag_group:makeup`, `tag_group:hair`, `tag_group:hair_styles`, `tag_group:colors`, `tag_group:visual_aesthetic`, `traditional_media`, `list_of_weapons`, `list_of_armor`
- Gelbooru Wiki & Tag Listings (`gelbooru.com/index.php?page=wiki&s=list`, `cheatsheet`, individual tag pages)
- NovelAI Official Tagging Documentation (`docs.novelai.net/en/image/tags`, `tutorial-artstyles`)
