# SpojIQ

Najdi spojení po celé ČR. Stačí zadat město nebo vesnici – SpojIQ najde zastávky v okolí a ukáže cestu vlakem, autobusem i MHD.

**Vyzkoušej:** https://odds-and-routes.github.io/spojiq/

## Co umí

- hledání podle města nebo obce
- vlaky, regionální a dálkové autobusy i MHD
- přestupy, časy, zastávky a dopravce v detailu cesty
- zpoždění, pokud je dopravní zdroj poskytuje
- oblíbená spojení, historie a export do kalendáře
- funguje na mobilu i počítači

## Jízdní řády

GitHub Actions kontrolují české jízdní řády každý den dopoledne a večer. Nový archiv se uloží na GitHubu, ověří se jeho platnost a web se aktualizuje. Velký archiv se nestahuje při každém otevření stránky.

Plánování spojů zajišťuje Transitous/MOTIS, našeptávání obcí Photon.

## Vývoj

- **v1.1.0** – hledání podle obce, lepší přestupy a mobilní zobrazení
- **v1.0.0** – první verze vyhledávače

SpojIQ je nezávislý projekt, ne oficiální aplikace dopravce ani IDOSu.