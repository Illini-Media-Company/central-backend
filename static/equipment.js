(() => {
    const byId = id => document.getElementById(id);
    const api = byId("equipment-app").dataset.api;

    const equipmentForm = byId("equipment-form");
    let editingBarcode = null;
    let busy = false;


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
        byId("equipment-replacement-cost").value = item?.replacement_cost ?? "";
        byId("equipment-date").value = item?.purchase_date ?? "";
        byId("equipment-location").value = item?.purchase_location ?? "";
        byId("equipment-url").value = item?.purchase_url ?? "";

        toggleKitFields();

        byId("equipment-panel").hidden = false;
        byId("equipment-panel").scrollIntoView({ block: "start" });

        if (item) {
            byId("equipment-name").focus();
        } else {
            byId("equipment-barcode").focus();
        }
    }




    byId("cancel-equipment").addEventListener("click", () => {
        if (!busy) byId("equipment-panel").hidden = true;
    });

    byId("equipment-is-kit").addEventListener("change", toggleKitFields);

    // Scanning an existing label should move focus, not submit the add form.
    byId("equipment-barcode").addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();
            byId("equipment-name").focus();
        }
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
            replacement_cost: byId("equipment-replacement-cost").value === ""
                ? null
                : Number(byId("equipment-replacement-cost").value),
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

            byId("equipment-panel").hidden = true;

            document.dispatchEvent(new CustomEvent("equipment:saved", {
                detail: item,
            }));

            showMessage(
                isEditing ? "Equipment updated." : "Equipment added.",
                true
            );
        });
    });

    window.openEquipmentForm = openEquipmentForm;
})();