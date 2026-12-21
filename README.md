# Kariera Menedżera — multiplayer online

Komplet plików do postawienia gry na serwerze. Kolejka rusza dopiero, gdy **wszyscy gracze** wybiorą klub i dadzą „Gotowy". Pokój mieści do 8 osób.

## Co jest w paczce

```
multiplayer/
├── package.json            lista zależności i komenda startowa
├── server.js               serwer: pokoje, kody, liga, kluby, gotowość, transfery
├── leagues.js              12 krajów, 17 lig, 312 klubów (wyciągnięte z gry)
├── formations.js           formacje, nastawienia, tryby meczu, style
├── README.md               ten plik
└── public/
    ├── index.html          lobby: pokój, kod, wybór ligi i klubu, czat
    └── menedzer.html       twoja gra
```

Serwer udostępnia:
- `http://adres/` → lobby
- `http://adres/gra` → gra

## Uruchomienie lokalne (test)

W terminalu, w folderze `multiplayer`:

```
npm install
node server.js
```

Otwórz `http://localhost:8080`. Jeden gracz tworzy pokój, reszta wchodzi kodem.

## Wrzucenie na hosting (żeby działało bez twojego komputera)

1. Załóż konto na GitHubie i utwórz nowe repozytorium.
2. Wrzuć do niego całą zawartość folderu `multiplayer` (package.json, server.js, folder public razem z index.html i menedzer.html).
3. Załóż konto na **Render** albo **Railway** i wybierz „New Web Service" / „Deploy from GitHub", wskazując to repozytorium.
4. Ustawienia, jeśli hosting o nie pyta:
   - Build Command: `npm install`
   - Start Command: `node server.js`
5. Hosting sam przydzieli port — serwer bierze go ze zmiennej `PORT`, więc nic nie zmieniasz.
6. Po wdrożeniu dostaniesz stały adres, np. `https://twoja-nazwa.onrender.com`. Ten adres wysyłasz kolegom.

Klient sam wybiera `ws://` lokalnie i `wss://` na hostingu, więc połączenie działa w obu przypadkach bez zmian w kodzie.

## Jak się gra

1. Host otwiera adres, wpisuje nick, klika **Utwórz pokój** i dostaje 5-znakowy kod.
2. Reszta wpisuje nick i kod, klika **Dołącz kodem**.
3. **Host wybiera kraj i ligę** (np. Polska → Ekstraklasa) i klika „Ustaw tę ligę dla pokoju". Wszyscy w pokoju grają w tej samej lidze. Zmiana ligi czyści wybory klubów.
4. Każdy klika swój klub z listy — kluby już zajęte są zablokowane i podpisane nickiem prowadzącego.
5. Każdy ustawia formację, nastawienie, tryb meczu, linię obrony i styl gry — zapisują się same.
6. Każdy klika **Gotowy**. Serwer startuje kolejkę, gdy wszyscy mają klub, ustawienia i gotowość, i jest was co najmniej dwóch.
5. Grę otwiera się przyciskiem **Otwórz grę w nowej karcie** (adres `/gra`). Lobby zostaje otwarte w drugiej karcie, żeby dawać gotowość.
6. Transfer między graczami: gracz wysyła ofertę, drugi dostaje okno z pytaniem i odpowiada.

## Ważne ograniczenie

W tej wersji **każdy gracz gra swoją karierę w tej samej lidze**, ale wyniki liczy jego własna przeglądarka. Serwer pilnuje, kto prowadzi który klub, i czeka z kolejką na gotowość wszystkich — nie liczy jednak meczów ani tabeli. Żeby wszyscy widzieli ten sam wynik i jedną tabelę, symulacja musi przejść na serwer; to osobny etap.



Serwer prowadzi **lobby**: pokoje, kody, graczy, kluby, gotowość, czat i transfery między graczami. Silnik meczowy (wyniki, tabela, terminarz) nadal liczy się w przeglądarce — twoja gra zapisuje stan w `localStorage` swojej karty, więc na razie każdy widzi własną symulację, a host rozsyła do pokoju tylko informację, że kolejka została rozegrana.

Żeby wszyscy widzieli **ten sam** wynik kolejki i jedną tabelę, funkcje liczące mecz trzeba przenieść do `server.js` i wysyłać wynik do wszystkich. To osobny etap pracy nad silnikiem, nie zmiana w tych plikach.

## Rozwiązywanie problemów

- **„Nie udało się połączyć z serwerem"** — server.js nie działa albo hosting nie wystartował. Sprawdź logi w panelu hostingu.
- **Rozłączono po chwili** — na darmowym planie Rendera usługa zasypia po kilkunastu minutach bez ruchu. Pierwsze wejście trwa wtedy kilka sekund.
- **Nie mogę dołączyć kodem** — kod ma 5 znaków, bez liter O i I (żeby się nie myliły). Sprawdź, czy gra już nie wystartowała w tym pokoju.
- **Kolejka nie startuje** — serwer czeka, aż host wybierze ligę, wszyscy mają klub, formację i nastawienie oraz gotowość, i aż będzie co najmniej 2 graczy.
- **Nie widzę listy klubów** — host nie wybrał jeszcze ligi. Wybór ligi widzi tylko host.
- **„Klub jest już zajęty"** — w jednej lidze jeden klub może prowadzić tylko jeden gracz.
