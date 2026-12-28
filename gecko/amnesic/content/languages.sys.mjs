// Interface languages. Language packs are Mozilla's own, stored next to the engine.

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AddonManager: "resource://gre/modules/AddonManager.sys.mjs",
});

const LOCALES = { en: "en-US", fr: "fr", es: "es-ES", ru: "ru", ar: "ar", it: "it", de: "de" };

export const LANGUAGES = Object.keys(LOCALES);

export function currentLanguage() {
  const lang = Services.locale.appLocaleAsBCP47.split("-")[0];
  return lang in LOCALES ? lang : "en";
}

/** Switches our interface and Gecko's own menus and messages. */
export async function selectLanguage(lang) {
  const code = LOCALES[lang];
  if (!Services.locale.availableLocales.includes(code)) {
    const file = Services.dirsvc.get("GreD", Ci.nsIFile);
    for (const part of ["amnesic", "languages", `langpack-${code}@firefox.mozilla.org.xpi`]) {
      file.append(part);
    }
    await (await lazy.AddonManager.getInstallForFile(file)).install();
  }
  Services.locale.requestedLocales = [code];
}
