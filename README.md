# Spojiq

Najdi spojení po celé ČR. Stačí zadat město nebo vesnici – Spojiq najde zastávky v okolí a ukáže cestu vlakem, autobusem i MHD.

**Vyzkoušej:** https://spojiq.pages.dev/

## Co umí

- hledání podle města nebo obce a zastávek v okolí
- vlaky, regionální a dálkové autobusy i MHD
- filtry vlak / autobus / MHD; kombinované cesty se zobrazí jen při povolení všech použitých druhů dopravy
- detail zastávek, dopravců, nástupišť a přestupů
- srozumitelný rozpad přestupu na dobu mezi spoji, pěší přesun, vzdálenost (pokud ji zdroj vrátí) a zbývající rezervu
- GPS navigace pěších úseků v telefonu přes mapovou aplikaci
- automatické obnovení dostupných živých zpoždění každé 3 minuty, pokud je stránka otevřená; lze obnovit i ručně
- zrušená spojení se nenabízejí jako použitelné trasy
- výchozí čas se průběžně posouvá, dokud si uživatel nenastaví vlastní; tlačítko **Teď** jej vrátí na nejbližší odjezd
- historie vlastních pozorování zpoždění a export do CSV / kalendáře
- responzivní rozhraní pro telefon i počítač

## Živá data a omezení

Plánování spojů zajišťuje Transitous/MOTIS, našeptávání obcí Photon. Spojiq žádá plánovač o režim `REALTIME` a při otevřených výsledcích je znovu načítá. Zpoždění, predikce a zrušení se ale zobrazí jen tehdy, pokud je konkrétní dopravce nebo datový zdroj skutečně poskytuje. Bez nich se jasně označí plánovaný jízdní řád; aplikace si živá data nevymýšlí.

Navigace pěšího úseku požádá o aktuální polohu zařízení. Je potřeba povolit GPS a používat zabezpečené připojení HTTPS. Když souřadnice pěšího úseku nejsou v datech dostupné, aplikace to uvede a nenahrazuje je odhadem.

Transitous je komunitní služba provozovaná podle principu best-effort. Automatická obnova proto probíhá s rozumným intervalem a poslední výsledky zůstávají zobrazené i při dočasném výpadku zdroje.

## Jízdní řády

GitHub Actions kontrolují české jízdní řády každý den dopoledne a večer. Nový archiv se uloží na GitHubu, ověří se jeho platnost a web se aktualizuje. Velký archiv se nestahuje při každém otevření stránky.

## Vývoj

- **v1.2.0** – zrušené spoje, GPS pěší navigace, živá obnova, filtry dopravy a přehlednější přestupy
- **v1.1.2** – spolehlivější našeptávač
- **v1.1.1** – oprava našeptávače
- **v1.1.0** – hledání podle obce, lepší přestupy a mobilní zobrazení
- **v1.0.0** – první verze vyhledávače

Spojiq je nezávislý projekt, ne oficiální aplikace dopravce ani IDOSu.
