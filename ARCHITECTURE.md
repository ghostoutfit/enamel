# Enamel — architecture map

Enamel shows hydroxyapatite (tooth enamel) building up and dissolving in a solution of ions.
There's a crystal wall on the left and a solution of H⁺, OH⁻, Ca²⁺ and PO₄³⁻ on the right. H⁺
will pull ions off the crystal; Ca²⁺, PO₄³⁻ and OH⁻ will stick back on, depending on their
concentrations.

**Stack: plain JavaScript ES modules, no framework and no build step**, like waves and launcher.
- **Run locally:** `python3 -m http.server` in this folder, then open http://localhost:8000/.
- **Deploy:** GitHub Pages publishes the folder as-is (`.github/workflows/deploy.yml`).
- **Paths:** all paths are relative, so the same files work at `/` locally and at `/enamel/` on
  Pages.

It started on 2026-12-09 from glass v4's Particles tab (ghostoutfit/glass `85d6922`). The glass
code and React were removed the same day. Two files survive from glass: `shared/quality.js` (the
speed test and quality tiers) and the steel toolbar styles in `styles.css`.

## Build plan

| Step | Status |
|---|---|
| 1. Static crystal wall (lattice + drawing) | done |
| 2. Ions moving in the solution, reservoir, sliders | done |
| 3. Growth: ions attach to empty surface sites | done |
| 4. Dissolution: H⁺ removes surface ions; tune the tipping point | done |
| 5. Controls, readouts, graph | — |
| 6. Polish: presets, charge view, replay, water | — |

## Folders

```
index.html              the page skeleton (toolbar, side panel, canvas, status bar); loads src/main.js
assets/                 favicon (still glass's)
src/
  main.js               entry: app state (slider targets, pause, theme, quality), wiring, "dev" key
  styles.css            page styles (steel toolbar from glass + Enamel panel / slider rules; light theme
                        through body[data-theme])

  enamel/               the simulation
    config.js           box size, cell size, wall thickness + growth columns, reservoir width, timing, temperature,
                        charge-interaction range, crystal bond reach
    species.js          SPECIES (solution ions: H, OH, Ca, PO4) and SITE_KINDS (OH, CaII, PO4, CaI);
                        charges, sizes, masses, colours; default slider targets
    knobs.js            live-tunable values: detach, temperature (speed), H bond strength (toolbar);
                        surface acid, bond hold, protonated detach ×, solution acid per contact (dev
                        panel); deprotRate() turns H bond strength into a per-step break chance; water prototype, ion speed, ion–ion and ion–crystal attraction,
                        growth capture distance, stick chance, surface hop (dev panel)
    view.js             owns the sim and runs the frame loop (step → draw → counts); reset()
    hapLattice.js       the crystal: honeycomb cells, their sites, Ca–anion bonds, the wall surface;
                        growth rules (isOpen, fillSite, growing cells); dissolution (isExposed,
                        emptySite, bedrock)
    solution.js         the ions: charge forces, straight-line motion, collisions, thermostat,
                        growth (attachment), dissolution (acid, detach), right-edge reservoir; S.links (attracting pairs, for
                        the field); counts
    drawEnamel.js       drawing in glass's "particles and fields" style: flat atoms, blurred field
                        lenses, charge halos; cached crystal layers; legend icons

  ui/                   DOM built once at start-up; main.js calls the returned setters to update it
    dom.js              h(tag, props, …children): tiny element builder
    toolbar.js          Visuals (Field, Charge, Show water, Water–ion), ion sliders (H⁺, other ions), dissolution sliders
                        (detach, temperature, H bond strength → knobs.js), Pause / GO, Reset, quality, day / night
    sidePanel.js        legend + live counts (crystal sites, solution ions), hidden dev panel

  shared/
    display.js          device-pixel-ratio cap (effectiveDpr)
    quality.js          speed test + quality tiers (createAdaptiveQuality); tier → DPR cap, field
                        blur, flat charge halos
```

## The crystal (`hapLattice.js`)

The crystal is a cartoon looking down the c-axis, proportioned like the reference picture.
Pointy-top hexagonal cells sit in `WALL_COLS` columns on the left, `ROWS` rows high. y wraps, so
the wall has no top or bottom.

