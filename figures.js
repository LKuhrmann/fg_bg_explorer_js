// @ts-check
// Plots (GCC, foreground / background), box diagram and text report.
// Ported from the plotting cells of heat_pump_integration.jl.
"use strict";

// Axis limits of the GCC plots: heat flow in MW, shifted temperature in °C
const Q_AXIS_MAX = 40;
const T_AXIS_LIMITS = [16, 178];
const PLOT_HEIGHT = 400;
const PLOT_WIDTH = 860;

// Colors of the Plots.jl default palette
const COLOR_SOURCE = "#009af9";
const COLOR_SINK = "#e26f46";
const COLOR_COMBINED = "#c271d2";
// In between sink and source: the compressor that connects the two sides of the heat pump
const COLOR_HEAT_PUMP = "#7185a0";

/**
 * @param {string} title
 * @param {number} xmax
 * @param {number} width
 */
function gccPlot(title, xmax, width) {
	return new SvgPlot({
		width: width, plotHeight: PLOT_HEIGHT, xlim: [0, xmax], ylim: T_AXIS_LIMITS, title: title,
		xlabel: "Heat flow [MW]", ylabel: "Shifted temperature [°C]",
	});
}

/**
 * Same GCC, moved to the right by dx
 * @param {Gcc} g
 * @param {number} dx
 * @returns {Gcc}
 */
function shiftedGcc(g, dx) {
	const Q = [];
	for (const q of g.Q) {
		Q.push(q + dx);
	}
	return Object.assign({}, g, { Q: Q });
}

/**
 * GCC in black; segments with vapour usable for MVR in red
 * @param {SvgPlot} p
 * @param {Gcc} g
 * @param {{label: string, color?: string, width?: number, dash?: string, showRed?: boolean}} style
 */
function addGcc(p, g, style) {
	let showRed = true;
	if (style.showRed === false) {
		showRed = false;
	}
	const width = style.width || 2;
	const xMain = [];
	const yMain = [];
	const xRed = [];
	const yRed = [];
	for (let i = 0; i < g.T.length - 1; i++) {
		if (showRed && g.red[i]) {
			xRed.push(g.Q[i], g.Q[i + 1], NaN);
			yRed.push(g.T[i], g.T[i + 1], NaN);
		} else {
			xMain.push(g.Q[i], g.Q[i + 1], NaN);
			yMain.push(g.T[i], g.T[i + 1], NaN);
		}
	}
	p.line(xMain, yMain, { color: style.color || "black", width: width, dash: style.dash, label: style.label });
	if (xRed.length > 0) {
		p.line(xRed, yRed, { color: "red", width: width + 1, label: "Vapour (usable for MVR)" });
	}
}

/**
 * Grey areas between the GCC and its pocket-free envelope
 * @param {SvgPlot} p
 * @param {Gcc} g
 */
function addPockets(p, g) {
	const envelopes = pocketEnvelopes(g);
	const pinch = g.pinch_index;
	let label = "Pocket";
	if (envelopes.above.has_pocket) {
		const xs = g.Q.slice(0, pinch + 1).concat(envelopes.above.Q.slice().reverse());
		const ys = g.T.slice(0, pinch + 1).concat(envelopes.above.T.slice().reverse());
		p.polygon(xs, ys, { fill: "grey", opacity: 0.3, label: label });
		p.line(envelopes.above.Q, envelopes.above.T, { color: "grey", dash: "dot", width: 1.5 });
		label = "";
	}
	if (envelopes.below.has_pocket) {
		const xs = g.Q.slice(pinch).concat(envelopes.below.Q);
		const ys = g.T.slice(pinch).concat(envelopes.below.T);
		p.polygon(xs, ys, { fill: "grey", opacity: 0.3, label: label });
		p.line(envelopes.below.Q, envelopes.below.T, { color: "grey", dash: "dot", width: 1.5 });
	}
}

/**
 * Red dots where the GCC touches Q = 0 (the GCC is drawn moved to the right by dx)
 * @param {SvgPlot} p
 * @param {Gcc} g
 * @param {number} dx
 */
