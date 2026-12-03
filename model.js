// @ts-check
// Heat pump integration: foreground / background analysis.
// Calculations, ported from heat_pump_integration.jl.
// Plain numbers throughout: temperatures in °C, temperature differences in K, heat flows in MW.
"use strict";

/**
 * Q > 0: cold stream (needs heat), Q < 0: hot stream (gives heat).
 * T_in == T_out: isothermal stream (evaporation or condensation).
 * mvr: process vapour that can be compressed directly (drawn red in the GCC).
 * @typedef {{name: string, T_in: number, T_out: number, Q: number, mvr: boolean}} Stream
 */
/** @typedef {{title: string, streams: Stream[]}} Background */
/** @typedef {{name: string, T_hi: number, T_lo: number, Q: number, mvr: boolean}} ShiftedStream */
/**
 * GCC as points (T, Q). red[i] marks the segment from point i to i + 1.
 * @typedef {{T: number[], Q: number[], red: boolean[], Q_h_min: number, Q_c_min: number,
 *   pinch_index: number, pinch_T: number}} Gcc
 */
/** @typedef {{T: number[], Q: number[], has_pocket: boolean}} Envelope */
/**
 * @typedef {{kind: string, source_name: string, source_symbol: string,
 *   T_source: number, T_sink: number, T_source_shifted: number, T_sink_shifted: number,
 *   Q_source: number, Q_sink: number, W: number, COP: number}} HeatPump
 */
/**
 * @typedef {{title: string, hp: HeatPump | null, before: Gcc, after: Gcc,
 *   sink_above: boolean, source_below: boolean, lost_sink: number, lost_source: number}} Integration
 */

// Fixed for the whole page
const DELTA_T_MIN = 10;
// COP = eta_carnot * COP_Carnot
const ETA_CARNOT = 0.5;

/** @type {Record<string, Background>} */
const BACKGROUNDS = {
	A: {
		title: "Process A",
		streams: [
			{ name: "Vapour (condensing)", T_in: 100, T_out: 100, Q: -14, mvr: true },
			{ name: "Hot 1", T_in: 155, T_out: 120, Q: -7, mvr: false },
			{ name: "Hot 2", T_in: 100, T_out: 40, Q: -18, mvr: false },
			{ name: "Cold 1", T_in: 95, T_out: 145, Q: 30, mvr: false },
			{ name: "Cold 2", T_in: 80, T_out: 95, Q: 4.5, mvr: false },
			{ name: "Cold 3", T_in: 40, T_out: 80, Q: 2, mvr: false },
		],
	},
	B: {
		title: "Process B",
		streams: [
			{ name: "Vapour (condensing)", T_in: 80, T_out: 80, Q: -14, mvr: true },
			{ name: "Hot 1", T_in: 170, T_out: 150, Q: -4, mvr: false },
			{ name: "Hot 2", T_in: 115, T_out: 100, Q: -12, mvr: false },
			{ name: "Cold 1", T_in: 105, T_out: 140, Q: 17.5, mvr: false },
			{ name: "Cold 2", T_in: 75, T_out: 90, Q: 6, mvr: false },
		],
	},
	C: {
		title: "Process C",
		streams: [
			{ name: "Column condenser vapour", T_in: 80, T_out: 80, Q: -14, mvr: true },
			{ name: "Reboiler (evaporating)", T_in: 125, T_out: 125, Q: 18, mvr: false },
			{ name: "Hot 1", T_in: 125, T_out: 105, Q: -3, mvr: false },
			{ name: "Hot 2", T_in: 60, T_out: 45, Q: -7, mvr: false },
			{ name: "Cold 1", T_in: 125, T_out: 155, Q: 6, mvr: false },
			{ name: "Cold 2", T_in: 115, T_out: 125, Q: 2, mvr: false },
			{ name: "Cold 3", T_in: 60, T_out: 75, Q: 4, mvr: false },
			{ name: "Cold 4", T_in: 60, T_out: 70, Q: 3, mvr: false },
		],
	},
};

/**
 * Cold streams (Q > 0) are shifted up by ΔT_min / 2, hot streams down.
 * @param {Stream[]} streams
 * @returns {ShiftedStream[]}
 */
function shiftStreams(streams) {
	const half = DELTA_T_MIN / 2;
	const result = [];
	for (const s of streams) {
		let shift = -half;
		if (s.Q > 0) {
			shift = half;
		}
		result.push({
			name: s.name,
			T_hi: Math.max(s.T_in, s.T_out) + shift,
			T_lo: Math.min(s.T_in, s.T_out) + shift,
			Q: s.Q,
			mvr: s.mvr,
		});
	}
	return result;
}

