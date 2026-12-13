(() => {
  const MAX_PER_FILTER = 8;

  document.addEventListener("click", (event) => {
    const toggle = event.target.closest("[data-desc-toggle]");
    if (!toggle) return;
    event.preventDefault();
    event.stopPropagation();
    const desc = toggle.nextElementSibling;
    if (!desc) return;
    const isOpen = toggle.getAttribute("aria-expanded") === "true";
    toggle.setAttribute("aria-expanded", isOpen ? "false" : "true");
    desc.hidden = isOpen;
  });

  const filters = document.querySelector("[data-jewelry-filters]");
  if (!filters) return;

  const section = filters.closest("section");
  const cards = [...section.querySelectorAll("[data-jewelry-categories]")];
  const choices = [...filters.querySelectorAll("[data-jewelry-filter]")];
  const catalog = section.querySelector("[data-jewelry-catalog]");
  const empty = section.querySelector("[data-jewelry-empty]");

  function applyFilter(category) {
    let shown = 0;
    for (const card of cards) {
      const catIds = (card.dataset.jewelryCategories || "").split(" ").filter(Boolean);
      const matches = !category || catIds.includes(category);
      if (matches && shown < MAX_PER_FILTER) {
        card.hidden = false;
        shown += 1;
      } else {
        card.hidden = true;
      }
    }
    if (empty) empty.hidden = shown > 0;
  }

  filters.addEventListener("click", (event) => {
    const choice = event.target.closest("[data-jewelry-filter]");
    if (!choice || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();

    const category = choice.dataset.jewelryFilter || "";
    applyFilter(category);

    for (const item of choices) {
      if (item === choice) item.setAttribute("aria-current", "true");
      else item.removeAttribute("aria-current");
    }
    if (catalog) catalog.href = choice.href;
  });
})();
