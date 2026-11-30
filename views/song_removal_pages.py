"""Pages for the WPGU song-removal report form and reviewer dashboard.

The JSON API lives in views/song_removal_request.py. These routes only render
the HTML templates; the API enforces who may read and change reports.
"""

from flask import Blueprint, render_template
from flask_login import login_required

from constants import WPGU_SONG_REMOVAL_REVIEW_GROUPS
from util.security import restrict_to

song_removal_page_routes = Blueprint(
    "song_removal_page_routes",
    __name__,
    url_prefix="/wpgu-song-removal-requests",
)


@song_removal_page_routes.route("/form", methods=["GET"])
@login_required
def song_removal_form():
    return render_template("wpgu-song-req/wpgu_song_removal_form.html")


@song_removal_page_routes.route("/dashboard", methods=["GET"])
@login_required
@restrict_to(list(WPGU_SONG_REMOVAL_REVIEW_GROUPS))
def song_removal_dashboard():
    return render_template("wpgu-song-req/wpgu_song_removal_dashboard.html")
