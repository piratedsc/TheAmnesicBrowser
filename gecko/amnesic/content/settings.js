"use strict";
/* globals t, french, byId, make */

const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
const { Tor } = ChromeUtils.importESModule("chrome://amnesic/content/tor.sys.mjs");

const { prefs } = Services;
const LIMIT = 200;

// Each switch: [French title, French text, English title, English text, preferences when on, preferences when off]
const GROUPS = [
  ["Réseau et adresse IP", "Network and IP address", [
    ["Bloquer WebRTC", "Empêche les sites de découvrir ta vraie adresse IP. Coupe aussi les appels vidéo dans le navigateur.",
      "Block WebRTC", "Stops sites from finding your real IP address. Also disables video calls in the browser.",
      { "media.peerconnection.enabled": false }, { "media.peerconnection.enabled": true }],
    ["HTTPS uniquement", "Demande confirmation avant d'ouvrir un site non chiffré.",
      "HTTPS only", "Asks before opening an unencrypted site.",
      { "dom.security.https_only_mode": true }, { "dom.security.https_only_mode": false }],
    ["DNS chiffré (Cloudflare)", "Cache à ton fournisseur d'accès les noms des sites visités. C'est Cloudflare qui les voit à la place.",
      "Encrypted DNS (Cloudflare)", "Hides the names of visited sites from your provider. Cloudflare sees them instead.",
      { "network.trr.mode": 3, "network.trr.uri": "https://mozilla.cloudflare-dns.com/dns-query" }, { "network.trr.mode": 5 }],
    ["Couper IPv6", "Utile avec un VPN qui ne protège que l'IPv4.",
      "Disable IPv6", "Useful with a VPN that only covers IPv4.",
      { "network.dns.disableIPv6": true }, { "network.dns.disableIPv6": false }],
  ]],
  ["Pistage et empreinte", "Tracking and fingerprinting", [
    ["Protection stricte contre le pistage", "Bloque les traqueurs connus et isole les cookies de chaque site.",
      "Strict tracking protection", "Blocks known trackers and isolates each site's cookies.",
      { "privacy.trackingprotection.enabled": true, "privacy.fingerprintingProtection": true },
      { "privacy.trackingprotection.enabled": false, "privacy.fingerprintingProtection": false }],
    ["Résistance maximale à l'empreinte", "Fait ressembler ton navigateur à tous les autres, comme Tor. Heure en UTC et sites en clair.",
      "Maximum fingerprint resistance", "Makes your browser look like every other one, as Tor does. Time in UTC and light sites.",
      { "privacy.resistFingerprinting": true }, { "privacy.resistFingerprinting": false }],
    ["Cacher la taille de la fenêtre", "Ajoute des marges noires autour des pages, pour que les sites ne voient qu'une taille arrondie. S'active avec Tor.",
      "Hide the window size", "Adds black margins around pages, so that sites only see a rounded size. Comes on with Tor.",
      { "privacy.resistFingerprinting.letterboxing": true }, { "privacy.resistFingerprinting.letterboxing": false }],
    ["Bloquer WebGL", "Retire une source d'empreinte. Casse les cartes et jeux en 3D.",
      "Block WebGL", "Removes a fingerprinting source. Breaks 3D maps and games.",
      { "webgl.disabled": true }, { "webgl.disabled": false }],
    ["Signaler le refus d'être pisté", "Envoie le signal Global Privacy Control, reconnu par certaines lois.",
      "Send a do-not-sell signal", "Sends Global Privacy Control, recognised by some laws.",
      { "privacy.globalprivacycontrol.enabled": true }, { "privacy.globalprivacycontrol.enabled": false }],
  ]],
  ["Accès à ton appareil", "Access to your device", [
    ["Bloquer les vidéos protégées (DRM)", "Évite un module fermé de Google. À couper pour Netflix, Disney+ ou Prime Video.",
      "Block protected video (DRM)", "Avoids a closed Google module. Switch off for Netflix, Disney+ or Prime Video.",
      { "media.eme.enabled": false, "media.gmp-provider.enabled": false }, { "media.eme.enabled": true, "media.gmp-provider.enabled": true }],
    ["Refuser la localisation", "Aucun site ne peut demander ta position.",
      "Refuse location", "No site can ask for your position.",
      { "geo.enabled": false }, { "geo.enabled": true }],
    ["Refuser caméra et micro", "Aucun site ne peut demander à t'enregistrer.",
      "Refuse camera and microphone", "No site can ask to record you.",
      { "permissions.default.camera": 2, "permissions.default.microphone": 2 }, { "permissions.default.camera": 0, "permissions.default.microphone": 0 }],
    ["Refuser les notifications", "Aucun site ne peut demander à en envoyer.",
      "Refuse notifications", "No site can ask to send them.",
      { "permissions.default.desktop-notification": 2 }, { "permissions.default.desktop-notification": 0 }],
  ]],
  ["Code des sites", "Site code", [
    ["Bloquer JavaScript partout", "Protection la plus forte, mais beaucoup de sites ne marcheront plus.",
      "Block JavaScript everywhere", "The strongest protection, but many sites will stop working.",
      { "javascript.enabled": false }, { "javascript.enabled": true }],
    ["Couper le compilateur JIT", "Réduit les failles exploitables. Les sites lourds deviennent plus lents.",
      "Disable the JIT compiler", "Fewer exploitable flaws. Heavy sites get slower.",
      { "javascript.options.ion": false, "javascript.options.baselinejit": false, "javascript.options.wasm": false },
      { "javascript.options.ion": true, "javascript.options.baselinejit": true, "javascript.options.wasm": true }],
  ]],
];

