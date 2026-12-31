<p align="center"><img src="gecko/amnesic/content/logo-icon.png" width="64" alt=""></p>

# The Amnesic Browser

[Français](README.fr.md)

A privacy browser for Windows that forgets your browsing when you close it. It runs on Gecko, the engine of Firefox ESR,
with its own interface and a small launcher written in Rust.

## Features

- **Forgets everything:** history, cookies, cache and site data stay in memory. The temporary session folder (engine
  settings and ad blocker) is overwritten and deleted on close, or at the next start after a crash.
- **Tor built in:** one switch sends the whole browser through Tor, with a separate circuit for each site. If Tor stops,
  pages stop loading instead of falling back to your real IP address. *New identity* closes tabs, clears site data and
  changes your address.
- **Ad and tracker blocker:** uBlock Origin is included and on from the first page.
- **Harder to fingerprint:** Firefox's fingerprinting resistance is on and WebRTC is off. Pages fill the window; an optional switch, on by default with Tor, adds margins that hide the window size.
- **Safer connections:** HTTPS-only mode and encrypted DNS (Cloudflare, under its privacy agreement with Mozilla). Mozilla telemetry is off.
- **Simple settings:** a page of switches, plus a searchable list of every engine preference, like `about:config`.
- **Seven interface languages:** English, French, Spanish, Russian, Arabic, Italian and German. The settings page is in
  English and French.

## Install

Download `TheAmnesicBrowser-Setup.exe` from [Releases](../../releases). It needs 64-bit Windows 10 or 11 and no
administrator rights. The installer is not signed, so Windows SmartScreen may show a warning.

## Good to know

- Tor is off by default, and sites then see your real IP address. Use the *(Tor)* shortcut to have it on from the start.
- With Tor, browsing is slower and some sites ask for a captcha or an account. YouTube often does.
- Files you download stay on your disk, and Windows itself (page file, system logs) may show that the program was run.
- There are no automatic updates: install new releases to get engine security fixes.
- This is not Tor Browser. If your safety depends on anonymity, use [Tor Browser](https://www.torproject.org).

## Build

You need [Rust](https://rustup.rs) and the Visual Studio C++ build tools.

```powershell
.\assembler.ps1 -Dest C:\TheAmnesicBrowser -Installer C:\TheAmnesicBrowser-Setup.exe
```

The script downloads Firefox ESR, uBlock Origin and Tor from their official sites, checks their SHA-256 checksums, builds
the launcher and assembles everything.

## Third-party software

Firefox ESR (MPL-2.0), uBlock Origin (GPL-3.0) and Tor (BSD-3-Clause) keep their own licenses: see
[THIRD-PARTY.md](THIRD-PARTY.md). This project is not affiliated with or endorsed by Mozilla or the Tor Project.