Per cell:
- **OH⁻** at the centre.
- **6 × Ca(II)** at 0.45 R, pointing at the corners. They form the dashed star.
- **6 × PO₄³⁻** at 0.74 R, pointing at the edge midpoints, so neighbouring cells' phosphates pair
  up across each edge.
- **Ca(I)** at the 6 corners, each shared by the 3 cells that meet there.

Every site has `{ kind, species, x, y, cells, filled, nbrs, inner, near, slack, bedrock }`; each cell has
`{ cx, cy, solid, growing, sites, nbrCells }`.

The lattice has `WALL_COLS` filled columns (the starting wall) plus `GROW_COLS` empty columns to
their right for the crystal to grow into.

`computeSurface` gives the wall's right edge at every y (the union of solid hexagons). The solution
can't go left of it. Filled sites of half-built cells sit outside it, so the solution also keeps
`S.front`, the furthest-right filled site near each y, to decide which ions need crystal checks.
When anything in the crystal changes, bump `lattice.version` (`fillSite` does): the solution then
refreshes its collision data and the renderer redraws the crystal layers.

### Growth rules

An ion of the right species may attach to an **open** site if either:
- it is within `knobs.capture` px of the site, plus the site's `slack`; or
- it is touching the crystal and the site is within `knobs.hop` px. This models surface diffusion.

Attaching takes the ion out of the solution and fills the site. The chance, `knobs.stick`, is rolled
**once per visit** (`p.visit`), not every step. That way stick scales the growth rate. A per-step roll
saturated: an ion near a site got about 60 tries a second, so any stick above roughly 0.05 behaved
the same.

A site is open when all three hold:
1. It is empty.
2. It is in a **growing** cell: not solid, and touching a solid cell.
3. Every site within `BOND_REACH` on its wall side (smaller x) is filled. Sites only in non-growing
   cells don't count.

A cell becomes solid when all its sites are filled. Its neighbours then start growing.

Why these rules (measured headless in Node on 2026-12-09):
- **Without the growing-cell rule,** growth branches outward and seals half-built cells behind it.
- **Without the wall-side-first rule,** a cell's outer sites fill first and wall off its inner
  sites.
- **`slack`:** the cartoon packs the two phosphates across a shared cell edge 11.3 px apart, but a
  pair of phosphates is 13 px wide. Each PO₄ site gets 1.7 px extra capture.
- **`hop`:** some pockets still get sealed by sites just beyond the wall-side radius. Widening that
  radius was noisy and didn't fix it. At 3× ions and Charge 2, the crystal filled completely in
  6 of 12 runs with no hop and 11 of 12 with hop 28 (median 5 min). At Charge 1 it filled in
  12 of 12.
- **A bond-weighting knob was tried and removed.** It only ever lowered the rate.
- **Knobs:** stick scales the rate linearly (0.25 / 0.5 / 1 → 16 / 35 / 56 attachments in 3 min
  at 3× ions, before hop). A larger capture distance raises the rate steadily.
- **Time to a full crystal** (Charge 2, 10 runs each): 2–4 min at 5× (one run stuck at 96
  attachments), about 1.5–2 min at 10× (all 10 filled, 80–250 s).
- **Known failure:** at high charge attraction and high concentration, Ca²⁺ and PO₄³⁻ can clump
  into a cluster in the solution (up to 13 ions at 3×, Charge 2). The cluster can tie up every free
  phosphate and stop growth.

### Dissolution rules

Only **exposed** sites can leave. A site is exposed when it isn't bedrock and some site within
`BOND_REACH` of it is empty, i.e. it is on the crystal's boundary. Column 0 is **bedrock**, the rest
of the tooth off to the left: its sites never leave, so the wall can't vanish.

There are two ways a site leaves:
- **Detach.** Every exposed site lets go with chance `knobs.detach × knobs.bondHold^n` per step,
  where n is its filled bonded neighbours, and drifts off as an ion. Tips and corners (few bonds)
  leave often; sites in a flat face rarely. This is dissolution in plain water. Together with
  attachment (∝ concentration) it makes the crystal **reversible**: both directions run all the
  time, and the concentrations only set the net. It also frees the Ca²⁺ once acid has taken its
  anions.
