# Spojiq

Spojiq je nezávislý plánovač veřejné dopravy v České republice.

**Web:** https://spojiq.pages.dev/

## Vyhledávání
- Našeptávač adres, obcí, míst a konkrétních zastávek s přesnější prioritou přesné shody názvu.
- Vybraná zastávka se plánovači předává přímo jejím ID.
- Tlačítko Moje poloha na začátku i v cíli; GPS se převádí na adresu přes reverse geocoding.
- Automatický seznam nejbližších zastávek v okolí vybraného místa nebo GPS.
- Historie posledních míst uložená pouze v prohlížeči; GPS poloha se do historie neukládá.
- Plánování od GPS souřadnic k okolním zastávkám s pěší částí na začátku nebo na konci.
- Nastavení dosahu docházky, času, přestupů a minimální rezervy.
- Filtry vlaků, autobusů a MHD.

## Výsledky
- Celý seznam zastávek každého spoje je zobrazen přímo v kartě cesty.
- Samostatný blok pro každý spoj včetně dopravce, linky a směru.
- Plánované i dostupné skutečné časy, nástupiště a informace o zpoždění.
- Přestupy rozdělené na čas mezi spoji, pěší přesun a volnou rezervu.
- Pěší úseky s možností otevřít navigaci přes aktuální GPS.
- Automatické obnovení dostupných živých údajů každé 3 minuty.
- Zrušené spoje se nenabízejí jako použitelné možnosti.

## Mapa skutečných poloh autobusů
Mapa používá oficiální Golemio Vehicle Positions API pro autobusy a regionální autobusy PID. Zobrazuje poslední skutečně nahlášenou GPS polohu vozidla, zpoždění a směr, pokud jsou v datech přítomné.

K aktivaci je třeba bezplatný Golemio API klíč: https://api.golemio.cz/api-keys. Klíč se ukládá jen do lokálního úložiště prohlížeče a aplikace jej posílá přímo Golemio API. Mapa se automaticky obnovuje každých 30 sekund, když je zapnuté automatické obnovování a stránka je otevřená.

Mapa pokrývá vozidla PID. Nezobrazuje živé polohy autobusů mimo PID. Transitous/MOTIS, který zajišťuje plánování cest, poskytuje zpoždění a výstrahy, ale zatím nepodporuje GTFS Realtime Vehicle Positions.

## Poloha a docházka
Spojiq získá polohu jen po výslovném stisknutí tlačítka a potvrzení oprávnění prohlížečem. Reverse geocoding se pokusí určit adresu. Pokud služba adresu nevrátí, aplikace stále může použít přesné GPS souřadnice.

Při plánování z adresy nebo GPS se předává souřadnice do MOTIS spolu s poloměrem hledání zastávek a limitem pěšího úseku. Při výběru konkrétní zastávky se místo souřadnice předá přímo její ID.

## Živá data a zdroje
Plánování a geokódování zastávek zajišťuje Transitous/MOTIS. Adresní záložní našeptávač používá Photon a Open-Meteo. Zpoždění a zrušení se zobrazí pouze tehdy, když je konkrétní datový zdroj poskytuje.

## Jízdní řády
GitHub Actions kontrolují české jízdní řády každý den dopoledne a večer. Nový archiv se ověří a uloží do GitHub Releases.

## Vydání
- **v1.4.0** – přívětivější mobilní GUI, blízké zastávky podle polohy, chytrá shoda názvů, poslední místa a mapa skutečných autobusů PID
- **v1.3.0** – kompletní nové rozhraní, skutečné vyhledávání zastávek, GPS/adresní poloha a všechny mezilehlé zastávky
- **v1.2.0** – zrušené spoje, pěší GPS navigace, živá obnova a filtry dopravy
- **v1.1.2** – spolehlivější našeptávač
- **v1.1.1** – oprava našeptávače
- **v1.1.0** – hledání podle obce

Spojiq je nezávislý projekt, ne oficiální aplikace dopravce ani IDOSu.
