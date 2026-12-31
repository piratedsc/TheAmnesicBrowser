[English](README.md)

# The Amnesic Browser 2 (Rust + Gecko)

Un lanceur en Rust, le moteur Gecko de Firefox ESR, et l'interface de la version précédente.

## Installer

Télécharger `TheAmnesicBrowser-Setup.exe` dans les *Releases*. Windows 10 ou 11, 64 bits. L'installation se fait pour le
compte Windows en cours, sans droits administrateur. L'installateur n'est pas signé : Windows SmartScreen peut afficher
un avertissement.

## Construire

Il faut [Rust](https://rustup.rs) et les outils C++ de Visual Studio.

```powershell
.\assembler.ps1 -Dest C:\TheAmnesicBrowser -Installer C:\TheAmnesicBrowser-Setup.exe
```

Le script télécharge Firefox ESR et le bloqueur de pubs chez Mozilla, et Tor chez torproject.org. Il vérifie leurs
empreintes SHA-256 et la signature de Firefox, compile le lanceur et assemble le tout. Firefox n'est pas installé, seulement décompressé.

**Mises à jour de sécurité :** la mise à jour automatique est coupée. Pour passer à la dernière version de Gecko,
supprimer `%LOCALAPPDATA%\amnesic-build` puis relancer le script (environ une fois par mois).

## Organisation

| Fichier | Rôle |
| --- | --- |
| `src/main.rs`, `job.rs` | démarre Gecko et attend la fin de tous ses processus |
| `src/session.rs` | dossier de session : création, écrasement, suppression, restes d'un plantage |
| `src/registry.rs` | efface du registre Windows ce que Gecko y note sur cette copie |
| `src/setup.rs` | installateur et désinstallateur |
| `src/taskbar.rs` | nom et icône dans la barre des tâches |
| `gecko/amnesic.cfg` | réglages par défaut et réglages verrouillés |
| `gecko/policies.json` | politiques Firefox (télémétrie, moteurs de recherche, bloqueur de pubs) |
| `gecko/amnesic/content/ui/` | l'interface : HTML, CSS, textes en 7 langues |
| `gecko/amnesic/content/window.sys.mjs` | relie l'interface aux onglets de Gecko |
| `gecko/amnesic/content/tor.sys.mjs` | Tor : démarrage, coupure de sécurité, nouvelle identité |
| `gecko/amnesic/content/{home,settings}.*` | pages `about:accueil` et `about:reglages` |

## Bloqueur de pubs

C'est uBlock Origin, livré avec le moteur et actif dès la première page. Il n'a ni bouton ni page : on le coupe dans
Réglages. On ne peut pas ajouter d'autres extensions.

## Anonymat et sécurité (`gecko/amnesic.cfg`)

Actifs dès le départ : résistance à l'empreinte de Firefox (celle de Tor Browser : heure UTC, canvas brouillé),
WebRTC coupé, DNS chiffré (Cloudflare) sans repli, HTTPS uniquement, cookies isolés par site, télémétrie coupée, DRM coupé.
Les pages remplissent la fenêtre ; les marges qui cachent sa taille s'activent dans Réglages, ou toutes seules avec Tor. Sans Tor, l'adresse IP reste visible des sites.

## Tor (`gecko/amnesic/content/tor.sys.mjs`)

On l'active dans Réglages, ou dès le départ avec `TheAmnesicBrowser-Tor.exe` (le même programme : seul son nom change).

- Tout le trafic du navigateur passe par `engine/tor/tor.exe`, noms de domaine compris. Un circuit par site.
- Dès l'activation, les réglages réseau sont verrouillés et les pages attendent la connexion. Si Tor s'arrête, rien ne
  se charge : jamais de retour discret à la connexion normale.
- « Nouvelle identité » ferme les onglets, efface les données des sites et prend de nouveaux circuits.
- Les données de Tor sont dans le dossier de session, effacé à la fermeture.

Ce n'est pas Tor Browser : l'empreinte du navigateur reste différente de la sienne. Pour un risque grave, utiliser
Tor Browser. Les ponts (contre le blocage de Tor) ne sont pas gérés.

## Ce qui touche le disque

Historique, cookies, cache, stockage des sites et recherches restent en mémoire vive. Gecko a quand même besoin d'un
dossier pour ses réglages et le bloqueur de pubs : il est dans `%TEMP%\TheAmnesicBrowser\session-…`, puis il est
écrasé et supprimé à la fermeture, ou au lancement suivant après un plantage.

Restent hors de portée du programme : le fichier d'échange de Windows (pagefile, hibernation), Prefetch et les autres
journaux de Windows, qui peuvent montrer que le navigateur a été lancé, et les fichiers que l'on télécharge soi-même.

## Licences

Firefox (MPL-2.0), uBlock Origin (GPL-3.0) et Tor (`engine/tor/LICENSE.txt`) gardent leurs licences : voir
[THIRD-PARTY.md](THIRD-PARTY.md). « Firefox » est une marque de
Mozilla : une diffusion publique de ce moteur modifié doit respecter ses règles sur les marques.
