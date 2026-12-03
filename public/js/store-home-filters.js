(() => {
  const filters = document.querySelector("[data-jewelry-filters]");
  if (!filters) return;

  const section = filters.closest("section");
  const cards = [...section.querySelectorAll("[data-jewelry-categories]")];
  const choices = [...filters.querySelectorAll("[data-jewelry-filter]")];
  const catalog = section.querySelector("[data-jewelry-catalog]");
  const empty = section.querySelector("[data-jewelry-empty]");

  filters.addEventListener("click", (event) => {
    const choice = event.target.closest("[data-jewelry-filter]");
    if (!choice || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();

    const category = choice.dataset.jewelryFilter;
    for (const card of cards) {
      card.hidden = Boolean(category && !card.dataset.jewelryCategories.split(" ").includes(category));
    }
    for (const item of choices) {
      if (item === choice) item.setAttribute("aria-current", "true");
      else item.removeAttribute("aria-current");
    }
    empty.hidden = cards.some((card) => !card.hidden);
    catalog.href = choice.href;
  });
})();
