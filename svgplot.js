// @ts-check
// A small SVG line plot: axes with grid, lines, filled polygons, points, text and a legend
// below the plot. Data coordinates are mapped to pixels with fixed axis limits.
"use strict";

const SVG_NS = "http://www.w3.org/2000/svg";

/** Numbers the clip paths, so that several plots on one page do not share an id */
let svgPlotCounter = 0;

/**
 * @param {string} tag
 * @param {Record<string, string | number>} attrs
 * @returns {SVGElement}
 */
function svgElement(tag, attrs) {
	const el = /** @type {SVGElement} */ (document.createElementNS(SVG_NS, tag));
	for (const key of Object.keys(attrs)) {
		el.setAttribute(key, String(attrs[key]));
	}
	return el;
}

/** @type {CanvasRenderingContext2D | null} */
let measureContext = null;

/**
 * Approximate width of a text in px (used to stack a superscript above a subscript)
 * @param {string} text
 * @param {number} fontSize
 */
function textWidth(text, fontSize) {
	if (measureContext === null) {
		measureContext = document.createElement("canvas").getContext("2d");
	}
	if (measureContext === null) {
		return 0.55 * fontSize * text.length;
	}
	measureContext.font = fontSize + "px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
	return measureContext.measureText(text).width;
}

/**
 * Appends text to an SVG text element. "_{...}" becomes a subscript and "^{...}" a superscript,
 * so "Q_{h,min}^{after}" can be written as in LaTeX. A superscript right after a subscript is
 * stacked above it.
 * @param {SVGElement} textEl
 * @param {string} content
 * @param {number} fontSize
 */
function appendRichText(textEl, content, fontSize) {
	const parts = content.split(/(_\{[^}]*\}|\^\{[^}]*\})/);
	// current shift of the baseline in px (positive: down)
	let shift = 0;
	// width of the subscript just written (0 if the last part was no subscript)
	let lastSubWidth = 0;
	for (const part of parts) {
		if (part === "") {
			continue;
		}
		let target = 0;
		let text = part;
		let size = fontSize;
		if (part.startsWith("_{")) {
			target = 0.3 * fontSize;
			text = part.slice(2, -1);
			size = 0.75 * fontSize;
		} else if (part.startsWith("^{")) {
			target = -0.45 * fontSize;
			text = part.slice(2, -1);
			size = 0.75 * fontSize;
		}
		const tspan = svgElement("tspan", { dy: target - shift, "font-size": size });
		tspan.textContent = text;
		textEl.appendChild(tspan);
		shift = target;

		if (part.startsWith("^{") && lastSubWidth > 0) {
			// stack: move the superscript back over the subscript, then continue after the wider one
			const supWidth = textWidth(text, size);
			tspan.setAttribute("dx", String(-lastSubWidth));
			if (lastSubWidth > supWidth) {
				const filler = svgElement("tspan", { dx: lastSubWidth - supWidth });
				filler.textContent = "​";
				textEl.appendChild(filler);
			}
		}
		lastSubWidth = 0;
		if (part.startsWith("_{")) {
			lastSubWidth = textWidth(text, size);
		}
	}
}

/**
 * About `target` round tick values between lo and hi
 * @param {number} lo
 * @param {number} hi
 * @param {number} target
 */
function niceTicks(lo, hi, target) {
	const raw = (hi - lo) / target;
	const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
	let step = 10 * magnitude;
	for (const m of [1, 2, 5]) {
		if (m * magnitude >= raw) {
			step = m * magnitude;
			break;
		}
	}
	const ticks = [];
	for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) {
		ticks.push(Math.round(v * 1e9) / 1e9);
	}
	return ticks;
}

/** @param {string | undefined} dash */
function dashArray(dash) {
	if (dash === "dash") {
		return "7,4";
	}
	if (dash === "dot") {
		return "2,3";
	}
	return "none";
}

