// @ts-check
// Connects the controls on the page with the calculations and plots.
"use strict";

/**
 * @param {string} id
 * @returns {HTMLElement}
 */
function byId(id) {
	const el = document.getElementById(id);
	if (el === null) {
		throw new Error("No element with id " + id);
	}
	return el;
}

/** @param {string} id */
function inputById(id) {
	return /** @type {HTMLInputElement} */ (byId(id));
}

/**
 * Value of the checked radio button in a group
 * @param {string} name
 */
function radioValue(name) {
	const checked = /** @type {HTMLInputElement | null} */ (
		document.querySelector("input[name=" + name + "]:checked"));
	if (checked === null) {
		throw new Error("No radio button checked in " + name);
	}
	return checked.value;
}

/**
 * Value of a slider; also writes it with its unit next to the slider
 * @param {string} id
 * @param {string} unit
 */
function sliderValue(id, unit) {
	const value = Number(inputById(id).value);
	byId(id + "_out").textContent = value + " " + unit;
	return value;
}

/** @param {boolean} visible @param {HTMLElement} el */
function setVisible(el, visible) {
	el.hidden = !visible;
}

function update() {
	const process = radioValue("process");
	const kind = radioValue("kind");
	const sizeSide = radioValue("size_side");
	const isMvr = kind === "MVR";

	for (const badge of document.querySelectorAll(".process-badge")) {
		badge.textContent = BACKGROUNDS[process].title;
	}

	// Heat source: the evaporator temperature for a CCC, the process vapour for MVR
	const TEvapSlider = inputById("T_evap");
	setVisible(TEvapSlider, !isMvr);
	setVisible(byId("T_evap_out"), !isMvr);
	setVisible(byId("T_vap_fixed"), isMvr);
	let TSource = sliderValue("T_evap", "°C");
	let sourceName = "Evaporator";
	let sourceSymbol = "evap";
	if (isMvr) {
		TSource = vapourTemperature(process);
		sourceName = "Vapour";
		sourceSymbol = "vap";
		byId("T_vap_fixed").textContent = TSource + " °C (process vapour, given by the process)";
		byId("kind_hint").textContent = "Mechanical vapour recompression: the process vapour itself is compressed.";
	} else {
		byId("kind_hint").textContent = "Closed compression cycle with its own working fluid.";
	}
	byId("T_source_label").innerHTML = sourceName + " T<sub>" + sourceSymbol + "</sub>";
	byId("source_side_name").textContent = sourceName;

	const TSink = sliderValue("T_cond", "°C");
	byId("lift_out").innerHTML = "ΔT<sub>lift</sub> = " + fmt(TSink - TSource, 0) + " K";

	let QSymbol = "cond";
	if (sizeSide === "source") {
		QSymbol = sourceSymbol;
	}
	byId("Q_label").innerHTML = "Q<sub>" + QSymbol + "</sub>";
	const Q = sliderValue("Q", "MW");

	let hp = makeHeatPump(kind, TSource, TSink, sizeSide, Q);
	let errorText = "";
	let errorHtml = "";
	// MVR can only compress the vapour that the process has
	const QVapMax = vapourAvailable(process);
	if (isMvr && hp !== null && hp.Q_source > QVapMax + 1e-9) {
		errorText = "Q_{vap} = " + fmt(hp.Q_source) + " MW, but the process has only " + fmt(QVapMax) + " MW";
		errorHtml = "<b>Not enough process vapour:</b> this MVR needs Q<sub>vap</sub> = " + fmt(hp.Q_source) +
			" MW, but the process has only " + fmt(QVapMax) + " MW of vapour. Choose a smaller size.";
		hp = null;
	} else if (TSink <= TSource) {
		errorText = "T_{cond} must be higher than T_{" + sourceSymbol + "}";
		errorHtml = "<b>The condenser must be warmer than the heat source.</b> Choose a higher T<sub>cond</sub>";
		if (isMvr) {
			errorHtml += ".";
		} else {
			errorHtml += " or a lower T<sub>evap</sub>.";
		}
	} else if (hp === null) {
		errorText = "temperature lift too large (COP ≤ 1)";
		errorHtml = "<b>The temperature lift is too large: COP ≤ 1.</b> Choose a smaller lift.";
	}

	const res = integrateHeatPump(process, hp);
	const annotate = inputById("show_values").checked;
	plotIntegration(res, annotate, byId("plot_a"), byId("plot_b"), errorText);
	byId("report").innerHTML = integrationReport(res, "hp", errorHtml);
	byId("streams").innerHTML = streamTable(process);
}

function start() {
	byId("delta_T_min").textContent = String(DELTA_T_MIN);
	byId("eta_carnot").textContent = String(ETA_CARNOT);
	for (const id of ["process", "kind", "size_side", "T_evap", "T_cond", "Q", "show_values"]) {
		byId(id).addEventListener("input", update);
	}
	update();
}

start();