function addPinch(p, g, dx) {
	const xs = [];
	const ys = [];
	for (let i = 1; i < g.T.length - 1; i++) {
		if (Math.abs(g.Q[i]) < 1e-6) {
			xs.push(dx);
			ys.push(g.T[i]);
		}
	}
	if (xs.length > 0) {
		p.points(xs, ys, { color: "red", radius: 5, label: "Pinch" });
	}
}

/**
 * Left-aligned label "name = value MW" in a white box
 * @param {SvgPlot} p
 * @param {number} x
 * @param {number} y
 * @param {string} name
 * @param {number} value
 * @param {string} color
 * @param {string} [valign]
 */
function addLabel(p, x, y, name, value, color, valign = "center") {
	p.text(x, y, [name + " = " + fmt(value) + " MW"], {
		color: color, size: 14, halign: "left", valign: valign, box: true,
	});
}

/**
 * Bar with the value of Q_h,min (above the GCC) or Q_c,min (below the GCC).
 * With gBefore, the change against the process alone is shown as well:
 * green for a saving, red for an increase.
 * @param {SvgPlot} p
 * @param {Gcc} g
 * @param {string} which "hot" or "cold"
 * @param {Gcc | null} [gBefore]
 */
function addUtilityBar(p, g, which, gBefore = null) {
	let Q = g.Q_c_min;
	let T = g.T[g.T.length - 1] - 6;
	let name = "Q_{c,min}";
	if (which === "hot") {
		Q = g.Q_h_min;
		T = g.T[0] + 6;
		name = "Q_{h,min}";
	}
	p.line([0, Q], [T, T], { color: "black", width: 1, endTicks: true });
	let xLabel = Q + 0.5;
	if (gBefore !== null) {
		let QBefore = gBefore.Q_c_min;
		// the change is written next to its segment: above the hot bar, below the cold bar
		let TChange = T - 2.5;
		let valign = "top";
		if (which === "hot") {
			QBefore = gBefore.Q_h_min;
			TChange = T + 2.5;
			valign = "bottom";
		}
		const change = Q - QBefore;
		if (change < -0.05) {
			p.line([Q, QBefore], [T, T], { color: "green", width: 4, opacity: 0.6 });
			p.text((Q + QBefore) / 2, TChange, ["−" + fmt(-change) + " MW"], {
				color: "green", size: 12, halign: "center", valign: valign,
			});
		} else if (change > 0.05) {
			p.line([QBefore, Q], [T, T], { color: "red", width: 4, opacity: 0.6 });
			p.text((Q + QBefore) / 2, TChange, ["+" + fmt(change) + " MW"], {
				color: "red", size: 12, halign: "center", valign: valign,
			});
		}
		xLabel = Math.max(Q, QBefore) + 0.5;
	}
	addLabel(p, xLabel, T, name, Q, "black");
}

/**
 * For the foreground / background plot: the utility that is still needed after
 * integration, drawn so that it ends where the background GCC starts (hot) or ends (cold).
 * @param {SvgPlot} p
 * @param {Gcc} before
 * @param {Gcc} after
 * @param {string} which "hot" or "cold"
 * @param {number} dx
 */
function addRemainingUtilityBar(p, before, after, which, dx) {
	let xEnd = before.Q_c_min + dx;
	let Q = after.Q_c_min;
	let T = before.T[before.T.length - 1] - 6;
	let name = "Q_{c,min}^{after}";
	if (which === "hot") {
		xEnd = before.Q_h_min + dx;
		Q = after.Q_h_min;
		T = before.T[0] + 6;
		name = "Q_{h,min}^{after}";
	}
	p.line([xEnd - Q, xEnd], [T, T], { color: "black", width: 1, endTicks: true });
	addLabel(p, xEnd + 0.5, T, name, Q, "black");
}

