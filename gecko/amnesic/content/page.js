"use strict";
// Strings (French, and English for other languages) and helpers.

const FR = {
  tabSettings: "Réglages",
  tor: "Anonymat avec Tor",
  torUse: "Passer par Tor",
  torText: "Cache ton adresse IP : les sites voient celle d'un relais Tor. Plus lent, et certains sites (YouTube surtout) peuvent bloquer. Seul ce navigateur est concerné, pas le reste du PC.",
  torOff: "Désactivé : les sites voient ta vraie adresse IP.",
  torStarting: "Connexion à Tor… {0} %. Les pages attendent la fin de la connexion.",
  torOn: "Connecté. Chaque site voit une adresse différente.",
  torChecked: "Connecté et vérifié. Exemple d'adresse vue par un site : {0}. Elle change d'un site à l'autre.",
  torError: "Tor s'est arrêté ou n'arrive pas à se connecter. Tout est bloqué pour protéger ton adresse IP. Coupe l'interrupteur pour naviguer sans Tor, ou coupe-le puis remets-le pour réessayer.",
  torNew: "Nouvelle identité",
  torNewText: "Ferme les onglets, efface les cookies et change d'adresse IP.",
  torNewDo: "Changer",
  torAsk: "Les autres onglets seront fermés et les cookies effacés, pour qu'aucun site ne fasse le lien entre avant et après. Continuer ?",
  ads: "Publicités",
  adBlock: "Bloquer les publicités",
  adBlockText: "Bloqueur intégré : enlève les pubs, les traqueurs et les sites piégés. Recharge la page après un changement.",
  setLead: "Chaque réglage s'applique tout de suite, pour cette session seulement. L'historique, les cookies et le cache restent toujours en mémoire vive : ce point-là n'est pas désactivable.",
  allPrefs: "Toutes les préférences (about:config)",
  prefSearch: "Chercher parmi {0} préférences, par exemple « webrtc » ou « peerconnection »",
  prefHint: "Tape au moins 2 caractères. Une mauvaise valeur peut empêcher des sites de fonctionner jusqu'à la prochaine session.",
  prefMore: "{0} résultats, les {1} premiers sont affichés.",
  prefNone: "Aucune préférence ne contient « {0} ».",
  openNative: "Ouvrir la page about:config de Firefox",
  onlyChanged: "Voir les préférences modifiées",
  reset: "Rétablir",
  save: "Enregistrer",
  toggle: "Inverser",
  locked: "verrouillée",
};

const EN = {
  tabSettings: "Settings",
  tor: "Anonymity with Tor",
  torUse: "Use Tor",
  torText: "Hides your IP address: sites see that of a Tor relay. Slower, and some sites (YouTube above all) may refuse. Only this browser is covered, not the rest of the PC.",
  torOff: "Off: sites see your real IP address.",
  torStarting: "Connecting to Tor… {0}%. Pages wait until it is done.",
  torOn: "Connected. Each site sees a different address.",
  torChecked: "Connected and checked. Example of an address seen by a site: {0}. It differs from one site to another.",
  torError: "Tor stopped or cannot connect. Everything is blocked to protect your IP address. Switch it off to browse without Tor, or off and on again to retry.",
  torNew: "New identity",
  torNewText: "Closes the tabs, clears cookies and changes your IP address.",
  torNewDo: "Change",
  torAsk: "Other tabs will be closed and cookies cleared, so that no site can link before and after. Continue?",
  ads: "Ads",
  adBlock: "Block ads",
  adBlockText: "Built-in blocker: removes ads, trackers and malicious sites. Reload the page after a change.",
  setLead: "Each setting applies at once, for this session only. History, cookies and cache always stay in memory: that part cannot be switched off.",
  allPrefs: "All preferences (about:config)",
  prefSearch: "Search {0} preferences, for example “webrtc” or “peerconnection”",
  prefHint: "Type at least 2 characters. A wrong value can break websites until the next session.",
  prefMore: "{0} results, showing the first {1}.",
  prefNone: "No preference contains “{0}”.",
  openNative: "Open Firefox's own about:config page",
  onlyChanged: "Show changed preferences",
  reset: "Reset",
  save: "Save",
  toggle: "Toggle",
  locked: "locked",
};

const lang = Services.locale.appLocaleAsBCP47.split("-")[0];
const french = lang === "fr";
const t = (key, ...args) => args.reduce((s, a, i) => s.replace(`{${i}}`, a), (french ? FR : EN)[key]);
const byId = (id) => document.getElementById(id);

/** make("button", { className: "button", onclick }, "text", child...) */
function make(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children.filter((c) => c !== null && c !== undefined));
  return e;
}

document.documentElement.lang = french ? "fr" : "en";
for (const e of document.querySelectorAll("[data-t]")) {
  e.textContent = t(e.dataset.t);
}
for (const e of document.querySelectorAll("[data-placeholder]")) {
  e.placeholder = t(e.dataset.placeholder);
}

const reload = () => location.reload();
Services.obs.addObserver(reload, "intl:app-locales-changed");
window.addEventListener("unload", () => Services.obs.removeObserver(reload, "intl:app-locales-changed"));
