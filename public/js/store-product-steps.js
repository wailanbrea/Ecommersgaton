(() => {
  const form = document.querySelector("[data-product-steps]");
  if (!form) return;

  const panels = [...form.querySelectorAll("[data-product-step]")];
  const indicator = form.querySelector("[data-step-indicator]");
  const actions = form.querySelector("[data-step-actions]");
  const previous = form.querySelector("[data-previous-step]");
  const next = form.querySelector("[data-next-step]");
  const review = form.querySelector("[data-product-review]");
  let step = 0;

  function addReviewItem(label, value) {
    const term = document.createElement("dt");
    const description = document.createElement("dd");
    term.textContent = label;
    description.textContent = value;
    review.append(term, description);
  }

  function renderReview() {
    review.replaceChildren();
    const variantIndex = form.elements.variantIndex.value;
    const variant = variantIndex === "" ? null : form.querySelector(`#variantOptions [data-index="${CSS.escape(variantIndex)}"]`);
    if (variant) addReviewItem("Variante", variant.textContent.trim());
    form.querySelectorAll("[data-linked-variant-group]").forEach((group) => {
      const selection = group.querySelector(".active-variant");
      if (selection) addReviewItem(group.querySelector("legend").textContent, selection.textContent.trim());
    });
    form.querySelectorAll(".customization-input").forEach((input) => {
      if (!input.value.trim()) return;
      const font = input.closest(".product-customization-field").querySelector(".font-option:checked");
      addReviewItem(input.dataset.label, font ? `${input.value} · ${font.value}` : input.value);
    });
    form.querySelectorAll("input[type=file]").forEach((input) => {
      if (input.files.length) addReviewItem(input.labels[0].textContent.trim(), input.files[0].name);
    });
    if (!review.children.length) addReviewItem("Personalización", "Sin cambios");
  }

  function showStep(index, moveFocus = true) {
    step = index;
    if (step === 1) renderReview();
    panels.forEach((panel, panelIndex) => { panel.hidden = panelIndex !== step; });
    [...indicator.children].forEach((item, itemIndex) => {
      if (itemIndex === step) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    });
    previous.hidden = step === 0;
    next.hidden = step === panels.length - 1;
    if (moveFocus) {
      panels[step].tabIndex = -1;
      panels[step].focus();
    }
  }

  function advance() {
    const invalid = panels[step].querySelector("input:invalid, select:invalid, textarea:invalid");
    if (invalid) {
      invalid.reportValidity();
      return;
    }
    showStep(step + 1);
  }

  previous.addEventListener("click", () => showStep(step - 1));
  next.addEventListener("click", advance);
  form.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || step === panels.length - 1 || !event.target.matches("input:not([type=file])")) return;
    event.preventDefault();
    advance();
  });
  form.addEventListener("invalid", (event) => {
    const index = panels.findIndex((panel) => panel.contains(event.target));
    if (index >= 0 && index !== step) showStep(index, false);
  }, true);

  indicator.hidden = false;
  actions.hidden = false;
  showStep(0, false);
})();
