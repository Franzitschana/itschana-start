(function () {
  "use strict";

  const section = document.getElementById("medienwelt-tagesenergie");
  const calendar = window.ItschanaCalendar;
  const title = document.getElementById("medienwelt-tagesenergie-kin");
  const details = document.getElementById("medienwelt-tagesenergie-daten");
  const image = document.getElementById("medienwelt-tagesbild");
  const link = document.getElementById("medienwelt-tagesraum-link");
  const vienna = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Vienna", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", hourCycle: "h23"
  });
  const dateLabel = new Intl.DateTimeFormat("de-AT", { dateStyle: "long" });
  let calendarData;
  let revision = 0;

  async function refresh() {
    const currentRevision = ++revision;
    const parts = Object.fromEntries(vienna.formatToParts(new Date())
      .map(({ type, value }) => [type, Number(value)]));
    const date = calendar.today(new Date(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute));
    const iso = calendar.isoFromDate(date);
    link.href = "tageszeitraum.html?date=" + iso;
    if (image.dataset.date !== iso) {
      image.hidden = true;
      image.removeAttribute("src");
    }

    try {
      if (!calendarData) {
        const response = await fetch("data/itschana-flh.json");
        if (!response.ok) throw new Error("Kalenderdaten fehlen.");
        calendarData = await response.json();
      }
      if (currentRevision !== revision) return;
      const number = calendar.kinForDate(date);
      const kin = calendarData.kins.find(entry => entry.number === number);
      const tone = calendarData.tones.find(entry => entry.number === kin.toneNumber);
      const wave = calendarData.figures.find(entry => entry.number === kin.waveFigureNumber);
      title.textContent = "KIN " + number + " · " + kin.name;
      details.textContent = dateLabel.format(date) + " · Ton " + tone.number + " · " + tone.keyword + " · Welle " + wave.name;

      if (image.dataset.date === iso && !image.hidden) return;
      const publishedImage = "https://raw.githubusercontent.com/Franzitschana/itschana-start/main/data/medienwelt-tagesbild.json";
      const response = await fetch(publishedImage, { cache: "no-cache" });
      if (!response.ok) return;
      const result = await response.json();
      if (currentRevision !== revision || result.date !== iso ||
          !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(result.image)) return;
      image.alt = "Itschana-Tagesbild zu KIN " + number + " · " + kin.name;
      image.src = result.image;
      image.dataset.date = iso;
      image.hidden = false;
    } catch (error) {
      if (currentRevision === revision && !calendarData) {
        title.textContent = "Die Tagesdaten sind gerade nicht verfügbar.";
      }
    }
  }

  if (section && calendar) {
    refresh();
    window.setInterval(refresh, 60_000);
  }
})();