/**
 * Heat pump as foreground: condenser (sink) and heat source as bars from Q = 0,
 * connected on the left by the compressor line.
 * With annotate = true the duties and the work are written next to the lines.
 * @param {SvgPlot} p
 * @param {HeatPump} hp
 * @param {boolean} annotate
 */
function addHeatPump(p, hp, annotate) {
	const TSink = hp.T_sink_shifted;
	const TSource = hp.T_source_shifted;
	p.line([0, 0], [TSource, TSink], { color: COLOR_HEAT_PUMP, width: 5 });
	p.line([0, hp.Q_sink], [TSink, TSink], {
		color: COLOR_SINK, width: 5, label: "Condenser, T = " + fmt(hp.T_sink, 0) + " °C",
	});
	p.line([0, hp.Q_source], [TSource, TSource], {
		color: COLOR_SOURCE, width: 5, label: hp.source_name + ", T = " + fmt(hp.T_source, 0) + " °C",
	});
	p.legendText("ΔT_{lift} = " + fmt(hp.T_sink - hp.T_source, 0) + " K");
	if (annotate) {
		addLabel(p, 0.5, TSink - 2.5, "Q_{cond}", hp.Q_sink, COLOR_SINK, "top");
		addLabel(p, 0.5, TSource - 2.5, "Q_{" + hp.source_symbol + "}", hp.Q_source, COLOR_SOURCE, "top");
		// W_HP = Q_cond - Q_source: the part of the condenser that is wider than the source
		const TW = TSink + 3.5;
		p.line([hp.Q_source, hp.Q_source], [TSource, TW], { color: "grey", dash: "dot", width: 1.5 });
		p.line([hp.Q_source, hp.Q_sink], [TW, TW], { color: COLOR_HEAT_PUMP, width: 1.5, endTicks: true });
		addLabel(p, hp.Q_sink + 0.5, TW, "W_{HP}", hp.W, COLOR_HEAT_PUMP);
	}
}

/**
 * Part of the condenser or the heat source that lies in a pocket of the background GCC
 * (drawn moved to the right by dx): the bar fits under the GCC, but this part does not
 * replace utility. Only heat up to the pocket envelope replaces utility. In the plot the
 * envelope is at Q_bar - lost + dx, so the part of the bar in the pocket is lost - dx.
 * It is marked with a dotted line on the bar and a note.
 * The note gives the numbers only with annotate = true.
 * @param {SvgPlot} p
 * @param {Integration} res
 * @param {HeatPump} hp
 * @param {boolean} annotate
 * @param {number} dx
 */
function addPocketNotes(p, res, hp, annotate, dx) {
	const tol = 1e-3;
	const sinkInPocket = res.sink_above && res.lost_sink - dx > tol;
	const sourceInPocket = res.source_below && res.lost_source - dx > tol;

	if (sinkInPocket) {
		const T = hp.T_sink_shifted;
		const pocket = res.lost_sink - dx;
		p.line([hp.Q_sink - pocket, hp.Q_sink], [T, T], { color: "white", width: 2, dash: "dot" });
		let lines = ["Released in pocket"];
		if (annotate) {
			lines = [
				fmt(pocket) + " MW released in pocket",
				"Saves no Q_{h,min}, adds " + fmt(pocket) + " MW to Q_{c,min}",
			];
		}
		p.text(hp.Q_sink + 0.5, T - 1, lines, { color: COLOR_SINK, size: 12, halign: "left", valign: "top", box: true });
	}
	if (sourceInPocket) {
		const T = hp.T_source_shifted;
		const pocket = res.lost_source - dx;
		p.line([hp.Q_source - pocket, hp.Q_source], [T, T], { color: "white", width: 2, dash: "dot" });
		let lines = ["Taken from pocket"];
		if (annotate) {
			lines = [
				fmt(pocket) + " MW taken from pocket",
				"Saves no Q_{c,min}, adds " + fmt(pocket) + " MW to Q_{h,min}",
			];
		}
		p.text(hp.Q_source + 0.5, T + 1, lines, {
			color: COLOR_SOURCE, size: 12, halign: "left", valign: "bottom", box: true,
		});
	}
}

