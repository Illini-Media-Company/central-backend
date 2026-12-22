/*
 * Equipment tracker main page: the inventory table, search/scan, the item
 * detail view, and the check out / return forms.
 *
 * The add/edit form lives in equipment.js. This file opens it through
 * window.openEquipmentForm(item?) and listens for its "equipment:saved" event
 * to refresh the table.
 */
(() => {
    const byId = id => document.getElementById(id);
    const app = byId("equipment-app");
    const api = app.dataset.api; // ends with "/"

    const STATUS = {
        available: { label: "Available", icon: "bi-check-circle" },
        checked_out: { label: "Checked out", icon: "bi-box-arrow-right" },
        retired: { label: "Retired", icon: "bi-archive" },
    };

    const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
    const dateFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
    const dateTimeFmt = new Intl.DateTimeFormat("en-US", {
        month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
    });

    let equipment = [];
    let current = null; // item open in the detail / checkout / return modals

    const modalEls = {
        detail: byId("eq-detail-modal"),
        checkout: byId("eq-checkout-modal"),
        ret: byId("eq-return-modal"),
    };
    const modals = Object.fromEntries(Object.entries(modalEls).map(
        ([key, node]) => [key, bootstrap.Modal.getOrCreateInstance(node)]
    ));

    // ——— Helpers ——————————————————————————————————————————————————————————

    /** Small DOM builder. Text always goes in through textContent (no HTML injection). */
    function el(tag, props = {}, ...children) {
        const node = document.createElement(tag);
        for (const [key, value] of Object.entries(props)) {
            if (value == null || value === false) continue;
            if (key === "class") node.className = value;
            else if (key === "text") node.textContent = value;
            else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
            else node.setAttribute(key, value === true ? "" : value);
        }
        for (const child of children.flat()) {
            if (child == null || child === false) continue;
            node.append(child instanceof Node ? child : document.createTextNode(String(child)));
        }
        return node;
    }

    const icon = name => el("i", { class: `bi ${name}`, "aria-hidden": "true" });

    function formatMoney(value) {
        return value == null ? "—" : money.format(value);
    }

    // purchase_date is "YYYY-MM-DD"; build it in local time so it doesn't shift a day.
    function formatDate(iso) {
        if (!iso) return null;
        const [y, m, d] = iso.split("-").map(Number);
        return dateFmt.format(new Date(y, m - 1, d));
    }

    function formatDay(iso) {
        return iso ? dateFmt.format(new Date(iso)) : null;
    }

    function formatDateTime(iso) {
        return iso ? dateTimeFmt.format(new Date(iso)) : null;
    }

    function statusPill(status) {
        const s = STATUS[status] || { label: status, icon: "bi-question-circle" };
        return el("span", { class: `eq-pill ${status}` }, icon(s.icon), s.label);
    }

    /** Shows a page-level message (shares the #message box with the add/edit form). */
    function showMessage(text, success = false) {
        const box = byId("message");
        box.textContent = text;
        box.className = `alert alert-${success ? "success" : "danger"}`;
        box.hidden = false;
        box.scrollIntoView({ block: "nearest" });
    }

    function showError(boxId, text) {
        const box = byId(boxId);
        box.replaceChildren(icon("bi-exclamation-circle"), el("span", { text }));
        box.hidden = !text;
    }

    function clearError(boxId) {
        byId(boxId).hidden = true;
    }

    /**
     * Calls the equipment API. POSTs when `data` is given. Throws an Error
     * whose message is the backend's `error` text so it can be shown as-is.
     */
    async function request(path = "", data) {
        const options = { credentials: "same-origin" };
        if (data !== undefined) {
            options.method = "POST";
            options.headers = {
                "Content-Type": "application/json",
                "X-CSRFToken": document.querySelector('meta[name="csrf-token"]').content,
            };
            options.body = JSON.stringify(data);
        }

        let response;
        try {
            response = await fetch(`${api}${path}`, options);
        } catch {
            throw new Error("Couldn't reach the server. Check your connection and try again.");
        }

        if (response.redirected || response.status === 401) {
            throw new Error("Your session expired. Log in again and reload this page.");
        }
        const isJson = response.headers.get("content-type")?.includes("application/json");
        if (!isJson) {
            if (response.status === 403) {
                throw new Error("You don't have access to the equipment tracker, or your session expired. Reload and try again.");
            }
            throw new Error(`The server returned an unexpected response (${response.status}). Your change may not have been saved.`);
        }

        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.error || `The request failed (${response.status}).`);
        }
        return result;
    }

    const itemPath = (barcode, action = "") =>
        encodeURIComponent(barcode) + (action ? `/${action}` : "");

    /** Disables a button while an action runs so it can't be submitted twice. */
    async function withBusy(button, action) {
        if (button.disabled) return;
        button.disabled = true;
        try {
            await action();
        } finally {
            button.disabled = false;
        }
    }

    // ——— Loading & table ——————————————————————————————————————————————————

    async function loadEquipment() {
        try {
            const result = await request();
            equipment = result.equipment || [];
            renderTable();
        } catch (error) {
            byId("eq-summary").textContent = "Couldn't load equipment.";
            setTableMessage(error.message);
            showMessage(error.message);
        }
    }

    /** Replaces one item in the local list (or adds it) and redraws. */
    function upsert(item) {
        const index = equipment.findIndex(e => e.barcode_id === item.barcode_id);
        if (item.status === "retired") {
            if (index >= 0) equipment.splice(index, 1);
        } else if (index >= 0) {
            equipment[index] = item;
        } else {
            equipment.push(item);
            equipment.sort((a, b) => (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base" }));
        }
        renderTable();
    }

    function searchText(item) {
        return [
            item.name,
            item.barcode_id,
            item.description,
            item.borrower?.name,
            item.borrower?.email,
            ...(item.kit_contents || []),
        ].filter(Boolean).join(" ").toLowerCase();
    }

    function filtered() {
        const terms = byId("eq-search").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const status = byId("eq-status-filter").value;
        return equipment.filter(item => {
            if (status && item.status !== status) return false;
            const text = searchText(item);
            return terms.every(term => text.includes(term));
        });
    }

    function setTableMessage(text) {
        byId("eq-table").tBodies[0].replaceChildren(
            el("tr", {}, el("td", { colspan: "4", class: "eq-empty", text }))
        );
    }

    function renderSummary() {
        const out = equipment.filter(e => e.status === "checked_out").length;
        const total = equipment.reduce((sum, e) => sum + (e.value || 0), 0);
        const noun = equipment.length === 1 ? "item" : "items";
        byId("eq-summary").textContent =
            `${equipment.length} ${noun} · ${out} checked out · ${formatMoney(total)} total value`;
    }

    function borrowerCell(item) {
        if (!item.borrower) return el("span", { class: "eq-muted", text: "Never checked out" });
        const out = item.status === "checked_out";
        const when = out ? item.checked_out_at : item.returned_at;
        return el("div", { class: "eq-borrower" },
            el("span", { class: "eq-borrower-name", text: item.borrower.name }),
            el("span", { class: "eq-muted" },
                out ? "Since " : "Returned ",
                formatDay(when) || "—"),
        );
    }

    function renderTable() {
        renderSummary();
        const items = filtered();
        if (!equipment.length) {
            setTableMessage("No equipment yet. Use “Add equipment” to log the first item.");
            return;
        }
        if (!items.length) {
            setTableMessage("No equipment matches your search.");
            return;
        }

        byId("eq-table").tBodies[0].replaceChildren(...items.map(item =>
            el("tr", {
                class: "clickable",
                tabindex: "0",
                onclick: () => openDetail(item),
                onkeydown: event => {
                    if (scanBuffer) return; // a scan is coming in; let the scan handler take it
                    if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        openDetail(item);
                    }
                },
            },
                el("td", {},
                    el("div", { class: "eq-name" },
                        el("span", { text: item.name }),
                        item.is_kit && el("span", { class: "eq-tag" }, icon("bi-box-seam"), "Kit")),
                    el("span", { class: "eq-barcode", text: item.barcode_id })),
                el("td", {}, statusPill(item.status)),
                el("td", {}, borrowerCell(item)),
                el("td", { class: "num" }, formatMoney(item.value)),
            )
        ));
    }

    // ——— Search & scan ————————————————————————————————————————————————————

    byId("eq-search").addEventListener("input", renderTable);
    byId("eq-status-filter").addEventListener("change", renderTable);

    // A USB scanner types the barcode then presses Enter. Open that item.
    byId("eq-search").addEventListener("keydown", event => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        openByQuery(event.target.value.trim());
    });

    async function openByQuery(query) {
        if (!query) return;

        const exact = equipment.find(e => e.barcode_id.toLowerCase() === query.toLowerCase());
        if (exact) return openDetail(exact);

        const matches = filtered();
        if (matches.length === 1) return openDetail(matches[0]);
        if (matches.length > 1) return; // let them pick from the filtered table

        // Not in the active list: ask the backend (covers retired items and typos).
        try {
            const result = await request(itemPath(query));
            openDetail(result.equipment);
        } catch (error) {
            showMessage(error.message);
        }
    }

    /*
     * Scanning without clicking the search box first: when no text field is
     * focused and no modal is open, keystrokes are collected and Enter opens
     * the item, exactly as if they had been typed into the search box. Typing
     * into a form field (e.g. the barcode box in the add form) is unaffected.
     */
    let scanBuffer = "";
    let scanTimer = null;

    function isTyping(target) {
        return target instanceof HTMLElement &&
            (target.isContentEditable || target.closest("input, textarea, select"));
    }

    document.addEventListener("keydown", event => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (isTyping(event.target) || document.body.classList.contains("modal-open")) return;

        if (event.key === "Enter" && scanBuffer) {
            event.preventDefault();
            const search = byId("eq-search");
            search.value = scanBuffer.trim();
            scanBuffer = "";
            renderTable();
            search.focus();
            openByQuery(search.value);
        } else if (event.key.length === 1) {
            // Keep Space working on a focused row/button unless a scan is under way.
            if (event.key === " " && !scanBuffer) return;
            event.preventDefault();
            scanBuffer += event.key;
            clearTimeout(scanTimer);
            scanTimer = setTimeout(() => { scanBuffer = ""; }, 2000);
        }
    });

    // ——— Detail modal —————————————————————————————————————————————————————

    function field(label, value) {
        return el("div", { class: "eq-field" },
            el("dt", { text: label }),
            el("dd", {}, value ?? el("span", { class: "eq-muted", text: "—" })));
    }

    function renderDetail(item) {
        current = item;
        byId("eq-detail-title").textContent = item.name;
        byId("eq-detail-barcode").textContent = item.barcode_id;

        const isOut = item.status === "checked_out";
        const retired = item.status === "retired";

        // Borrower block
        let borrower;
        if (!item.borrower) {
            borrower = el("p", { class: "eq-muted", text: "This item has never been checked out." });
        } else {
            const email = el("a", { href: `mailto:${item.borrower.email}`, text: item.borrower.email });
            borrower = el("dl", { class: "eq-fields" },
                field(isOut ? "Checked out to" : "Last borrower",
                    el("span", {}, item.borrower.name, el("br"), email)),
                field("Checked out", formatDateTime(item.checked_out_at)),
                !isOut && field("Returned", formatDateTime(item.returned_at)),
            );
        }

        // Kit contents
        const kit = item.is_kit && el("section", { class: "eq-detail-section" },
            el("h4", { class: "eq-subheading", text: `kit contents (${item.kit_contents.length})` }),
            item.kit_contents.length
                ? el("ul", { class: "eq-kit-list" }, item.kit_contents.map(c => el("li", { text: c })))
                : el("p", { class: "eq-muted", text: "No contents listed." }));

        // Purchase info
        let url = null;
        if (item.purchase_url) {
            url = el("a", { href: item.purchase_url, target: "_blank", rel: "noopener noreferrer" },
                item.purchase_url, " ", icon("bi-box-arrow-up-right"));
        }

        byId("eq-detail-body").replaceChildren(
            el("div", { class: "eq-detail-status" }, statusPill(item.status)),
            item.description && el("p", { class: "eq-description", text: item.description }),
            el("section", { class: "eq-detail-section" },
                el("h4", { class: "eq-subheading", text: isOut ? "current borrower" : "borrower" }),
                borrower),
            kit,
            el("section", { class: "eq-detail-section" },
                el("h4", { class: "eq-subheading", text: "value & purchase" }),
                el("dl", { class: "eq-fields" },
                    field(item.is_kit ? "Total kit value" : "Value", formatMoney(item.value)),
                    item.replacement_cost != null && field("Replacement cost", formatMoney(item.replacement_cost)),
                    field("Purchase date", formatDate(item.purchase_date)),
                    field("Purchased from", item.purchase_location || null),
                    field("Purchase link", url))),
            el("p", { class: "eq-meta" },
                "Last updated ", formatDateTime(item.updated_at) || "—",
                item.updated_by ? ` by ${item.updated_by}` : ""),
        );

        byId("eq-detail-checkout").hidden = isOut || retired;
        byId("eq-detail-return").hidden = !isOut;
        byId("eq-detail-edit").hidden = retired;
        byId("eq-detail-retire").hidden = retired || isOut;
        byId("eq-detail-restore").hidden = !retired;
    }

    function openDetail(item) {
        clearError("eq-detail-error");
        renderDetail(item);
        modals.detail.show();
    }

    // Switches from one modal to another once the first has finished hiding.
    function swapModal(from, to) {
        modalEls[from].addEventListener("hidden.bs.modal", () => modals[to].show(), { once: true });
        modals[from].hide();
    }

    byId("eq-detail-checkout").addEventListener("click", () => {
        prepareCheckout(current);
        swapModal("detail", "checkout");
    });

    byId("eq-detail-return").addEventListener("click", () => {
        prepareReturn(current);
        swapModal("detail", "ret");
    });

    byId("eq-detail-edit").addEventListener("click", () => {
        const item = current;
        modalEls.detail.addEventListener("hidden.bs.modal", () => {
            if (typeof window.openEquipmentForm === "function") {
                window.openEquipmentForm(item);
            } else {
                showMessage("The edit form didn't load. Reload the page and try again.");
            }
        }, { once: true });
        modals.detail.hide();
    });

    byId("eq-detail-retire").addEventListener("click", event => {
        const item = current;
        const ok = window.confirm(
            `Retire ${item.name} (${item.barcode_id})?\n\n` +
            "It will be hidden from the table, but its record and barcode are kept."
        );
        if (!ok) return;
        withBusy(event.currentTarget, async () => {
            try {
                const result = await request(itemPath(item.barcode_id, "retire"), {});
                upsert(result.equipment);
                modals.detail.hide();
                showMessage(`${item.name} was retired.`, true);
            } catch (error) {
                showError("eq-detail-error", error.message);
            }
        });
    });

    byId("eq-detail-restore").addEventListener("click", event => {
        const item = current;
        const ok = window.confirm(
            `Restore ${item.name} (${item.barcode_id})?\n\nIt will return to the active inventory as available.`
        );
        if (!ok) return;
        withBusy(event.currentTarget, async () => {
            try {
                const result = await request(itemPath(item.barcode_id, "restore"), {});
                upsert(result.equipment);
                modals.detail.hide();
                showMessage(`${item.name} was restored.`, true);
            } catch (error) {
                showError("eq-detail-error", error.message);
                refreshItem(item.barcode_id);
            }
        });
    });

    // ——— Check out ————————————————————————————————————————————————————————

    function prepareCheckout(item) {
        current = item;
        byId("eq-checkout-form").reset();
        clearError("eq-checkout-error");
        byId("eq-checkout-item").textContent = `${item.name} · ${item.barcode_id}`;
    }

    modalEls.checkout.addEventListener("shown.bs.modal", () => byId("eq-borrower-name").focus());

    byId("eq-checkout-form").addEventListener("submit", event => {
        event.preventDefault();
        const name = byId("eq-borrower-name").value.trim();
        const emailInput = byId("eq-borrower-email");
        const email = emailInput.value.trim();

        if (!name || !email) {
            showError("eq-checkout-error", "Enter the borrower's name and email.");
            (name ? emailInput : byId("eq-borrower-name")).focus();
            return;
        }
        if (!emailInput.checkValidity()) {
            showError("eq-checkout-error", "Enter an IMC email address ending with @illinimedia.com.");
            emailInput.focus();
            return;
        }

        const item = current;
        withBusy(byId("eq-checkout-submit"), async () => {
            clearError("eq-checkout-error");
            try {
                const result = await request(itemPath(item.barcode_id, "checkout"), {
                    borrower_name: name,
                    borrower_email: email,
                });
                upsert(result.equipment);
                modals.checkout.hide();
                showMessage(`${item.name} is checked out to ${name}.`, true);
            } catch (error) {
                showError("eq-checkout-error", error.message);
                refreshItem(item.barcode_id); // e.g. someone else checked it out first
            }
        });
    });

    // ——— Return ———————————————————————————————————————————————————————————

    function prepareReturn(item) {
        current = item;
        byId("eq-return-form").reset();
        clearError("eq-return-error");
        byId("eq-return-item").textContent = `${item.name} · ${item.barcode_id}`;

        const who = item.borrower
            ? `Checked out to ${item.borrower.name} (${item.borrower.email}) since ${formatDateTime(item.checked_out_at)}.`
            : "";
        const count = item.kit_contents?.length || 0;
        const kitNote = item.is_kit && count
            ? ` Check that all ${count} kit items are back: ${item.kit_contents.join(", ")}.`
            : "";
        byId("eq-return-text").textContent = who + kitNote;

        // Only kits ask for the extra confirmation.
        const confirm = byId("eq-return-confirm");
        confirm.closest(".eq-check").hidden = !item.is_kit;
        confirm.required = item.is_kit;
        byId("eq-return-confirm-label").textContent =
            count ? `All ${count} kit items are back` : "Every kit item is back";
    }

    byId("eq-return-form").addEventListener("submit", event => {
        event.preventDefault();
        const confirm = byId("eq-return-confirm");
        if (confirm.required && !confirm.checked) {
            showError("eq-return-error", "Confirm that every kit item is back before returning it.");
            confirm.focus();
            return;
        }

        const item = current;
        withBusy(byId("eq-return-submit"), async () => {
            clearError("eq-return-error");
            try {
                const result = await request(itemPath(item.barcode_id, "return"), {});
                upsert(result.equipment);
                modals.ret.hide();
                showMessage(`${item.name} was returned by ${item.borrower?.name || "the borrower"}.`, true);
            } catch (error) {
                showError("eq-return-error", error.message);
                refreshItem(item.barcode_id);
            }
        });
    });

    /** Re-fetches one item after a failed action so the table shows its real state. */
    async function refreshItem(barcode) {
        try {
            const result = await request(itemPath(barcode));
            upsert(result.equipment);
        } catch {
            // The action's error is already on screen; nothing more to add.
        }
    }

    // ——— Add / edit (Bhavika's form in equipment.js) ——————————————————————

    byId("eq-add").addEventListener("click", () => {
        if (typeof window.openEquipmentForm === "function") {
            window.openEquipmentForm();
        } else {
            showMessage("The add form didn't load. Reload the page and try again.");
        }
    });

    document.addEventListener("equipment:saved", event => {
        if (event.detail) upsert(event.detail);
        else loadEquipment();
    });

    loadEquipment();
})();
