// Loaded once by amnesic.cfg when Gecko starts: registers our about: pages and dresses browser windows.

const BASE = "chrome://amnesic/content/";
const BROWSER_WINDOW = "chrome://browser/content/browser.xhtml";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AboutNewTab: "resource:///modules/AboutNewTab.sys.mjs",
  BrowserWindow: BASE + "window.sys.mjs",
  Tor: BASE + "tor.sys.mjs",
});

// Set by the launcher TheAmnesicBrowser-Tor.exe: nothing may leave before Tor is in place.
if (Services.env.get("AMNESIC_TOR") === "1") {
  lazy.Tor.enable();
}

// ---------------------------------------------------------------------------------------------
// about:accueil, about:reglages

const PAGES = [
  ["accueil", "home.html", "{6b0a3c52-7d0f-4a0e-9a59-2f3f7c1d1a01}"],
  ["reglages", "settings.html", "{6b0a3c52-7d0f-4a0e-9a59-2f3f7c1d1a03}"],
];

class AboutPage {
  QueryInterface = ChromeUtils.generateQI(["nsIAboutModule"]);

  constructor(file) {
    this.uri = Services.io.newURI(BASE + file);
  }

  newChannel(uri, loadInfo) {
    const channel = Services.io.newChannelFromURIWithLoadInfo(this.uri, loadInfo);
    channel.originalURI = uri;
    channel.owner = Services.scriptSecurityManager.getSystemPrincipal();
    return channel;
  }

  // Web pages cannot link to these addresses: URI_SAFE_FOR_UNTRUSTED_CONTENT is not set.
  getURIFlags() {
    return Ci.nsIAboutModule.ALLOW_SCRIPT | Ci.nsIAboutModule.IS_SECURE_CHROME_UI;
  }

  getChromeURI() {
    return this.uri;
  }
}

const registrar = Components.manager.QueryInterface(Ci.nsIComponentRegistrar);
for (const [name, file, id] of PAGES) {
  const page = new AboutPage(file);
  registrar.registerFactory(Components.ID(id), `about:${name}`, `@mozilla.org/network/protocol/about;1?what=${name}`, {
    createInstance: (iid) => page.QueryInterface(iid),
  });
}

// ---------------------------------------------------------------------------------------------
// Browser windows

const windows = new WeakMap();

/** Our own taskbar button, apart from Firefox; src/taskbar.rs gives it our name and icon. */
function setTaskbarIdentity(win) {
  try {
    Cc["@mozilla.org/windows-taskbar;1"].getService(Ci.nsIWinTaskbar).setGroupIdForWindow(win, "TheAmnesicBrowser");
  } catch (e) {
    console.error(e);
  }
}

function readImage(file) {
  const channel = Services.io.newChannelFromURI(Services.io.newURI(BASE + file), null,
    Services.scriptSecurityManager.getSystemPrincipal(), null,
    Ci.nsILoadInfo.SEC_ALLOW_CROSS_ORIGIN_SEC_CONTEXT_IS_NULL, Ci.nsIContentPolicy.TYPE_OTHER);
  const stream = Cc["@mozilla.org/binaryinputstream;1"].createInstance(Ci.nsIBinaryInputStream);
  stream.setInputStream(channel.open());
  const bytes = new ArrayBuffer(stream.available());
  stream.readArrayBuffer(bytes.byteLength, bytes);
  stream.close();
  return Cc["@mozilla.org/image/tools;1"].getService(Ci.imgITools).decodeImageFromArrayBuffer(bytes, "image/png");
}

let icons = null;
/** Before the window is shown, so that Firefox's icon never appears, not even at start-up. */
function setIcon(win) {
  try {
    icons ??= [readImage("logo-small.png"), readImage("logo-icon.png")];
    Cc["@mozilla.org/windows-ui-utils;1"].getService(Ci.nsIWindowsUIUtils).setWindowIcon(win, ...icons);
  } catch (e) {
    console.error(e);
  }
}

const windowOpened = {
  observe(win) {
    // Before Firefox picks its own default size.
    win.addEventListener("MozBeforeInitialXULLayout", () => {
      setIcon(win);
      const root = win.document.documentElement;
      if (win.location.href === BROWSER_WINDOW && !root.hasAttribute("width")) {
        root.setAttribute("width", Math.min(1280, win.screen.availWidth));
        root.setAttribute("height", Math.min(820, win.screen.availHeight));
      }
    }, { once: true, capture: true });
    win.addEventListener("DOMContentLoaded", () => {
      if (win.location.href !== BROWSER_WINDOW) {
        return;
      }
      win.windowUtils.loadSheetUsingURIString(BASE + "browser.css", win.windowUtils.AUTHOR_SHEET);
      setTaskbarIdentity(win);
      windows.set(win, new lazy.BrowserWindow(win));
    }, { once: true });
  },
};

const windowReady = {
  observe(win) {
    lazy.AboutNewTab.newTabURL = "about:accueil";
    win.gInitialPages.push("about:accueil");
    windows.get(win).connect();
  },
};

// This module stays loaded for the whole session, and so do its observers.
Services.obs.addObserver(windowOpened, "domwindowopened");
Services.obs.addObserver(windowReady, "browser-delayed-startup-finished");
