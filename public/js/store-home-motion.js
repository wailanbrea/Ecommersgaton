(() => {
  const hero = document.querySelector(".client-home .ref10-hero");
  if (!hero) return;

  const page = document.body;
  const preference = matchMedia("(prefers-reduced-motion: no-preference)");
  const toggle = hero.querySelector(".client-motion-toggle");
  const canvas = hero.querySelector(".client-hero-particles");
  const context = canvas.getContext("2d");
  let particles = [];
  let frame = 0;
  let previousTime = 0;
  let inView = true;
  let paused = false;
  let scale = 1;

  function resize() {
    scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(hero.clientWidth * scale);
    canvas.height = Math.round(hero.clientHeight * scale);
    particles = Array.from({ length: hero.clientWidth < 900 ? 40 : 80 }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      radius: (.4 + Math.random() * 1.6) * scale,
      speed: (.05 + Math.random() * .25) * scale,
      phase: Math.random() * Math.PI * 2,
    }));
  }

  function draw(time) {
    const elapsed = previousTime ? Math.min((time - previousTime) / (1000 / 60), 2) : 1;
    previousTime = time;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#c9a961";
    for (const particle of particles) {
      particle.y -= particle.speed * elapsed;
      particle.x += Math.sin(time / 2500 + particle.phase) * .15 * scale * elapsed;
      if (particle.y < -5) {
        particle.y = canvas.height + 5;
        particle.x = Math.random() * canvas.width;
      }
      context.globalAlpha = .25 + .55 * Math.abs(Math.sin(time / 1400 + particle.phase));
      context.beginPath();
      context.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2);
      context.fill();
    }
    frame = requestAnimationFrame(draw);
  }

  function sync() {
    toggle.hidden = !preference.matches;
    page.classList.toggle("client-motion-enabled", preference.matches && !paused);
    if (context && preference.matches && !paused && inView && !document.hidden) {
      if (!frame) frame = requestAnimationFrame(draw);
    } else {
      cancelAnimationFrame(frame);
      frame = 0;
      previousTime = 0;
    }
  }

  if ("IntersectionObserver" in window) {
    const heroObserver = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      sync();
    });
    heroObserver.observe(hero);

    const sectionObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        if (preference.matches && !paused && !entry.target.matches(":focus-within")) {
          entry.target.classList.add("client-section-enter");
        }
        sectionObserver.unobserve(entry.target);
      }
    }, { threshold: .12 });
    document.querySelectorAll(".client-home .ref10-section > .ref10-container")
      .forEach((section) => sectionObserver.observe(section));
  }

  if (context) {
    resize();
    new ResizeObserver(resize).observe(hero);
  }
  hero.addEventListener("pointermove", (event) => {
    if (!preference.matches || paused || event.pointerType === "touch") return;
    const bounds = hero.getBoundingClientRect();
    hero.style.setProperty("--client-light-x", `${event.clientX - bounds.left}px`);
    hero.style.setProperty("--client-light-y", `${event.clientY - bounds.top}px`);
  });
  toggle.addEventListener("click", () => {
    paused = !paused;
    toggle.textContent = paused ? "Reanudar efectos" : "Pausar efectos";
    sync();
  });
  preference.addEventListener("change", sync);
  document.addEventListener("visibilitychange", sync);
  sync();
})();
