# Spojovací server pro Bowling Online

Tento balíček obsahuje pouze server a metadata jeho závislosti. Neobsahuje grafiku hry, zvuky, uložené partie, profilovky ani přístupové údaje.

## Nasazení na Render
1. Vlož soubory z této složky do kořene nového repozitáře GitHub/GitLab.
2. V Renderu zvol Web Services → New Web Service a tento repozitář.
3. Název: bowling-relay; Runtime: Node; Root Directory: ponechat prázdné.
4. Build Command: `npm ci --omit=dev --ignore-scripts`
5. Start Command: `node server.mjs`
6. Instance Type: Free. Health Check Path: `/health`.
7. Po úspěšném nasazení se do hry zadá `wss://SKUTECNY-NAZEV-SLUZBY.onrender.com/ws` podle adresy přidělené Renderem.

Soubor render.yaml nabízí stejnou konfiguraci pro Blueprint. Nepotřebujeme databázi ani žádné API klíče. PORT přiděluje hosting automaticky.

Hráči potřebují pouze hru, přezdívku a kód místnosti. Účet hostingu a repozitář spravuje pouze provozovatel.

## Omezení
Restart serveru ukončí rozehrané místnosti. Krátký výpadek jednoho hráče má 60sekundovou lhůtu pro návrat. Fyziku a skóre počítá hostitelský hráč; server tedy neposkytuje ochranu proti úmyslnému podvádění hostitele. Hra zatím není nasazená veřejně.

Závislost ws 8.23.1 je pevně uvedená v package-lock.json včetně SHA-512. Její MIT licence je v LICENSE-ws.txt.