/** @param {string} backgroundName */
function vapourTemperature(backgroundName) {
	for (const s of BACKGROUNDS[backgroundName].streams) {
		if (s.mvr) {
			return s.T_in;
		}
	}
	throw new Error("No MVR stream in " + backgroundName);
}

/**
 * Heat flow of the process vapour that MVR can use, in MW (positive)
 * @param {string} backgroundName
 */
function vapourAvailable(backgroundName) {
	for (const s of BACKGROUNDS[backgroundName].streams) {
		if (s.mvr) {
			return -s.Q;
		}
	}
	throw new Error("No MVR stream in " + backgroundName);
}

/**
 * Rounded number as text, without "-0.0". Whole numbers keep one decimal ("12.0"), as in Julia.
 * @param {number} x
 * @param {number} [digits]
 */
function fmt(x, digits = 1) {
	if (digits === 0) {
		return String(Math.round(x));
	}
	const factor = Math.pow(10, digits);
	let r = Math.round(x * factor) / factor;
	if (r === 0) {
		r = 0; // turns -0 into 0
	}
	let text = String(r);
	if (Number.isInteger(r)) {
		text += ".0";
	}
	return text;
}

/** @param {number} a @param {number} b */
function descending(a, b) {
	return b - a;
}

/**
 * Problem table / heat cascade on shifted streams.
 * Returns the GCC as points (T, Q). An isothermal stream gives a horizontal step,
 * so a temperature can appear twice. red[i] marks the segment from point i to i + 1
 * when a stream usable for MVR contributes to it.
 * @param {ShiftedStream[]} shifted
 * @returns {Gcc}
 */
function problemTable(shifted) {
	const allTemps = [];
	for (const s of shifted) {
		allTemps.push(s.T_hi, s.T_lo);
	}
	const temps = Array.from(new Set(allTemps));
	temps.sort(descending);

	/** @type {number[]} */
	const T = [];
	/** @type {number[]} */
	const Q = [];
	/** @type {boolean[]} */
	const red = [];
	let cascade = 0;
	for (let i = 0; i < temps.length; i++) {
		const t = temps[i];

		// isothermal streams at this temperature
		let isoSurplus = 0;
		let isoRed = false;
		for (const s of shifted) {
			if (s.T_hi === t && s.T_lo === t) {
				isoSurplus -= s.Q;
				if (s.mvr) {
					isoRed = true;
				}
			}
		}
		T.push(t);
		Q.push(cascade);
		if (isoSurplus !== 0) {
			cascade += isoSurplus;
			red.push(isoRed);
			T.push(t);
			Q.push(cascade);
		}

		// streams that span the interval down to the next temperature
		if (i < temps.length - 1) {
			const tNext = temps[i + 1];
			let surplus = 0;
			let intervalRed = false;
			for (const s of shifted) {
				if (s.T_hi > s.T_lo && s.T_hi >= t && s.T_lo <= tNext) {
					surplus -= (s.Q / (s.T_hi - s.T_lo)) * (t - tNext);
					if (s.mvr) {
						intervalRed = true;
					}
				}
			}
			cascade += surplus;
			red.push(intervalRed);
		}
	}

	let minQ = Infinity;
	for (const q of Q) {
		minQ = Math.min(minQ, q);
	}
	const Q_h_min = Math.max(0, -minQ);
	for (let i = 0; i < Q.length; i++) {
		Q[i] += Q_h_min;
	}
	let pinchIndex = 0;
	for (let i = 0; i < Q.length; i++) {
		if (Math.abs(Q[i]) < 1e-6) {
			pinchIndex = i;
			break;
		}
	}
	return {
		T: T,
		Q: Q,
		red: red,
		Q_h_min: Q_h_min,
		Q_c_min: Q[Q.length - 1],
		pinch_index: pinchIndex,
		pinch_T: T[pinchIndex],
	};
}

/**
 * Walk along GCC points and keep the running minimum of Q. The result is the
 * GCC with its pockets cut off: the heat that can really be taken or delivered.
 * @param {number[]} Ts
 * @param {number[]} Qs
 * @returns {Envelope}
 */
function runningMinimumPath(Ts, Qs) {
	const pathT = [Ts[0]];
	const pathQ = [Qs[0]];
	let hasPocket = false;
	let m = Qs[0];
	for (let i = 1; i < Ts.length; i++) {
		if (Qs[i] >= m) {
			if (Qs[i] > m + 1e-6) {
				hasPocket = true;
			}
			pathT.push(Ts[i]);
			pathQ.push(m);
		} else {
			// the GCC comes back below the running minimum: find the crossing
			if (Qs[i - 1] > m && Ts[i - 1] !== Ts[i]) {
				const frac = (Qs[i - 1] - m) / (Qs[i - 1] - Qs[i]);
				pathT.push(Ts[i - 1] + frac * (Ts[i] - Ts[i - 1]));
				pathQ.push(m);
			}
			pathT.push(Ts[i]);
			pathQ.push(Qs[i]);
			m = Qs[i];
		}
	}
	return { T: pathT, Q: pathQ, has_pocket: hasPocket };
}

