// Tor for the whole browser: starts engine/tor/tor.exe and sends every connection through it.
//
// It fails closed. As soon as Tor is asked for, the proxy settings are locked on an address where nothing
// listens and requests are held; they are released only once Tor is connected. If Tor stops, nothing loads.

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  Subprocess: "resource://gre/modules/Subprocess.sys.mjs",
});

const HOST = "127.0.0.1";
const NOWHERE = 9; // discard port
const CONNECT_TIMEOUT = 90_000;

/** Locked while Tor is on: what could go around the proxy, or tell this browser from another one. */
const LOCKED = {
  "network.proxy.type": 1,
  "network.proxy.socks": HOST,
  "network.proxy.socks_port": NOWHERE,
  "network.proxy.socks_version": 5,
  "network.proxy.socks_remote_dns": true,
  "network.proxy.socks5_remote_dns": true,
  "network.proxy.no_proxies_on": "",
  "network.proxy.failover_direct": false,
  "network.proxy.allow_bypass": false,
  "network.proxy.allow_hijacking_localhost": true,
  "network.http.http3.enable": false, // UDP
  "network.trr.mode": 5, // the exit relay resolves names
  "network.dns.native_https_query": false,
  "network.dns.blockDotOnion": false,
  "media.peerconnection.enabled": false, // UDP
  "privacy.resistFingerprinting": true,
};

/** On by default while Tor is on, but still the user's choice in the settings. */
const SUGGESTED = {
  "privacy.resistFingerprinting.letterboxing": true, // margins that hide the window size
};

const { prefs } = Services;
const defaults = prefs.getDefaultBranch("");
const proxies = Cc["@mozilla.org/network/protocol-proxy-service;1"].getService(Ci.nsIProtocolProxyService);

function read(branch, name) {
  try {
    switch (prefs.getPrefType(name)) {
      case prefs.PREF_BOOL: return branch.getBoolPref(name);
      case prefs.PREF_INT: return branch.getIntPref(name);
      case prefs.PREF_STRING: return branch.getStringPref(name);
    }
  } catch {
    // No value on this branch.
  }
  return undefined;
}

function write(branch, name, value) {
  if (typeof value === "boolean") {
    branch.setBoolPref(name, value);
  } else if (typeof value === "number") {
    branch.setIntPref(name, value);
  } else {
    branch.setStringPref(name, value);
  }
}

/** One circuit per site: Tor keeps apart the connections that carry different SOCKS names. */
function siteOf(channel) {
  const info = channel.loadInfo;
  try {
    if (info.externalContentPolicyType !== Ci.nsIContentPolicy.TYPE_DOCUMENT) {
      const key = info.cookieJarSettings?.partitionKey || info.originAttributes.partitionKey;
      return key || "browser";
    }
    return `(${channel.URI.scheme},${Services.eTLD.getBaseDomain(channel.URI)})`;
  } catch {
    return channel.URI.asciiHost || "browser"; // IP addresses, .onion...
  }
}

class TorService {
  /** "off", "starting", "on" or "error" */
  state = "off";
  progress = 0;

  #process = null;
  #port = NOWHERE;
  #identity = "";
  #ready = null;
  #saved = null;
  #run = 0;
  #listeners = new Set();

  listen(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(state, progress = 0) {
    this.state = state;
    this.progress = progress;
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (e) {
        console.error(e);
      }
    }
  }

  // --- nsIProtocolProxyChannelFilter: sees every connection of the browser ---------------------

  QueryInterface = ChromeUtils.generateQI(["nsIProtocolProxyChannelFilter"]);

  applyFilter(channel, _proxy, callback) {
    const answer = () => callback.onProxyFilterResult(proxies.newProxyInfoWithAuth(
      "socks", HOST, this.#port, siteOf(channel), this.#identity, "", "",
      Ci.nsIProxyInfo.TRANSPARENT_PROXY_RESOLVES_HOST, 60, null));
    this.#ready.promise.then(answer, answer);
  }

  // --- On, off, new identity ---------------------------------------------------------------------

  async enable() {
    if (this.state !== "off") {
      return;
    }
    const run = ++this.#run;
    this.#ready = Promise.withResolvers();
    this.#identity = Services.uuid.generateUUID().toString();
    this.#lock();
    proxies.registerChannelFilter(this, 0);
    this.#dropConnections();
    this.#set("starting");
    try {
      await this.#start(run);
    } catch (e) {
      console.error(e);
      if (run === this.#run) {
        this.#fail();
      }
    }
  }

