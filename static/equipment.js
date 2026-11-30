(() => {
    const byId = id => document.getElementById(id);
    const api = byId("equipment-app").dataset.api;

    const equipmentForm = byId("equipment-form");
    const checkoutForm = byId("checkout-form");

    let inventory = [];
    let editingBarcode = null;
    let checkoutBarcode = null;
    let selectedBarcode = null;
    let busy = false;

    const currency = new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
    });

    function money(value) {
        return value == null ? "—" : currency.format(value);
    }

    function statusLabel(status) {
        if (status === "checked_out") return "Checked out";
        if (status === "available") return "Available";
        if (status === "retired") return "Retired";
        return status;
    }

    function dateTime(value) {
        if (!value) return "—";

        const parsed = new Date(value);
        return Number.isNaN(parsed.getTime())
            ? value
            : parsed.toLocaleString();
    }

    function showMessage(text, success = false) {
        const message = byId("message");
        message.textContent = text;
        message.className = `alert alert-${success ? "success" : "danger"}`;
        message.hidden = false;
        message.scrollIntoView({ block: "nearest" });
    }

    function clearMessage() {
        byId("message").hidden = true;
    }

    async function request(path = "", data) {
        const options = {
            credentials: "same-origin",
        };

        if (data !== undefined) {
            options.method = "POST";
            options.headers = {
                "Content-Type": "application/json",
                "X-CSRFToken": document.querySelector(
                    'meta[name="csrf-token"]'
                ).content,
            };
            options.body = JSON.stringify(data);
        }

        const response = await fetch(`${api}${path}`, options);

        if (response.redirected || response.status === 401) {
            throw new Error("Please log in again and reload this page.");
        }

        const isJson = response.headers
            .get("content-type")
            ?.includes("application/json");

        if (!isJson) {
            const text = await response.text();

            if (response.status === 403) {
                throw new Error(
                    "Access denied or your session expired. Reload and try again."
                );
            }

            throw new Error(
                response.ok
                    ? "Unexpected server response."
                    : `Request failed (${response.status}). ${text.length < 200 ? text : ""}`
            );
        }

        const result = await response.json();

        if (!response.ok) {
            throw new Error(result.error || "The request failed.");
        }

        return result.equipment;
    }

    // Prevent repeated submissions and keep errors visible to the user.
    async function runAction(button, action) {
        if (busy) return;

        busy = true;
        clearMessage();

        if (button) button.disabled = true;

        try {
            await action();
        } catch (error) {
            showMessage(error.message || "Something went wrong. Try again.");
        } finally {
            busy = false;
            if (button) button.disabled = false;
        }
    }

    function addCell(row, text) {
        const cell = document.createElement("td");
        cell.textContent = text;
        row.append(cell);
        return cell;
    }

    function makeButton(label, action, barcode, primary = false) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = primary
            ? "btn btn-sm btn-primary"
            : "btn btn-sm btn-outline-secondary";
        button.textContent = label;
        button.dataset.action = action;
        button.dataset.barcode = barcode;
        return button;
    }

    function renderTable() {
        const query = byId("search").value.trim().toLowerCase();

        const filtered = inventory.filter(item => {
            const searchable = [
                item.name,
                item.barcode_id,
                item.borrower?.name,
                item.borrower?.email,
            ].join(" ").toLowerCase();

            return searchable.includes(query);
        });

        byId("inventory-count").textContent =
            `${filtered.length} of ${inventory.length} items`;

        const rows = byId("equipment-rows");
        rows.replaceChildren();

        if (!filtered.length) {
            const row = document.createElement("tr");
            const cell = addCell(
                row,
                inventory.length
                    ? "No equipment matches your search."
                    : "No equipment has been added yet."
            );
            cell.colSpan = 6;
            cell.className = "text-center py-4";
            rows.append(row);
            return;
        }

        for (const item of filtered) {
            const row = document.createElement("tr");

            addCell(row, item.barcode_id);
            addCell(row, item.name);
            addCell(row, statusLabel(item.status));

            const borrower = item.borrower
                ? `${item.borrower.name} (${item.status === "checked_out" ? "current" : "last"
                })`
                : "Never borrowed";

            addCell(row, borrower);
            addCell(row, money(item.value));

            const actionsCell = document.createElement("td");
            const actions = document.createElement("div");
            actions.className = "d-flex flex-wrap gap-2";

            actions.append(
                makeButton("View", "view", item.barcode_id),
                makeButton("Edit", "edit", item.barcode_id)
            );

            if (item.status === "available") {
                actions.append(
                    makeButton("Checkout", "checkout", item.barcode_id, true)
                );
            } else if (item.status === "checked_out") {
                actions.append(
                    makeButton("Return", "return", item.barcode_id, true)
                );
            }

            if (item.status === "available") {
                actions.append(
                    makeButton("Retire", "retire", item.barcode_id)
                );
            }
            actionsCell.append(actions);
            row.append(actionsCell);
            rows.append(row);
        }
    }

    function addDetail(label, value) {
        const term = document.createElement("dt");
        term.className = "col-sm-4";
        term.textContent = label;

        const description = document.createElement("dd");
        description.className = "col-sm-8";
        description.style.whiteSpace = "pre-wrap";

        if (value instanceof Node) {
            description.append(value);
        } else {
            description.textContent =
                value === null || value === undefined || value === ""
                    ? "—"
                    : String(value);
        }

        byId("details-list").append(term, description);
    }

    function showDetails(item, scroll = true) {
        selectedBarcode = item.barcode_id;

        byId("details-title").textContent = item.name;
        byId("details-list").replaceChildren();

        addDetail("Barcode", item.barcode_id);
        addDetail("Description", item.description);
        addDetail("Type", item.is_kit ? "Kit" : "Individual item");
        addDetail("Status", statusLabel(item.status));

        addDetail(
            item.status === "checked_out" ? "Current borrower" : "Last borrower",
            item.borrower
                ? `${item.borrower.name} (${item.borrower.email})`
                : "Never borrowed"
        );

        addDetail("Checked out", dateTime(item.checked_out_at));
        addDetail("Returned", dateTime(item.returned_at));
        addDetail(item.is_kit ? "Total kit value" : "Value", money(item.value));

        if (item.is_kit) {
            addDetail(
                "Kit contents",
                item.kit_contents?.length
                    ? item.kit_contents.join("\n")
                    : "No contents recorded"
            );
        }

        addDetail("Purchase date", item.purchase_date);
        addDetail("Purchase location", item.purchase_location);

        let purchaseLink = item.purchase_url || "—";

        if (item.purchase_url) {
            try {
                const url = new URL(item.purchase_url);

                if (["http:", "https:"].includes(url.protocol)) {
                    purchaseLink = document.createElement("a");
                    purchaseLink.href = url.href;
                    purchaseLink.textContent = item.purchase_url;
                    purchaseLink.target = "_blank";
                    purchaseLink.rel = "noopener noreferrer";
                }
            } catch {
                // Display an old invalid URL as text.
            }
        }

        addDetail("Purchase URL", purchaseLink);

        byId("details-panel").hidden = false;

        if (scroll) {
            byId("details-panel").scrollIntoView({ block: "start" });
        }
    }

    function saveToInventory(item) {
        const index = inventory.findIndex(
            existing => existing.barcode_id === item.barcode_id
        );

        if (item.status === "retired") {
            if (index !== -1) inventory.splice(index, 1);
        } else if (index === -1) {
            inventory.push(item);
        } else {
            inventory[index] = item;
        }

        inventory.sort((a, b) => a.name.localeCompare(b.name));
        renderTable();
    }

    async function loadInventory() {
        inventory = await request();
        renderTable();

        if (selectedBarcode) {
            const item = inventory.find(
                entry => entry.barcode_id === selectedBarcode
            );

            if (item) {
                showDetails(item, false);
            } else {
                byId("details-panel").hidden = true;
                selectedBarcode = null;
            }
        }
    }

    function toggleKitFields() {
        const isKit = byId("equipment-is-kit").checked;
        byId("kit-contents-field").hidden = !isKit;
        byId("equipment-contents").disabled = !isKit;
        byId("value-label").textContent =
            isKit ? "Total kit value ($)" : "Value ($)";
    }

    function openEquipmentForm(item = null) {
        equipmentForm.reset();
        editingBarcode = item?.barcode_id ?? null;

        byId("equipment-form-title").textContent =
            item ? "Edit equipment" : "Add equipment";
        byId("save-equipment").textContent =
            item ? "Save changes" : "Add equipment";

        byId("equipment-barcode").value = item?.barcode_id ?? "";
        byId("equipment-barcode").readOnly = Boolean(item);

        byId("barcode-help").textContent = item
            ? "The barcode cannot be changed."
            : "Scan an existing label, or leave blank to generate an ID.";

        byId("equipment-name").value = item?.name ?? "";
        byId("equipment-description").value = item?.description ?? "";
        byId("equipment-is-kit").checked = item?.is_kit ?? false;
        byId("equipment-contents").value =
            item?.kit_contents?.join("\n") ?? "";
        byId("equipment-value").value = item?.value ?? "";
        byId("equipment-date").value = item?.purchase_date ?? "";
        byId("equipment-location").value = item?.purchase_location ?? "";
        byId("equipment-url").value = item?.purchase_url ?? "";

        toggleKitFields();

        byId("checkout-panel").hidden = true;
        byId("equipment-panel").hidden = false;
        byId("equipment-panel").scrollIntoView({ block: "start" });

        if (item) {
            byId("equipment-name").focus();
        } else {
            byId("equipment-barcode").focus();
        }
    }

    function openCheckoutForm(item) {
        checkoutBarcode = item.barcode_id;
        checkoutForm.reset();

        byId("checkout-title").textContent = `Check out: ${item.name}`;
        byId("equipment-panel").hidden = true;
        byId("checkout-panel").hidden = false;
        byId("checkout-panel").scrollIntoView({ block: "start" });
        byId("borrower-name").focus();
    }

    async function returnItem(item) {
        const borrower = item.borrower?.name || "the borrower";

        if (!window.confirm(
            `Confirm "${item.name}" has been returned by ${borrower}?`
        )) {
            return;
        }

        const saved = await request(
            `${encodeURIComponent(item.barcode_id)}/return`,
            {}
        );

        saveToInventory(saved);
        showDetails(saved, false);
        showMessage("Equipment returned.", true);
    }

    async function retireItem(item) {
        if (!window.confirm(
            `Retire "${item.name}"? It will leave the inventory, but its record will be kept.`
        )) {
            return;
        }

        const saved = await request(
            `${encodeURIComponent(item.barcode_id)}/retire`,
            {}
        );

        saveToInventory(saved);

        byId("details-panel").hidden = true;
        byId("equipment-panel").hidden = true;
        byId("checkout-panel").hidden = true;
        selectedBarcode = null;

        showMessage("Equipment retired.", true);
    }

    byId("search").addEventListener("input", renderTable);

    byId("refresh-button").addEventListener("click", event => {
        runAction(event.currentTarget, loadInventory);
    });

    byId("add-button").addEventListener("click", () => {
        if (busy) return;
        clearMessage();
        openEquipmentForm();
    });

    byId("close-details").addEventListener("click", () => {
        byId("details-panel").hidden = true;
        selectedBarcode = null;
    });

    byId("cancel-equipment").addEventListener("click", () => {
        if (!busy) byId("equipment-panel").hidden = true;
    });

    byId("cancel-checkout").addEventListener("click", () => {
        if (!busy) byId("checkout-panel").hidden = true;
    });

    byId("equipment-is-kit").addEventListener("change", toggleKitFields);

    // Scanning an existing label should move focus, not submit the add form.
    byId("equipment-barcode").addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();
            byId("equipment-name").focus();
        }
    });

    byId("barcode-form").addEventListener("submit", event => {
        event.preventDefault();

        const barcode = byId("lookup-barcode").value.trim();

        if (!barcode) {
            showMessage("Enter or scan a barcode.");
            return;
        }

        const button = event.currentTarget.querySelector("button");

        runAction(button, async () => {
            const item = await request(encodeURIComponent(barcode));
            showDetails(item);
            byId("lookup-barcode").select();
        });
    });

    byId("equipment-rows").addEventListener("click", event => {
        const button = event.target.closest("button[data-action]");
        if (!button || busy) return;

        runAction(button, async () => {
            // Fetch fresh data before opening a form or processing a return.
            const item = await request(
                encodeURIComponent(button.dataset.barcode)
            );

            if (button.dataset.action === "view") {
                showDetails(item);
            } else if (button.dataset.action === "edit") {
                openEquipmentForm(item);
            } else if (button.dataset.action === "checkout") {
                if (item.status !== "available") {
                    saveToInventory(item);
                    showDetails(item);
                    throw new Error("This equipment is no longer available.");
                }

                openCheckoutForm(item);
            } else if (button.dataset.action === "return") {
                await returnItem(item);
            } else if (button.dataset.action === "retire") {
                await retireItem(item);
            }
        });
    });

    equipmentForm.addEventListener("submit", event => {
        event.preventDefault();

        const payload = {
            name: byId("equipment-name").value.trim(),
            description: byId("equipment-description").value.trim(),
            is_kit: byId("equipment-is-kit").checked,
            kit_contents: byId("equipment-is-kit").checked
                ? byId("equipment-contents").value
                    .split("\n")
                    .map(line => line.trim())
                    .filter(Boolean)
                : [],
            value: byId("equipment-value").value === ""
                ? null
                : Number(byId("equipment-value").value),
            purchase_date: byId("equipment-date").value || null,
            purchase_location: byId("equipment-location").value.trim(),
            purchase_url: byId("equipment-url").value.trim(),
        };

        if (!payload.name) {
            showMessage("Equipment name is required.");
            return;
        }

        const isEditing = editingBarcode !== null;
        const path = isEditing
            ? `${encodeURIComponent(editingBarcode)}/edit`
            : "";

        if (!isEditing) {
            const barcode = byId("equipment-barcode").value.trim();
            if (barcode) payload.barcode_id = barcode;
        }

        runAction(byId("save-equipment"), async () => {
            const item = await request(path, payload);

            saveToInventory(item);
            showDetails(item, false);
            byId("equipment-panel").hidden = true;

            showMessage(
                isEditing ? "Equipment updated." : "Equipment added.",
                true
            );
        });
    });

    checkoutForm.addEventListener("submit", event => {
        event.preventDefault();

        const borrowerName = byId("borrower-name").value.trim();
        const borrowerEmail = byId("borrower-email").value.trim();

        if (!borrowerName || !borrowerEmail) {
            showMessage("Borrower name and email are required.");
            return;
        }

        const path = `${encodeURIComponent(checkoutBarcode)}/checkout`;
        const button = event.currentTarget.querySelector(
            'button[type="submit"]'
        );

        runAction(button, async () => {
            const item = await request(path, {
                borrower_name: borrowerName,
                borrower_email: borrowerEmail,
            });

            saveToInventory(item);
            showDetails(item, false);
            byId("checkout-panel").hidden = true;
            showMessage("Equipment checked out.", true);
        });
    });

    runAction(byId("refresh-button"), async () => {
        try {
            await loadInventory();
        } catch (error) {
            byId("inventory-count").textContent = "Could not load inventory";
            byId("equipment-rows").replaceChildren();

            const row = document.createElement("tr");
            const cell = addCell(row, "Use Refresh to try again.");
            cell.colSpan = 6;
            cell.className = "text-center py-4";
            byId("equipment-rows").append(row);

            throw error;
        }
    });
})();