/**
 * Above the pinch: walk from the top down. Below the pinch: walk from the bottom up.
 * @param {Gcc} g
 * @returns {{above: Envelope, below: Envelope}}
 */
function pocketEnvelopes(g) {
	const p = g.pinch_index;
	const above = runningMinimumPath(g.T.slice(0, p + 1), g.Q.slice(0, p + 1));
	const below = runningMinimumPath(g.T.slice(p).reverse(), g.Q.slice(p).reverse());
	return { above: above, below: below };
}

/**
 * Largest heat flow of the GCC at temperature T (what the eye reads off the plot)
 * @param {Gcc} g
 * @param {number} T
 */
function gccHeatAt(g, T) {
	const n = g.T.length;
	if (T >= g.T[0]) {
		return g.Q[0];
	}
	if (T <= g.T[n - 1]) {
		return g.Q[n - 1];
	}
	let best = 0;
	for (let i = 0; i < n - 1; i++) {
		if (g.T[i] === T) {
			best = Math.max(best, g.Q[i]);
		}
		if (g.T[i + 1] === T) {
			best = Math.max(best, g.Q[i + 1]);
		}
		if (g.T[i] > T && T > g.T[i + 1]) {
			const frac = (g.T[i] - T) / (g.T[i] - g.T[i + 1]);
			best = Math.max(best, g.Q[i] + frac * (g.Q[i + 1] - g.Q[i]));
		}
	}
	return best;
}

/**
 * Smallest heat flow at which a sloped part of the GCC passes temperature T
 * (Infinity if none). Horizontal steps of the GCC are left out.
 * @param {Gcc} g
 * @param {number} T
 */
function gccMinHeatAt(g, T) {
	let best = Infinity;
	for (let i = 0; i < g.T.length - 1; i++) {
		const T_hi = Math.max(g.T[i], g.T[i + 1]);
		const T_lo = Math.min(g.T[i], g.T[i + 1]);
		if (T_hi > T_lo && T_lo <= T && T <= T_hi) {
			const frac = (g.T[i] - T) / (g.T[i] - g.T[i + 1]);
			best = Math.min(best, g.Q[i] + frac * (g.Q[i + 1] - g.Q[i]));
		}
	}
	return best;
}

/**
 * Temperatures in °C
 * @param {number} T_low
 * @param {number} T_high
 */
function carnotCop(T_low, T_high) {
	return (T_high + 273.15) / (T_high - T_low);
}

/**
 * Closed compression cycle: working fluid evaporates at T_evap and condenses at T_cond.
 * Returns null if the temperatures are not possible.
 * @param {number} T_evap
 * @param {number} T_cond
 * @param {number} Q_cond
 * @returns {HeatPump | null}
 */
function closedCycleHeatPump(T_evap, T_cond, Q_cond) {
	if (T_cond <= T_evap) {
		return null;
	}
	const half = DELTA_T_MIN / 2;
	const COP = ETA_CARNOT * carnotCop(T_evap, T_cond);
	const W = Q_cond / COP;
	return {
		kind: "CCC",
		source_name: "Evaporator",
		source_symbol: "evap",
		T_source: T_evap,
		T_sink: T_cond,
		// for the process, the evaporator is a cold stream and the condenser a hot stream
		T_source_shifted: T_evap + half,
		T_sink_shifted: T_cond - half,
		Q_source: Q_cond - W,
		Q_sink: Q_cond,
		W: W,
		COP: COP,
	};
}

/**
 * Mechanical vapour recompression: process vapour at T_vap is compressed and
 * condenses at T_vap + deltaTLift.
 * @param {number} T_vap
 * @param {number} deltaTLift
 * @param {number} Q_vap
 * @returns {HeatPump}
 */
function mvrHeatPump(T_vap, deltaTLift, Q_vap) {
	const T_cond = T_vap + deltaTLift;
	const half = DELTA_T_MIN / 2;
	const COP = ETA_CARNOT * carnotCop(T_vap, T_cond);
	const W = Q_vap / (COP - 1);
	return {
		kind: "MVR",
		source_name: "Vapour extraction",
		source_symbol: "vap",
		T_source: T_vap,
		T_sink: T_cond,
		// the extracted vapour is a hot process stream that is no longer condensed in the process
		T_source_shifted: T_vap - half,
		T_sink_shifted: T_cond - half,
		Q_source: Q_vap,
		Q_sink: Q_vap + W,
		W: W,
		COP: COP,
	};
}