// --- Preferences by type -------------------------------------------------------------------------

function read(name) {
  try {
    switch (prefs.getPrefType(name)) {
      case prefs.PREF_BOOL: return prefs.getBoolPref(name);
      case prefs.PREF_INT: return prefs.getIntPref(name);
      case prefs.PREF_STRING: return prefs.getStringPref(name);
    }
  } catch {
    // A preference can exist without a readable value.
  }
  return undefined;
}

function write(name, value) {
  if (typeof value === "boolean") {
    prefs.setBoolPref(name, value);
  } else if (typeof value === "number") {
    prefs.setIntPref(name, value);
  } else {
    prefs.setStringPref(name, value);
  }
}

// --- Switches ------------------------------------------------------------------------------------

const switches = [];

const newSwitch = () => make("input", { type: "checkbox", className: "switch" });
const switchRow = (name, text, box) => make("label", { className: "row" },
  make("span", { className: "text" }, make("b", {}, name), make("p", {}, text)), box);

// --- Tor -----------------------------------------------------------------------------------------

/** Closes the other tabs and clears what sites stored. Returns false if the user prefers to keep them. */
async function forgetSites() {
  const win = window.browsingContext.topChromeWindow;
  const tab = win.gBrowser.getTabForBrowser(window.docShell.chromeEventHandler);
  const windows = [...Services.wm.getEnumerator("navigator:browser")];
  const busy = windows.some((w) => w.gBrowser.tabs.some((other) => /^(https?|file|data|blob):/.test(other.linkedBrowser.currentURI.spec)));
  if (busy && !Services.prompt.confirm(win, "The Amnesic Browser", t("torAsk"))) {
    return false;
  }
  for (const w of windows) {
    if (w !== win) {
      w.closeWindow(true, null, "restart-pbm");
    }
  }
  win.gBrowser.removeAllTabsBut(tab, { skipPermitUnload: true, skipSessionStore: true, animate: false, skipWarnAboutClosingTabs: true, skipPinnedOrSelectedTabs: false });
  await new Promise((resolve) => Services.clearData.clearPrivateBrowsingData({ onDataDeleted: resolve }));
  return true;
}

function torRows() {
  const box = newSwitch();
  box.id = "tor";
  const row = switchRow(t("torUse"), t("torText"), box);
  const status = make("p", { className: "note", id: "torstatus" });
  row.querySelector(".text").append(status);
  const change = make("button", { className: "button", type: "button", id: "tornew" }, t("torNewDo"));

  let check = 0;
  const sync = () => {
    const { state } = Tor;
    box.checked = state !== "off";
    change.disabled = state !== "on";
    status.textContent = { off: t("torOff"), starting: t("torStarting", Tor.progress), on: t("torOn"), error: t("torError") }[state];
    syncSwitches();
    const now = ++check;
    if (state === "on") {
      fetch("https://check.torproject.org/api/ip", { cache: "no-store" }).then((r) => r.json()).then((r) => {
        if (now === check && r.IsTor) {
          status.textContent = t("torChecked", r.IP);
        }
      }).catch(() => {});
    }
  };
  // One change at a time: a second click waits for the end of the first.
  const guarded = (action) => async () => {
    box.disabled = change.disabled = true;
    try {
      if (await forgetSites()) {
        action();
      }
    } finally {
      box.disabled = false;
      sync();
    }
  };
  box.onchange = () => guarded(Tor.state === "off" ? () => void Tor.enable() : () => Tor.disable())();
  change.onclick = guarded(() => Tor.newIdentity());
  window.addEventListener("unload", Tor.listen(sync));
  sync();
  return [row, make("div", { className: "row" },
    make("span", { className: "text" }, make("b", {}, t("torNew")), make("p", {}, t("torNewText"))), change)];
}

