/*
 * Shared property inspector code for Taskview Manager.
 * Talks to Stream Deck over the property inspector WebSocket and to the plugin with sendToPlugin.
 */
(function () {
	"use strict";

	const DEFAULT_HOLD_MS = 800;
	const listeners = { settings: [], global: [], apps: [] };
	const state = { socket: null, uuid: "", action: "", settings: {}, global: {}, apps: [] };

	function emit(kind) {
		for (const listener of listeners[kind]) listener();
	}

	function send(message) {
		if (state.socket && state.socket.readyState === WebSocket.OPEN) {
			state.socket.send(JSON.stringify(message));
		}
	}

	/** Entry point called by Stream Deck. */
	window.connectElgatoStreamDeckSocket = function (port, uuid, registerEvent, info, actionInfo) {
		state.uuid = uuid;
		try {
			const parsed = JSON.parse(actionInfo);
			state.action = parsed.action;
			state.settings = (parsed.payload && parsed.payload.settings) || {};
		} catch (e) {
			state.settings = {};
		}
		const socket = new WebSocket("ws://127.0.0.1:" + port);
		state.socket = socket;
		socket.onopen = function () {
			send({ event: registerEvent, uuid: uuid });
			send({ event: "getGlobalSettings", context: uuid });
			TV.requestApps();
			emit("settings");
		};
		socket.onmessage = function (event) {
			let message;
			try {
				message = JSON.parse(event.data);
			} catch (e) {
				return;
			}
			switch (message.event) {
				case "didReceiveGlobalSettings":
					state.global = (message.payload && message.payload.settings) || {};
					emit("global");
					break;
				case "didReceiveSettings":
					state.settings = (message.payload && message.payload.settings) || {};
					emit("settings");
					break;
				case "sendToPropertyInspector":
					if (message.payload && message.payload.event === "openApps") {
						state.apps = Array.isArray(message.payload.apps) ? message.payload.apps : [];
						emit("apps");
					}
					break;
			}
		};
	};

	const TV = {
		state: state,
		on(kind, listener) {
			listeners[kind].push(listener);
		},
		setSettings(patch) {
			state.settings = Object.assign({}, state.settings, patch);
			send({ event: "setSettings", context: state.uuid, payload: state.settings });
			emit("settings");
		},
		setGlobal(patch) {
			state.global = Object.assign({}, state.global, patch);
			send({ event: "setGlobalSettings", context: state.uuid, payload: state.global });
			emit("global");
		},
		requestApps() {
			send({ event: "sendToPlugin", action: state.action, context: state.uuid, payload: { event: "getOpenApps" } });
		},

		/** Lowercased, backslash path for comparisons. */
		normalise(path) {
			return String(path || "").trim().replace(/\//g, "\\").toLowerCase();
		},
		baseName(path) {
			const parts = String(path || "").split(/[\\/]/);
			return parts[parts.length - 1] || String(path || "");
		},
		/** Turns a file input value into a usable Windows path. */
		cleanPath(value) {
			let path = String(value || "").trim().replace(/^C:\\fakepath\\/i, "");
			if (/%[0-9a-f]{2}/i.test(path)) {
				try {
					path = decodeURIComponent(path);
				} catch (e) {
					/* keep */
				}
			}
			if (/^[a-z]:\//i.test(path)) path = path.replace(/\//g, "\\");
			return path;
		},
		el(tag, attributes, children) {
			const node = document.createElement(tag);
			for (const [key, value] of Object.entries(attributes || {})) {
				if (key === "text") node.textContent = value;
				else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
				else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value === true ? "" : value);
			}
			for (const child of children || []) if (child) node.appendChild(child);
			return node;
		},

		/**
		 * Fills a <select> with open apps and open windows. Picking either calls onPick(app).
		 * `isDisabled(app)` greys out apps that cannot be picked (for example already blacklisted).
		 */
		bindAppPicker(select, placeholder, onPick, isDisabled) {
			const render = function () {
				select.textContent = "";
				select.appendChild(TV.el("option", { value: "", text: placeholder, selected: true }));
				const apps = state.apps;
				if (apps.length === 0) {
					select.appendChild(TV.el("option", { value: "", text: "No open apps found", disabled: true }));
					return;
				}
				const appGroup = TV.el("optgroup", { label: "Open apps" });
				const windowGroup = TV.el("optgroup", { label: "Open windows" });
				apps.forEach(function (app, i) {
					const disabled = isDisabled ? isDisabled(app) : false;
					const count = app.windows.length > 1 ? " (" + app.windows.length + " windows)" : "";
					appGroup.appendChild(TV.el("option", { value: "a:" + i, text: app.name + count, disabled: disabled }));
					app.windows.forEach(function (title, j) {
						windowGroup.appendChild(TV.el("option", { value: "w:" + i + ":" + j, text: title + "  —  " + app.name, disabled: disabled }));
					});
				});
				select.appendChild(appGroup);
				select.appendChild(windowGroup);
			};
			select.addEventListener("mousedown", TV.requestApps);
			select.addEventListener("focus", TV.requestApps);
			select.addEventListener("change", function () {
				const value = select.value;
				const index = Number.parseInt(value.split(":")[1], 10);
				const app = state.apps[index];
				if (app) onPick(app);
				render();
			});
			TV.on("apps", render);
			TV.on("global", render);
			render();
		},

		/** Reads the blacklist, migrating the 0.1 "hidden apps" text list. */
		blacklist() {
			const global = state.global;
			if (Array.isArray(global.blacklist)) return global.blacklist.filter((e) => e && e.key);
			return String(global.hiddenApps || "")
				.split(/[\r\n,;]+/)
				.map((entry) => entry.trim())
				.filter((entry) => entry && !/^streamdeck(\.exe)?$/i.test(entry))
				.map((key) => ({ key: key, name: TV.baseName(key).replace(/\.exe$/i, "") }));
		},
		setBlacklist(entries) {
			const patch = { blacklist: entries };
			const global = Object.assign({}, state.global);
			delete global.hiddenApps;
			state.global = global;
			TV.setGlobal(patch);
		},
		isBlacklisted(key) {
			const target = TV.normalise(key);
			const name = TV.baseName(target);
			return TV.blacklist().some(function (entry) {
				const candidate = TV.normalise(entry.key);
				return candidate.includes("\\") ? candidate === target : candidate === name || candidate + ".exe" === name;
			});
		},

		/** Builds the shared "All keys" section (names, hold time, pinned, blacklist) into `root`. */
		renderGlobalSection(root) {
			const showNames = TV.el("input", { type: "checkbox", onchange: () => TV.setGlobal({ showNames: showNames.checked }) });
			const hidePinned = TV.el("input", { type: "checkbox", onchange: () => TV.setGlobal({ hidePinned: hidePinned.checked }) });
			const holdLabel = TV.el("span", { class: "hint" });
			const hold = TV.el("input", {
				type: "range",
				min: "300",
				max: "3000",
				step: "100",
				oninput: () => (holdLabel.textContent = hold.value + " ms"),
				onchange: () => TV.setGlobal({ holdMs: Number(hold.value) }),
			});

			const picker = TV.el("select");
			const list = TV.el("div", { class: "list" });
			const add = function (key, name) {
				if (!key || TV.isBlacklisted(key)) return;
				TV.setBlacklist(TV.blacklist().concat([{ key: key, name: name || TV.baseName(key).replace(/\.exe$/i, "") }]));
			};
			const file = TV.el("input", {
				type: "file",
				accept: ".exe",
				onchange: () => {
					add(TV.cleanPath(file.value));
					file.value = "";
				},
			});
			TV.bindAppPicker(picker, "Add from open apps…", (app) => add(app.key, app.name), (app) => TV.isBlacklisted(app.key));

			root.append(
				TV.el("h4", { text: "All keys" }),
				TV.el("div", { class: "item" }, [
					TV.el("label", { class: "name", text: "App names" }),
					TV.el("div", { class: "value" }, [TV.el("label", { class: "check" }, [showNames, TV.el("span", { text: "Show the app name under the icon" })])]),
				]),
				TV.el("div", { class: "item" }, [
					TV.el("label", { class: "name", text: "Hold to close" }),
					TV.el("div", { class: "value" }, [hold, holdLabel]),
				]),
				TV.el("div", { class: "item" }, [
					TV.el("label", { class: "name", text: "Pinned apps" }),
					TV.el("div", { class: "value" }, [TV.el("label", { class: "check" }, [hidePinned, TV.el("span", { text: "Do not repeat them on Open App keys" })])]),
				]),
				TV.el("div", { class: "item" }, [
					TV.el("label", { class: "name", text: "Blacklist" }),
					TV.el("div", { class: "value" }, [
						TV.el("div", { class: "row" }, [picker, TV.el("label", { class: "button", title: "Pick an app that is not running" }, [TV.el("span", { text: "Browse…" }), file])]),
						list,
					]),
				]),
				TV.el("p", { class: "note", text: "Blacklisted apps never appear on Open App keys. Stream Deck itself is always hidden." }),
			);

			const render = function () {
				const global = state.global;
				showNames.checked = global.showNames !== false;
				hidePinned.checked = global.hidePinned !== false;
				hold.value = String(global.holdMs || DEFAULT_HOLD_MS);
				holdLabel.textContent = hold.value + " ms";

				list.textContent = "";
				const entries = TV.blacklist();
				if (entries.length === 0) {
					list.appendChild(TV.el("div", { class: "empty", text: "No apps blacklisted." }));
				}
				entries.forEach(function (entry, i) {
					list.appendChild(
						TV.el("div", { class: "entry" }, [
							TV.el("div", { class: "text" }, [
								TV.el("div", { class: "title", text: entry.name || TV.baseName(entry.key) }),
								TV.el("div", { class: "sub", text: entry.key, title: entry.key }),
							]),
							TV.el("button", {
								title: "Remove from blacklist",
								text: "✕",
								onclick: () => TV.setBlacklist(entries.filter((_, k) => k !== i)),
							}),
						]),
					);
				});
			};
			TV.on("global", render);
			render();
		},
	};

	window.TV = TV;
})();