/**
 * One entry point for both heat pump types and both ways of sizing.
 * kind: "CCC" (T_source = evaporator temperature) or "MVR" (T_source = process vapour temperature).
 * sizeSide: "sink" (Q is the condenser heat) or "source" (Q is the evaporator / vapour heat).
 * Returns null if the temperatures are not possible (T_sink <= T_source, or COP <= 1, which
 * would make the heat source zero or negative).
 * @param {string} kind
 * @param {number} T_source
 * @param {number} T_sink
 * @param {string} sizeSide
 * @param {number} Q
 * @returns {HeatPump | null}
 */
function makeHeatPump(kind, T_source, T_sink, sizeSide, Q) {
	if (T_sink <= T_source) {
		return null;
	}
	const COP = ETA_CARNOT * carnotCop(T_source, T_sink);
	if (COP <= 1) {
		return null;
	}
	// Q_sink = Q_source + W and W = Q_sink / COP, so Q_source = Q_sink * (COP - 1) / COP
	let QSink = Q;
	if (sizeSide === "source") {
		QSink = (Q * COP) / (COP - 1);
	}
	if (kind === "MVR") {
		const QVap = (QSink * (COP - 1)) / COP;
		return mvrHeatPump(T_source, T_sink - T_source, QVap);
	}
	return closedCycleHeatPump(T_source, T_sink, QSink);
}

/**
 * The heat pump as two isothermal streams (shifted temperatures) for the problem table
 * @param {HeatPump} hp
 * @returns {{source: ShiftedStream, sink: ShiftedStream}}
 */
function heatPumpStreams(hp) {
	return {
		source: {
			name: "Heat pump: heat source",
			T_hi: hp.T_source_shifted,
			T_lo: hp.T_source_shifted,
			Q: hp.Q_source,
			mvr: false,
		},
		sink: {
			name: "Heat pump: condenser",
			T_hi: hp.T_sink_shifted,
			T_lo: hp.T_sink_shifted,
			Q: -hp.Q_sink,
			mvr: false,
		},
	};
}

/**
 * @param {string} backgroundName
 * @param {HeatPump | null} hp
 * @returns {Integration}
 */
function integrateHeatPump(backgroundName, hp) {
	const bg = BACKGROUNDS[backgroundName];
	const shifted = shiftStreams(bg.streams);
	const before = problemTable(shifted);

	if (hp === null) {
		return {
			title: bg.title, hp: null, before: before, after: before,
			sink_above: false, source_below: false, lost_sink: 0, lost_source: 0,
		};
	}

	const hpStreams = heatPumpStreams(hp);
	const after = problemTable(shifted.concat([hpStreams.source, hpStreams.sink]));

	// Each side of the heat pump on its own
	const sourceAlone = problemTable(shifted.concat([hpStreams.source]));
	const sinkAlone = problemTable(shifted.concat([hpStreams.sink]));
	// part of the condenser heat that does not replace hot utility
	const lostSink = hp.Q_sink - (before.Q_h_min - sinkAlone.Q_h_min);
	// part of the source heat that does not replace cold utility
	const lostSource = hp.Q_source - (before.Q_c_min - sourceAlone.Q_c_min);

	// Which side of the pinch? Test with a very small heat flow. (Comparing the temperatures
	// is not enough when the pinch lies on a horizontal step of the GCC.)
	const dq = 1e-3;
	const testSink = Object.assign({}, hpStreams.sink, { Q: -dq });
	const sinkAbove = problemTable(shifted.concat([testSink])).Q_h_min < before.Q_h_min - dq / 2;
	const testSource = Object.assign({}, hpStreams.source, { Q: dq });
	const sourceBelow = problemTable(shifted.concat([testSource])).Q_h_min < before.Q_h_min + dq / 2;

	return {
		title: bg.title, hp: hp, before: before, after: after,
		sink_above: sinkAbove, source_below: sourceBelow,
		lost_sink: lostSink, lost_source: lostSource,
	};
}

/**
 * How far the background must move to the right, so that the foreground (heat pump)
 * touches it but does not cross it. The condenser is checked against the GCC just above
 * its temperature, the heat source just below its temperature.
 * @param {Integration} res
 */
function backgroundShift(res) {
	const hp = res.hp;
	if (hp === null) {
		return 0;
	}
	const eps = 1e-6;
	let shift = 0;
	shift = Math.max(shift, hp.Q_sink - gccMinHeatAt(res.before, hp.T_sink_shifted + eps));
	shift = Math.max(shift, hp.Q_source - gccMinHeatAt(res.before, hp.T_source_shifted - eps));
	return shift;
}