/** The built-in ad blocker is uBlock Origin, shipped with the engine: switching it takes effect at once. */
function adBlockerRow() {
  const box = newSwitch();
  box.id = "adblock";
  box.disabled = true;
  AddonManager.getAddonByID("uBlock0@raymondhill.net").then((blocker) => {
    if (!blocker) {
      return;
    }
    const sync = () => {
      box.checked = blocker.isActive;
      box.disabled = false;
    };
    box.onchange = async () => {
      box.disabled = true;
      try {
        await (box.checked ? blocker.enable() : blocker.disable());
      } finally {
        sync();
      }
    };
    sync();
  });
  return switchRow(t("adBlock"), t("adBlockText"), box);
}

function drawGroups() {
  byId("groups").replaceChildren(make("h2", {}, t("tor")), make("div", { className: "list" }, ...torRows()), make("h2", {}, t("ads")), make("div", { className: "list" }, adBlockerRow()), ...GROUPS.flatMap(([titleFr, titleEn, items]) => [
    make("h2", {}, french ? titleFr : titleEn),
    make("div", { className: "list" }, ...items.map(([nameFr, textFr, nameEn, textEn, on, off]) => {
      const box = newSwitch();
      box.onchange = () => {
        for (const [name, value] of Object.entries(box.checked ? on : off)) {
          write(name, value);
        }
        syncSwitches(); // some are locked while Tor is on
      };
      switches.push([box, on]);
      box.dataset.pref = Object.keys(on)[0];
      return switchRow(french ? nameFr : nameEn, french ? textFr : textEn, box);
    })),
  ]));
  syncSwitches();
}

function syncSwitches() {
  for (const [box, on] of switches) {
    box.disabled = Object.keys(on).some((name) => prefs.prefIsLocked(name));
    box.checked = Object.entries(on).every(([name, value]) => read(name) === value);
  }
}

// --- All preferences -----------------------------------------------------------------------------

const allNames = () => prefs.getChildList("").filter((name) => read(name) !== undefined).sort();

function prefRow(name) {
  const value = read(name);
  const line = make("div", { className: prefs.prefHasUserValue(name) ? "row changed" : "row" }, make("span", { className: "name" }, name));
  line.dataset.name = name;
  const redraw = () => line.replaceWith(prefRow(name));
  const button = (text, action, plain) => make("button", {
    className: plain ? "button plain" : "button",
    onclick: () => { action(); redraw(); },
  }, text);

  if (prefs.prefIsLocked(name)) {
    line.append(make("span", { className: "value" }, String(value)), make("small", {}, t("locked")));
    return line;
  }
  if (typeof value === "boolean") {
    line.append(make("span", { className: "value" }, String(value)), button(t("toggle"), () => write(name, !value)));
  } else {
    const number = typeof value === "number";
    const input = make("input", { type: number ? "number" : "text", value: String(value), ariaLabel: name });
    const save = () => {
      if (!number) {
        write(name, input.value);
      } else if (input.value !== "" && Number.isInteger(+input.value) && Math.abs(+input.value) < 2 ** 31) {
        write(name, +input.value);
      }
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter") {
        save();
        redraw();
      }
    };
    line.append(input, button(t("save"), save));
  }
  if (prefs.prefHasUserValue(name) && prefs.prefHasDefaultValue(name)) {
    line.append(button(t("reset"), () => prefs.clearUserPref(name), true));
  }
  return line;
}

function show(names, query) {
  byId("prefs").replaceChildren(...names.slice(0, LIMIT).map(prefRow));
  byId("prefs").hidden = !names.length;
  byId("status").textContent = !names.length ? t("prefNone", query) : names.length > LIMIT ? t("prefMore", names.length, LIMIT) : "";
}

function search() {
  const query = byId("query").value.trim().toLowerCase();
  if (query.length < 2) {
    byId("prefs").hidden = true;
    byId("status").textContent = t("prefHint");
    return;
  }
  // "webrtc" is what people know it as; Gecko calls it "peerconnection".
  const alias = { webrtc: "media.peerconnection" }[query];
  show(allNames().filter((name) => name.toLowerCase().includes(query) || (alias && name.startsWith(alias))), query);
}

byId("query").addEventListener("input", search);
byId("changed").addEventListener("click", () => {
  byId("query").value = "";
  show(allNames().filter((name) => prefs.prefHasUserValue(name)), "");
});
byId("native").addEventListener("click", () => {
  window.browsingContext.topChromeWindow.openTrustedLinkIn("about:config", "tab");
});

const watched = GROUPS.flatMap(([, , items]) => items.flatMap((item) => Object.keys(item[4])));
for (const name of watched) {
  prefs.addObserver(name, syncSwitches);
}
window.addEventListener("unload", () => watched.forEach((name) => prefs.removeObserver(name, syncSwitches)));

document.title = t("tabSettings");
byId("query").placeholder = t("prefSearch", allNames().length);
byId("status").textContent = t("prefHint");
drawGroups();
