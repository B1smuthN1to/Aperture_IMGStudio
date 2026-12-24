/**
 * Isomorphic NovelAI Anlas Cost Calculator & Tier Quota Capacity Estimator
 * Based on verified Nov 25, 2026 NovelAI web-client pricing coefficients and
 * /user/subscription account tier & V5 Opus battery specifications.
 */

export const NAI_TIERS = {
  0: { tier: 0, name: "Paper", monthlyFixedAnlas: 0, opusFreeEligible: false },
  1: { tier: 1, name: "Tablet", monthlyFixedAnlas: 1000, opusFreeEligible: false },
  2: { tier: 2, name: "Scroll", monthlyFixedAnlas: 1000, opusFreeEligible: false },
  3: { tier: 3, name: "Opus", monthlyFixedAnlas: 10000, opusFreeEligible: true },
};

export const DIRECTOR_TOOLS = [
  { id: "bg-removal", label: "Remove BG", desc: "Foreground cutout & alpha mask (65 Anlas, no Opus discount)" },
  { id: "lineart", label: "Line Art", desc: "Extract clean monochrome ink lineart" },
  { id: "sketch", label: "Sketch", desc: "Convert frame to rough pencil construction sketch" },
  { id: "colorize", label: "Colorize", desc: "Colorize lineart or recolor palette (supports prompt & defry 0–5)" },
  { id: "emotion", label: "Emotion", desc: "Modify facial expression across 24 moods" },
  { id: "declutter", label: "Declutter", desc: "Strip unwanted speech bubbles, text, or floating clutter" },
];

export const EMOTION_MOODS = [
  "neutral", "happy", "sad", "angry", "scared", "surprised",
  "tired", "excited", "nervous", "thinking", "confused", "shy",
  "disgusted", "smug", "bored", "laughing", "irritated", "aroused",
  "embarrassed", "worried", "love", "determined", "hurt", "playful",
];

const AREA_COEFF = 2.951823174884865e-6;
const STEP_AREA_COEFF = 5.753298233447344e-7;
const OPUS_FREE_MAX_PIXELS = 1_048_576; // 1024 * 1024
const OPUS_FREE_MAX_STEPS = 28;
const MAX_PER_SAMPLE_ANLAS = 140;

export function estimateUpscaleAnlas(width = 832, height = 1216) {
  const area = Math.max(1, Number(width) || 832) * Math.max(1, Number(height) || 1216);
  if (area <= 1_048_576) return 1;
  if (area <= 1_747_627) return 2;
  if (area <= 2_446_678) return 3;
  if (area <= 3_145_728) return 4;
  return 5;
}

export function estimateDirectorToolAnlas({
  width = 832,
  height = 1216,
  tool = "lineart",
  tier = 0,
  subscriptionActive = true,
} = {}) {
  let w = Math.max(64, Number(width) || 832);
  let h = Math.max(64, Number(height) || 1216);
  let area = w * h;

  if (area > 3_143_728) {
    const scale = Math.sqrt(3_143_728 / area);
    w = Math.floor(w * scale);
    h = Math.floor(h * scale);
    area = w * h;
  } else if (area < 1_011_712) {
    const scale = Math.sqrt(1_048_576 / Math.max(1, area));
    w = Math.floor(w * scale);
    h = Math.floor(h * scale);
    area = w * h;
  }

  const baseV3 = Math.max(2, Math.ceil(AREA_COEFF * area + STEP_AREA_COEFF * area * 28));
  if (tool === "bg-removal") {
    return baseV3 * 3 + 5; // 65 Anlas at 1024x1024; never discounted by Opus
  }

  const isOpus = Number(tier) >= 3 && subscriptionActive;
  if (isOpus && area <= OPUS_FREE_MAX_PIXELS) {
    return 0;
  }
  return baseV3;
}

/**
 * Computes exact NovelAI Anlas cost & line-item breakdown for a generation or tool action.
 */
