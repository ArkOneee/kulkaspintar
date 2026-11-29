(() => {
  const state = {
    cluster: "",
    recipes: [],
    quickRecipes: [],
    planRecipes: [],
    sessionId: localStorage.getItem("kp_session") || `web-${crypto.randomUUID().slice(0, 8)}`,
  };
  localStorage.setItem("kp_session", state.sessionId);

  const $ = (id) => document.getElementById(id);
  const esc = (str) =>
    String(str ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.add("hidden"), 2600);
  }

  /* 1. LENIS SMOOTH SCROLL + GSAP SCROLLTRIGGER SYNC */
  function initMotion() {
    if (typeof Lenis !== "undefined" && typeof gsap !== "undefined") {
      const lenis = new Lenis({ duration: 1.15, smoothWheel: true });
      lenis.on("scroll", ScrollTrigger.update);
      gsap.ticker.add((time) => lenis.raf(time * 1000));
      gsap.ticker.lagSmoothing(0);

      document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
        anchor.addEventListener("click", (e) => {
          const target = document.querySelector(anchor.getAttribute("href"));
          if (target) {
            e.preventDefault();
            lenis.scrollTo(target, { offset: -72 });
          }
        });
      });
    }

    if (typeof gsap === "undefined") return;
    gsap.registerPlugin(ScrollTrigger);

    document.querySelectorAll("[data-split-words]").forEach((heading) => {
      const words = heading.textContent.trim().split(/\s+/);
      heading.innerHTML = words
        .map((w) => `<span class="word-wrap"><span class="word-inner">${esc(w)}</span></span>`)
        .join(" ");

      gsap.fromTo(
        heading.querySelectorAll(".word-inner"),
        { yPercent: 110, opacity: 0 },
        {
          yPercent: 0,
          opacity: 1,
          duration: 0.65,
          stagger: 0.045,
          ease: "power3.out",
          scrollTrigger: { trigger: heading, start: "top 88%", once: true },
        }
      );
    });

    animateCards(".anim-card");
  }

  function animateCards(selector) {
    if (typeof gsap === "undefined") return;
    const targets = document.querySelectorAll(selector);
    if (!targets.length) return;
    gsap.fromTo(
      targets,
      { y: 18, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.45, stagger: 0.05, ease: "power2.out", overwrite: true }
    );
  }

  /* 2. STOK KULKAS & CRUD MANUAL */
  function renderPantry(summary) {
    $("count-yellow").textContent = summary.expiring_soon.length;
    $("count-green").textContent = summary.fresh.length;
    $("count-red").textContent = summary.expired.length;

    const grid = $("pantry-grid");
    if (!summary.all.length) {
      grid.innerHTML = `<p class="muted">Kulkas masih kosong. Tambahkan bahan di form atas.</p>`;
      return;
    }

    grid.innerHTML = summary.all
      .map((item) => {
        const sisaText = item.days_left < 0
          ? `Lewat ${Math.abs(item.days_left)} hari`
          : `Sisa ${item.days_left} hari`;
        return `
          <article class="item-card ${esc(item.color)}">
            <div class="card-top">
              <strong>${esc(item.item_name)}</strong>
              <span class="badge ${esc(item.color)}">${esc(item.label)}</span>
            </div>
            <div class="muted">${esc(item.quantity)} ${esc(item.unit)} &bull; ${esc(item.category)}</div>
            <div class="ing-line"><strong>${esc(sisaText)}</strong> (Exp: ${esc(item.expiry_date)})</div>
            <div class="card-actions">
              <button class="btn btn-outline btn-sm" data-consume="${item.id}">-1 Pakai</button>
              <button class="btn btn-danger btn-sm" data-delete="${item.id}">Hapus</button>
            </div>
          </article>
        `;
      })
      .join("");

    animateCards("#pantry-grid .item-card");
  }

  async function loadPantry() {
    const res = await fetch("/api/pantry");
    renderPantry(await res.json());
  }

  $("pantry-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      item_name: $("p-name").value,
      quantity: $("p-qty").value,
      unit: $("p-unit").value,
      category: $("p-category").value,
      shelf_life_days: $("p-days").value,
    };
    const res = await fetch("/api/pantry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.ok) return showToast(data.error || "Gagal menambah bahan.");
    $("p-name").value = "";
    renderPantry(data.summary);
    showToast("Bahan tersimpan ke kulkas!");
    loadRecipes();
    loadPlan(true);
  });

  $("pantry-grid").addEventListener("click", async (e) => {
    const consumeId = e.target.dataset.consume;
    const deleteId = e.target.dataset.delete;
    if (consumeId) {
      const res = await fetch(`/api/pantry/${consumeId}/consume`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: 1 }),
      });
      const data = await res.json();
      if (data.ok) {
        renderPantry(data.summary);
        showToast("Stok berkurang (otomatis terhapus jika habis).");
        loadRecipes();
      }
    } else if (deleteId) {
      const res = await fetch(`/api/pantry/${deleteId}`, { method: "DELETE" });
      const data = await res.json();
      if (data.ok) {
        renderPantry(data.summary);
        showToast("Bahan dihapus.");
        loadRecipes();
      }
    }
  });

  /* 3. REKOMENDASI RESEP & MODAL */
  function renderRecipes(list, containerId = "recipes-grid") {
    state.recipes = list;
    const grid = $(containerId);
    if (!list.length) {
      grid.innerHTML = `<p class="muted">Belum ada resep cocok. Coba tambah bahan atau ganti filter.</p>`;
      return;
    }

    grid.innerHTML = list
      .map(
        (r, idx) => `
        <article class="recipe-card">
          <div class="card-top">
            <span class="badge neutral">${esc(r.cluster_label)}</span>
            ${r.uses_expiring ? `<span class="badge yellow">Prioritas Kuning</span>` : ""}
          </div>
          <h3>${esc(r.title)}</h3>
          <div class="recipe-meta">
            <span class="badge green">Cocok ${esc(r.match_percent)}%</span>
            <span class="badge neutral">&plusmn; ${esc(r.prep_time_mins)} mnt</span>
            <span class="badge neutral">${esc(r.category)}</span>
          </div>
          <p class="ing-line"><strong>Ada:</strong> ${esc(r.matched_ingredients.join(", ") || "-")}</p>
          <p class="ing-line"><strong>Kurang:</strong> ${esc(r.missing_ingredients.slice(0, 4).join(", ") || "Lengkap!")}</p>
          <div class="card-actions">
            <button class="btn btn-primary btn-sm" data-open-recipe="${idx}">Lihat Langkah</button>
          </div>
        </article>
      `
      )
      .join("");

    animateCards(`#${containerId} .recipe-card`);
  }

  async function loadRecipes() {
    const q = encodeURIComponent(state.cluster);
    const res = await fetch(`/api/recipes?cluster=${q}&limit=8`);
    const data = await res.json();
    renderRecipes(data.recipes || []);
  }

  $("cluster-filters").addEventListener("click", (e) => {
    const btn = e.target.closest(".pill");
    if (!btn) return;
    document.querySelectorAll("#cluster-filters .pill").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    state.cluster = btn.dataset.cluster || "";
    loadRecipes();
  });

  $("quick-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = encodeURIComponent($("quick-input").value.trim());
    if (!q) return;
    const res = await fetch(`/api/recipes/quick?q=${q}`);
    const data = await res.json();
    const box = $("quick-results");
    if (!data.recipes?.length) {
      box.innerHTML = `<p class="muted">Tidak ditemukan resep cocok.</p>`;
      return;
    }
    state.quickRecipes = data.recipes;
    box.innerHTML = data.recipes
      .slice(0, 3)
      .map(
        (r, idx) => `
        <div class="quick-item" data-open-quick="${idx}">
          <div>
            <strong>${esc(r.title)}</strong>
            <div class="muted">${esc(r.cluster_label)} &bull; ${esc(r.prep_time_mins)} mnt</div>
          </div>
          <span class="badge green">${esc(r.match_percent)}%</span>
        </div>
      `
      )
      .join("");
  });

  function openRecipeModal(recipe) {
    if (!recipe) return;
    $("modal-cluster").textContent = `${recipe.cluster_label} • ${recipe.prep_time_mins} menit`;
    $("modal-cluster").className = "badge green";
    $("modal-title").textContent = recipe.title;
    $("modal-body").innerHTML = `
      <p><strong>Bahan Tersedia:</strong> ${esc(recipe.matched_ingredients.join(", ") || "-")}</p>
      <p style="margin-top:0.4rem"><strong>Bahan Pelengkap:</strong> ${esc(recipe.missing_ingredients.join(", ") || "Semua tersedia")}</p>
      <hr style="margin:0.9rem 0;border:none;border-top:1px solid var(--border)" />
      <strong>Langkah Memasak:</strong>
      <div style="margin-top:0.45rem">${esc(recipe.steps)}</div>
    `;
    $("recipe-modal").classList.remove("hidden");
  }

  const closeModal = () => $("recipe-modal").classList.add("hidden");

  document.body.addEventListener("click", (e) => {
    const recTrigger = e.target.closest("[data-open-recipe]");
    if (recTrigger) {
      return openRecipeModal(state.recipes[Number(recTrigger.dataset.openRecipe)]);
    }
    const quickTrigger = e.target.closest("[data-open-quick]");
    if (quickTrigger) {
      return openRecipeModal(state.quickRecipes[Number(quickTrigger.dataset.openQuick)]);
    }
    const planTrigger = e.target.closest("[data-open-plan]");
    if (planTrigger) {
      return openRecipeModal(state.planRecipes[Number(planTrigger.dataset.openPlan)]);
    }
  });

  $("modal-close-btn").addEventListener("click", closeModal);
  $("modal-close-bg").addEventListener("click", closeModal);
  $("modal-done-btn").addEventListener("click", closeModal);

  /* 4. JADWAL MENU 7 HARI */
  async function loadPlan(refresh = false) {
    const mode = encodeURIComponent($("plan-mode").value);
    const cluster = encodeURIComponent($("plan-cluster").value);
    const res = await fetch(`/api/plan?mode=${mode}&cluster=${cluster}&refresh=${refresh ? 1 : 0}`);
    const data = await res.json();

    const days = data.days || [];
    state.planRecipes = days.map((d) => d.recipe);

    $("weekly-days").innerHTML = days
      .map(
        (d, idx) => `
        <div class="day-card" data-open-plan="${idx}">
          <span class="day-name">${esc(d.day_name)}</span>
          <div style="flex:1">
            <strong>${esc(d.recipe.title)}</strong>
            <div class="muted">${esc(d.recipe.cluster_label)} &bull; ${esc(d.recipe.prep_time_mins)} mnt &bull; Cocok ${esc(d.recipe.match_percent)}%</div>
          </div>
          <div class="day-actions">
            ${d.recipe.uses_expiring ? `<span class="badge yellow">Kuning</span>` : ""}
            <button type="button" class="btn btn-outline btn-sm" data-open-plan="${idx}">Lihat Langkah</button>
          </div>
        </div>
      `
      )
      .join("");

    const shopEl = $("shopping-list");
    if (!data.shopping_list?.length) {
      shopEl.innerHTML = `<li class="muted">Semua bahan utama sudah tersedia di kulkas!</li>`;
    } else {
      shopEl.innerHTML = data.shopping_list
        .map(
          (item) => `
          <li>
            <input type="checkbox" />
            <span>${esc(item.name)} <small class="muted">(${esc(item.recipe_count)} resep)</small></span>
          </li>
        `
        )
        .join("");
    }
    animateCards("#weekly-days .day-card");
  }

  $("plan-mode").addEventListener("change", () => loadPlan(true));
  $("plan-cluster").addEventListener("change", () => loadPlan(true));
  $("refresh-plan-btn").addEventListener("click", () => loadPlan(true));

  $("shopping-list").addEventListener("change", (e) => {
    if (e.target.type === "checkbox") {
      e.target.closest("li")?.classList.toggle("checked", e.target.checked);
    }
  });

  /* 5. CHATBOT ASISTEN KOKI */
  function appendMsg(sender, text, source = "") {
    const box = $("chat-messages");
    const div = document.createElement("div");
    div.className = `msg ${sender}`;
    const label = sender === "user"
      ? "Kamu"
      : `Koki Pintar (${source === "gemini" ? "Gemini AI" : "Rule-Based"})`;
    div.innerHTML = `<span class="msg-badge">${esc(label)}</span><div>${esc(text)}</div>`;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }

  async function sendChat(text) {
    const clean = text.trim();
    if (!clean) return;
    appendMsg("user", clean);
    $("chat-input").value = "";

    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: clean, session_id: state.sessionId }),
    });
    const data = await res.json();
    appendMsg("bot", data.reply || data.error || "Terjadi kendala.", data.source);

    if (data.source === "rule_based") {
      loadPantry();
      loadRecipes();
    }
  }

  $("chat-form").addEventListener("submit", (e) => {
    e.preventDefault();
    sendChat($("chat-input").value);
  });

  document.querySelectorAll(".chip[data-prompt]").forEach((chip) => {
    chip.addEventListener("click", () => sendChat(chip.dataset.prompt));
  });

  /* INIT */
  initMotion();
  loadPantry();
  loadRecipes();
  loadPlan(false);
})();