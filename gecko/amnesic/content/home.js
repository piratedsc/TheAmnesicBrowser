"use strict";
/* globals Services */

const STRINGS = {
  en: "session {0} · active for {1} · destroyed on close",
  fr: "session {0} · active depuis {1} · détruite à la fermeture",
  es: "sesión {0} · activa desde {1} · se destruye al cerrar",
  ru: "сессия {0} · активна {1} · уничтожается при закрытии",
  ar: "جلسة {0} · نشطة منذ {1} · تُدمَّر عند الإغلاق",
  it: "sessione {0} · attiva da {1} · distrutta alla chiusura",
  de: "Sitzung {0} · aktiv seit {1} · wird beim Schließen zerstört",
};

const { Tor } = ChromeUtils.importESModule("chrome://amnesic/content/tor.sys.mjs");
const torText = () => ({ off: "", starting: ` · Tor ${Tor.progress} %`, on: " · Tor ✓", error: " · Tor ✗" })[Tor.state];

const byId = (id) => document.getElementById(id);
const id = Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, "0");
const start = Date.now();
let session = "";

function translate() {
  const lang = Services.locale.appLocaleAsBCP47.split("-")[0];
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  session = STRINGS[lang] || STRINGS.en;
  tick();
}

function tick() {
  const s = Math.floor((Date.now() - start) / 1000);
  const two = (n) => String(n).padStart(2, "0");
  const time = `${two(Math.floor(s / 3600))}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
  byId("session").textContent = session.replace("{0}", id).replace("{1}", time) + torText();
}

translate();
setInterval(tick, 1000);
Services.obs.addObserver(translate, "intl:app-locales-changed");
window.addEventListener("unload", () => Services.obs.removeObserver(translate, "intl:app-locales-changed"));