/**
 * GCC of one background process
 * @param {string} backgroundName
 * @param {HTMLElement} container
 */
function plotBackground(backgroundName, container) {
	const bg = BACKGROUNDS[backgroundName];
	const g = problemTable(shiftStreams(bg.streams));
	const p = gccPlot(bg.title, Q_AXIS_MAX, PLOT_WIDTH);
	addPockets(p, g);
	addGcc(p, g, { label: "GCC" });
	addUtilityBar(p, g, "hot");
	addUtilityBar(p, g, "cold");
	// pinch last, so it is drawn on top
	addPinch(p, g, 0);
	p.mount(container);
}

/**
 * Left: foreground (heat pump) against background (process GCC), the background moved to
 * the right by dx where needed. Right: GCC of process and heat pump together.
 * annotate = true: write Q_cond, Q_evap / Q_vap, W_HP and the new Q_h,min / Q_c,min
 * into the left panel.
 * @param {Integration} res
 * @param {boolean} annotate
 * @param {HTMLElement} leftContainer
 * @param {HTMLElement} rightContainer
 */
function plotIntegration(res, annotate, leftContainer, rightContainer) {
	const hp = res.hp;
	const dx = backgroundShift(res);
	const xmax = Math.max(Q_AXIS_MAX, Math.max(...res.after.Q) + 6, Math.max(...res.before.Q) + dx + 6);
	const width = PLOT_WIDTH;

	const p1 = gccPlot("Foreground / background (" + res.title.split(":")[0] + ")", xmax, width);
	const background = shiftedGcc(res.before, dx);
	addPockets(p1, background);
	addGcc(p1, background, { label: "Background: process GCC" });
	if (hp !== null) {
		addHeatPump(p1, hp, annotate);
		addPocketNotes(p1, res, hp, annotate, dx);
		if (annotate) {
			addRemainingUtilityBar(p1, res.before, res.after, "hot", dx);
			addRemainingUtilityBar(p1, res.before, res.after, "cold", dx);
		}
	}
	addPinch(p1, res.before, dx);

	const p2 = gccPlot("Combined GCC: process + heat pump", xmax, width);
	addGcc(p2, res.before, { label: "Background GCC (before)", color: "grey", width: 1.5, dash: "dash", showRed: false });
	if (hp !== null) {
		addGcc(p2, res.after, { label: "Combined GCC (after)", color: COLOR_COMBINED, showRed: false });
		addUtilityBar(p2, res.after, "hot", res.before);
		addUtilityBar(p2, res.after, "cold", res.before);
		addPinch(p2, res.after, 0);
	}

	// no heat pump possible: say so in both panels
	if (hp === null) {
		for (const p of [p1, p2]) {
			p.text(xmax / 2, T_AXIS_LIMITS[1] - 8, ["Error: T_{cond} must be higher than T_{evap}"], {
				color: "red", size: 18, halign: "center", valign: "center",
			});
		}
	}

	p1.mount(leftContainer);
	p2.mount(rightContainer);
}

// ---------------------------------------------------------------------------------------------
// Box diagram: process above / below the pinch, utilities and the heat pump, as inline SVG

/** @param {string} s */
function svgSub(s) {
	// the zero-width space after the subscript carries the shift back to the baseline
	return "<tspan dy='4' font-size='10'>" + s + "</tspan><tspan dy='-4'>&#8203;</tspan>";
}

/**
 * Text centred on the line from (x1, y1) (left) to (x2, y2) (right), rotated to follow it.
 * offset moves the text away from the line (negative: above).
 * @param {number} x1 @param {number} y1 @param {number} x2 @param {number} y2
 * @param {number} offset @param {string} color @param {string} content
 */
function arrowLabel(x1, y1, x2, y2, offset, color, content) {
	const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
	const xMid = (x1 + x2) / 2;
	const yMid = (y1 + y2) / 2;
	return `<text transform="translate(${xMid}, ${yMid}) rotate(${angle.toFixed(1)})" x="0" y="${offset}"
		text-anchor="middle" fill="${color}">${content}</text>`;
}

