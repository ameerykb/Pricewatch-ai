/* PriceWatch Control Center - front end (no build step, no framework) */
(() => {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (n) => (n == null ? "–" : "₹" + Math.round(Number(n)).toLocaleString("en-IN"));
  const shortName = (name) => String(name || "").replace(/^VoltEdge\s+/, "");
  const APPROVAL_WINDOW_MS = 24 * 3600 * 1000;

  let state = null;
  let links = {};
  let alertFilter = "all";
  let shownReportId = null;
  const chatSession = "dash-" + Math.random().toString(36).slice(2, 10);

  // ------------------------------------------------------------ time
  function when(iso) {
    if (!iso) return "never";
    const d = new Date(iso);
    const now = new Date();
    const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
    const sameDay = d.toDateString() === now.toDateString();
    const yesterday = new Date(now.getTime() - 864e5).toDateString() === d.toDateString();
    if (sameDay) return `today ${time}`;
    if (yesterday) return `yesterday ${time}`;
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) + ", " + time;
  }
  const shortWhen = (iso) => {
    const w = when(iso);
    return w.startsWith("today ") ? w.slice(6) : w;
  };

  // ------------------------------------------------------------ toast
  let toastTimer;
  function toast(text, isError = false) {
    const t = $("#toast");
    t.textContent = text;
    t.classList.toggle("error", isError);
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), isError ? 7000 : 4500);
  }

  // ------------------------------------------------------------ api
  async function api(path, options = {}) {
    const res = await fetch(path, {
      headers: { "Content-Type": "application/json" },
      ...options,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    let data = {};
    try { data = await res.json(); } catch (e) { /* empty body */ }
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  async function refresh() {
    try {
      state = await api("/api/state");
      $("#banner").hidden = true;
      render();
    } catch (e) {
      const b = $("#banner");
      b.textContent = e.message.includes("Database")
        ? "Can't reach the price database. Check that Docker Desktop is running."
        : "Can't load data: " + e.message;
      b.hidden = false;
    }
  }

  // ------------------------------------------------------------ navigation
  function show(view) {
    $$(".nav button").forEach((b) => b.toggleAttribute("aria-current", b.dataset.view === view));
    $$(".nav button[aria-current]").forEach((b) => b.setAttribute("aria-current", "page"));
    $$(".view").forEach((v) => (v.hidden = v.id !== "view-" + view));
    if (location.hash !== "#" + view) history.replaceState(null, "", "#" + view);
    if (view === "chat") setTimeout(() => $("#chat-input").focus(), 0);
  }
  $$(".nav button").forEach((b) => b.addEventListener("click", () => show(b.dataset.view)));
  $("#open-alerts").addEventListener("click", (e) => { e.preventDefault(); show("alerts"); });

  // ------------------------------------------------------------ derived data
  function isExpired(a) {
    return a.status === "pending" && Date.now() - new Date(a.created_at).getTime() > APPROVAL_WINDOW_MS;
  }
  function alertStatus(a) {
    if (isExpired(a)) return { cls: "st-ignored", label: "Expired" };
    return {
      pending: { cls: "st-pending", label: "Waiting" },
      approved: { cls: "st-approved", label: "Approved" },
      ignored: { cls: "st-ignored", label: "Ignored" },
      info: { cls: "st-info", label: "For information" },
    }[a.status] || { cls: "st-info", label: a.status };
  }
  const waitingAlerts = () => (state?.alerts || []).filter((a) => a.status === "pending" && !isExpired(a));

  function position(p) {
    const inStock = p.listings.filter((l) => l.price != null && l.in_stock);
    if (!inStock.length) return { kind: "none" };
    const cheapest = inStock.reduce((a, b) => (b.price < a.price ? b : a));
    const diff = p.our_price - cheapest.price;
    if (diff > 0) return { kind: "under", diff, cheapest };
    if (diff === 0) return { kind: "even", cheapest };
    return { kind: "good", diff: -diff, cheapest };
  }

  // ------------------------------------------------------------ render: overview
  function renderSummary() {
    const products = state.products;
    const undercut = products.filter((p) => position(p).kind === "under").length;
    const waiting = waitingAlerts().length;
    const listings = products.flatMap((p) => p.listings);
    const read = listings.filter((l) => l.scraped_at && state.last_check &&
      Math.abs(new Date(state.last_check) - new Date(l.scraped_at)) < 10 * 60 * 1000).length;

    $("#summary").innerHTML = `
      <div class="${undercut ? "tone-under" : "tone-good"}">
        <strong>${undercut} of ${products.length}</strong>
        <span>${undercut === 1 ? "product has" : "products have"} a cheaper competitor</span>
      </div>
      <div class="${waiting ? "tone-wait" : ""}">
        <strong>${waiting}</strong>
        <span>${waiting === 1 ? "alert is" : "alerts are"} waiting for approval in Slack</span>
      </div>
      <div>
        <strong>${state.last_check ? esc(shortWhen(state.last_check)) : "Not yet"}</strong>
        <span>${state.last_check ? `last price check, ${read} of ${listings.length} pages read` : "Run a price check to start"}</span>
      </div>`;
  }

  function groupMarkers(priced, ourPrice, pct) {
    // Competitors at the same price and stock status share one dot and one label.
    const groups = new Map();
    for (const l of priced) {
      const key = `${l.price}|${l.in_stock}`;
      if (!groups.has(key)) groups.set(key, { price: l.price, in_stock: l.in_stock, names: [] });
      groups.get(key).names.push(l.competitor);
    }
    return [...groups.values()].map((g) => ({
      ...g, pct: pct(g.price), cheaper: g.in_stock && g.price < ourPrice,
    }));
  }

  function placeLabels(markers) {
    // Labels sit under the line; a label that would collide moves down a row (up to 3 rows).
    const MIN_GAP = 17; // percent of the track width a label needs
    const rowEnds = [];
    for (const m of [...markers].sort((a, b) => a.pct - b.pct)) {
      let row = rowEnds.findIndex((end) => m.pct - end >= MIN_GAP);
      if (row === -1) row = rowEnds.length < 3 ? rowEnds.length : rowEnds.indexOf(Math.min(...rowEnds));
      rowEnds[row] = m.pct;
      m.row = row;
    }
    return Math.max(0, ...markers.map((m) => m.row));
  }

  function ladderHTML(p) {
    const priced = p.listings.filter((l) => l.price != null);
    const values = [p.our_price, p.min_price, ...priced.map((l) => l.price)];
    let lo = Math.min(...values), hi = Math.max(...values);
    const span = hi - lo || hi * 0.2 || 100;
    lo -= span * 0.08; hi += span * 0.08;
    const pct = (v) => ((v - lo) / (hi - lo)) * 100;

    const markers = groupMarkers(priced, p.our_price, pct);
    const rows = placeLabels(markers);

    const floor = `<div class="track-floor-zone" style="left:0;width:${pct(p.min_price).toFixed(2)}%" title="Below our minimum price ${money(p.min_price)}"></div>`;
    const ours = `<div class="mk mk-ours" style="left:${pct(p.our_price).toFixed(2)}%">
        <span class="lbl">You ${money(p.our_price)}</span><span class="tick"></span></div>`;
    const comps = markers.map((m) => `
      <div class="mk mk-comp${m.cheaper ? " cheaper" : ""}${m.in_stock ? "" : " oos"} row${m.row}"
           style="left:${m.pct.toFixed(2)}%" title="${esc(m.names.join(" and "))}: ${money(m.price)}${m.in_stock ? "" : " (out of stock)"}">
        <span class="dot"></span>
        <span class="lbl">${esc(m.names.join(" & "))} <b>${money(m.price)}</b>${m.in_stock ? "" : "<br>out of stock"}</span>
      </div>`).join("");

    const pos = position(p);
    let verdict;
    if (pos.kind === "under") verdict = `<div class="ladder-verdict verdict-under"><b>${money(pos.diff)} above ${esc(pos.cheapest.competitor)}</b>cheapest in stock</div>`;
    else if (pos.kind === "even") verdict = `<div class="ladder-verdict verdict-even"><b>Level with ${esc(pos.cheapest.competitor)}</b>joint cheapest</div>`;
    else if (pos.kind === "good") verdict = `<div class="ladder-verdict verdict-good"><b>Cheapest by ${money(pos.diff)}</b>next is ${esc(pos.cheapest.competitor)}</div>`;
    else verdict = `<div class="ladder-verdict"><b>No competitor data</b>run a price check</div>`;

    return `
      <div class="ladder-row">
        <div>
          <div class="ladder-name">${esc(shortName(p.name))}</div>
          <div class="ladder-meta">Minimum price ${money(p.min_price)}</div>
        </div>
        <div class="track rows-${rows + 1}" role="img" aria-label="${esc(shortName(p.name))}: our price ${money(p.our_price)}; ${markers.map((m) => `${esc(m.names.join(" and "))} ${money(m.price)}`).join(", ")}">
          <div class="track-line"></div>${floor}${comps}${ours}
        </div>
        ${verdict}
      </div>`;
  }

  function renderLadders() {
    const hasData = state.products.some((p) => p.listings.some((l) => l.price != null));
    $("#ladders").innerHTML = hasData
      ? state.products.map(ladderHTML).join("")
      : `<div class="empty">No prices yet. Run a price check to read the competitor stores.<br>
           <button class="btn primary" data-action="run-scraper">Run price check</button></div>`;
  }

  function alertTitle(a) {
    const kind = { price_drop: "cut the price of", price_increase: "raised the price of", out_of_stock: "ran out of", back_in_stock: "restocked" }[a.alert_type] || "changed";
    return `${a.competitor} ${kind} ${shortName(a.product)}`;
  }
  function alertChange(a) {
    if (a.alert_type === "out_of_stock") return `Out of stock, last price ${money(a.new_price)}`;
    if (a.alert_type === "back_in_stock") return a.old_price === a.new_price ? `Back in stock at ${money(a.new_price)}` : `Back in stock, ${money(a.old_price)} to ${money(a.new_price)}`;
    const pct = a.change_pct != null ? ` (${a.change_pct > 0 ? "+" : "−"}${Math.abs(a.change_pct)}%)` : "";
    return `${money(a.old_price)} to ${money(a.new_price)}${pct}`;
  }
  function aiRec(a) {
    const verb = { match: "Match", undercut: "Undercut", hold: "Hold", raise: "Raise" }[a.ai_action] || a.ai_action || "Review";
    return `${verb} at ${money(a.recommended_price)}`;
  }

  function renderWaiting() {
    const items = waitingAlerts().slice(0, 4);
    $("#waiting-list").innerHTML = items.length ? items.map((a) => `
      <li>
        <div class="alert-line">
          <div>
            <div class="alert-title">${esc(alertTitle(a))}</div>
            <div class="alert-change">${esc(alertChange(a))}. AI suggests: ${esc(aiRec(a))}</div>
          </div>
          <a class="btn" href="${esc(links.slack || "#")}" target="_blank" rel="noopener">Decide in Slack</a>
        </div>
      </li>`).join("")
      : `<li class="empty">Nothing is waiting. New AI recommendations appear here and in Slack.</li>`;
  }

  function renderActivity() {
    const ev = [];
    for (const c of state.changes) ev.push({ at: c.changed_at, html: `Our price for ${esc(shortName(c.product))} changed from ${money(c.old_price)} to ${money(c.new_price)}` });
    for (const a of state.alerts) {
      if (a.status === "approved" || a.status === "ignored") ev.push({ at: a.decided_at || a.created_at, html: `${a.status === "approved" ? "Approved" : "Ignored"}: ${esc(aiRec(a).toLowerCase())} for ${esc(shortName(a.product))}` });
      ev.push({ at: a.created_at, html: `${esc(alertTitle(a))}` });
    }
    for (const e of state.errors) ev.push({ at: e.created_at, html: `<span class="kind-error">Couldn't read ${esc(e.competitor || "a store")}${e.product ? " for " + esc(shortName(e.product)) : ""}</span>` });
    ev.sort((x, y) => new Date(y.at) - new Date(x.at));
    $("#activity").innerHTML = ev.length
      ? ev.slice(0, 8).map((e) => `<li><time datetime="${esc(e.at)}">${esc(shortWhen(e.at))}</time><span>${e.html}</span></li>`).join("")
      : `<li class="empty">No activity yet.</li>`;
  }

  // ------------------------------------------------------------ render: stores
  function renderStores() {
    const table = $("#store-table");
    if (table.contains(document.activeElement)) return; // don't overwrite while someone is typing
    const comps = [...new Set(state.products.flatMap((p) => p.listings.map((l) => l.competitor)))];
    if (!state.demo_store_online) {
      table.innerHTML = `<tbody><tr><td class="empty">The demo stores aren't reachable. Check that the demo-store container is running.</td></tr></tbody>`;
      return;
    }
    table.innerHTML = `
      <thead><tr><th scope="col">Product</th>${comps.map((c) => `<th scope="col">${esc(c)}</th>`).join("")}</tr></thead>
      <tbody>${state.products.map((p) => `
        <tr>
          <th scope="row" class="prod">${esc(shortName(p.name))}<small>Our price ${money(p.our_price)}</small></th>
          ${comps.map((c) => {
            const l = p.listings.find((x) => x.competitor === c);
            if (!l || l.live_price == null) return `<td>–</td>`;
            const changed = l.price != null && (l.price !== l.live_price || l.in_stock !== l.live_in_stock);
            const note = l.price == null ? "Not read yet"
              : changed ? "Changed, not checked yet"
              : `Last read ${shortWhen(l.scraped_at)}`;
            return `<td>
              <div class="cell-edit">
                <label class="money-input"><span>₹</span>
                  <input type="number" min="1" step="1" inputmode="numeric" value="${esc(l.live_price)}"
                         data-store="${esc(l.store)}" data-slug="${esc(l.slug)}" data-old="${esc(l.live_price)}"
                         aria-label="${esc(c)} price for ${esc(shortName(p.name))}">
                </label>
                <label class="switch"><input type="checkbox" ${l.live_in_stock ? "checked" : ""}
                       data-store="${esc(l.store)}" data-slug="${esc(l.slug)}"
                       aria-label="${esc(c)} has ${esc(shortName(p.name))} in stock">In stock</label>
              </div>
              <div class="cell-note${changed ? " changed" : ""}">${esc(note)} <a href="${esc(l.public_url)}" target="_blank" rel="noopener">View page</a></div>
            </td>`;
          }).join("")}
        </tr>`).join("")}
      </tbody>`;
  }

  $("#store-table").addEventListener("change", async (e) => {
    const el = e.target;
    const body = { store: el.dataset.store, slug: el.dataset.slug };
    if (el.type === "checkbox") body.in_stock = el.checked;
    else {
      if (el.value === el.dataset.old) return;
      body.price = el.value;
    }
    try {
      const r = await api("/api/store/price", { method: "POST", body });
      toast(el.type === "checkbox"
        ? `Saved. ${r.in_stock ? "In stock" : "Out of stock"} at the store. Run a price check to detect it.`
        : `Saved. The store now shows ${money(r.price)}. Run a price check to detect it.`);
      el.blur();
      await refresh();
    } catch (err) { toast(err.message, true); }
  });
  $("#store-table").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches("input[type=number]")) e.target.blur();
  });

  // ------------------------------------------------------------ render: alerts
  function renderAlerts() {
    const list = state.alerts.filter((a) => alertFilter === "all" || (a.status === alertFilter && !(alertFilter === "pending" && isExpired(a))));
    $("#alert-list").innerHTML = list.length ? list.map((a) => {
      const st = alertStatus(a);
      return `<li>
        <div class="alert-line">
          <div>
            <div class="alert-title">${esc(alertTitle(a))}</div>
            <div class="alert-change">${esc(alertChange(a))}</div>
          </div>
          <span class="status ${st.cls}">${esc(st.label)}</span>
        </div>
        <div class="alert-ai">
          <span class="rec">AI recommends: ${esc(aiRec(a))}</span>
          ${a.ai_summary ? `<p>${esc(a.ai_summary)}</p>` : ""}
        </div>
        <div class="alert-foot">
          <time datetime="${esc(a.created_at)}">${esc(when(a.created_at))}</time>
          ${a.status === "pending" && !isExpired(a) ? `<a href="${esc(links.slack || "#")}" target="_blank" rel="noopener">Decide in Slack</a>` : ""}
          ${a.decided_at && a.status !== "pending" ? `<span>Decided ${esc(when(a.decided_at))}</span>` : ""}
        </div>
      </li>`;
    }).join("") : `<li class="empty">${alertFilter === "all" ? "No alerts yet. Change a competitor price, then run a price check." : "No alerts in this group."}</li>`;
  }
  $("#alert-filter").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    alertFilter = b.dataset.filter;
    $$("#alert-filter button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    if (state) renderAlerts();
  });

  // ------------------------------------------------------------ render: report
  function mrkdwn(text) {
    // Slack formatting -> HTML (escaped first): *bold*, _italic_, bullet lines, <url|label>, :emoji:
    const lines = esc(text).replace(/:[a-z_]+:/g, "").split("\n");
    let html = "", inList = false;
    for (let raw of lines) {
      let line = raw.trim()
        .replace(/&lt;(https?:\/\/[^|&]+)\|([^&]+)&gt;/g, '<a href="$1" target="_blank" rel="noopener">$2</a>')
        .replace(/\*([^*]+)\*/g, "<strong>$1</strong>")
        .replace(/(^|\s)_([^_]+)_/g, "$1<em>$2</em>");
      const bullet = /^([•\-*]|\d+\.)\s+/.test(raw.trim()) && !/^\*[^*]+\*$/.test(raw.trim());
      if (bullet) {
        if (!inList) { html += "<ul>"; inList = true; }
        html += `<li>${line.replace(/^([•\-]|\d+\.)\s+/, "")}</li>`;
      } else {
        if (inList) { html += "</ul>"; inList = false; }
        if (line) html += `<p>${line}</p>`;
      }
    }
    return html + (inList ? "</ul>" : "");
  }

  function renderReport() {
    const reports = state.reports;
    const current = reports.find((r) => r.id === shownReportId) || reports[0];
    $("#report-main").innerHTML = current ? `
      <div class="panel-head"><h2>${esc(current.period)}</h2><span class="note">Written ${esc(when(current.created_at))}</span></div>
      <div class="report-body">${mrkdwn(current.body)}</div>`
      : `<div class="empty">No report yet. Write one now; it also goes to Slack.<br>
           <button class="btn primary" data-action="run-report">Write report now</button></div>`;
    $("#report-history").innerHTML = reports.length ? reports.map((r) => `
      <li><button type="button" data-report="${r.id}">${esc(r.period)}</button>
      <div class="report-meta">${esc(when(r.created_at))}</div></li>`).join("")
      : `<li class="empty">Reports you write appear here.</li>`;
  }
  $("#report-history").addEventListener("click", (e) => {
    const b = e.target.closest("[data-report]");
    if (!b) return;
    shownReportId = Number(b.dataset.report);
    renderReport();
  });

  // ------------------------------------------------------------ render all
  function render() {
    renderSummary();
    renderLadders();
    renderWaiting();
    renderActivity();
    renderStores();
    renderAlerts();
    renderReport();
    const waiting = waitingAlerts().length;
    const badge = $("#nav-waiting");
    badge.hidden = !waiting;
    badge.textContent = waiting;
    $("#rail-status").textContent = state.last_check ? `Last price check ${when(state.last_check)}` : "No price check yet";
  }

  // ------------------------------------------------------------ actions
  function busy(action, on, label) {
    $$(`[data-action="${action}"]`).forEach((b) => {
      if (on) { b.dataset.label = b.textContent; b.disabled = true; b.innerHTML = `<span class="spin" aria-hidden="true"></span>${esc(label)}`; }
      else if (b.dataset.label) { b.disabled = false; b.textContent = b.dataset.label; }
    });
  }

  async function runScraper() {
    const before = state?.last_check;
    busy("run-scraper", true, "Checking prices…");
    try {
      await api("/api/run-scraper", { method: "POST" });
      toast("Price check started. It reads each store page, one per second.");
      // finished = a newer check time that has stopped moving for a few seconds
      let lastSeen = before, stable = 0;
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        await refresh();
        const now = state?.last_check;
        if (now && now !== before) {
          stable = now === lastSeen ? stable + 1 : 0;
          lastSeen = now;
          if (stable >= 3) break;
        }
      }
      toast("Price check finished. Big changes go to the AI and appear in Alerts and Slack within a minute.");
    } catch (e) {
      toast(e.message, true);
    } finally {
      busy("run-scraper", false);
    }
  }

  async function runReport() {
    const latest = state?.reports?.[0]?.id;
    busy("run-report", true, "Writing report…");
    try {
      await api("/api/run-report", { method: "POST" });
      toast("The AI is writing the report. It appears here and in Slack in about a minute.");
      for (let i = 0; i < 45; i++) {
        await new Promise((r) => setTimeout(r, 4000));
        await refresh();
        if (state?.reports?.[0]?.id !== latest) { shownReportId = null; renderReport(); toast("Report ready."); break; }
      }
    } catch (e) {
      toast(e.message, true);
    } finally {
      busy("run-report", false);
    }
  }

  async function storeAction(action) {
    try {
      await api(`/api/store/${action}`, { method: "POST" });
      toast(action === "reset" ? "Stores reset to their starting prices." : "Prices shuffled at a few stores. Run a price check to detect the changes.");
      await refresh();
    } catch (e) { toast(e.message, true); }
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-action]");
    if (!b || b.disabled) return;
    const a = b.dataset.action;
    if (a === "run-scraper") runScraper();
    else if (a === "run-report") runReport();
    else if (a === "shuffle" || a === "reset") storeAction(a);
  });

  // ------------------------------------------------------------ chat
  function addMsg(cls, text) {
    const div = document.createElement("div");
    div.className = "msg " + cls;
    div.textContent = text;
    $("#chat-log").appendChild(div);
    $("#chat-log").scrollTop = $("#chat-log").scrollHeight;
    return div;
  }
  async function ask(question) {
    const input = $("#chat-input");
    const button = $("#chat-form button");
    if (!question.trim()) return;
    addMsg("user", question);
    input.value = "";
    input.disabled = button.disabled = true;
    const thinking = addMsg("ai thinking", "Looking it up in the price database…");
    try {
      const r = await api("/api/chat", { method: "POST", body: { message: question, sessionId: chatSession } });
      thinking.remove();
      addMsg("ai", r.answer.replace(/\*\*(.+?)\*\*/g, "$1"));
    } catch (e) {
      thinking.remove();
      addMsg("err", e.message);
    } finally {
      input.disabled = button.disabled = false;
      input.focus();
    }
  }
  $("#chat-form").addEventListener("submit", (e) => { e.preventDefault(); ask($("#chat-input").value); });
  $("#suggest").addEventListener("click", (e) => { if (e.target.matches("button")) ask(e.target.textContent); });

  // ------------------------------------------------------------ theme
  function syncThemeLabel() {
    $("#theme-label").textContent = document.documentElement.dataset.theme === "dark" ? "Light mode" : "Dark mode";
  }
  $("#theme-toggle").addEventListener("click", () => {
    const dark = document.documentElement.dataset.theme !== "dark";
    if (dark) document.documentElement.dataset.theme = "dark"; else delete document.documentElement.dataset.theme;
    try { localStorage.setItem("pw-theme", dark ? "dark" : "light"); } catch (e) { /* storage unavailable */ }
    syncThemeLabel();
  });
  syncThemeLabel();

  // ------------------------------------------------------------ start
  async function loadLinks() {
    try {
      links = await api("/api/links");
      $("#link-slack").href = links.slack;
      $("#alerts-slack").href = links.slack;
      $("#link-n8n").href = links.n8n;
      $("#link-runs").href = links.executions;
      if (state) { renderWaiting(); renderAlerts(); }
    } catch (e) { /* links keep their defaults */ }
  }

  const VIEWS = ["overview", "stores", "alerts", "chat", "report"];
  const fromHash = () => { const v = location.hash.slice(1); return VIEWS.includes(v) ? v : "overview"; };
  window.addEventListener("hashchange", () => show(fromHash()));
  show(fromHash());
  refresh();
  loadLinks();
  setInterval(() => { if (!document.hidden) refresh(); }, 6000);
})();
