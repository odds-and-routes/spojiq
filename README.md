# SpojIQ

Responzivní český plánovač veřejné dopravy pro GitHub Pages. Cestu zadáváš jako město nebo vesnici – přesnou zastávku znát nemusíš.

## Funkce

- Našeptávání měst a obcí v Česku přes Photon.
- Plánování vlaků, autobusů a městské dopravy přes Transitous / MOTIS.
- Vyhledání okolních zastávek podle souřadnic obce.
- Odjezd v zadaný čas nebo příjezd nejpozději v zadaný čas.
- Nastavení limitu přestupů, minimální rezervy, časového okna a okruhu docházky.
- Detail úseků, dopravců, linek, nástupišť a mezilehlých zastávek, pokud je zdroj vrací.
- Zobrazení zpoždění a zrušení pouze tehdy, když jsou skutečně dostupné v provozních datech.
- Rozlišení skutečného přestupu od pokračování stejným vozidlem.
- Lokální historie ručně uložených pozorování zpoždění, export CSV a export cesty do kalendáře.
- PWA a základní offline cache uživatelského rozhraní.

## Architektura a jízdní řády

Samotné plánování tras počítá veřejná služba Transitous / MOTIS. Geokódování a našeptávání zajišťuje Photon. Prohlížeč posílá dotaz na plánování teprve poté, co uživatel cestu odešle.

Workflow GitHub Actions dvakrát denně kontroluje veřejné vydání českých GTFS dat v repozitáři [tangero/jizdni-rady-czech-republic](https://github.com/tangero/jizdni-rady-czech-republic):

- 10:15 UTC a 19:15 UTC (večerní kontrola odpovídá 20:15 v českém zimním čase a 21:15 v letním čase).
- Pokud se vydání nezměnilo, velký ZIP znovu nestahuje.
- Při novém vydání stáhne archiv, ověří strukturu a spočítá zastávky, linky, dopravce a jízdy.
- Vyhodnocuje kalendáře a aktivní spoje na následujících 14 dní.
- Udržuje jeden aktuální archiv v GitHub Release `schedules-current`.
- Aktualizuje malý stavový soubor `data/schedule-status.json` a publikuje web.

Návštěvníci nestahují celý GTFS archiv při každém otevření webu. Zrcadlený archiv na GitHubu slouží k archivaci a kontrole platnosti; samotný router používá vlastní datové vydání Transitous. Oba zdroje proto nemusí být v každém okamžiku bitově totožné.

## Nasazení

Projekt se publikuje pomocí workflow `.github/workflows/pages-and-timetable.yml` a GitHub Pages. Zdroj publikování musí být v **Settings → Pages → Build and deployment → GitHub Actions**. Workflow potřebuje oprávnění `contents: write`, `pages: write` a `id-token: write`.

Veřejná adresa projektu: https://odds-and-routes.github.io/spojiq/

## Limity a transparentnost

Transitous a Photon jsou veřejné komunitní služby bez záruky nepřetržité dostupnosti. Pokrytí, živá zpoždění a zrušení závisí na zdrojích třetích stran. Když živý údaj chybí, aplikace ho nevymýšlí a zobrazí plánovaný čas.

Historie zpoždění je dobrovolně vytvářená v místním úložišti konkrétního prohlížeče. Nejde o oficiální archiv dopravce a automaticky se nesynchronizuje mezi zařízeními. U BusLine se zobrazí zpoždění pouze tehdy, pokud ho poskytne použitý realtime feed; aplikace nemá potvrzený přístup k internímu dispečerskému archivu.

Projekt není oficiální aplikací dopravce ani IDOSu.