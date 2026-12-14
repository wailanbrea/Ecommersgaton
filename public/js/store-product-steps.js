(() => {
  // 1. Optional engraving side switches (e.g. Reverso / Grabado Interior / Lados 2-4)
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
      }
    };
    toggle.addEventListener("change", sync);
    sync();
  });

  // 2. Single global font selector -> sync hidden per-field font inputs
  const globalFontRadios = document.querySelectorAll(".font-option[data-font-global]");
  const syncedFontInputs = document.querySelectorAll("input[data-synced-font-input]");
  if (globalFontRadios.length && syncedFontInputs.length) {
    const syncFonts = () => {
      const checked = document.querySelector(".font-option[data-font-global]:checked");
      if (!checked) return;
      syncedFontInputs.forEach((hiddenInput) => {
        hiddenInput.value = checked.value;
      });
    };
    globalFontRadios.forEach((radio) => radio.addEventListener("change", syncFonts));
    syncFonts();
  }

  // 3. Unified multi-file photo uploader -> sync to hidden real file slots
  document.querySelectorAll("[data-unified-photo-zone]").forEach((zone) => {
    const picker = zone.querySelector("[data-unified-photo-input]");
    const listEl = zone.querySelector("[data-unified-photo-list]");
    const errEl = zone.querySelector("[data-unified-photo-error]");
    const slots = [...zone.querySelectorAll("input[data-photo-slot]")];
    const maxFiles = Math.max(1, Number(picker?.dataset.maxFiles || slots.length || 1));
    if (!picker || !listEl || !slots.length) return;

    let selectedFiles = [];

    function syncSlotsAndRender() {
      // Populate hidden real file inputs via DataTransfer
      slots.forEach((slot, idx) => {
        const dt = new DataTransfer();
        if (selectedFiles[idx]) dt.items.add(selectedFiles[idx]);
        slot.files = dt.files;
      });

      listEl.replaceChildren();
      listEl.hidden = selectedFiles.length === 0;
      selectedFiles.forEach((file, idx) => {
        const row = document.createElement("div");
        row.className = "gaton-dropzone-preview";
        const img = document.createElement("img");
        img.alt = "Vista previa";
        img.src = URL.createObjectURL(file);
        const name = document.createElement("span");
        const slotLabel = slots[idx]?.dataset.slotLabel;
        name.textContent = slotLabel && maxFiles > 1 ? `${slotLabel}: ${file.name}` : file.name;
        const rm = document.createElement("button");
        rm.type = "button";
        rm.className = "gaton-dropzone-clear";
        rm.setAttribute("aria-label", "Quitar imagen");
        rm.textContent = "×";
        rm.addEventListener("click", () => {
          URL.revokeObjectURL(img.src);
          selectedFiles.splice(idx, 1);
          if (errEl) errEl.textContent = "";
          syncSlotsAndRender();
        });
        row.append(img, name, rm);
        listEl.append(row);
      });
    }

    picker.addEventListener("change", () => {
      const incoming = [...(picker.files || [])];
      picker.value = "";
      if (!incoming.length) return;
      if (errEl) errEl.textContent = "";

      for (const file of incoming) {
        if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
          if (errEl) errEl.textContent = "Solo se permiten imágenes JPG, PNG o WEBP.";
          continue;
        }
        if (selectedFiles.length >= maxFiles) {
          if (maxFiles === 1) {
            selectedFiles = [file];
          } else if (errEl) {
            errEl.textContent = `Puedes cargar hasta ${maxFiles} imágenes para esta pieza.`;
          }
          break;
        }
        selectedFiles.push(file);
      }
      syncSlotsAndRender();
    });
  });

  // 4. Compact Video Modal & Examples Modal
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

  const examplesOpen = document.querySelector("[data-open-product-examples]");
  const examplesDialog = document.getElementById("productExamplesDialog");
  const examplesClose = document.querySelector("[data-close-product-examples]");
  if (examplesOpen && examplesDialog) {
    examplesOpen.addEventListener("click", () => examplesDialog.showModal());
    if (examplesClose) examplesClose.addEventListener("click", () => examplesDialog.close());
    examplesDialog.addEventListener("click", (e) => { if (e.target === examplesDialog) examplesDialog.close(); });
  }

  // 5. Sync active variant label above variant thumbnails
  const activeModelLabel = document.getElementById("activeVariantModelName");
  if (activeModelLabel) {
    const updateActiveLabel = () => {
      const activeThumb = document.querySelector(".thumb-btn.is-active[data-variant-label]");
      if (activeThumb) activeModelLabel.textContent = activeThumb.dataset.variantLabel;
    };
    document.addEventListener("click", (e) => {
      if (e.target.closest(".thumb-btn, .variant-btn")) setTimeout(updateActiveLabel, 0);
    });
    updateActiveLabel();
  }

  // 6. Collapsible "Deja tu opinión" review form toggle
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

  // 7. Multi-step customization flow (synced with single top stepper)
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
    const globalFont = form.querySelector(".font-option[data-font-global]:checked");
    let hasEngravingText = false;
    form.querySelectorAll(".customization-input").forEach((input) => {
      if (!input.value.trim()) return;
      hasEngravingText = true;
      const localFont = input.closest(".product-customization-field")?.querySelector(".font-option:checked");
      const font = localFont || globalFont;
      addReviewItem(input.dataset.label, font ? `${input.value} · ${font.value}` : input.value);
    });
    if (!hasEngravingText && globalFont && form.querySelectorAll(".customization-input").length) {
      // no text entered yet
    }
    form.querySelectorAll("input[type=file][data-photo-slot], input[type=file][data-dropzone-input]").forEach((input) => {
      if (input.files && input.files.length) {
        const labelText = input.dataset.slotLabel || input.labels?.[0]?.textContent?.trim() || "Imagen";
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
