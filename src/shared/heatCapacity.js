// Heat capacity of the melt — the toolbar's temperature integrator and the kJ readout.
// (Particles' own ramps use the same curve from particles/meltRamp.js: heatCap / energyContent,
// in per-particle energy units; these two work in plain °C·heat-capacity units.)

// Heat capacity multiplier — temperature rises slower in the melt zone.
// Matches the Na-O break zone from the graph markers (650–1130°C).
// Effective heat capacity for the melt-tab temperature integrator (slope of T vs energy = 1/hc).
// Na₂O-bearing mixes step up once as the flux starts melting (~650–750°C) and then stay on a
// flat plateau — no drop back to 1, which produced a sharp slope kink at 1130°C.
// Scaled by Na₂O fraction (30% = full plateau); pure SiO₂ stays at 1 (no melting below 1600°C).
const HC_RAMP_LO = 500, HC_RAMP_HI = 750
export function meltHeatCapacity(tempC, na2oPct, plateau) {
  const amp = (plateau - 1) * Math.min(1, na2oPct / 30)
  if (amp <= 0 || tempC <= HC_RAMP_LO) return 1.0
  const t = Math.min(1, (tempC - HC_RAMP_LO) / (HC_RAMP_HI - HC_RAMP_LO))
  return 1.0 + amp * t * t * (3 - 2 * t)   // smoothstep
}

// Energy content = ∫₀ᵀ hc·dT, the quantity plotted on the graph x-axis (NOT temperature).
// The kJ readout is this × an arbitrary scale, so it moves at the graph's constant x-rate.
export function energyContentKJ(T, na2oPct, plateau) {
  let c = 0
  for (let x = 5; x <= T; x += 5) c += meltHeatCapacity(x, na2oPct, plateau) * 5
  return c
}