/** @param {string} id @param {string} name @param {string} color */
function arrowMarker(id, name, color) {
	return `<marker id="${id}-${name}" viewBox="0 0 10 10" refX="8" refY="5"
		markerWidth="5" markerHeight="5" orient="auto"><path d="M 0 0 L 10 5 L 0 10 z" fill="${color}"/></marker>`;
}

/**
 * @param {Integration} res
 * @param {string} id prefix of the marker ids, unique on the page
 */
function boxDiagram(res, id) {
	const hp = res.hp;
	const before = res.before;
	const after = res.after;
	const hot = "#b2182b";
	const cold = "#2166ac";

	const parts = [];
	parts.push(`<svg class="box-diagram" viewBox="0 0 520 300" xmlns="http://www.w3.org/2000/svg">`);
	parts.push("<defs>" + arrowMarker(id, "hot", hot) + arrowMarker(id, "cold", cold) +
		arrowMarker(id, "sink", COLOR_SINK) + arrowMarker(id, "source", COLOR_SOURCE) +
		arrowMarker(id, "work", "black") + "</defs>");

	// process boxes and pinch line
	parts.push(`
		<rect x="60" y="60" width="170" height="64" fill="#fbe3da" stroke="#555"/>
		<text x="145" y="88" text-anchor="middle" font-weight="bold">Above the pinch</text>
		<text x="145" y="106" text-anchor="middle">heat deficit</text>
		<rect x="60" y="176" width="170" height="64" fill="#dbe9f6" stroke="#555"/>
		<text x="145" y="204" text-anchor="middle" font-weight="bold">Below the pinch</text>
		<text x="145" y="222" text-anchor="middle">heat surplus</text>
		<line x1="40" y1="150" x2="250" y2="150" stroke="#c00" stroke-dasharray="6,4"/>
		<text x="44" y="145" font-size="11" fill="#c00">pinch: ${fmt(before.pinch_T, 0)} °C (shifted)</text>
	`);

	// utilities
	parts.push(`
		<line x1="145" y1="6" x2="145" y2="56" stroke="${hot}" stroke-width="4" marker-end="url(#${id}-hot)"/>
		<text x="157" y="26" fill="${hot}">Q${svgSub("h,min")}</text>
		<text x="157" y="44" fill="${hot}">${fmt(before.Q_h_min)} → <tspan font-weight="bold">${fmt(after.Q_h_min)} MW</tspan></text>
		<line x1="145" y1="242" x2="145" y2="292" stroke="${cold}" stroke-width="4" marker-end="url(#${id}-cold)"/>
		<text x="157" y="264" fill="${cold}">Q${svgSub("c,min")}</text>
		<text x="157" y="282" fill="${cold}">${fmt(before.Q_c_min)} → <tspan font-weight="bold">${fmt(after.Q_c_min)} MW</tspan></text>
	`);

	if (hp !== null) {
		let ySink = 196;
		if (res.sink_above) {
			ySink = 80;
		}
		let ySource = 108;
		if (res.source_below) {
			ySource = 225;
		}
		let hpLabel = "Heat pump";
		if (hp.kind === "MVR") {
			hpLabel = "MVR";
		}
		parts.push(`
			<rect x="380" y="118" width="120" height="64" rx="8" fill="#eee" stroke="#555"/>
			<text x="440" y="145" text-anchor="middle" font-weight="bold">${hpLabel}</text>
			<text x="440" y="165" text-anchor="middle">COP = ${fmt(hp.COP)}</text>
			<line x1="440" y1="40" x2="440" y2="114" stroke="black" stroke-width="3" marker-end="url(#${id}-work)"/>
			<text x="432" y="70" text-anchor="end">W = ${fmt(hp.W)} MW</text>
			<line x1="378" y1="128" x2="236" y2="${ySink}" stroke="${COLOR_SINK}" stroke-width="4" marker-end="url(#${id}-sink)"/>
			<line x1="232" y1="${ySource}" x2="374" y2="176" stroke="${COLOR_SOURCE}" stroke-width="4" marker-end="url(#${id}-source)"/>
		`);
		// labels run along the arrows: condenser label above its arrow, source label below
		parts.push(arrowLabel(236, ySink, 378, 128, -9, COLOR_SINK, "Q" + svgSub("cond") + " = " + fmt(hp.Q_sink) + " MW"));
		parts.push(arrowLabel(232, ySource, 374, 176, 19, COLOR_SOURCE,
			"Q" + svgSub(hp.source_symbol) + " = " + fmt(hp.Q_source) + " MW"));
	}
	parts.push("</svg>");
	return parts.join("\n");
}

