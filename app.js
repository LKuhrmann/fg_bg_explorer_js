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

function selectedProcess() {
	const checked = /** @type {HTMLInputElement | null} */ (document.querySelector("input[name=process]:checked"));
	if (checked === null) {
		return "A";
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

/**
 * @param {Integration} res
 * @param {boolean} annotate
 * @param {string} section number of the section, used in the element ids
 */
function showIntegration(res, annotate, section) {
	plotIntegration(res, annotate, byId("plot_" + section + "a"), byId("plot_" + section + "b"));
	byId("report_" + section).innerHTML = integrationReport(res, "s" + section);
}

function updateSection1() {
	const process = selectedProcess();
	plotBackground(process, byId("plot_1"));
	byId("streams_1").innerHTML = streamTable(process);
}

function updateSection2() {
	const TEvap = sliderValue("T_evap_2", "°C");
	const TCond = sliderValue("T_cond_2", "°C");
	const annotate = inputById("show_values_2").checked;
	const hp = closedCycleHeatPump(TEvap, TCond, Q_COND_PLACEMENT);
	showIntegration(integrateHeatPump(selectedProcess(), hp), annotate, "2");
}

function updateSection3() {
	const process = selectedProcess();
	const TEvap = sliderValue("T_evap_3", "°C");
	const QCond = sliderValue("Q_cond_3", "MW");
	const annotate = inputById("show_values_3").checked;
	const TCond = BACKGROUNDS[process].T_cond_sizing;
	byId("T_cond_3").textContent = String(TCond);
	const hp = closedCycleHeatPump(TEvap, TCond, QCond);
	showIntegration(integrateHeatPump(process, hp), annotate, "3");
}

function updateSection4() {
	const process = selectedProcess();
	const lift = sliderValue("lift_4", "K");
	const QVap = sliderValue("Q_vap_4", "MW");
	const annotate = inputById("show_values_4").checked;
	const hp = mvrHeatPump(vapourTemperature(process), lift, QVap);
	showIntegration(integrateHeatPump(process, hp), annotate, "4");
}

function updateAll() {
	const title = BACKGROUNDS[selectedProcess()].title;
	for (const badge of document.querySelectorAll(".process-badge")) {
		badge.textContent = title;
	}
	updateSection1();
	updateSection2();
	updateSection3();
	updateSection4();
}

/**
 * @param {string[]} ids
 * @param {() => void} update
 */
function listen(ids, update) {
	for (const id of ids) {
		byId(id).addEventListener("input", update);
	}
}

function start() {
	byId("delta_T_min").textContent = String(DELTA_T_MIN);
	byId("eta_carnot").textContent = String(ETA_CARNOT);
	byId("Q_cond_2").textContent = String(Q_COND_PLACEMENT);

	byId("process").addEventListener("input", updateAll);
	listen(["T_evap_2", "T_cond_2", "show_values_2"], updateSection2);
	listen(["T_evap_3", "Q_cond_3", "show_values_3"], updateSection3);
	listen(["lift_4", "Q_vap_4", "show_values_4"], updateSection4);
	updateAll();
}

start();
