"""
Defines the API endpoints and admin dashboard for managing daily QuadGuesser photo sets.

Created by Dennis Talpa on December 7, 2026
"""

from datetime import datetime, timedelta, date as _date
from zoneinfo import ZoneInfo

from flask import Blueprint, render_template, request, jsonify
from flask_cors import cross_origin
from flask_login import login_required, current_user

from db.quadguesser_object import (
    add_quadguesser_day,
    get_quadguesser_day,
    delete_quadguesser_day,
)
from util.security import restrict_to
from util.helpers.ap_datetime import ap_daydate

quadguesser_routes = Blueprint(
    "quadguesser_routes", __name__, url_prefix="/quadguesser"
)

NUM_LOCATIONS = 5

# Rough bounding box around campus; keeps typos out of the data
LAT_MIN, LAT_MAX = 40.085, 40.125
LNG_MIN, LNG_MAX = -88.26, -88.19


@quadguesser_routes.route("/today", methods=["GET"])
@cross_origin()
def today():
    """
    Return today's QuadGuesser photo set (public; the game calls this)
    """
    today_date = datetime.now(tz=ZoneInfo("America/Chicago")).date()
    day = get_quadguesser_day(today_date)
    if day:
        return day
    return {"NO_QUADGUESSER_ERROR": "No QuadGuesser photos scheduled for this date."}


@quadguesser_routes.route("/dashboard")
@login_required
@restrict_to(["editors", "di-section-editors", "di-staff-puzzles", "imc-staff-webdev"])
def dashboard():
    """
    Staff screen: this week and next week, with an edit button per day
    """
    today_date = datetime.now(tz=ZoneInfo("America/Chicago")).date()
    monday = today_date - timedelta(days=today_date.weekday())

    days = []
    for i in range(14):
        d = monday + timedelta(days=i)
        data = get_quadguesser_day(d)
        days.append({"date": d, "exists": bool(data), "data": data})

    return render_template("quadguesser.html", days=days, today=today_date)


def _clean_locations(raw):
    """
    Check the five locations from the form.
    Returns (cleaned_list, None) on success or (None, error_message) on failure.
    """
    if not isinstance(raw, list) or len(raw) != NUM_LOCATIONS:
        return None, f"Exactly {NUM_LOCATIONS} locations are required."

    cleaned = []
    for i, loc in enumerate(raw, start=1):
        if not isinstance(loc, dict):
            return None, f"Location {i} is invalid."

        name = str(loc.get("name", "")).strip()
        image = str(loc.get("image", "")).strip()
        alt = str(loc.get("imageAlt", "")).strip()
        if not name or not image or not alt:
            return None, f"Location {i} needs a photo, a name, and alt text."
        if not image.startswith("https://"):
            return (
                None,
                f"Location {i}: the photo must be a web address starting with https://",
            )

        try:
            lat = float(loc.get("lat"))
            lng = float(loc.get("lng"))
        except (TypeError, ValueError):
            return None, f"Location {i}: latitude and longitude must be numbers."
        if not (LAT_MIN <= lat <= LAT_MAX and LNG_MIN <= lng <= LNG_MAX):
            return None, f"Location {i}: those coordinates are outside the campus area."

        cleaned.append(
            {"name": name, "image": image, "imageAlt": alt, "lat": lat, "lng": lng}
        )
    return cleaned, None


@quadguesser_routes.route("/api/submit", methods=["POST"])
@login_required
@restrict_to(["editors", "di-section-editors", "di-staff-puzzles", "imc-staff-webdev"])
def save_day():
    """
    Save the five locations for one date.
    Expected JSON body: { "date": "YYYY-MM-DD", "locations": [ ...5 dicts... ] }
    """
    payload = request.get_json(silent=True) or {}

    date_str = payload.get("date")
    if not date_str:
        return jsonify({"ok": False, "error": "A date is required."}), 400
    try:
        day_date = _date.fromisoformat(date_str)
    except ValueError:
        return jsonify({"ok": False, "error": "Invalid date format."}), 400

    locations, error = _clean_locations(payload.get("locations"))
    if error:
        return jsonify({"ok": False, "error": error}), 400

    # Make the ID the date, like the Mini does
    day_id = int(day_date.strftime("%Y%m%d"))

    # Replace any existing entry for this date
    delete_quadguesser_day(day_date)

    day = add_quadguesser_day(
        id=day_id,
        date=day_date,
        datestr=ap_daydate(day_date),
        locations=locations,
        created_by=(
            getattr(current_user, "name", None)
            or getattr(current_user, "email", None)
            or ""
        ),
    )
    return jsonify({"ok": True, "day": day}), 200