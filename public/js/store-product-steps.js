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

  // Reusable Zoom & Pan Controller (supports wheel, buttons, double-click, drag, pinch-to-zoom)
  function createZoomPanController({
    stage,
    target,
    panHandle = stage,
    minScale = 1,
    maxScale = 4,
    step = 0.5,
    onZoomChange
  }) {
    if (!stage || !target) return null;

    let scale = 1;
    let tx = 0;
    let ty = 0;
    const activePointers = new Map();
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

    function apply() {
      clampTranslate();
      target.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;
      const zoomed = scale > 1.01;
      stage.classList.toggle("is-zoomed", zoomed);
      if (typeof onZoomChange === "function") onZoomChange(scale);
    }

    function setScale(nextScale) {
      scale = Math.min(maxScale, Math.max(minScale, Math.round(nextScale * 100) / 100));
      if (scale <= 1.01) scale = 1;
      apply();
    }

    function zoomIn() {
      setScale(scale + step);
    }

    function zoomOut() {
      setScale(scale - step);
    }

    function reset() {
      scale = 1;
      tx = 0;
      ty = 0;
      apply();
    }

    stage.addEventListener("wheel", (event) => {
      event.preventDefault();
      const delta = event.deltaY < 0 ? 0.3 : -0.3;
      setScale(scale + delta);
    }, { passive: false });

    const handleDblClick = (event) => {
      event.preventDefault();
      if (scale > 1.05) {
        reset();
      } else {
        setScale(2.25);
      }
    };
    stage.addEventListener("dblclick", handleDblClick);

    const pointerTarget = panHandle || stage;
    pointerTarget.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      try { pointerTarget.setPointerCapture(event.pointerId); } catch (_err) {}

      if (activePointers.size === 2) {
        const pts = [...activePointers.values()];
        pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
        pinchStartScale = scale;
      } else if (activePointers.size === 1 && scale > 1.01) {
        dragStartX = event.clientX;
        dragStartY = event.clientY;
        dragBaseTx = tx;
        dragBaseTy = ty;
        stage.classList.add("is-dragging");
      }
    });

    pointerTarget.addEventListener("pointermove", (event) => {
      if (!activePointers.has(event.pointerId)) return;
      activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

      if (activePointers.size === 2) {
        const pts = [...activePointers.values()];
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (pinchStartDist > 0) {
          setScale(pinchStartScale * (dist / pinchStartDist));
        }
      } else if (activePointers.size === 1 && scale > 1.01) {
        tx = dragBaseTx + (event.clientX - dragStartX);
        ty = dragBaseTy + (event.clientY - dragStartY);
        apply();
      }
    });

    const releasePointer = (event) => {
      activePointers.delete(event.pointerId);
      if (activePointers.size < 2) pinchStartDist = 0;
      if (activePointers.size === 0) stage.classList.remove("is-dragging");
    };
    pointerTarget.addEventListener("pointerup", releasePointer);
    pointerTarget.addEventListener("pointercancel", releasePointer);

    apply();
    return { setScale, zoomIn, zoomOut, reset, getScale: () => scale };
  }

  // Body scroll lock for mobile & desktop modals (prevents background page scrolling)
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
  function unlockBodyScrollIfNoneOpen() {
    if (document.querySelector("dialog[open]")) return;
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
  function preventBackgroundTouchMove(dialogEl) {
    if (!dialogEl) return;
    dialogEl.addEventListener("touchmove", (event) => {
      const scrollBox = event.target.closest(".product-examples-grid");
      if (scrollBox && scrollBox.scrollHeight > scrollBox.clientHeight) return;
      event.preventDefault();
    }, { passive: false });
  }

  // 3. Image Lightbox with Zoom, Pan & Gallery Navigation
  const imageDialog = document.getElementById("productImageDialog");
  const expandedImage = document.getElementById("expandedProductImage");
  const expandedTitle = document.getElementById("expandedImageTitle");
  const imageStage = imageDialog?.querySelector("[data-image-zoom-stage]");
  const imgZoomInBtn = imageDialog?.querySelector("[data-img-zoom-in]");
  const imgZoomOutBtn = imageDialog?.querySelector("[data-img-zoom-out]");
  const imgZoomResetBtn = imageDialog?.querySelector("[data-img-zoom-reset]");
  const imgPrevBtn = imageDialog?.querySelector("[data-img-prev]");
  const imgNextBtn = imageDialog?.querySelector("[data-img-next]");
  const imgCloseBtn = imageDialog?.querySelector("[data-close-product-image]");

  const examplesDialog = document.getElementById("productExamplesDialog");
  let galleryItems = [];
  let galleryIndex = 0;
  let reopenExamplesOnClose = false;

  const imageZoom = (imageDialog && imageStage && expandedImage)
    ? createZoomPanController({
      stage: imageStage,
      target: expandedImage,
      minScale: 1,
      maxScale: 4,
      step: 0.5,
      onZoomChange: (scale) => {
        if (imgZoomResetBtn) imgZoomResetBtn.textContent = `${Math.round(scale * 100)}%`;
        if (imgZoomOutBtn) imgZoomOutBtn.disabled = scale <= 1.01;
        if (imgZoomInBtn) imgZoomInBtn.disabled = scale >= 3.99;
      }
    })
    : null;

  function renderImageModalItem() {
    if (!expandedImage || !galleryItems.length) return;
    const item = galleryItems[galleryIndex] || galleryItems[0];
    expandedImage.src = item.src;
    expandedImage.alt = item.alt || "Imagen ampliada";
    if (expandedTitle) expandedTitle.textContent = item.title || item.alt || "Imagen del producto";
    const multi = galleryItems.length > 1;
    if (imgPrevBtn) imgPrevBtn.hidden = !multi;
    if (imgNextBtn) imgNextBtn.hidden = !multi;
    imageZoom?.reset();
  }

  function openImageModal(items, startIndex = 0, { fromExamples = false } = {}) {
    if (!imageDialog || !expandedImage || !items.length) return;
    galleryItems = items;
    galleryIndex = Math.max(0, Math.min(items.length - 1, startIndex));
    reopenExamplesOnClose = Boolean(fromExamples);
    if (fromExamples && examplesDialog?.open) {
      examplesDialog.close();
    }
    renderImageModalItem();
    lockBodyScroll();
    if (!imageDialog.open) imageDialog.showModal();
  }

  function closeImageModal() {
    if (imageDialog?.open) imageDialog.close();
  }

  if (imageDialog) {
    imgZoomInBtn?.addEventListener("click", () => imageZoom?.zoomIn());
    imgZoomOutBtn?.addEventListener("click", () => imageZoom?.zoomOut());
    imgZoomResetBtn?.addEventListener("click", () => imageZoom?.reset());
    imgPrevBtn?.addEventListener("click", () => {
      if (galleryItems.length <= 1) return;
      galleryIndex = (galleryIndex - 1 + galleryItems.length) % galleryItems.length;
      renderImageModalItem();
    });
    imgNextBtn?.addEventListener("click", () => {
      if (galleryItems.length <= 1) return;
      galleryIndex = (galleryIndex + 1) % galleryItems.length;
      renderImageModalItem();
    });
    imgCloseBtn?.addEventListener("click", closeImageModal);
    imageDialog.addEventListener("click", (event) => {
      if (event.target === imageDialog) closeImageModal();
    });
    preventBackgroundTouchMove(imageDialog);
    imageDialog.addEventListener("close", () => {
      imageZoom?.reset();
      if (reopenExamplesOnClose && examplesDialog && !examplesDialog.open) {
        reopenExamplesOnClose = false;
        lockBodyScroll();
        examplesDialog.showModal();
        return;
      }
      unlockBodyScrollIfNoneOpen();
    });
    imageDialog.addEventListener("keydown", (event) => {
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        imageZoom?.zoomIn();
      } else if (event.key === "-") {
        event.preventDefault();
        imageZoom?.zoomOut();
      } else if (event.key === "0") {
        event.preventDefault();
        imageZoom?.reset();
      } else if (event.key === "ArrowLeft" && galleryItems.length > 1) {
        event.preventDefault();
        galleryIndex = (galleryIndex - 1 + galleryItems.length) % galleryItems.length;
        renderImageModalItem();
      } else if (event.key === "ArrowRight" && galleryItems.length > 1) {
        event.preventDefault();
        galleryIndex = (galleryIndex + 1) % galleryItems.length;
        renderImageModalItem();
      }
    });

    const openMainProductImage = () => {
      const mainImg = document.getElementById("mainProductImage");
      const src = mainImg?.currentSrc || mainImg?.getAttribute("src") || expandedImage?.getAttribute("src") || "";
      if (!src) return;
      openImageModal([{ src, alt: mainImg?.alt || "Imagen del producto", title: mainImg?.alt || "Imagen del producto" }], 0);
    };

    document.querySelectorAll("[data-open-product-image], [data-open-product-image-extra]").forEach((btn) => {
      btn.addEventListener("click", openMainProductImage);
    });
    const mainProductImg = document.getElementById("mainProductImage");
    if (mainProductImg) {
      mainProductImg.addEventListener("click", openMainProductImage);
    }

    const exampleImages = [...document.querySelectorAll("[data-zoomable-example]")];
    exampleImages.forEach((img, idx) => {
      img.addEventListener("click", () => {
        const items = exampleImages.map((el, i) => ({
          src: el.currentSrc || el.getAttribute("src") || "",
          alt: el.alt || `Ejemplo de grabado ${i + 1}`,
          title: `Ejemplo de grabado ${i + 1} de ${exampleImages.length}`
        })).filter((it) => Boolean(it.src));
        openImageModal(items, idx, { fromExamples: true });
      });
    });

    document.querySelectorAll("[data-zoomable-review]").forEach((img) => {
      img.addEventListener("click", () => {
        const src = img.currentSrc || img.getAttribute("src") || "";
        if (!src) return;
        openImageModal([{ src, alt: img.alt || "Foto de reseña", title: img.alt || "Foto de reseña" }], 0);
      });
    });
  }

  // 4. Compact Video Modal with Edge-safe Playback, Zoom & Fullscreen
  const videoOpen = document.querySelector("[data-open-product-video]");
  const videoDialog = document.getElementById("productVideoDialog");
  const videoClose = document.querySelector("[data-close-product-video]");
  const videoPlayer = document.getElementById("productVideoPlayer");
  const videoStage = videoDialog?.querySelector("[data-video-zoom-stage]");
  const videoLayer = videoDialog?.querySelector("[data-video-zoom-layer]");
  const videoPanShield = videoDialog?.querySelector("[data-video-pan-shield]");
  const videoZoomInBtn = videoDialog?.querySelector("[data-video-zoom-in]");
  const videoZoomOutBtn = videoDialog?.querySelector("[data-video-zoom-out]");
  const videoZoomResetBtn = videoDialog?.querySelector("[data-video-zoom-reset]");
  const videoPlayBtn = videoDialog?.querySelector("[data-video-play-toggle]");
  const videoFullscreenBtn = videoDialog?.querySelector("[data-video-fullscreen]");
  const videoErrorEl = videoDialog?.querySelector("[data-video-error]");

  const videoZoom = (videoDialog && videoStage && videoLayer)
    ? createZoomPanController({
      stage: videoStage,
      target: videoLayer,
      panHandle: videoPanShield || videoStage,
      minScale: 1,
      maxScale: 3.5,
      step: 0.5,
      onZoomChange: (scale) => {
        if (videoZoomResetBtn) videoZoomResetBtn.textContent = `${Math.round(scale * 100)}%`;
        if (videoZoomOutBtn) videoZoomOutBtn.disabled = scale <= 1.01;
        if (videoZoomInBtn) videoZoomInBtn.disabled = scale >= 3.49;
      }
    })
    : null;

  function syncVideoPlayButton() {
    if (!videoPlayBtn || !videoPlayer) return;
    const playing = !videoPlayer.paused && !videoPlayer.ended;
    videoPlayBtn.textContent = playing ? "⏸" : "▶";
    videoPlayBtn.setAttribute("aria-label", playing ? "Pausar video" : "Reproducir video");
  }

  if (videoOpen && videoDialog) {
    const closeVideo = () => {
      if (videoPlayer) videoPlayer.pause();
      videoZoom?.reset();
      if (videoDialog.open) videoDialog.close();
    };

    videoOpen.addEventListener("click", () => {
      if (videoErrorEl) videoErrorEl.hidden = true;
      videoZoom?.reset();
      lockBodyScroll();
      videoDialog.showModal();
      if (videoPlayer) {
        if (videoPlayer.readyState === 0) videoPlayer.load();
        const playPromise = videoPlayer.play();
        if (playPromise && typeof playPromise.catch === "function") {
          playPromise.catch(() => {});
        }
        syncVideoPlayButton();
      }
    });

    videoZoomInBtn?.addEventListener("click", () => videoZoom?.zoomIn());
    videoZoomOutBtn?.addEventListener("click", () => videoZoom?.zoomOut());
    videoZoomResetBtn?.addEventListener("click", () => videoZoom?.reset());
    videoPlayBtn?.addEventListener("click", () => {
      if (!videoPlayer) return;
      if (videoPlayer.paused || videoPlayer.ended) {
        videoPlayer.play().catch(() => {});
      } else {
        videoPlayer.pause();
      }
    });
    videoFullscreenBtn?.addEventListener("click", () => {
      if (!videoPlayer) return;
      if (typeof videoPlayer.requestFullscreen === "function") {
        videoPlayer.requestFullscreen().catch(() => {});
      } else if (typeof videoPlayer.webkitEnterFullscreen === "function") {
        videoPlayer.webkitEnterFullscreen();
      } else if (videoStage && typeof videoStage.requestFullscreen === "function") {
        videoStage.requestFullscreen().catch(() => {});
      }
    });

    if (videoPlayer) {
      videoPlayer.addEventListener("play", syncVideoPlayButton);
      videoPlayer.addEventListener("pause", syncVideoPlayButton);
      videoPlayer.addEventListener("ended", syncVideoPlayButton);
      videoPlayer.addEventListener("canplay", () => {
        if (videoErrorEl) videoErrorEl.hidden = true;
      });
      videoPlayer.addEventListener("error", () => {
        if (videoErrorEl) videoErrorEl.hidden = false;
      });
      videoPlayer.querySelector("source")?.addEventListener("error", () => {
        if (videoErrorEl) videoErrorEl.hidden = false;
      });
    }

    if (videoClose) videoClose.addEventListener("click", closeVideo);
    videoDialog.addEventListener("click", (e) => { if (e.target === videoDialog) closeVideo(); });
    preventBackgroundTouchMove(videoDialog);
    videoDialog.addEventListener("close", () => {
      if (videoPlayer) videoPlayer.pause();
      videoZoom?.reset();
      syncVideoPlayButton();
      unlockBodyScrollIfNoneOpen();
    });
  }

  const examplesOpen = document.querySelector("[data-open-product-examples]");
  const examplesClose = document.querySelector("[data-close-product-examples]");
  if (examplesOpen && examplesDialog) {
    preventBackgroundTouchMove(examplesDialog);
    examplesOpen.addEventListener("click", () => {
      lockBodyScroll();
      examplesDialog.showModal();
    });
    examplesDialog.addEventListener("close", unlockBodyScrollIfNoneOpen);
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
        const baseLabel = input.dataset.slotLabel || input.labels?.[0]?.textContent?.trim() || "Imagen";
        const side = (input.dataset.slotSide || "").trim();
        const deltaMinor = Math.max(0, Number(input.dataset.priceDeltaMinor || 0));
        const labelParts = [baseLabel];
        if (side && !baseLabel.toLowerCase().includes(side.toLowerCase())) labelParts.push(`(${side})`);
        if (deltaMinor > 0) labelParts.push(`+RD$ ${(deltaMinor / 100).toFixed(2)}`);
        addReviewItem(labelParts.join(" "), input.files[0].name);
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
