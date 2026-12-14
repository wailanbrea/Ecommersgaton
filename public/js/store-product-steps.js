(() => {
  // 1. Optional engraving side switches (e.g. Grabado Interior / Lados 2-4)
  document.querySelectorAll("[data-optional-side-toggle]").forEach((toggle) => {
    const container = toggle.closest("[data-optional-side]");
    const body = container?.querySelector("[data-optional-side-body]");
    if (!body) return;
    const sync = () => {
      const on = toggle.checked;
      body.hidden = !on;
      if (!on) {
        body.querySelectorAll(".customization-input").forEach((input) => {
          if (input.value) {
            input.value = "";
            input.dispatchEvent(new Event("input", { bubbles: true }));
          }
        });
        body.querySelectorAll("[data-dropzone-clear]").forEach((btn) => {
          const preview = btn.closest("[data-photo-dropzone]")?.querySelector("[data-dropzone-preview]");
          if (preview && !preview.hidden) btn.click();
        });
      }
    };
    toggle.addEventListener("change", sync);
    sync();
  });

  // 2. Compact Video Modal
  const videoOpen = document.querySelector("[data-open-product-video]");
  const videoDialog = document.getElementById("productVideoDialog");
  const videoClose = document.querySelector("[data-close-product-video]");
  const videoPlayer = document.getElementById("productVideoPlayer");
  if (videoOpen && videoDialog) {
    const closeVideo = () => {
      if (videoPlayer) videoPlayer.pause();
      if (videoDialog.open) videoDialog.close();
    };
    videoOpen.addEventListener("click", () => videoDialog.showModal());
    if (videoClose) videoClose.addEventListener("click", closeVideo);
    videoDialog.addEventListener("click", (e) => { if (e.target === videoDialog) closeVideo(); });
    videoDialog.addEventListener("close", () => { if (videoPlayer) videoPlayer.pause(); });
  }

  // 3. Collapsible "Deja tu opinión" review form toggle
  const reviewToggle = document.querySelector("[data-toggle-review-form]");
  const reviewWrap = document.getElementById("productReviewFormWrap");
  if (reviewToggle && reviewWrap) {
    reviewToggle.addEventListener("click", () => {
      const opening = reviewWrap.hidden;
      reviewWrap.hidden = !opening;
      reviewToggle.textContent = opening ? "Cerrar formulario" : "Deja tu opinión";
      reviewToggle.setAttribute("aria-expanded", opening ? "true" : "false");
      if (opening) reviewWrap.querySelector("input, textarea")?.focus();
    });
  }

  // 4. Multi-step customization flow (synced with single top stepper)
  const form = document.querySelector("[data-product-steps]");
  if (!form) return;

  const panels = [...form.querySelectorAll("[data-product-step]")];
  const indicator = document.querySelector("[data-step-indicator]");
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
    if (!review) return;
    review.replaceChildren();
    const variantIndex = form.elements.variantIndex?.value ?? "";
    const variant = variantIndex === "" ? null : form.querySelector(`#variantOptions [data-index="${CSS.escape(variantIndex)}"]`);
    if (variant) addReviewItem("Variante", variant.textContent.trim());
    form.querySelectorAll("[data-linked-variant-group]").forEach((group) => {
      const selection = group.querySelector(".active-variant");
      if (selection) addReviewItem(group.querySelector("legend").textContent, selection.textContent.trim());
    });
    form.querySelectorAll(".customization-input").forEach((input) => {
      if (!input.value.trim()) return;
      const font = input.closest(".product-customization-field")?.querySelector(".font-option:checked");
      addReviewItem(input.dataset.label, font ? `${input.value} · ${font.value}` : input.value);
    });
    form.querySelectorAll("input[type=file]").forEach((input) => {
      if (input.files && input.files.length) {
        const labelText = input.labels?.[0]?.textContent?.trim() || "Imagen";
        addReviewItem(labelText, input.files[0].name);
      }
    });
    if (!review.children.length) addReviewItem("Personalización", "Sin cambios");
  }

  function showStep(index, moveFocus = true) {
    step = index;
    if (step === 1) renderReview();
    panels.forEach((panel, panelIndex) => { panel.hidden = panelIndex !== step; });
    if (indicator) {
      const items = [...indicator.querySelectorAll("li")];
      items.forEach((item, itemIndex) => {
        item.classList.toggle("is-current", itemIndex === step);
        if (itemIndex === step) item.setAttribute("aria-current", "step");
        else item.removeAttribute("aria-current");
      });
    }
    if (previous) previous.hidden = step === 0;
    if (next) {
      next.hidden = step === panels.length - 1;
      next.textContent = step === 0 ? "Revisar mi pieza →" : "Continuar a compra →";
    }
    if (moveFocus && panels[step]) {
      panels[step].tabIndex = -1;
      panels[step].focus();
    }
  }

  function advance() {
    const invalid = panels[step]?.querySelector("input:invalid, select:invalid, textarea:invalid");
    if (invalid) {
      invalid.reportValidity();
      return;
    }
    showStep(step + 1);
  }

  if (previous) previous.addEventListener("click", () => showStep(step - 1));
  if (next) next.addEventListener("click", advance);
  form.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || step === panels.length - 1 || !event.target.matches("input:not([type=file])")) return;
    event.preventDefault();
    advance();
  });
  form.addEventListener("invalid", (event) => {
    const index = panels.findIndex((panel) => panel.contains(event.target));
    if (index >= 0 && index !== step) showStep(index, false);
  }, true);

  if (indicator) indicator.hidden = false;
  if (actions) actions.hidden = false;
  showStep(0, false);
})();
