(() => {
  const banner = document.querySelector("[data-store-season]");
  if (!banner) return;

  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "America/Santo_Domingo",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts();
  const date = Object.fromEntries(parts.map(({ type, value }) => [type, Number(value)]));
  const today = Date.UTC(date.year, date.month - 1, date.day);
  const lastSunday = (year, nextMonth) => {
    const end = new Date(Date.UTC(year, nextMonth, 0));
    end.setUTCDate(end.getUTCDate() - end.getUTCDay());
    return end.getTime();
  };
  const seasons = [date.year, date.year + 1].flatMap((year) => [
    ["San Valentín", Date.UTC(year, 1, 14)],
    ["Día de las Madres", lastSunday(year, 5)],
    ["Día de los Padres", lastSunday(year, 7)],
    ["Navidad", Date.UTC(year, 11, 25)],
  ]);
  const [name, startsAt] = seasons.find(([, startsAt]) => startsAt >= today);
  const days = (startsAt - today) / 86400000;
  const countdown = days === 0 ? "Es hoy." : days === 1 ? "Falta 1 día." : `Faltan ${days} días.`;

  banner.querySelector("[data-season-name]").textContent = name;
  banner.querySelector("[data-season-description]").textContent =
    `${countdown} Pide con tiempo y confirma tu fecha de entrega por WhatsApp.`;
  banner.hidden = false;
})();