export function estimateNovelAiAnlas({
  model = "nai-diffusion-5-full",
  width = 832,
  height = 1216,
  steps = 28,
  count = 1,
  tier = 0,
  subscriptionActive = true,
  smea = false,
  smeaDyn = false,
  strength = 1.0,
  action = "generate",
  preciseRefCount = 0,
  vibeCount = 0,
  uncachedVibeCount = 0,
  v5BatteryNegative = false,
} = {}) {
  const w = Math.max(64, Number(width) || 832);
  const h = Math.max(64, Number(height) || 1216);
  const P = w * h;

  const isV5 = String(model).startsWith("nai-diffusion-5");
  const isV5Medium = model === "nai-diffusion-5-full-medium";
  const effectiveSteps = isV5Medium ? 14 : Math.max(1, Math.min(50, Math.round(Number(steps) || 28)));
  const effStrength =
    action === "img2img" && Number.isFinite(Number(strength))
      ? Math.max(0.01, Math.min(1.0, Number(strength)))
      : 1.0;

  const smeaMultiplier = smea ? (smeaDyn ? 1.4 : 1.2) : 1.0;
  const modelMultiplier = isV5 ? 1.5 : 1.0;

  let perImage = 2;
  if (isV5Medium) {
    const continuous23 = (AREA_COEFF * P + STEP_AREA_COEFF * P * 23) / 1.75;
    perImage = Math.max(
      2,
      Math.ceil(continuous23 * smeaMultiplier * modelMultiplier * effStrength)
    );
  } else {
    const base = Math.ceil(AREA_COEFF * P + STEP_AREA_COEFF * P * effectiveSteps);
    perImage = Math.max(
      2,
      Math.ceil(base * smeaMultiplier * modelMultiplier * effStrength)
    );
  }

  const resLimit =
    P <= 360_448 ? 8 : P <= 409_600 ? 6 : P <= 3_145_728 ? 4 : 1;
  const pricedSamples = Math.max(1, Math.min(Math.round(Number(count) || 1), resLimit));

  const isOpus = Number(tier) >= 3 && subscriptionActive;
  const opusEligible =
    isOpus &&
    P <= OPUS_FREE_MAX_PIXELS &&
    effectiveSteps <= OPUS_FREE_MAX_STEPS &&
    !smea &&
    !(isV5 && v5BatteryNegative);

  const freeFirstSample = opusEligible ? 1 : 0;
  const billableSamples = Math.max(0, pricedSamples - freeFirstSample);

  const generationAnlas = perImage * billableSamples;
  const cleanPrefRefs = Math.max(0, Math.round(Number(preciseRefCount) || 0));
  const cleanVibes = cleanPrefRefs > 0 ? 0 : Math.max(0, Math.round(Number(vibeCount) || 0));
  const cleanUncachedVibes =
    cleanPrefRefs > 0 ? 0 : Math.max(0, Math.round(Number(uncachedVibeCount) || 0));

  const preciseRefAnlas = 5 * cleanPrefRefs * pricedSamples;
  const vibeEncodeAnlas = 2 * cleanUncachedVibes;
  const vibeOverageAnlas = 2 * Math.max(0, cleanVibes - 4) * pricedSamples;

  const totalAnlas =
    generationAnlas + preciseRefAnlas + vibeEncodeAnlas + vibeOverageAnlas;

  return {
    isV5,
    isV5Medium,
    pixels: P,
    effectiveSteps,
    pricedSamples,
    perImageAnlas: perImage,
    exceedsMaxPerSample: perImage > MAX_PER_SAMPLE_ANLAS,
    opusFreeFirstSample: Boolean(freeFirstSample),
    opusDiscountAnlas: freeFirstSample ? perImage : 0,
    generationAnlas,
    preciseRefAnlas,
    vibeEncodeAnlas,
    vibeOverageAnlas,
    totalAnlas,
    upscale4xAnlas: estimateUpscaleAnlas(w, h),
    directorStdAnlas: estimateDirectorToolAnlas({ width: w, height: h, tool: "lineart", tier, subscriptionActive }),
    directorBgRemovalAnlas: estimateDirectorToolAnlas({ width: w, height: h, tool: "bg-removal", tier, subscriptionActive }),
  };
}

