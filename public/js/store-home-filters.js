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
  if (filters) {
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
  }

  // Visor con zoom para fotos de piezas recibidas en reseñas de portada
  const dialog = document.getElementById("homeReviewPhotoDialog");
  const dialogImg = document.getElementById("homeReviewDialogImg");
  const dialogTitle = document.getElementById("homeReviewDialogTitle");
  const stage = dialog?.querySelector("[data-home-zoom-stage]");
  const zoomInBtn = dialog?.querySelector("[data-home-zoom-in]");
  const zoomOutBtn = dialog?.querySelector("[data-home-zoom-out]");
  const zoomResetBtn = dialog?.querySelector("[data-home-zoom-reset]");
  const closeBtn = dialog?.querySelector("[data-home-zoom-close]");

  if (dialog && dialogImg && stage) {
    let savedScrollY = 0;
    let isBodyLocked = false;
    function lockBodyScroll() {
      if (isBodyLocked) return;
      savedScrollY = window.scrollY || window.pageYOffset || 0;
      isBodyLocked = true;
      document.documentElement.classList.add("gaton-modal-open");
      document.body.classList.add("gaton-modal-open");
      document.body.style.top = `-${savedScrollY}px`;
    }
    function unlockBodyScroll() {
      if (!isBodyLocked) return;
      isBodyLocked = false;
      document.documentElement.classList.remove("gaton-modal-open");
      document.body.classList.remove("gaton-modal-open");
      document.body.style.top = "";
      const prevBehavior = document.documentElement.style.scrollBehavior;
      document.documentElement.style.scrollBehavior = "auto";
      window.scrollTo(0, savedScrollY);
      document.documentElement.style.scrollBehavior = prevBehavior;
    }
    dialog.addEventListener("touchmove", (event) => { event.preventDefault(); }, { passive: false });
    let scale = 1;
    let tx = 0;
    let ty = 0;
    const pointers = new Map();
    let pinchStartDist = 0;
    let pinchStartScale = 1;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragBaseTx = 0;
    let dragBaseTy = 0;

    function clampTranslate() {
      if (scale <= 1.01) {
        tx = 0;
        ty = 0;
        return;
      }
      const rect = stage.getBoundingClientRect();
      const maxX = Math.max(0, ((rect.width || 320) * (scale - 1)) / 2 + 40);
      const maxY = Math.max(0, ((rect.height || 320) * (scale - 1)) / 2 + 40);
      tx = Math.min(maxX, Math.max(-maxX, tx));
      ty = Math.min(maxY, Math.max(-maxY, ty));
    }

    function applyZoom() {
      clampTranslate();
      dialogImg.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;
      stage.classList.toggle("is-zoomed", scale > 1.01);
      if (zoomResetBtn) zoomResetBtn.textContent = `${Math.round(scale * 100)}%`;
      if (zoomOutBtn) zoomOutBtn.disabled = scale <= 1.01;
      if (zoomInBtn) zoomInBtn.disabled = scale >= 3.99;
    }

    function setScale(nextScale) {
      scale = Math.min(4, Math.max(1, Math.round(nextScale * 100) / 100));
      if (scale <= 1.01) scale = 1;
      applyZoom();
    }

    function resetZoom() {
      scale = 1;
      tx = 0;
      ty = 0;
      applyZoom();
    }

    document.addEventListener("click", (event) => {
      const trigger = event.target.closest("[data-home-review-zoom]");
      if (!trigger) return;
      const src = trigger.dataset.image || trigger.querySelector("img")?.currentSrc || "";
      if (!src) return;
      dialogImg.src = src;
      dialogImg.alt = trigger.querySelector("img")?.alt || "Foto de pieza recibida";
      if (dialogTitle) dialogTitle.textContent = trigger.dataset.title || "Foto de reseña";
      resetZoom();
      lockBodyScroll();
      if (!dialog.open) dialog.showModal();
    });

    zoomInBtn?.addEventListener("click", () => setScale(scale + 0.5));
    zoomOutBtn?.addEventListener("click", () => setScale(scale - 0.5));
    zoomResetBtn?.addEventListener("click", resetZoom);
    closeBtn?.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener("close", () => {
      resetZoom();
      unlockBodyScroll();
    });
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        setScale(scale + 0.5);
      } else if (event.key === "-") {
        event.preventDefault();
        setScale(scale - 0.5);
      } else if (event.key === "0") {
        event.preventDefault();
        resetZoom();
      }
    });

    stage.addEventListener("wheel", (event) => {
      event.preventDefault();
      setScale(scale + (event.deltaY < 0 ? 0.3 : -0.3));
    }, { passive: false });

    stage.addEventListener("dblclick", (event) => {
      event.preventDefault();
      if (scale > 1.05) resetZoom();
      else setScale(2.25);
    });

    stage.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      try { stage.setPointerCapture(event.pointerId); } catch (_err) {}

      if (pointers.size === 2) {
        const pts = [...pointers.values()];
        pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
        pinchStartScale = scale;
      } else if (pointers.size === 1 && scale > 1.01) {
        dragStartX = event.clientX;
        dragStartY = event.clientY;
        dragBaseTx = tx;
        dragBaseTy = ty;
        stage.classList.add("is-dragging");
      }
    });

    stage.addEventListener("pointermove", (event) => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

      if (pointers.size === 2) {
        const pts = [...pointers.values()];
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (pinchStartDist > 0) setScale(pinchStartScale * (dist / pinchStartDist));
      } else if (pointers.size === 1 && scale > 1.01) {
        tx = dragBaseTx + (event.clientX - dragStartX);
        ty = dragBaseTy + (event.clientY - dragStartY);
        applyZoom();
      }
    });

    const release = (event) => {
      pointers.delete(event.pointerId);
      if (pointers.size < 2) pinchStartDist = 0;
      if (pointers.size === 0) stage.classList.remove("is-dragging");
    };
    stage.addEventListener("pointerup", release);
    stage.addEventListener("pointercancel", release);
  }
})();
