const ABM_ID = "aplopean-banner-manager";
const ABM_KEYS = Object.freeze({
  banners: "banners",
  overrides: "classOverrides",
  sections: "sectionStates", // No longer used by the UI; registered so stored data is retained.
  library: "bannerLibrary"
});
const ABM_ORIGINAL_BANNERS = new WeakMap();
const ABM_TYPES = Object.freeze({ world: "World", module: "Module", system: "System" });
const ABM_LABELS = Object.freeze([
  "Title", "CustomBannersShort", "SearchPlaceholder", "ClearSearch", "All", "World", "Modules", "Module", "System",
  "Status", "AllStatuses", "Configured", "NoBanner", "Classification", "AllTypes", "Automatic", "ManualOverride",
  "Sort", "NameAsc", "NameDesc", "Category", "ConfiguredFirst", "DisplayMode", "GridView", "ListView",
  "CategoryNavigation", "CompendiumBrowserControls", "ManagementWorkspace", "BulkActions", "SelectVisible", "Clear",
  "AssignBanner", "Classify", "ResetBanners", "NoCustomBanner", "ImageUnavailable", "EnlargePreview",
  "BannerPreviewAlt", "SelectLabel", "PathPlaceholder", "BannerPathLabel", "BrowseImageFiles", "BannerLibrary",
  "ResetBanner", "ClassificationFor", "RemoveSavedBanner", "NoMatches", "NoMatchesHint", "Revert", "SaveChanges", "LibrarySaveCurrent",
  "LibraryEmpty"
]);

const ABM_API = foundry.applications.api;
const abmCollator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

const abmIsRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);

function abmRecord(key) {
  const value = game.settings.get(ABM_ID, key);
  return abmIsRecord(value) ? value : {};
}

function abmLibrary() {
  const value = game.settings.get(ABM_ID, ABM_KEYS.library);
  if (!Array.isArray(value)) return [];
  return value
    .filter(entry => entry && typeof entry.path === "string" && entry.path.trim())
    .map(entry => ({
      id: String(entry.id ?? foundry.utils.randomID()),
      label: String(entry.label ?? entry.path),
      path: entry.path
    }));
}

function abmNormalizeType(value) {
  const type = String(value ?? "").toLowerCase();
  return Object.hasOwn(ABM_TYPES, type) ? type : "module";
}

/** Write saved banners onto the runtime pack metadata, restoring originals for unassigned packs. */
function abmApplyBanners() {
  const banners = abmRecord(ABM_KEYS.banners);
  for (const pack of game.packs.values()) {
    if (!pack.metadata) continue;
    if (!ABM_ORIGINAL_BANNERS.has(pack)) ABM_ORIGINAL_BANNERS.set(pack, pack.metadata.banner);
    const banner = banners[pack.metadata.id ?? pack.collection];
    const next = banner || ABM_ORIGINAL_BANNERS.get(pack);
    if (next === undefined) delete pack.metadata.banner;
    else pack.metadata.banner = next;
  }
}

async function abmRefreshDirectory() {
  if (!ui.compendium?.rendered) return;
  try {
    await ui.compendium.render();
  } catch (error) {
    console.warn(`${ABM_ID} | Could not refresh Compendium Directory`, error);
  }
}

/** Runs on every connected client whenever the saved banners change. */
function abmOnBannersChanged() {
  abmApplyBanners();
  abmRefreshDirectory();
}

