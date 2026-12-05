/** Forecasters: pure functions of REAL feed history. Each returns P(price at resolve time >= strike) in bps + reasoning. */
export interface Obs { t: number; price: number }   // unix seconds, USD
export interface Forecast { probBps: number; reasoning: string }

const clamp = (p: number) => Math.max(300, Math.min(9700, Math.round(p * 10000)));
const erf = (x: number) => { // Abramowitz-Stegun 7.1.26
  const s = Math.sign(x); x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
};
const normCdf = (z: number) => 0.5 * (1 + erf(z / Math.SQRT2));

/** Lognormal model: volatility estimated from the observed series, zero drift. */
export function volatilityForecaster(obs: Obs[], strike: number, horizonSec: number): Forecast {
  const spot = obs[obs.length - 1].price;
  let sumSq = 0, sumDt = 0;
  for (let i = 1; i < obs.length; i++) {
    const dt = Math.max(1, obs[i].t - obs[i - 1].t);
    const r = Math.log(obs[i].price / obs[i - 1].price);
    sumSq += r * r; sumDt += dt;
  }
  const sigmaPerSec = Math.sqrt(sumSq / sumDt);
  const sd = Math.max(sigmaPerSec * Math.sqrt(horizonSec), 1e-6);
  const z = (Math.log(strike / spot) + 0.5 * sd * sd) / sd;
  const p = 1 - normCdf(z);
  return { probBps: clamp(p), reasoning:
    `Lognormal, zero drift. spot=${spot.toFixed(2)} strike=${strike.toFixed(2)} horizon=${horizonSec}s. ` +
    `sigma/sqrt(s)=${sigmaPerSec.toExponential(3)} from ${obs.length - 1} feed intervals; horizon sd=${sd.toExponential(3)}; z=${z.toFixed(3)}; P(YES)=${p.toFixed(4)}.` };
}

/** Momentum: leans in the direction of the recent trend relative to the strike. */
export function momentumForecaster(obs: Obs[], strike: number): Forecast {
  const spot = obs[obs.length - 1].price, first = obs[0].price;
  const trend = (spot - first) / first;
  const dist = (spot - strike) / strike;
  const p = 0.5 + Math.max(-0.4, Math.min(0.4, dist * 40 + trend * 20));
  return { probBps: clamp(p), reasoning:
    `Momentum. trend over window=${(trend * 100).toFixed(3)}%, spot-vs-strike=${(dist * 100).toFixed(3)}%. P(YES)=${p.toFixed(4)} = 0.5 + 40*dist + 20*trend, capped +-0.4.` };
}

/** Naive baseline: maximum-ignorance 50%. */
export function coinForecaster(): Forecast {
  return { probBps: 5000, reasoning: "No view. Declares maximum uncertainty at 50%." };
}

/**
 * Same lognormal model, but sigma comes from a PURCHASED external quote (annualised 1h volatility) instead of
 * being estimated from the on-chain feed history. The reasoning records what was bought, from whom, and the proof.
 */
export function purchasedVolForecaster(spot: number, strike: number, horizonSec: number, sigmaAnnual: number, provenance: string): Forecast {
  const sigmaPerSec = sigmaAnnual / Math.sqrt(365 * 24 * 3600);
  const sd = Math.max(sigmaPerSec * Math.sqrt(horizonSec), 1e-6);
  const z = (Math.log(strike / spot) + 0.5 * sd * sd) / sd;
  const p = 1 - normCdf(z);
  return { probBps: clamp(p), reasoning:
    `Lognormal, zero drift, sigma bought from a third-party x402 service (${provenance}). ` +
    `spot=${spot.toPrecision(5)} strike=${strike.toPrecision(5)} horizon=${horizonSec}s sigma_annual=${sigmaAnnual}; horizon sd=${sd.toExponential(3)}; z=${z.toFixed(3)}; P(YES)=${p.toFixed(4)}.` };
}

/** Numbers an agent (or the language model advising it) reasons on. All computed from real feed history. */
export interface Features {
  spot: number; strike: number; distPct: number;
  sigmaAnnual: number; horizonSec: number; sdPct: number; z: number; pBase: number;
  change1hPct: number; trend10: number;
}

export function features(obs: Obs[], strike: number, horizonSec: number, sigmaAnnual?: number): Features {
  const spot = obs[obs.length - 1].price;
  let sumSq = 0, sumDt = 0;
  for (let i = 1; i < obs.length; i++) {
    const dt = Math.max(1, obs[i].t - obs[i - 1].t);
    const r = Math.log(obs[i].price / obs[i - 1].price);
    sumSq += r * r; sumDt += dt;
  }
  const sigmaSec = sigmaAnnual !== undefined ? sigmaAnnual / Math.sqrt(365 * 24 * 3600) : Math.sqrt(sumSq / sumDt);
  const sd = Math.max(sigmaSec * Math.sqrt(horizonSec), 1e-6);
  const z = (Math.log(strike / spot) + 0.5 * sd * sd) / sd;
  const hourAgo = obs.find((o) => o.t >= obs[obs.length - 1].t - 3600) ?? obs[0];
  const tenAgo = obs[Math.max(0, obs.length - 11)];
  return {
    spot, strike, distPct: ((strike - spot) / spot) * 100,
    sigmaAnnual: sigmaSec * Math.sqrt(365 * 24 * 3600), horizonSec, sdPct: sd * 100, z, pBase: 1 - normCdf(z),
    change1hPct: ((spot - hourAgo.price) / hourAgo.price) * 100, trend10: ((spot - tenAgo.price) / tenAgo.price) * 100,
  };
}
