from flask import Blueprint, render_template, request, current_app
from flask_login import current_user
from math import isfinite
import re
from urllib.parse import urlsplit
from constants import EQUIPMENT_ACCESS_GROUP
from util.security import restrict_to
from datetime import date, datetime
from db.equipment import (
    list_equipment,
    get_equipment,
    create_equipment,
    DuplicateBarcodeId,
    update_equipment,
    check_out_equipment,
    return_equipment,
    EquipmentNotFound,
    AlreadyCheckedOut,
    NotCheckedOut,
    EquipmentRetired,
    retire_equipment,
    restore_equipment,
)

equipment_routes = Blueprint("equipment_routes", __name__, url_prefix="/equipment")

BORROWER_EMAIL_PATTERN = re.compile(r"^[A-Za-z0-9._%+-]+@illinimedia\.com$")


def validate_equipment_fields(data):
    fields = {}
    equipment_name = data.get("name")
    if not isinstance(equipment_name, str) or not equipment_name.strip():
        raise ValueError("Equipment name field is required")
    fields["name"] = equipment_name.strip()
    # description, purchase location, purchase url
    for field in ("description", "purchase_location", "purchase_url"):
        value = data.get(field, "")
        if not isinstance(value, str):
            raise ValueError("Field must be of string type")
        fields[field] = value.strip()

    url = fields["purchase_url"]
    if url:
        parsed = urlsplit(url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            raise ValueError("Purchase URL must be a valid HTTP or HTTPS URL")

    is_kit = data.get("is_kit", False)
    if not isinstance(is_kit, bool):
        raise ValueError("is_kit must be a boolean value")
    fields["is_kit"] = is_kit

    contents = data.get("kit_contents", [])
    if not isinstance(contents, list) or any(
        not isinstance(item, str) for item in contents
    ):
        raise ValueError("Kit contents must be a list of strings")
    # fields["kit_contents"] = (
    #     [item.strip() for item in contents if item.strip()]
    # )
    if is_kit:
        fields["kit_contents"] = [item.strip() for item in contents if item.strip()]
    else:
        fields["kit_contents"] = []

    # value
    for field in ("value", "replacement_cost"):
        value = data.get(field)
        if value is None or value == "":
            fields[field] = None
        else:
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise ValueError(
                    "Replacement cost must be a number"
                    if field == "replacement_cost"
                    else "Value must be a number"
                )
            try:
                value = float(value)
            except (ValueError, OverflowError):
                raise ValueError(
                    "Replacement cost must be a number"
                    if field == "replacement_cost"
                    else "Value must be a number"
                )
            if not isfinite(value) or value < 0:
                raise ValueError(
                    "Replacement cost must be finite and nonnegative"
                    if field == "replacement_cost"
                    else "Value must be finite and nonnegative"
                )
            fields[field] = value

    # purchase date
    purchase_date = data.get("purchase_date")
    if purchase_date is None or purchase_date == "":
        fields["purchase_date"] = None
    else:
        if not isinstance(purchase_date, str):
            raise ValueError("Purchase date must be a string")
        try:
            formattedDate = date.fromisoformat(purchase_date)
        except ValueError:
            raise ValueError("Purchase date must be in YYYY-MM-DD format")
        if formattedDate.isoformat() != purchase_date:
            raise ValueError("Not matching dates")
        fields["purchase_date"] = formattedDate
    return fields


@equipment_routes.route("/dashboard", methods=["GET"])
@restrict_to(EQUIPMENT_ACCESS_GROUP)
def dashboard():
    return render_template("equipment.html")


def getAllEquipment():
    return [one_equipment_json(item) for item in list_equipment()]


def one_equipment_json(item):
    data = item.to_dict()
    data.pop("history", None)
    for field, value in data.items():
        if isinstance(value, (date, datetime)):
            data[field] = value.isoformat()
    return data


@equipment_routes.route("/", methods=["GET"])
@restrict_to(EQUIPMENT_ACCESS_GROUP)
def listEquipment():
    equipment = getAllEquipment()
    return {"equipment": equipment}


@equipment_routes.route("/<barcode_id>", methods=["GET"])
@restrict_to(EQUIPMENT_ACCESS_GROUP)
def lookupEquipment(barcode_id):
    try:
        item = get_equipment(barcode_id)
    except ValueError as e:
        return {"error": str(e)}, 400
    if item is None:
        return {"error": "Equipment not found."}, 404
    return {"equipment": one_equipment_json(item)}, 200


@equipment_routes.route("/", methods=["POST"])
@restrict_to(EQUIPMENT_ACCESS_GROUP)
def addEquipment():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return {"error": "Not a valid JSON object."}, 400
    try:
        fields = validate_equipment_fields(data)
        barcode = data.get("barcode_id")
        if barcode is not None:
            if not isinstance(barcode, str) or not barcode.strip():
                raise ValueError("Barcode must be a nonempty string")
            barcode = barcode.strip()
    except ValueError as e:
        return {"error": str(e)}, 400

    try:
        item = create_equipment(
            updated_by=current_user.email, barcode_id=barcode, **fields
        )
        return {"equipment": one_equipment_json(item)}, 201
    except DuplicateBarcodeId:
        return {"error": "Duplicate barcode"}, 409
    except Exception:
        current_app.logger.exception("Could not create equipment")
        return {"error": "Equipment could not be created or saved"}, 500


@equipment_routes.route("/<barcode_id>/edit", methods=["POST"])
@restrict_to(EQUIPMENT_ACCESS_GROUP)
def editEquipment(barcode_id):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return {"error": "Data must be a JSON object"}, 400
    try:
        fields = validate_equipment_fields(data)
    except ValueError as e:
        return {"error": str(e)}, 400

    try:
        item = update_equipment(
            barcode_id=barcode_id, updated_by=current_user.email, **fields
        )
        return {"equipment": one_equipment_json(item)}, 200
    except EquipmentNotFound:
        return {"error": "Equipment not found"}, 404
    except ValueError as e:
        return {"error": str(e)}, 400
    except Exception:
        current_app.logger.exception("Could not edit equipment")
        return {"error": "Equipment could not be edited"}, 500


@equipment_routes.route("/<barcode_id>/checkout", methods=["POST"])
@restrict_to(EQUIPMENT_ACCESS_GROUP)
def checkoutEquipment(barcode_id):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return {"error": "Data needs to be a JSON object"}, 400
    name = data.get("borrower_name")
    email = data.get("borrower_email")
    if not isinstance(name, str) or not isinstance(email, str):
        return {"error": "Name and email must be string objects"}, 400
    name = name.strip()
    email = email.strip()
    if not name:
        return {"error": "Borrower name is required"}, 400
    if not BORROWER_EMAIL_PATTERN.fullmatch(email):
        return {"error": "Borrower email must end with @illinimedia.com"}, 400

    try:
        item = check_out_equipment(
            barcode_id=barcode_id,
            borrower_name=name,
            borrower_email=email,
            processed_by=current_user.email,
        )
        return {"equipment": one_equipment_json(item)}, 200
    except EquipmentNotFound as e:
        return {"error": str(e)}, 404
    except (AlreadyCheckedOut, EquipmentRetired) as e:
        return {"error": str(e)}, 409
    except ValueError as e:
        return {"error": str(e)}, 400


# return equipment
@equipment_routes.route("/<barcode_id>/return", methods=["POST"])
@restrict_to(EQUIPMENT_ACCESS_GROUP)
def returnEquipment(barcode_id):
    try:
        item = return_equipment(barcode_id=barcode_id, processed_by=current_user.email)
        return {"equipment": one_equipment_json(item)}, 200
    except EquipmentNotFound as e:
        return {"error": str(e)}, 404
    except NotCheckedOut as e:
        return {"error": str(e)}, 409
    except ValueError as e:
        return {"error": str(e)}, 400


# delete
@equipment_routes.route("/<barcode_id>/retire", methods=["POST"])
@restrict_to(EQUIPMENT_ACCESS_GROUP)
def retireEquipment(barcode_id):
    try:
        item = retire_equipment(
            barcode_id=barcode_id,
            updated_by=current_user.email,
        )
        return {"equipment": one_equipment_json(item)}, 200
    except EquipmentNotFound as error:
        return {"error": str(error)}, 404
    except AlreadyCheckedOut:
        return {"error": "Return this equipment before retiring it."}, 409
    except ValueError as error:
        return {"error": str(error)}, 400


@equipment_routes.route("/<barcode_id>/restore", methods=["POST"])
@restrict_to(EQUIPMENT_ACCESS_GROUP)
def restoreEquipment(barcode_id):
    try:
        item = restore_equipment(
            barcode_id=barcode_id,
            updated_by=current_user.email,
        )
        return {"equipment": one_equipment_json(item)}, 200
    except EquipmentNotFound as error:
        return {"error": str(error)}, 404
    except ValueError as error:
        return {"error": str(error)}, 400