class AplopeanBannerManager extends ABM_API.HandlebarsApplicationMixin(ABM_API.ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: ABM_ID,
    tag: "form",
    classes: ["aplopean-app", "abm-window"],
    position: { width: 1180, height: 860 },
    window: {
      title: "ABM.Title",
      icon: "fa-solid fa-images",
      resizable: true,
      minimizable: true,
      contentClasses: ["abm-window-content"]
    },
    form: {
      handler: AplopeanBannerManager.#onSubmit,
      submitOnChange: false,
      closeOnSubmit: false
    }
  };

  static PARTS = {
    main: { template: `modules/${ABM_ID}/templates/banner-form.html` }
  };

  static #onSubmit() {
    return this._save();
  }

  #root = null;
  #events = null;
  #observer = null;
  #cards = new Map();
  #selected = new Set();
  #library = [];
  #baselineLibrary = [];
  #category = "all";
  #popoverCard = null;
  #popoverScroll = 0;
  #saving = null;
  #confirmingClose = false;

  /* -------------------------------------------- */
  /*  Lifecycle                                   */
  /* -------------------------------------------- */

  _initializeApplicationOptions(options) {
    const initialized = super._initializeApplicationOptions(options);
    // Never open larger than the browser viewport.
    initialized.position.width = Math.min(initialized.position.width, window.innerWidth - 32);
    initialized.position.height = Math.min(initialized.position.height, window.innerHeight - 48);
    return initialized;
  }

  /** Re-rendering would discard unsaved edits, so an open manager is only brought forward. */
  async render(options, legacyOptions) {
    const open = foundry.applications.instances?.get(ABM_ID);
    if (open?.rendered) {
      open.bringToFront();
      return open;
    }
    return super.render(options, legacyOptions);
  }

  _canRender(options) {
    if (!game.user?.isGM) {
      ui.notifications.warn(this.#t("ABM.GMOnly"));
      return false;
    }
    return super._canRender(options);
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const banners = abmRecord(ABM_KEYS.banners);
    const overrides = abmRecord(ABM_KEYS.overrides);
    this.#library = abmLibrary();

    const packs = [];
    for (const pack of game.packs.values()) {
      const metadata = pack.metadata ?? {};
      const id = metadata.id ?? pack.collection;
      if (!id) continue;

      const stored = overrides[id];
      const manual = Boolean(stored && stored !== "Auto");
      const autoType = abmNormalizeType(metadata.packageType || metadata.package);
      const category = manual ? abmNormalizeType(stored) : autoType;
      const banner = typeof banners[id] === "string" ? banners[id].trim() : "";
      const label = String(metadata.label ?? id);

      packs.push({
        id,
        label,
        search: [label, id, metadata.package, metadata.packageName, metadata.packageType, metadata.system,
          metadata.type, metadata.description, metadata.author?.name ?? metadata.author].filter(Boolean).join(" "),
        current: banner,
        category,
        categoryLabel: this.#typeLabel(category),
        autoType,
        autoTypeLabel: this.#typeLabel(autoType),
        manual,
        isWorld: manual && category === "world",
        isModule: manual && category === "module",
        isSystem: manual && category === "system"
      });
    }
    packs.sort((a, b) => abmCollator.compare(a.label, b.label));

    return {
      ...context,
      packs,
      labels: Object.fromEntries(ABM_LABELS.map(name => [name, this.#t(`ABM.${name}`)])),
      worldName: game.world?.title ?? this.#t("ABM.CurrentWorld")
    };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element.querySelector(".abm-form");
    if (!root) {
      console.error(`${ABM_ID} | Rendered without the manager content root.`);
      ui.notifications.error(this.#t("ABM.RenderFailed"));
      return;
    }

    this.#teardown();
    this.#root = root;
    this.#events = new AbortController();
    this.#category = "all";
    this.#baselineLibrary = foundry.utils.deepClone(this.#library);

    this.#cards = new Map([...root.querySelectorAll(".abm-card")].map(el => {
      const input = el.querySelector(".abm-path");
      const select = el.querySelector(".abm-class");
      const card = {
        id: el.dataset.pack,
        name: el.dataset.name,
        search: el.dataset.search.toLocaleLowerCase(),
        autoType: el.dataset.autoType,
        el,
        input,
        select,
        image: el.querySelector(".abm-preview"),
        checkbox: el.querySelector(".abm-check"),
        baseline: { path: input.value.trim(), override: select.value },
        requested: null,
        seen: false,
        timer: null
      };
      return [card.id, card];
    }));

    // Only request images for cards that are (nearly) on screen.
    this.#observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const card = this.#cards.get(entry.target.dataset.pack);
        if (!card) continue;
        card.seen = true;
        this.#loadPreview(card);
        this.#observer.unobserve(entry.target);
      }
    }, { root: root.querySelector(".abm-browser"), rootMargin: "300px 0px" });

    for (const card of this.#cards.values()) {
      this.#syncCard(card);
      this.#observer.observe(card.el);
    }
    for (const id of this.#selected) if (!this.#cards.has(id)) this.#selected.delete(id);

    this.#bindEvents(root);
    this.#applyFilters();
    this.#updateStats();
    this.#updateDirty();
  }

  _onClose(options) {
    this.#teardown();
    this.#selected.clear();
    super._onClose(options);
  }

  async close(options = {}) {
    await this.#saving;
    if (this.#root && this.#pendingCount() > 0) {
      if (this.#confirmingClose) return this;
      this.#confirmingClose = true;
      try {
        const discard = await this.#confirm(this.#t("ABM.UnsavedTitle"), this.#t("ABM.UnsavedCloseWarning"),
          this.#t("ABM.DiscardAndClose"), this.#t("ABM.KeepEditing"));
        if (!discard) return this;
      } finally {
        this.#confirmingClose = false;
      }
    }
    return super.close(options);
  }

  #teardown() {
    this.#events?.abort();
    this.#observer?.disconnect();
    for (const card of this.#cards.values()) {
      clearTimeout(card.timer);
      if (card.image) card.image.onload = card.image.onerror = null;
    }
    this.#cards.clear();
    this.#events = this.#observer = this.#root = this.#popoverCard = null;
  }

  /* -------------------------------------------- */
  /*  Events                                      */
  /* -------------------------------------------- */

  #bindEvents(root) {
    const signal = this.#events.signal;
    const on = (type, selector, callback) => root.addEventListener(type, event => {
      const target = event.target instanceof Element ? event.target.closest(selector) : null;
      if (target && root.contains(target)) callback(event, target);
    }, { signal });
    const click = (selector, callback) => on("click", selector, (event, target) => {
      event.preventDefault();
      callback(target, this.#cardOf(target), event);
    });

    // Enter inside a field must never submit the form (which would save everything).
    on("keydown", "input", event => {
      if (event.key === "Enter") event.preventDefault();
    });
    root.addEventListener("keydown", event => {
      if (event.key !== "Escape" || !this.#popoverCard) return;
      event.preventDefault();
      event.stopPropagation();
      this.#closePopover(true);
    }, { signal });
    root.addEventListener("pointerdown", event => {
      if (this.#popoverCard && !event.target.closest(".abm-popover, .abm-library")) this.#closePopover();
    }, { signal });
    // A late scroll event from before the popover opened must not close it, so compare positions.
    const browser = root.querySelector(".abm-browser");
    browser.addEventListener("scroll", () => {
      if (browser.scrollTop !== this.#popoverScroll) this.#closePopover();
    }, { signal, passive: true });

    on("input", ".abm-search", () => this.#applyFilters());
    on("change", ".abm-status, .abm-class-filter", () => this.#applyFilters());
    on("change", ".abm-sort", () => this.#applySort());
    click(".abm-tab", tab => {
      this.#category = tab.dataset.category;
      this.#setPressed(".abm-tab", tab);
      this.#applyFilters();
    });
    click(".abm-clear-search", () => {
      root.querySelector(".abm-search").value = "";
      this.#applyFilters();
    });
    click(".abm-reset-filters", () => {
      root.querySelector(".abm-search").value = "";
      root.querySelector(".abm-status").value = "all";
      root.querySelector(".abm-class-filter").value = "all";
      this.#category = "all";
      this.#setPressed(".abm-tab", root.querySelector(".abm-tab[data-category='all']"));
      this.#applyFilters();
    });
    click(".abm-view", button => {
      root.querySelector(".abm-browser").classList.toggle("is-list", button.dataset.view === "list");
      this.#setPressed(".abm-view", button);
      this.#closePopover();
    });

    // Path editing: update state immediately, but wait for typing to pause before requesting the image.
    on("input", ".abm-path", (_event, input) => {
      const card = this.#cardOf(input);
      clearTimeout(card.timer);
      card.timer = setTimeout(() => this.#loadPreview(card), 300);
      this.#syncCard(card);
      this.#updateStats();
      this.#updateDirty();
    });
    on("change", ".abm-path", (_event, input) => {
      const card = this.#cardOf(input);
      clearTimeout(card.timer);
      if (card.seen) this.#loadPreview(card);
      this.#applyFilters();
    });
    on("change", ".abm-class", (_event, select) => this.#commit([this.#cardOf(select)]));

    click(".abm-browse", (_button, card) => {
      this.#openFilePicker(card.input.value, path => this.#setPath([card.id], path));
    });
    click(".abm-reset", (_button, card) => this.#setPath([card.id], ""));
    click(".abm-expand", (_button, card) => this.#showPreview(card));
    click(".abm-library", (button, card) => this.#togglePopover(button, card));
    click(".abm-library-add", () => this.#addToLibrary(this.#popoverCard));
    click(".abm-library-apply", button => {
      const card = this.#popoverCard;
      const entry = this.#library.find(item => item.id === button.dataset.id);
      this.#closePopover(true);
      if (card && entry) this.#setPath([card.id], entry.path);
    });
    click(".abm-library-remove", button => {
      this.#library = this.#library.filter(entry => entry.id !== button.dataset.id);
      this.#fillPopover();
      this.#focusPopover();
      this.#updateDirty();
      ui.notifications.info(this.#t("ABM.LibraryRemoved"));
    });

    on("change", ".abm-check", (_event, checkbox) => {
      const { id } = this.#cardOf(checkbox);
      if (checkbox.checked) this.#selected.add(id);
      else this.#selected.delete(id);
      this.#updateSelection();
    });
    click(".abm-select-visible", () => {
      const visible = [...this.#cards.values()].filter(card => !card.el.hidden);
      const all = visible.every(card => this.#selected.has(card.id));
      for (const card of visible) {
        if (all) this.#selected.delete(card.id);
        else this.#selected.add(card.id);
      }
      this.#updateSelection();
    });
    click(".abm-clear-selection", () => {
      this.#selected.clear();
      this.#updateSelection();
    });
    click(".abm-bulk-assign", () => {
      const ids = [...this.#selected];
      if (!ids.length) return;
      this.#openFilePicker("", path => {
        this.#setPath(ids, path);
        ui.notifications.info(this.#plural("ABM.BulkAssigned", ids.length));
      });
    });
    click(".abm-bulk-reset", async () => {
      const ids = [...this.#selected];
      if (!ids.length) return;
      const accepted = await this.#confirm(this.#t("ABM.BulkResetTitle"), `<p>${this.#plural("ABM.BulkResetQuestion", ids.length)}</p>`,
        this.#t("ABM.Confirm"), this.#t("ABM.Cancel"));
      if (!accepted || this.#root !== root) return;
      this.#setPath(ids, "");
      ui.notifications.info(this.#t("ABM.BulkResetDone"));
    });
    on("change", ".abm-bulk-class", (_event, select) => {
      const value = select.value;
      select.value = "";
      if (!value) return;
      const cards = [...this.#selected].map(id => this.#cards.get(id)).filter(Boolean);
      for (const card of cards) card.select.value = value;
      this.#commit(cards);
    });
    click(".abm-revert", () => this.#revert());

    // Only intercept file drops, so dragging text into a path field keeps working.
    const hasFiles = event => event.dataTransfer?.types?.includes("Files");
    on("dragover", ".abm-card", event => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    });
    on("drop", ".abm-card", (event, el) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const file = event.dataTransfer.files?.[0];
      if (!file) return;
      if (!file.type.startsWith("image/")) {
        ui.notifications.warn(this.#t("ABM.DropNotImage"));
        return;
      }
      const path = `worlds/${game.world.id}/banners/${file.name}`;
      this.#setPath([el.dataset.pack], path);
      ui.notifications.info(this.#format("ABM.DropHint", { path }));
    });
  }

  /* -------------------------------------------- */
  /*  Cards                                       */
  /* -------------------------------------------- */

  #cardOf(element) {
    const el = element.closest(".abm-card");
    return el ? this.#cards.get(el.dataset.pack) : null;
  }

  #setPath(ids, path) {
    const cards = ids.map(id => this.#cards.get(id)).filter(Boolean);
    for (const card of cards) {
      clearTimeout(card.timer);
      card.input.value = String(path ?? "").trim();
    }
    this.#commit(cards);
  }

  /** Refresh derived UI once for any number of changed cards. */
  #commit(cards) {
    for (const card of cards) {
      this.#syncCard(card);
      if (card.seen) this.#loadPreview(card);
    }
    this.#applyFilters();
    this.#updateStats();
    this.#updateDirty();
  }

  #syncCard(card) {
    const manual = card.select.value !== "Auto";
    const category = manual ? abmNormalizeType(card.select.value) : card.autoType;
    const data = card.el.dataset;
    data.category = category;
    data.manual = String(manual);
    data.configured = String(Boolean(card.input.value.trim()));
    card.el.querySelector(".abm-category").textContent = this.#typeLabel(category);
  }

  #loadPreview(card) {
    const path = card.input.value.trim();
    if (card.requested === path) return;
    card.requested = path;
    const { image, el } = card;
    image.onload = image.onerror = null;
    el.classList.remove("is-loaded", "is-broken");
    if (!path) {
      image.removeAttribute("src");
      return;
    }
    image.onload = () => el.classList.add("is-loaded");
    image.onerror = () => el.classList.add("is-broken");
    image.src = path;
  }

  #applyFilters() {
    const root = this.#root;
    const query = root.querySelector(".abm-search").value.trim().toLocaleLowerCase();
    const status = root.querySelector(".abm-status").value;
    const classification = root.querySelector(".abm-class-filter").value;
    let visible = 0;
    for (const card of this.#cards.values()) {
      const { category, configured, manual } = card.el.dataset;
      const show = (!query || card.search.includes(query))
        && (this.#category === "all" || this.#category === category)
        && (status === "all" || (status === "configured") === (configured === "true"))
        && (classification === "all" || (classification === "manual") === (manual === "true"));
      card.el.hidden = !show;
      if (show) visible++;
    }
    root.querySelector(".abm-empty").hidden = visible > 0;
    root.querySelector(".abm-results").textContent = this.#format("ABM.SearchResults", { visible, total: this.#cards.size });
    this.#closePopover();
    this.#updateSelection();
  }

  /** Sorting happens only on request, so cards do not jump around while being edited. */
  #applySort() {
    const mode = this.#root.querySelector(".abm-sort").value;
    const byName = (a, b) => abmCollator.compare(a.name, b.name);
    const compare = {
      "name-asc": byName,
      "name-desc": (a, b) => byName(b, a),
      category: (a, b) => a.el.dataset.category.localeCompare(b.el.dataset.category) || byName(a, b),
      configured: (a, b) => b.el.dataset.configured.localeCompare(a.el.dataset.configured) || byName(a, b)
    }[mode] ?? byName;
    this.#root.querySelector(".abm-grid").append(...[...this.#cards.values()].sort(compare).map(card => card.el));
    this.#closePopover();
  }

  #updateStats() {
    const counts = { all: 0, world: 0, module: 0, system: 0 };
    let configured = 0;
    for (const card of this.#cards.values()) {
      counts.all++;
      counts[card.el.dataset.category]++;
      if (card.el.dataset.configured === "true") configured++;
    }
    for (const [key, value] of Object.entries(counts)) {
      this.#root.querySelector(`.abm-tab[data-category='${key}'] .abm-count`).textContent = value;
    }
    this.#root.querySelector(".abm-configured").textContent = configured;
    this.#root.querySelector(".abm-total").textContent = counts.all;
    this.#root.querySelector(".abm-meter span").style.width = `${counts.all ? (configured / counts.all) * 100 : 0}%`;
  }

  #updateSelection() {
    const count = this.#selected.size;
    let hidden = 0;
    for (const card of this.#cards.values()) {
      const selected = this.#selected.has(card.id);
      card.el.classList.toggle("is-selected", selected);
      card.checkbox.checked = selected;
      if (selected && card.el.hidden) hidden++;
    }
    this.#root.classList.toggle("has-selection", count > 0);
    this.#root.querySelector(".abm-selection").hidden = count === 0;
    let text = this.#plural("ABM.SelectedCount", count);
    if (hidden) text += ` · ${this.#format("ABM.HiddenCount", { count: hidden })}`;
    this.#root.querySelector(".abm-selection-count").textContent = text;
  }

  /* -------------------------------------------- */
  /*  Banner library                              */
  /* -------------------------------------------- */

  #togglePopover(button, card) {
    if (this.#popoverCard === card) return this.#closePopover();
    this.#closePopover();
    this.#popoverCard = card;
    this.#popoverScroll = this.#root.querySelector(".abm-browser").scrollTop;
    button.setAttribute("aria-expanded", "true");
    const popover = this.#root.querySelector(".abm-popover");
    popover.hidden = false;
    this.#fillPopover();
    this.#focusPopover();
  }

  #focusPopover() {
    this.#root.querySelector(".abm-library-add").focus({ preventScroll: true });
  }

  /** A single shared popover, built only when opened. */
  #fillPopover() {
    const popover = this.#root.querySelector(".abm-popover");
    const list = popover.querySelector(".abm-library-list");
    const template = this.#root.querySelector(".abm-library-row");
    list.replaceChildren(...this.#library.map(entry => {
      const row = template.content.firstElementChild.cloneNode(true);
      row.querySelector("img").src = entry.path;
      row.querySelector(".abm-library-name").textContent = entry.label;
      row.querySelector(".abm-library-apply").title = entry.path;
      for (const button of row.querySelectorAll("button")) button.dataset.id = entry.id;
      return row;
    }));
    popover.querySelector(".abm-library-empty").hidden = this.#library.length > 0;

    const anchor = this.#popoverCard.el.querySelector(".abm-library").getBoundingClientRect();
    const bounds = this.#root.getBoundingClientRect();
    const left = Math.max(8, anchor.right - bounds.left - popover.offsetWidth);
    const below = anchor.bottom - bounds.top + 6;
    const top = below + popover.offsetHeight > bounds.height - 8
      ? Math.max(8, anchor.top - bounds.top - popover.offsetHeight - 6)
      : below;
    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;
  }

  #closePopover(refocus = false) {
    if (!this.#popoverCard) return;
    const button = this.#popoverCard.el.querySelector(".abm-library");
    button.setAttribute("aria-expanded", "false");
    if (refocus) button.focus();
    this.#root.querySelector(".abm-popover").hidden = true;
    this.#popoverCard = null;
  }

  #addToLibrary(card) {
    const path = card?.input.value.trim();
    if (!path) return ui.notifications.warn(this.#t("ABM.AddPathFirst"));
    if (this.#library.some(entry => entry.path === path)) return ui.notifications.info(this.#t("ABM.LibraryDuplicate"));
    this.#library.push({ id: foundry.utils.randomID(), label: card.name, path });
    this.#library.sort((a, b) => abmCollator.compare(a.label, b.label));
    this.#fillPopover();
    this.#updateDirty();
    ui.notifications.info(this.#t("ABM.LibraryAdded"));
  }

  /* -------------------------------------------- */
  /*  Change tracking and saving                  */
  /* -------------------------------------------- */

  #changes() {
    const banners = [];
    const overrides = [];
    for (const card of this.#cards.values()) {
      const path = card.input.value.trim();
      if (path !== card.baseline.path) banners.push([card.id, path]);
      if (card.select.value !== card.baseline.override) overrides.push([card.id, card.select.value]);
    }
    const library = JSON.stringify(this.#library) !== JSON.stringify(this.#baselineLibrary);
    return { banners, overrides, library, count: banners.length + overrides.length + Number(library) };
  }

  #pendingCount() {
    return this.#changes().count;
  }

  #updateDirty() {
    const count = this.#pendingCount();
    this.#root.classList.toggle("has-changes", count > 0);
    this.#root.querySelector(".abm-state-text").textContent = count
      ? this.#plural("ABM.PendingCount", count)
      : this.#t("ABM.AllChangesSaved");
    this.#root.querySelector(".abm-save").disabled = Boolean(this.#saving) || count === 0;
    this.#root.querySelector(".abm-revert").disabled = Boolean(this.#saving) || count === 0;
  }

  #revert() {
    for (const card of this.#cards.values()) {
      clearTimeout(card.timer);
      card.input.value = card.baseline.path;
      card.select.value = card.baseline.override;
    }
    this.#library = foundry.utils.deepClone(this.#baselineLibrary);
    this.#commit([...this.#cards.values()]);
    ui.notifications.info(this.#t("ABM.ChangesReverted"));
  }

  /** Apply this window's additions and removals to the stored library, keeping other GMs' changes. */
  #mergeLibrary() {
    const before = new Set(this.#baselineLibrary.map(entry => entry.path));
    const after = new Set(this.#library.map(entry => entry.path));
    const merged = abmLibrary().filter(entry => after.has(entry.path) || !before.has(entry.path));
    const stored = new Set(merged.map(entry => entry.path));
    merged.push(...this.#library.filter(entry => !before.has(entry.path) && !stored.has(entry.path)));
    return foundry.utils.deepClone(merged.sort((a, b) => abmCollator.compare(a.label, b.label)));
  }

  async _save() {
    if (this.#saving || !this.#root) return false;
    if (!game.user?.isGM) {
      ui.notifications.warn(this.#t("ABM.GMOnly"));
      return false;
    }
    const changes = this.#changes();
    if (!changes.count) return true;

    // Apply only what was edited here on top of the latest stored values, so changes made
    // elsewhere (another GM) and entries for disabled modules are preserved.
    const writes = [];
    if (changes.banners.length) {
      const next = { ...abmRecord(ABM_KEYS.banners) };
      for (const [id, path] of changes.banners) {
        if (path) next[id] = path;
        else delete next[id];
      }
      writes.push([ABM_KEYS.banners, next]);
    }
    if (changes.overrides.length) {
      const next = { ...abmRecord(ABM_KEYS.overrides) };
      for (const [id, value] of changes.overrides) {
        if (value !== "Auto") next[id] = value;
        else delete next[id];
      }
      writes.push([ABM_KEYS.overrides, next]);
    }
    if (changes.library) writes.push([ABM_KEYS.library, this.#mergeLibrary()]);

    const root = this.#root;
    const label = root.querySelector(".abm-save-label");
    let finishSaving;
    this.#saving = new Promise(resolve => finishSaving = resolve);
    label.textContent = this.#t("ABM.Saving");
    this.#updateDirty();

    // Remember exactly what is being written; edits made while saving stay pending.
    const savedLibrary = foundry.utils.deepClone(this.#library);
    const written = [];
    try {
      for (const [key, value] of writes) {
        const previous = foundry.utils.deepClone(game.settings.get(ABM_ID, key));
        await game.settings.set(ABM_ID, key, value);
        written.push([key, previous]);
      }
      for (const [id, path] of changes.banners) {
        const card = this.#cards.get(id);
        if (card) card.baseline.path = path;
      }
      for (const [id, value] of changes.overrides) {
        const card = this.#cards.get(id);
        if (card) card.baseline.override = value;
      }
      this.#baselineLibrary = savedLibrary;
      ui.notifications.info(this.#t("ABM.SaveSuccess"));
      return true;
    } catch (error) {
      console.error(`${ABM_ID} | Failed to save configuration`, error);
      for (const [key, previous] of written.reverse()) {
        try {
          await game.settings.set(ABM_ID, key, previous);
        } catch (rollbackError) {
          console.error(`${ABM_ID} | Rollback of "${key}" failed`, rollbackError);
        }
      }
      ui.notifications.error(`${this.#t("ABM.SaveFailed")} (${error.message})`);
      return false;
    } finally {
      this.#saving = null;
      finishSaving();
      if (this.#root === root) {
        label.textContent = this.#t("ABM.SaveChanges");
        this.#updateDirty();
      }
    }
  }

  /* -------------------------------------------- */
  /*  Dialogs and helpers                         */
  /* -------------------------------------------- */

  async #openFilePicker(current, callback) {
    const root = this.#root;
    try {
      const base = foundry.applications.apps.FilePicker;
      const Picker = base.implementation ?? base; // Respect hosting providers' custom pickers.
      await new Picker({
        type: "image",
        current: current ?? "",
        callback: path => {
          if (typeof path === "string" && path.trim() && this.#root === root) callback(path);
        }
      }).render({ force: true });
    } catch (error) {
      console.error(`${ABM_ID} | FilePicker failed`, error);
      ui.notifications.error(this.#t("ABM.FilePickerFailed"));
    }
  }

  #showPreview(card) {
    const path = card.input.value.trim();
    if (!path) return;
    ABM_API.DialogV2.prompt({
      classes: ["abm-dialog"],
      window: { title: `${this.#t("ABM.BannerPreview")} — ${card.name}` },
      position: { width: Math.min(820, window.innerWidth - 32) },
      content: `<img class="abm-preview-full" src="${foundry.utils.escapeHTML(path)}" alt="${foundry.utils.escapeHTML(card.name)}">`,
      ok: { label: this.#t("ABM.Close") },
      rejectClose: false
    });
  }

  async #confirm(title, content, yes, no) {
    return Boolean(await ABM_API.DialogV2.confirm({
      classes: ["abm-dialog"],
      window: { title },
      content,
      yes: { label: yes },
      no: { label: no },
      rejectClose: false,
      modal: true
    }));
  }

  #setPressed(selector, active) {
    for (const item of this.#root.querySelectorAll(selector)) {
      item.setAttribute("aria-pressed", String(item === active));
    }
  }

  #t(key) {
    return game.i18n.localize(key);
  }

  #format(key, data) {
    return game.i18n.format(key, data);
  }

  #plural(key, count) {
    return this.#format(`${key}${count === 1 ? "One" : ""}`, { count });
  }

  #typeLabel(type) {
    return this.#t(`ABM.${ABM_TYPES[type] ?? "Module"}`);
  }

  /** Kept for macros and other modules that used the previous public methods. */
  applyBanners() {
    abmApplyBanners();
  }

  refreshCompendiumDirectory() {
    return abmRefreshDirectory();
  }
}

Hooks.once("init", () => {
  const register = (key, type, fallback, onChange) =>
    game.settings.register(ABM_ID, key, { scope: "world", config: false, type, default: fallback, onChange });
  register(ABM_KEYS.banners, Object, {}, abmOnBannersChanged);
  register(ABM_KEYS.overrides, Object, {});
  register(ABM_KEYS.sections, Object, {});
  register(ABM_KEYS.library, Array, []);

  // Translation files are not loaded yet during init, so pass keys and let Foundry localize them.
  game.settings.registerMenu(ABM_ID, "openManager", {
    name: "ABM.MenuName",
    label: "ABM.MenuLabel",
    hint: "ABM.MenuHint",
    icon: "fa-solid fa-images",
    type: AplopeanBannerManager,
    restricted: true
  });

  game.aplopeanBannerManager = new AplopeanBannerManager();
});

Hooks.once("ready", abmOnBannersChanged);

Hooks.on("renderCompendiumDirectory", (_directory, html) => {
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root) return;
  const banners = abmRecord(ABM_KEYS.banners);
  for (const element of root.querySelectorAll("[data-pack]")) {
    const banner = banners[element.dataset.pack];
    if (!banner) continue;
    const image = element.querySelector("img.compendium-banner, img");
    if (image) {
      if (image.getAttribute("src") !== banner) image.src = banner;
    } else {
      element.style.backgroundImage = `url("${CSS.escape(banner)}")`;
    }
  }
});
