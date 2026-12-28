// Puts our interface (ui/) over Firefox's toolbars in a browser window, and connects it to the tabs.
// Firefox's toolbars stay underneath, never visible: its menus and permission prompts are anchored there.

import { start } from "chrome://amnesic/content/ui/app.sys.mjs";
import { ENGINES, displayUrl, resolveInput } from "chrome://amnesic/content/urls.sys.mjs";
import { LANGUAGES, currentLanguage, selectLanguage } from "chrome://amnesic/content/languages.sys.mjs";

const UI = "chrome://amnesic/content/ui/";
export const HOME = "about:accueil";
const APP_NAME = "The Amnesic Browser";

const system = () => Services.scriptSecurityManager.getSystemPrincipal();

function readFile(url) {
  const channel = Services.io.newChannelFromURI(Services.io.newURI(url), null, system(), null,
    Ci.nsILoadInfo.SEC_ALLOW_CROSS_ORIGIN_SEC_CONTEXT_IS_NULL, Ci.nsIContentPolicy.TYPE_OTHER);
  const stream = Cc["@mozilla.org/intl/converter-input-stream;1"].createInstance(Ci.nsIConverterInputStream);
  stream.init(channel.open(), "UTF-8", 0, 0);
  let text = "";
  const chunk = {};
  while (stream.readString(0x10000, chunk)) {
    text += chunk.value;
  }
  stream.close();
  return text;
}

const HTML = readFile(UI + "index.html");
const STRINGS = JSON.parse(readFile(UI + "i18n.json"));

let engine = 0; // chosen search engine, for the whole session

export class BrowserWindow {
  #win;
  #host;
  #ui;
  #ids = new WeakMap();
  #nextId = 1;
  #engineMenu = false;
  #panel = null;
  #queued = false;

  constructor(win) {
    this.#win = win;
    const doc = win.document;
    // aHTMLTooltip is Gecko's tooltip for "title" attributes; it is attached to a XUL element.
    const box = doc.createXULElement("box");
    box.id = "amnesic-ui";
    box.setAttribute("tooltip", "aHTMLTooltip");
    this.#host = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    const shadow = this.#host.attachShadow({ mode: "open" });
    const style = doc.createElementNS("http://www.w3.org/1999/xhtml", "link");
    style.rel = "stylesheet";
    style.href = UI + "style.css";
    const page = new win.DOMParser().parseFromString(HTML, "text/html");
    shadow.append(style, doc.importNode(page.getElementById("root"), true));
    box.append(this.#host);
    doc.getElementById("navigator-toolbox").append(box);
    this.#ui = start(shadow, (command, extra) => this.command(command, extra));
    this.#ui.render(this.#state(false));
  }

  /** Called once Firefox has finished setting up the window. */
  connect() {
    const { gBrowser, gURLBar } = this.#win;
    const push = () => this.push();
    for (const type of ["TabOpen", "TabClose", "TabSelect", "TabMove", "TabAttrModified"]) {
      gBrowser.tabContainer.addEventListener(type, push);
    }
    gBrowser.addTabsProgressListener({ onLocationChange: push, onStateChange: push });
    this.#win.addEventListener("sizemodechange", push);
    this.#win.addEventListener("deactivate", () => this.command("closeMenu"));
    Services.obs.addObserver(push, "intl:app-locales-changed");
    this.#win.addEventListener("unload", () => Services.obs.removeObserver(push, "intl:app-locales-changed"), { once: true });

    // Ctrl+L goes to our address bar; Firefox's own never keeps the focus.
    this.#win.openLocation = () => this.#ui.focusAddress();
    gURLBar.inputField.addEventListener("focus", () => this.#win.setTimeout(() => gBrowser.selectedBrowser.focus()));

    gBrowser.getWindowTitleForBrowser = () => APP_NAME;
    gBrowser.updateTitlebar();
    this.push();
  }

  open(url) {
    this.#win.switchToTabHavingURI(url, true, { triggeringPrincipal: system() });
  }

  command(name, { id, v } = {}) {
    const win = this.#win;
    const { gBrowser } = win;
    const tab = id && gBrowser.tabs.find((t) => this.#idOf(t) === id);
    switch (name) {
      case "newTab": gBrowser.selectedTab = gBrowser.addTrustedTab(HOME); break;
      case "closeTab": if (tab) gBrowser.removeTab(tab); break;
      case "activate": if (tab) gBrowser.selectedTab = tab; break;
      case "back": gBrowser.goBack(); break;
      case "forward": gBrowser.goForward(); break;
      case "reload": gBrowser.reload(); break;
      case "home": this.#load(HOME); break;
      case "go": if (v.trim()) this.#load(resolveInput(v.trim(), engine)); break;
      case "engineMenu": this.#engineMenu = !this.#engineMenu; break;
      case "closeMenu": this.#engineMenu = false; break;
      case "engine": engine = id; this.#engineMenu = false; break;
      case "panel": this.#panel = v || null; this.#engineMenu = false; break;
      case "lang": selectLanguage(v).catch(console.error); break;
      case "settings": this.open("about:reglages"); break;
      case "minimize": win.minimize(); break;
      case "maximize": if (win.windowState === win.STATE_MAXIMIZED) win.restore(); else win.maximize(); break;
      case "close": win.BrowserCommands.tryToCloseWindow(); break;
    }
    this.push();
  }

  #load(url) {
    const browser = this.#win.gBrowser.selectedBrowser;
    browser.fixupAndLoadURIString(url, { triggeringPrincipal: system() });
    browser.focus();
  }

  /** Redraws the interface; several changes in a row are drawn once. */
  push() {
    if (this.#queued) {
      return;
    }
    this.#queued = true;
    Promise.resolve().then(() => {
      this.#queued = false;
      if (!this.#win.closed) {
        // The panel and the engine menu cover the page, as they always did.
        this.#host.parentNode.toggleAttribute("covers", !!this.#panel || this.#engineMenu);
        this.#ui.render(this.#state(true));
      }
    });
  }

  #idOf(tab) {
    if (!this.#ids.has(tab)) {
      this.#ids.set(tab, this.#nextId++);
    }
    return this.#ids.get(tab);
  }

  #state(ready) {
    const lang = currentLanguage();
    const strings = STRINGS[lang];
    const win = this.#win;
    const state = {
      lang, strings, languages: LANGUAGES,
      tabs: [{ id: 0, title: strings["tab.home"] }], active: 0,
      back: false, forward: false, url: null, display: "",
      engine, engines: ENGINES, engineMenu: this.#engineMenu, panel: this.#panel,
      maximized: win.windowState === win.STATE_MAXIMIZED,
    };
    if (ready) {
      const { gBrowser } = win;
      const isHome = (url) => url === HOME || url === "about:blank";
      const url = gBrowser.currentURI.spec;
      state.tabs = gBrowser.visibleTabs.filter((t) => !t.closing).map((t) => ({
        id: this.#idOf(t),
        title: isHome(t.linkedBrowser.currentURI.spec) && !t.hasAttribute("busy") ? strings["tab.home"] : t.label || strings["tab.home"],
      }));
      state.active = this.#idOf(gBrowser.selectedTab);
      state.back = gBrowser.canGoBack;
      state.forward = gBrowser.canGoForward;
      state.url = isHome(url) ? null : url;
      state.display = state.url ? displayUrl(url) : "";
    }
    return state;
  }
}