/**
 * @typedef {{color?: string, width?: number, dash?: string, opacity?: number, label?: string,
 *   endTicks?: boolean}} LineStyle
 * @typedef {{kind: string, label: string, color: string, width: number, dash?: string,
 *   opacity: number}} LegendEntry
 */

class SvgPlot {
	/**
	 * @param {{width: number, plotHeight: number, xlim: number[], ylim: number[], title: string,
	 *   xlabel: string, ylabel: string}} opts
	 */
	constructor(opts) {
		this.opts = opts;
		this.left = 64;
		this.right = 22;
		this.top = 34;
		this.plotWidth = opts.width - this.left - this.right;
		this.plotHeight = opts.plotHeight;
		/** @type {LegendEntry[]} */
		this.legendEntries = [];
		/** @type {{rect: SVGElement, group: SVGElement}[]} */
		this.boxes = [];

		svgPlotCounter += 1;
		const clipId = "plot-clip-" + svgPlotCounter;
		this.svg = svgElement("svg", { class: "plot", xmlns: SVG_NS });
		const defs = svgElement("defs", {});
		const clipPath = svgElement("clipPath", { id: clipId });
		clipPath.appendChild(svgElement("rect", {
			x: this.left, y: this.top, width: this.plotWidth, height: this.plotHeight,
		}));
		defs.appendChild(clipPath);
		this.svg.appendChild(defs);

		this.axesLayer = svgElement("g", {});
		this.dataLayer = svgElement("g", { "clip-path": "url(#" + clipId + ")" });
		this.textLayer = svgElement("g", {});
		this.svg.appendChild(this.axesLayer);
		this.svg.appendChild(this.dataLayer);
		this.svg.appendChild(this.textLayer);
		this.drawAxes();
	}

	/** @param {number} x */
	sx(x) {
		const xlim = this.opts.xlim;
		return this.left + ((x - xlim[0]) / (xlim[1] - xlim[0])) * this.plotWidth;
	}

	/** @param {number} y */
	sy(y) {
		const ylim = this.opts.ylim;
		return this.top + ((ylim[1] - y) / (ylim[1] - ylim[0])) * this.plotHeight;
	}

	drawAxes() {
		const o = this.opts;
		const bottom = this.top + this.plotHeight;
		const right = this.left + this.plotWidth;
		const layer = this.axesLayer;

		for (const x of niceTicks(o.xlim[0], o.xlim[1], 8)) {
			const px = this.sx(x);
			layer.appendChild(svgElement("line", { x1: px, y1: this.top, x2: px, y2: bottom, class: "grid" }));
			layer.appendChild(svgElement("line", { x1: px, y1: bottom, x2: px, y2: bottom + 4, class: "axis" }));
			const label = svgElement("text", { x: px, y: bottom + 17, "text-anchor": "middle", class: "tick" });
			label.textContent = String(x);
			layer.appendChild(label);
		}
		for (const y of niceTicks(o.ylim[0], o.ylim[1], 8)) {
			const py = this.sy(y);
			layer.appendChild(svgElement("line", { x1: this.left, y1: py, x2: right, y2: py, class: "grid" }));
			layer.appendChild(svgElement("line", { x1: this.left - 4, y1: py, x2: this.left, y2: py, class: "axis" }));
			const label = svgElement("text", { x: this.left - 7, y: py + 4, "text-anchor": "end", class: "tick" });
			label.textContent = String(y);
			layer.appendChild(label);
		}
		layer.appendChild(svgElement("rect", {
			x: this.left, y: this.top, width: this.plotWidth, height: this.plotHeight, class: "frame",
		}));

		const title = svgElement("text", { x: this.left + this.plotWidth / 2, y: 20, "text-anchor": "middle", class: "title" });
		title.textContent = o.title;
		layer.appendChild(title);

		const xlabel = svgElement("text", {
			x: this.left + this.plotWidth / 2, y: bottom + 36, "text-anchor": "middle", class: "axis-label",
		});
		xlabel.textContent = o.xlabel;
		layer.appendChild(xlabel);

		const yMid = this.top + this.plotHeight / 2;
		const ylabel = svgElement("text", {
			x: 0, y: 0, "text-anchor": "middle", class: "axis-label",
			transform: "translate(16, " + yMid + ") rotate(-90)",
		});
		ylabel.textContent = o.ylabel;
		layer.appendChild(ylabel);
	}

