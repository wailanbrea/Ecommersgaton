(() => {
  const banner = document.querySelector("[data-store-season]");
  if (!banner) return;

  const formatter = new Intl.DateTimeFormat("en", {
    timeZone: "America/Santo_Domingo",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  });
  const nameEl = banner.querySelector("[data-season-name]");
  const countdownEl = banner.querySelector("[data-season-countdown]");
  const customDate = Date.parse(`${banner.dataset.seasonDate}T00:00:00Z`);
  const lastSunday = (year, nextMonth) => {
    const end = new Date(Date.UTC(year, nextMonth, 0));
    end.setUTCDate(end.getUTCDate() - end.getUTCDay());
    return end.getTime();
  };
  function update(now = new Date()) {
    const date = Object.fromEntries(formatter.formatToParts(now).map(({ type, value }) => [type, Number(value)]));
    const today = Date.UTC(date.year, date.month - 1, date.day);
    const seasons = [date.year, date.year + 1].flatMap((year) => [
      ["San Valentín", Date.UTC(year, 1, 14)],
      ["Día de las Madres", lastSunday(year, 5)],
      ["Día de los Padres", lastSunday(year, 7)],
      ["Navidad", Date.UTC(year, 11, 25)],
    ]);
    const [name, startsAt] = customDate >= today && banner.dataset.seasonTitle
      ? [banner.dataset.seasonTitle, customDate]
      : seasons.find(([, startsAt]) => startsAt >= today);
    const days = (startsAt - today) / 86400000;
    nameEl.textContent = name;
    countdownEl.textContent = days === 0 ? "Es hoy." : days === 1 ? "Falta 1 día." : `Faltan ${days} días.`;
    banner.hidden = false;
  }

  update();
  setInterval(update, 30000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) update();
  });
})();