  disable() {
    if (this.state === "off") {
      return;
    }
    this.#run++;
    this.#port = NOWHERE;
    this.#ready.resolve();
    this.#kill();
    proxies.unregisterChannelFilter(this);
    this.#unlock();
    this.#dropConnections();
    this.#set("off");
  }

  /** New circuits, so new addresses. The caller also closes the tabs and clears what sites stored. */
  newIdentity() {
    this.#identity = Services.uuid.generateUUID().toString();
    this.#dropConnections();
  }

  async #start(run) {
    const program = Services.dirsvc.get("GreD", Ci.nsIFile);
    program.append("tor");
    program.append("tor.exe");
    const folder = Services.dirsvc.get("ProfD", Ci.nsIFile).parent; // the session folder, erased on close
    folder.append("tor");
    const none = PathUtils.join(folder.path, "none");
    const process = await lazy.Subprocess.call({
      command: program.path,
      stderr: "stdout", // without a valid error output, Tor stops at once
      arguments: [
        "--ignore-missing-torrc", "-f", none, "--defaults-torrc", none,
        "--DataDirectory", folder.path,
        "--SocksPort", `${HOST}:auto`,
        "--ClientOnly", "1",
        "--AvoidDiskWrites", "1",
        "--DormantCanceledByStartup", "1",
        "--Log", "notice stdout",
        "--__OwningControllerProcess", String(Services.appinfo.processID),
      ],
    });
    if (run !== this.#run) {
      process.kill(0);
      return;
    }
    this.#process = process;
    const late = Promise.withResolvers();
    const timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    timer.initWithCallback(() => late.reject(new Error("Tor: no connection")), CONNECT_TIMEOUT, Ci.nsITimer.TYPE_ONE_SHOT);
    try {
      await Promise.race([this.#connected(process), late.promise]);
    } finally {
      timer.cancel();
    }
    if (run !== this.#run) {
      return;
    }
    write(defaults, "network.proxy.socks_port", this.#port);
    this.#set("on", 100);
    this.#ready.resolve();
    process.exitPromise.then(() => run === this.#run && this.#fail());
  }

  /** Follows Tor's log until it says that it is connected, then keeps emptying it. */
  async #connected(process) {
    let text = "";
    let port = 0;
    for (;;) {
      const chunk = await process.stdout.readString();
      if (!chunk) {
        throw new Error(`Tor: stopped while connecting\n${text.slice(-1000)}`);
      }
      text = (text + chunk).slice(-20000);
      port ||= Number(text.match(/Opened Socks listener connection \(ready\) on 127\.0\.0\.1:(\d+)/)?.[1] ?? 0);
      const progress = Number([...text.matchAll(/Bootstrapped (\d+)%/g)].at(-1)?.[1] ?? 0);
      if (port && progress === 100) {
        this.#port = port;
        this.#drain(process);
        return;
      }
      if (progress > this.progress && process === this.#process) {
        this.#set("starting", progress);
      }
    }
  }

  async #drain(process) {
    try {
      while (await process.stdout.readString()) {
        // A full pipe would block Tor.
      }
    } catch {
      // Closed.
    }
  }

  /** Everything stays blocked until the user switches Tor off. */
  #fail() {
    this.#run++;
    this.#port = NOWHERE;
    write(defaults, "network.proxy.socks_port", NOWHERE);
    this.#kill();
    this.#dropConnections();
    this.#ready.resolve();
    this.#set("error");
  }

  #kill() {
    this.#process?.kill(0);
    this.#process = null;
  }

  quit() {
    this.#run++;
    this.#kill();
  }

  #lock() {
    this.#saved = new Map();
    for (const [name, value] of Object.entries(LOCKED)) {
      this.#saved.set(name, read(defaults, name));
      write(defaults, name, value);
      prefs.lockPref(name);
    }
    for (const [name, value] of Object.entries(SUGGESTED)) {
      this.#saved.set(name, read(defaults, name));
      write(defaults, name, value);
    }
  }

  #unlock() {
    for (const [name, value] of this.#saved) {
      prefs.unlockPref(name);
      if (value === undefined) {
        defaults.deleteBranch(name);
      } else {
        write(defaults, name, value);
      }
    }
  }

  /** Going offline for a moment closes every connection, including the idle ones. */
  #dropConnections() {
    Services.io.offline = true;
    Services.io.offline = false;
  }
}

export const Tor = new TorService();

Services.obs.addObserver(() => Tor.quit(), "quit-application");