/**
 * Computes remaining quota percentage and estimated remaining generations
 * for the hover/tap Quota & Tier Tracker.
 */
export function computeNovelAiQuotaCapacity({
  tier = 0,
  subscriptionActive = true,
  fixedAnlas = 0,
  purchasedAnlas = 0,
  customAnlasBaseline = 1000,
  v5Usage = null, // { percent, purchasedPercent, isNegative, timeUntilNextPercent }
  currentEstimate = null,
} = {}) {
  const tierInfo = NAI_TIERS[tier] || NAI_TIERS[0];
  const fixed = Math.max(0, Number(fixedAnlas) || 0);
  const purchased = Math.max(0, Number(purchasedAnlas) || 0);
  const totalAnlas = fixed + purchased;

  const baseline =
    tierInfo.monthlyFixedAnlas > 0
      ? tierInfo.monthlyFixedAnlas
      : Math.max(totalAnlas, Number(customAnlasBaseline) || 1000, 1);

  const quotaPercentLeft =
    tierInfo.monthlyFixedAnlas > 0
      ? Math.min(100, Math.round((fixed / tierInfo.monthlyFixedAnlas) * 1000) / 10)
      : Math.min(100, Math.round((totalAnlas / baseline) * 1000) / 10);

  const est = currentEstimate || estimateNovelAiAnlas({ tier, subscriptionActive });

  // Empirical V5 battery range: ~8.5 to 17.3 normal generations per 1%
  let v5BatterySummary = null;
  if (Number(tier) >= 3 && v5Usage && typeof v5Usage.percent === "number") {
    const pct = Math.max(0, Math.round(v5Usage.percent));
    const lowEst = Math.round(pct * 8.5);
    const highEst = Math.round(pct * 17.0);
    const secs = Number(v5Usage.timeUntilNextPercent) || 7888;
    const hours = Math.floor(secs / 3600);
    const mins = Math.round((secs % 3600) / 60);
    v5BatterySummary = {
      percent: pct,
      isNegative: Boolean(v5Usage.isNegative),
      estimatedFreeGensRange: `${lowEst.toLocaleString()}–${highEst.toLocaleString()}`,
      rechargeRateLabel: secs > 0 ? `+1% / ${hours}h ${mins}m` : "Full",
    };
  }

  let estimatedGenerationsAtCurrent = "0";
  let isEstimatedMetric = false;

  if (est.totalAnlas === 0) {
    if (est.isV5) {
      isEstimatedMetric = true;
      estimatedGenerationsAtCurrent = v5BatterySummary
        ? `~${v5BatterySummary.estimatedFreeGensRange} free*`
        : "~850–1,700 free*";
    } else {
      estimatedGenerationsAtCurrent = "Unlimited (Opus Free)";
    }
  } else {
    const count = Math.floor(totalAnlas / est.totalAnlas);
    estimatedGenerationsAtCurrent = `${count.toLocaleString()} ${count === 1 ? "gen" : "gens"}`;
  }

  return {
    tier: tierInfo.tier,
    tierName: tierInfo.name,
    fixedAnlas: fixed,
    purchasedAnlas: purchased,
    totalAnlas,
    tierBaselineAnlas: baseline,
    quotaPercentLeft,
    v5BatterySummary,
    estimatedGenerationsAtCurrent,
    estimatedV5Large45Anlas: Math.floor(totalAnlas / 45),
    estimatedV45Large30Anlas: Math.floor(totalAnlas / 30),
    estimatedUpscale4xCount: Math.floor(totalAnlas / Math.max(1, est.upscale4xAnlas)),
    isEstimatedMetric,
  };
}