	/**
	 * Polyline through the points; a NaN in xs or ys breaks the line.
	 * endTicks: a short vertical tick at every point (for dimension bars).
	 * @param {number[]} xs
	 * @param {number[]} ys
	 * @param {LineStyle} style
	 */
	line(xs, ys, style) {
		const color = style.color || "black";
		const width = style.width || 1;
		const opacity = style.opacity === undefined ? 1 : style.opacity;
		let d = "";
		let penDown = false;
		for (let i = 0; i < xs.length; i++) {
			if (Number.isNaN(xs[i]) || Number.isNaN(ys[i])) {
				penDown = false;
				continue;
			}
			let command = "L";
			if (!penDown) {
				command = "M";
			}
			d += command + this.sx(xs[i]).toFixed(2) + "," + this.sy(ys[i]).toFixed(2) + " ";
			penDown = true;
		}
		if (d !== "") {
			this.dataLayer.appendChild(svgElement("path", {
				d: d, fill: "none", stroke: color, "stroke-width": width, "stroke-opacity": opacity,
				"stroke-dasharray": dashArray(style.dash), "stroke-linejoin": "round",
			}));
		}
		if (style.endTicks) {
			for (let i = 0; i < xs.length; i++) {
				if (Number.isNaN(xs[i]) || Number.isNaN(ys[i])) {
					continue;
				}
				const px = this.sx(xs[i]);
				const py = this.sy(ys[i]);
				this.dataLayer.appendChild(svgElement("line", {
					x1: px, y1: py - 5, x2: px, y2: py + 5, stroke: color, "stroke-width": 1.2,
				}));
			}
		}
		if (style.label) {
			this.legendEntries.push({
				kind: "line", label: style.label, color: color, width: width, dash: style.dash, opacity: opacity,
			});
		}
	}

	/**
	 * Filled polygon without outline
	 * @param {number[]} xs
	 * @param {number[]} ys
	 * @param {{fill: string, opacity: number, label?: string}} style
	 */
	polygon(xs, ys, style) {
		const points = [];
		for (let i = 0; i < xs.length; i++) {
			points.push(this.sx(xs[i]).toFixed(2) + "," + this.sy(ys[i]).toFixed(2));
		}
		this.dataLayer.appendChild(svgElement("polygon", {
			points: points.join(" "), fill: style.fill, "fill-opacity": style.opacity, stroke: "none",
		}));
		if (style.label) {
			this.legendEntries.push({ kind: "area", label: style.label, color: style.fill, width: 0, opacity: style.opacity });
		}
	}

	/**
	 * @param {number[]} xs
	 * @param {number[]} ys
	 * @param {{color: string, radius: number, label?: string}} style
	 */
	points(xs, ys, style) {
		for (let i = 0; i < xs.length; i++) {
			this.dataLayer.appendChild(svgElement("circle", {
				cx: this.sx(xs[i]), cy: this.sy(ys[i]), r: style.radius, fill: style.color,
			}));
		}
		if (style.label) {
			this.legendEntries.push({ kind: "point", label: style.label, color: style.color, width: 0, opacity: 1 });
		}
	}

	/**
	 * Legend entry without a line (extra information)
	 * @param {string} label
	 */
	legendText(label) {
		this.legendEntries.push({ kind: "none", label: label, color: "black", width: 0, opacity: 1 });
	}