// ---------------------------------------------------------------------------------------------
// Text report next to the box diagram

/**
 * @param {Integration} res
 * @param {HeatPump} hp
 */
function integrationNotes(res, hp) {
	const notes = [];
	const source = hp.source_name.toLowerCase();
	if (res.sink_above && res.source_below) {
		notes.push(`Placed <b>across the pinch</b> ✔. The ${source} takes heat from the heat surplus below the pinch, and the condenser delivers it to the heat deficit above the pinch.`);
	} else if (res.sink_above) {
		notes.push(`The ${source} is <b>not below the pinch</b>. It takes heat that the process needs itself, so hot utility must replace it. In total the heat pump only turns W into heat, like an electric heater.`);
	} else if (res.source_below) {
		notes.push(`The condenser is <b>not above the pinch</b>. Its heat ends up in the heat surplus region and must be removed by cold utility. In total the work W becomes extra cold utility.`);
	} else {
		notes.push(`The heat pump moves heat <b>from above the pinch to below it</b>, the wrong way. Both utilities increase.`);
	}

	const tol = 1e-3;
	const lostSink = fmt(res.lost_sink);
	const lostSource = fmt(res.lost_source);
	if (res.sink_above && res.lost_sink > tol) {
		if (gccHeatAt(res.before, hp.T_sink_shifted) >= hp.Q_sink - tol) {
			notes.push(`Condenser: ${lostSink} MW cannot replace hot utility, although the bar seems to fit under the GCC. At this temperature the GCC has a <b>pocket</b>: part of the heat demand there is already covered by hot process streams. This heat crosses the pinch, which <b>adds ${lostSink} MW to Q<sub>c,min</sub></b>.`);
		} else {
			notes.push(`Condenser: ${lostSink} MW cannot replace hot utility. The condenser is <b>larger than the heat deficit</b> at its temperature (the bar reaches beyond the GCC). It <b>adds ${lostSink} MW to Q<sub>c,min</sub></b>.`);
		}
	}
	if (res.source_below && res.lost_source > tol) {
		if (gccHeatAt(res.before, hp.T_source_shifted) >= hp.Q_source - tol) {
			notes.push(`${hp.source_name}: ${lostSource} MW cannot replace cold utility, although the bar seems to fit under the GCC. At this temperature the GCC has a <b>pocket</b>: that heat is already used by cold process streams. The missing heat must come across the pinch, which <b>adds ${lostSource} MW to Q<sub>h,min</sub></b>.`);
		} else {
			notes.push(`${hp.source_name}: ${lostSource} MW cannot replace cold utility. The ${source} is <b>larger than the heat surplus</b> available at its temperature (the bar reaches beyond the GCC). It <b>adds ${lostSource} MW to Q<sub>h,min</sub></b>.`);
		}
	}

	if (hp.kind === "MVR") {
		const TEvapCcc = hp.T_source - DELTA_T_MIN;
		const COPCcc = ETA_CARNOT * carnotCop(TEvapCcc, hp.T_sink);
		const WCcc = hp.Q_source / (COPCcc - 1);
		notes.push(`Comparison with a CCC that uses the same vapour: its evaporator must be ΔT<sub>min</sub> colder, at ${fmt(TEvapCcc, 0)} °C. The lift becomes ${fmt(hp.T_sink - TEvapCcc, 0)} K instead of ${fmt(hp.T_sink - hp.T_source, 0)} K, the COP ${fmt(COPCcc)} instead of ${fmt(hp.COP)}, and the work ${fmt(WCcc)} MW instead of ${fmt(hp.W)} MW.`);
	}
	return notes;
}

