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
- Na blízké odjezdy upozorní živé odpočítávání prvního spoje; jasně rozlišuje časy z jízdního řádu a z živého zdroje.
- Velká písma a přehledné odjezdy na desktopu i mobilu; našeptávač se přizpůsobí šířce vstupního pole a slučuje opakované výsledky.
- Animovaná ilustrace vlaku, autobusu, tramvaje a pěšího úseku.
- Automatický sezónní vzhled (jaro, léto, podzim, zima) s jemnou dekorativní animací.
- Zrušené spoje se nenabízejí jako použitelné možnosti.

## Oficiální živé přehledy
- IREDO: https://tabule.oredo.cz/idspublic/ – oficiální živá tabule odjezdů, zpoždění a poloh spojů.
- PID: https://mapa.pid.cz/ – oficiální mapa vozidel PID.
- Otevření těchto přehledů nevyžaduje v aplikaci žádný API klíč. Spojiq nepředstírá, že tato externí data samo stahuje.

## Poloha a docházka
Spojiq získá polohu jen po výslovném stisknutí tlačítka a potvrzení oprávnění prohlížečem. Reverse geocoding se pokusí určit adresu. Pokud služba adresu nevrátí, aplikace stále může použít přesné GPS souřadnice.

Při plánování z adresy nebo GPS se předává souřadnice do MOTIS spolu s poloměrem hledání zastávek a limitem pěšího úseku. Při výběru konkrétní zastávky se místo souřadnice předá přímo její ID.

## Živá data a zdroje
Plánování a geokódování zastávek zajišťuje Transitous/MOTIS. Adresní záložní našeptávač používá Photon a Open-Meteo. Zpoždění a zrušení se zobrazí pouze tehdy, když je konkrétní datový zdroj poskytuje.

### IREDO
IREDO je dostupné přímo přes oficiální živou tabuli. Veřejně dokumentované API pro přímé přebírání živých údajů do třetích aplikací nebylo ověřeno; Spojiq proto používá přímý odkaz na oficiální službu, nikoli nezdokumentované interní rozhraní.

## Jízdní řády
GitHub Actions kontrolují české jízdní řády každý den dopoledne a večer. Nový archiv se ověří a uloží do GitHub Releases.

## Vydání
- **v1.6.0** – větší desktopové i mobilní písmo, deduplikace našeptávače, animace vozidel a chůze, čtyři automatická sezónní témata a odstranění API klíče odkazů na klíče a externí srovnávače
- **v1.4.0** – přívětivější mobilní GUI, blízké zastávky podle polohy, chytrá shoda názvů, poslední místa a mapa skutečných autobusů PID
- **v1.3.0** – kompletní nové rozhraní, skutečné vyhledávání zastávek, GPS/adresní poloha a všechny mezilehlé zastávky
- **v1.2.0** – zrušené spoje, pěší GPS navigace, živá obnova a filtry dopravy
- **v1.1.2** – spolehlivější našeptávač
- **v1.1.1** – oprava našeptávače
- **v1.1.0** – hledání podle obce

Spojiq je nezávislý projekt, ne oficiální aplikace dopravce.