- **Acid (protonation).** H⁺ can't get inside the crystal: it bounces off `S.hFront`, the outline
  of the filled atoms padded by its own radius. Other ions only stop at solid cells, but H⁺ is small
  and fast enough to slip between the atoms of half-built cells and react deep inside. An H⁺ that
  touches an exposed, unprotonated OH⁻ or PO₄³⁻ site (within `ACID_CONTACT`, 1.5 px) reacts with
  it. The chance is `knobs.acid`, rolled once per
  visit, and the H⁺ leaves the solution.
  - **OH⁻ + H⁺ → H₂O.** Neutral water isn't held by the calcium, so the site empties at once, with
    a fading water molecule (or a real one if the water prototype is on).
  - **PO₄³⁻ + H⁺ → HPO₄²⁻.** The phosphate stays in the surface, protonated (`site.prot`). The H
    sits one bond length out from the phosphate oxygen (triangle corner) that faces where the H⁺
    came from, and glides there over 10 steps. The O–H bond is a field lens like every other
    bond, in the live field layer. Like every lens, its colour is energy: at the natural bond length
    the bond holds none and is grey (like the crystal's bonds); stretched, it holds energy ∝
    stretch², so it is pink while the H glides in from further out and cools to grey as it
    settles. Free HPO₄²⁻ gets the same grey lens. It holds its calcium weakly
    and detaches `knobs.protBoost` (50) times as often. If it leaves, it carries its H as a free HPO₄²⁻ ion
    (`p.prot`) that can't build until it gives the H⁺ back (`deprotRate()`, set by H bond strength). Surface protonation is
    reversible too: a surface HPO₄²⁻ gives its H⁺ back at the same rate, so a dot lasts a median of
    0.6 s (90% gone within 2.5 s, longest about 10 s).

  **Fixed 2026-12-10:** H⁺ showed up stuck on hydroxides in the middle of cells. Acid used the
  growth capture distance (12 px), which reaches through the ring of calcium around a hydroxide.
  It also kept a protonated hydroxide in place as a weakened site, but with 5 calcium bonds it
  almost never left. And fully bonded face phosphates wore their H for up to 2.5 minutes before
  surface protonation was made reversible.
  H⁺ doesn't pull ions off: it weakens their bonds, and detachment does the rest. Its neighbours'
  calcium loses a bond when it goes, so they tend to follow.

A released ion can't re-attach to its old site until it has left capture range. Emptying a site
makes its cells non-solid, so the surface moves back and those cells can grow again.

**History** (2026-12-09/10):
- A first version required everything on the site's solution side to be empty, mirroring
  `isOpen`. Acid never started: the wall's face ends in Ca(I) corners slightly further out than
  the face phosphates, and acid doesn't take Ca.
- An earlier acid removed the protonated site and the H⁺ instantly. Nothing was visible, and acid
  was only about 0.3 of about 4 removals a second, so H⁺ appeared to do nothing.
- The next version only let sites with ≤ 1 bond detach (`release` / `hold`). An intact face never
  came apart without acid, so at balance there were only about 0.2 events a second each way.
  Replaced by the bond-weighted detach above.

**Reversibility, surface acid only** (detach 0.25, bond hold 0.12, protonated × 20, speed 1.6, capture 12;
measured over 90 s after a 30 s settle, 2 runs each; start 128 filled, bedrock 68, full 248):

| H⁺ / Other | attach/s | detach/s | acid/s | net | filled at end |
|---|---|---|---|---|---|
| 0 / 6× | 3.7 | 2.7 | 0 | +85 | 223 |
| 5 / 6× | 3.9 | 3.3 | 0.4 | +60 | 182 |
| **10 / 6× (defaults)** | **4.4** | **4.5** | **0.8** | **−7** | **125** |
| 15 / 6× | 3.4 | 3.7 | 0.9 | −23 | 80 |
| 20 / 6× | 4.0 | 4.4 | 1.1 | −33 | 75 |
| 10 / 3× | 1.6 | 1.7 | 0.5 | −16 | 69 |
| 10 / 10× | 3.9 | 3.1 | 0.6 | +72 | 245 |
| 0 / 0× | 0.3 | 0.7 | 0 | −39 | 68 (bedrock) |

- **H⁺ decides the direction.** Without it the crystal grows at 6×; at the default H⁺ 10 it holds,
  turning over about 4 sites a second each way with about one protonation a second. More H⁺
  dissolves it. Other still steers too (3× dissolves, 10× grows at H⁺ 10).
- **Gross rate is limited by ions reaching the surface,** not by the detach knob: pushing detach
  higher only drives the crystal down to bedrock. The levers that raise it are ion speed
  (1.0 → 1.6 roughly doubled it), ion–crystal attraction and capture distance.

### Solution acid

H⁺ also reacts away from the crystal, at chance `knobs.protonate` (0.2) per step of contact:
- **H⁺ + OH⁻ → H₂O.** Both vanish. A fading water molecule is drawn where they met
  (`S.flashes`, 30 steps); with the water prototype on, a real water molecule appears instead.
  The reservoir keeps OH⁻ at its slider, as a buffer would.
- **H⁺ + PO₄³⁻ ⇌ HPO₄²⁻.** The phosphate takes the H (`p.prot`, charge −2, drawn with the yellow
  dot) and can't fill a phosphate site. It gives the H⁺ back to the solution at `deprotRate()`
  (0.01) per step, so this is an equilibrium. Total phosphate stays at the slider; H⁺ only shifts
  how much of it is usable. The side panel counts HPO₄²⁻ separately.

So acid works on both sides: it loosens the surface and starves growth. Share of phosphate held
as HPO₄²⁻ at Other 6×: 0% (H⁺ 0), about 20% (5), 30% (10), 40% (20).

**Re-tuned for both effects** (detach 0.17, protonated × 50, H⁺ kept outside the outer layer;
120 s after a 30 s settle; start 128, bedrock 68):

| H⁺ / Other | attach/s | detach/s | surface H/s | H+OH/s | H+PO₄/s | net | end |
|---|---|---|---|---|---|---|---|
| 0 / 6× | 1.9 | 1.1 | 0 | 0 | 0 | +95 | 248 |
| 5 / 6× | 3.6 | 3.2 | 0.7 | 0.7 | 1.3 | +41 | 187 |
| **10 / 6× (defaults)** | **3.9** | **3.9** | **1.0** | **2.1** | **3.1** | **+1** | **129** |
| 15 / 6× | 4.2 | 4.4 | 1.3 | 3.5 | 4.3 | −25 | 94 |
| 10 / 3× | 1.5 | 1.7 | 0.6 | 1.0 | 1.8 | −30 | 73 |
| 10 / 10× | 2.4 | 1.8 | 0.6 | 1.9 | 2.8 | +72 | 248 |

Keeping H⁺ outside made acid weaker (the balance moved to about H⁺ 20). Raising the protonated
boost from 20 to 50, and plain-water detach from 0.15 to 0.17, brought it back to H⁺ 10. A boost of
100 added nothing more, because the H⁺ usually leaves before its phosphate does.

Without the detach change, solution acid moved the balance down to about H⁺ 3–5, too few to show
the acid. Run-to-run noise is large (±30 sites), so the table shows direction, not exact values.
The surface-only table above was measured before solution acid existed.

### H bond strength (toolbar)

`knobs.hBond` (0–1) sets how hard it is for an H to break off a phosphate it's bonded to, on the
crystal or in solution. It is logarithmic: `deprotRate()` = 0.05 × 10^(−4·hBond) per step. The
readout is the average hold time: 0.3 s at 0, 1.7 s at the default 0.175 (the old fixed rate),
33 s at 0.5, 6 min at 0.75, 56 min at 1 (effectively never). OH⁻ that takes an H⁺ becomes water
and leaves, so it has no H bond to break.

At H⁺ 10 / Other 6× (90 s): hBond 0 → 8% of phosphate as HPO₄²⁻, net +41 (grows); default → 29%,
net +1 (holds); 1 → 98%, net −40 (dissolves). A stronger H bond lets acid lock up nearly all the
phosphate.

### Concentration

The reservoir holds **concentration**, not count. Each species' target is the slider value ×
`S.areaScale` (free solution area now ÷ at the start, from the solid surface). As the crystal grows
into the solution the counts fall in step, and ions that attach are replaced at the right edge. As
it dissolves, the counts rise. Measured: the free area fell to 93% and ions per area
stayed flat.


**Sliders down vs up.** Turning a slider **down** removes that share of the species at once, picked
at random from the whole solution (`thinOut`), so the screen thins evenly. 6× → 3× halves Ca²⁺,
PO₄³⁻ and OH⁻ on the next step, and the spread across the box is kept. Water density does the same
when water is on. Turning a slider **up** still feeds new ions in at the right edge. The natural
excess, from dissolution or the crystal shrinking the free area, still drains one at a time from the
right-edge strip, so released ions don't vanish mid-screen.
## Each frame (`view.js`)

Wall-clock pacing: `STEPS_PER_SEC` steps per real second, at most `MAX_STEPS_PER_FRAME` per frame.

**No random (Brownian) motion.** Ions travel in straight lines until something acts on them. Each
step (`solution.js` `stepSolution`) runs `SUBSTEPS` substeps of:
1. **Forces.** A screened charge interaction, zero beyond `RANGE`:
   F = k · qa·qb · (1 − r/RANGE)². Opposite charges attract, like charges repel. There are two
   strengths: k = `knobs.coupling` (1) between free ions, and k = `knobs.wall` (2) between an ion
   and filled crystal sites near the surface. They were one knob (coupling 2) until 2026-12-09.
   Splitting them let the free-ion pull drop to 1, so pairs break up: at 3× ions, 8% of ions are
   paired against 28% before. The crystal keeps its pull, and the tipping point didn't move.
2. **Move** (v += F/m, x += v). y wraps; the right edge and the wall surface reflect.
3. **Hard-sphere collisions:** with crystal sites, then ion ↔ ion (mass-weighted, elastic).

Then, once per step:
4. **Thermostat.** One smooth rescale of all velocities toward the target temperature (`KT` ×
   `knobs.speed²`). It never changes an ion's direction.
5. **Growth.** Ions at open sites may attach (see Growth rules above).
6. **Reservoir.** In the right-edge strip, add or remove one ion per species every `RES_EVERY`
   steps, moving each count toward its slider.

`S.links` collects this step's attracting pairs and their energy, for the field drawing.

## Drawing (`drawEnamel.js`, from glass)

- **Atoms:** flat discs with a thin rim. Phosphate is a flat tetrahedron: a triangle plus the
  three edges up to the apex.
- **Field** (toggle): a tapered lens between every interacting pair. Lenses are drawn into an
  offscreen layer, blurred and blended (`screen` on dark, `multiply` on light).
  - The crystal's own bonds (Ca to neighbouring PO₄ / OH) are grey.
  - Attracting ions, and ions drawn to surface sites, run violet → pink as the interaction
    energy rises, against 1.5 kT.
  - The O–H bond of a protonated phosphate (surface or free) is grey at its natural length, like
    the crystal's bonds; while stretched (the H gliding in) it holds energy and runs pink → grey.
- **Charge** (toggle): glass's halos, blue for + and orange for −.
- **Settling:** an ion that attaches glides from where it was into its site over `knobs.settle`
  steps (24), easing out as it arrives. Its colour fades from the solution ion's to the site's,
  and its crystal bonds fade in with it. This is drawing only: the site is filled the moment the
  ion attaches. Settling sites stay out of the cached crystal layers until they land
  (`S.settling`, `S.settleKey`).
- **Caching:** the crystal background, bond field and atoms are cached layers, redrawn only when
  the lattice, size, theme or a toggle changes.

## Choices made so far (easy to change)

- **Colours.** Glass's palette: OH red, Ca blue (solution Ca²⁺ = Ca(II)), Ca(I) green, phosphate
  purple, H⁺ pale yellow.
- **H⁺ mass.** H⁺ has mass 6 (not 1), so equal-energy ions don't send it streaking across the box.
- **Water** is implicit (screening, and Detach as dissolution into water). Show water draws it
  without changing anything; an explicit-water prototype is in the dev panel (see Water below).
- **Defaults:** H⁺ 10, Other 6× (on the tipping point: about 4 attachments and 4 detachments a
  second, holding size), ion–ion attraction 1, ion–crystal attraction 2, speed × 1.6, capture 12.
- **Starting layout:** the ions are spread evenly over the free solution (best-candidate sampling,
  species shuffled), not placed at random. At the defaults the closest pair is about 20 px apart
  and the typical spacing is 26 px. Water still fills at random.
- **Box size** is a 200% close-up: 400 × 270, 4 rows, 2 wall + 2 growth columns. Atoms and force
  ranges kept their world size, so they draw twice as large. Ion counts were divided by 4 to keep
  the concentration.
- **Growth room** is 2 columns (`GROW_COLS`). Growth stops when they are full. Dissolution can take
  the wall back to column 0 (bedrock).
- **Two ion sliders.** H⁺ is a count (0–60). "Other" is a multiplier (0–10×) on Ca²⁺ 5, PO₄³⁻ 3 and
  OH⁻ 2, so those three move together. Per-species targets still drive the reservoir
  (`species.js` `otherTargets`). They are counts, not concentrations or pH yet, and OH⁻ is
  independent of H⁺.

## Water

The model treats water **implicitly**. Its effects are always on:
- **Screening:** charge forces only reach `RANGE` (28 px), because the water between charges
  shields them.
- **Detach:** a surface ion's chance of letting go on its own is dissolution into water. That is
  why ions come off the crystal even with no other ions around.
- **H₂O as a product:** H⁺ + OH⁻ → H₂O.

**Show water** (toolbar checkbox, `knobs.showWater`) draws that water. `S.vwater` is a visual layer
of about 600 molecules (24% of the free area) that never affects an ion; the chemistry is the same
with it on or off.
- **Motion:** they jiggle like a liquid (damped random kicks, scaled with temperature).
- **Space:** they stay outside the crystal (the H⁺ wall, same radius), move aside for ions, and
  don't overlap each other (one relaxation pass per step).
- **Hydration shells:** within 6 px of an ion's edge, a molecule turns its O toward a cation and
  its H toward an anion, and drifts into contact, so shells pack in.
- **The surface layer (the pull behind Detach):** molecules also hydrate the exposed ions of the
  crystal, within 12 px (`VW_SURF`), and a surface ion wins over a free ion unless the free one is
  much closer. About 27 molecules sit on the face at any moment, a bit over half a full layer. When
  a surface ion detaches, the water on it hands over to the free ion, so it leaves in its shell.
- **Look and cost:** red O with two white H, drawn faintly under the ions. About 0.5 ms per step.
- **Water–ion** (second checkbox, `knobs.showHydration`, enabled with Show water): each molecule
  shelling a free ion or a surface ion gets a field lens to it, coloured like every lens by interaction energy: rising
  as it gets closer and with the ion's charge (|q|/3). So PO₄³⁻ shells run pink, Ca²⁺ violet, and
  H⁺ cool. These lenses draw whether or not Field is on. About half the molecules are shelling an
  ion at any moment.

The explicit-water prototype below is separate and does change the physics.

## Water prototype (dev panel, off by default)

H₂O molecules are particles in `S.ions`, with species `'W'` and charge 0.
- **Collisions:** they collide with ions, the crystal and each other.
- **Dipole:** each has an angle `p.ang` that swings toward the local field of nearby ions. O faces
  cations, and the H side faces anions.
- **Hydration:** a molecule and an ion pull together within `HYD_RANGE` (14 px), with strength
  `knobs.hydration` × |q|.
- **Count:** the reservoir keeps water at `knobs.waterDensity` (0.35) of the free area, about 880
  molecules. Switching it on fills the solution; switching it off removes all the water.
- **Drawing:** faint, under the ions: an O disc with two H.

What it changes (measured 2026-12-09, ion–ion attraction 2 at the time):

| | no water | water, hydration 0 / 1 / 2 |
|---|---|---|
| ms per step | 0.02 | about 1.5 |
| Ca²⁺ distance in 1 s | 35 px | 12 / 13 / 8 px |
| path straightness | 1.00 | 0.33 / 0.33 / 0.21 |
| net sites, H⁺ 3 / Other 1× | +2 | +3 / +2 / +2 |
| net sites, H⁺ 0 / Other 3× | +68 | +12 / +14 / +7 |
| net sites, H⁺ 15 / Other 0× | −60 | −6 / −4 / −6 |

- **Motion:** water turns straight flight into a random walk, so ions reach the surface 5–10×
  less often. Growth and dissolution slow down by that much.
- **Balance:** the tipping point doesn't move.
- **Hydration** adds little at these settings beyond jostling. It slows ions a bit more.
- **Clumping** at Charge 2 was already small (largest cluster 3–4) and didn't change.

## Borrowing from glass later

Glass (`../glass/v4/`) has pieces worth porting when we get there. The logic is plain JS, but
some of it sits inside React components there:
- the replay / DVR recording in `particles/CompositionView.jsx` and the scrubber;
- the temperature graph in `particles/energyGraph.js` (for a crystal-amount graph);
- the glow and charge-halo drawing in `particles/renderer.js`.
