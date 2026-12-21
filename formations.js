/* Formacje i nastawienia wyciągnięte z Kariery Menedżera */
module.exports = {
  formations: ["4-3-3","4-4-2","4-2-3-1","4-1-4-1","4-3-2-1","4-4-1-1","3-4-2-1","3-5-2","5-3-2","5-4-1"],
  mentalities: [
    { id: "defensive", label: "Defensywne" },
    { id: "balanced",  label: "Zrównoważone" },
    { id: "offensive", label: "Ofensywne" }
  ],
  matchModes: [
    { id: "quick", label: "Szybki wynik" },
    { id: "live",  label: "Symulacja na żywo" }
  ],
  pressure: [
    { id: "low",     label: "Niski pressing" },
    { id: "mid",     label: "Średni pressing" },
    { id: "high",    label: "Wysoki pressing" }
  ],
  defLine: [
    { id: "low",  label: "Niska linia obrony" },
    { id: "mid",  label: "Średnia linia obrony" },
    { id: "high", label: "Wysoka linia obrony" }
  ],
  styles: [
    { id: "normal",   label: "Normalny" },
    { id: "tikitaka", label: "Tiki-taka" },
    { id: "bus",      label: "Autobus w polu karnym" },
    { id: "poss",     label: "Gra posiadaniem" }
  ]
};