	/**
	 * Text at data position (x, y), one or more lines. box = true puts a white box behind it,
	 * so the text stays readable over lines and pockets. The box is drawn in the data layer at
	 * the time of this call, the text itself on top of everything.
	 * @param {number} x
	 * @param {number} y
	 * @param {string[]} lines
	 * @param {{color: string, size: number, halign: string, valign: string, box?: boolean}} style
	 */
	text(x, y, lines, style) {
		const px = this.sx(x);
		const py = this.sy(y);
		const size = style.size;
		const lineHeight = 1.25 * size;
		const n = lines.length;
		let firstBaseline = py - ((n - 1) * lineHeight) / 2 + 0.35 * size;
		if (style.valign === "top") {
			firstBaseline = py + 0.8 * size;
		} else if (style.valign === "bottom") {
			firstBaseline = py - (n - 1) * lineHeight - 0.3 * size;
		}
		let anchor = "middle";
		if (style.halign === "left") {
			anchor = "start";
		} else if (style.halign === "right") {
			anchor = "end";
		}

		const group = svgElement("g", {});
		for (let k = 0; k < n; k++) {
			const textEl = svgElement("text", {
				x: px, y: firstBaseline + k * lineHeight, fill: style.color, "font-size": size, "text-anchor": anchor,
			});
			appendRichText(textEl, lines[k], size);
			group.appendChild(textEl);
		}
		this.textLayer.appendChild(group);

		if (style.box) {
			const rect = svgElement("rect", { fill: "white", "fill-opacity": 0.85 });
			this.dataLayer.appendChild(rect);
			this.boxes.push({ rect: rect, group: group });
		}
	}

	/** Legend below the plot, two columns. Returns the total height of the figure. */
	drawLegend() {
		const columns = 2;
		const rowHeight = 19;
		const rows = Math.ceil(this.legendEntries.length / columns);
		const legendTop = this.top + this.plotHeight + 52;
		if (rows === 0) {
			return legendTop;
		}
		const columnWidth = this.plotWidth / columns;
		const layer = this.axesLayer;
		layer.appendChild(svgElement("rect", {
			x: this.left, y: legendTop, width: this.plotWidth, height: rows * rowHeight + 10, class: "legend-frame",
		}));
		for (let i = 0; i < this.legendEntries.length; i++) {
			const entry = this.legendEntries[i];
			const x = this.left + 10 + (i % columns) * columnWidth;
			const y = legendTop + 5 + Math.floor(i / columns) * rowHeight + rowHeight / 2;
			if (entry.kind === "line") {
				layer.appendChild(svgElement("line", {
					x1: x, y1: y, x2: x + 28, y2: y, stroke: entry.color, "stroke-width": Math.min(entry.width, 4),
					"stroke-opacity": entry.opacity, "stroke-dasharray": dashArray(entry.dash),
				}));
			} else if (entry.kind === "area") {
				layer.appendChild(svgElement("rect", {
					x: x, y: y - 6, width: 28, height: 12, fill: entry.color, "fill-opacity": entry.opacity,
				}));
			} else if (entry.kind === "point") {
				layer.appendChild(svgElement("circle", { cx: x + 14, cy: y, r: 4.5, fill: entry.color }));
			}
			const label = svgElement("text", { x: x + 36, y: y + 4, class: "legend" });
			appendRichText(label, entry.label, 12);
			layer.appendChild(label);
		}
		return legendTop + rows * rowHeight + 14;
	}

	/**
	 * Puts the plot into the container (replacing its content) and sizes the text boxes,
	 * which needs the text to be on the page.
	 * @param {HTMLElement} container
	 */
	mount(container) {
		const height = this.drawLegend();
		this.svg.setAttribute("viewBox", "0 0 " + this.opts.width + " " + height);
		this.svg.setAttribute("width", String(this.opts.width));
		container.replaceChildren(this.svg);
		const pad = 3;
		for (const box of this.boxes) {
			const bbox = /** @type {SVGGraphicsElement} */ (/** @type {unknown} */ (box.group)).getBBox();
			box.rect.setAttribute("x", String(bbox.x - pad));
			box.rect.setAttribute("y", String(bbox.y - 1));
			box.rect.setAttribute("width", String(bbox.width + 2 * pad));
			box.rect.setAttribute("height", String(bbox.height + 2));
		}
	}
}