/** @param {number} a @param {number} b */
function changeText(a, b) {
	let sign = "−";
	if (b - a >= 0) {
		sign = "+";
	}
	return sign + fmt(Math.abs(b - a));
}

/**
 * @param {Integration} res
 * @param {HeatPump} hp
 */
function integrationTables(res, hp) {
	const before = res.before;
	const after = res.after;
	const heatPump = `
		<table>
		<tr><th colspan="2">Heat pump (${hp.kind})</th></tr>
		<tr><td>${hp.source_name}</td><td>${fmt(hp.Q_source)} MW at ${fmt(hp.T_source, 0)} °C</td></tr>
		<tr><td>Condenser</td><td>${fmt(hp.Q_sink)} MW at ${fmt(hp.T_sink, 0)} °C</td></tr>
		<tr><td>Temperature lift</td><td>${fmt(hp.T_sink - hp.T_source, 0)} K</td></tr>
		<tr><td>COP</td><td>${fmt(hp.COP, 2)}</td></tr>
		<tr><td>Work W</td><td>${fmt(hp.W, 2)} MW</td></tr>
		</table>`;
	const utilities = `
		<table>
		<tr><th></th><th>Before</th><th>After</th><th>Change</th><th>If across pinch</th></tr>
		<tr><td>Q<sub>h,min</sub></td><td>${fmt(before.Q_h_min)} MW</td><td><b>${fmt(after.Q_h_min)} MW</b></td>
			<td>${changeText(before.Q_h_min, after.Q_h_min)} MW</td><td>−${fmt(hp.Q_sink)} MW</td></tr>
		<tr><td>Q<sub>c,min</sub></td><td>${fmt(before.Q_c_min)} MW</td><td><b>${fmt(after.Q_c_min)} MW</b></td>
			<td>${changeText(before.Q_c_min, after.Q_c_min)} MW</td><td>−${fmt(hp.Q_source)} MW</td></tr>
		</table>`;
	return `<div class="tables">${heatPump}${utilities}</div>`;
}

/**
 * Box diagram on the left, tables and notes on the right
 * @param {Integration} res
 * @param {string} id
 */
function integrationReport(res, id) {
	let text = "<p class='warning'><b>⚠ The condenser must be warmer than the evaporator.</b> Choose a higher T<sub>cond</sub> or a lower T<sub>evap</sub>.</p>";
	if (res.hp !== null) {
		const items = [];
		for (const note of integrationNotes(res, res.hp)) {
			items.push("<li>" + note + "</li>");
		}
		text = integrationTables(res, res.hp) + "<ul class='notes'>" + items.join("\n") + "</ul>";
	}
	return `<div class="diagram">${boxDiagram(res, id)}</div><div class="report-text">${text}</div>`;
}

/**
 * The stream data of one process as an HTML table
 * @param {string} backgroundName
 */
function streamTable(backgroundName) {
	const rows = [];
	rows.push("<tr><th>Stream</th><th>T<sub>in</sub> [°C]</th><th>T<sub>out</sub> [°C]</th>" +
		"<th>Heat demand [MW]</th><th>MVR possible</th></tr>");
	for (const s of BACKGROUNDS[backgroundName].streams) {
		let mvr = "";
		if (s.mvr) {
			mvr = "✔";
		}
		rows.push(`<tr><td>${s.name}</td><td>${fmt(s.T_in)}</td><td>${fmt(s.T_out)}</td>` +
			`<td>${fmt(s.Q)}</td><td class="center">${mvr}</td></tr>`);
	}
	return "<table class='streams'>" + rows.join("\n") + "</table>";
}
