"""
Defines the QuadGuesserDay class and functions to interact with the Google Cloud Datastore
for storing and retrieving the daily QuadGuesser photo sets.

Created by Dennis Talpa on December 7, 2026
"""

from zoneinfo import ZoneInfo
from google.cloud import ndb
import logging
from . import client

logger = logging.getLogger(__name__)


class QuadGuesserDay(ndb.Model):
    id = ndb.IntegerProperty()  # the date as a number, like 20261207
    date = ndb.DateProperty()
    datestr = ndb.StringProperty()  # label shown in the game
    locations = ndb.JsonProperty()  # list of 5 dicts: name, image, imageAlt, lat, lng
    created_by = ndb.StringProperty()
    created_at = ndb.DateTimeProperty(
        auto_now_add=True, tzinfo=ZoneInfo("America/Chicago")
    )


# add a new day to datastore
def add_quadguesser_day(id, date, datestr, locations, created_by):
    with client.context():
        day = QuadGuesserDay(
            id=id,
            date=date,
            datestr=datestr,
            locations=locations,
            created_by=created_by,
        )
        day.put()
    return day.to_dict()


# return a day by date, or None if nothing is scheduled
def get_quadguesser_day(date):
    with client.context():
        logger.info(f"Querying for QuadGuesser day with date: {date}")
        day = QuadGuesserDay.query().filter(QuadGuesserDay.date == date).get()
        if day:
            return day.to_dict()
        logger.info(f"No QuadGuesser day found with date: {date}")
        return None


# delete a day by date
def delete_quadguesser_day(date):
    with client.context():
        day = QuadGuesserDay.query().filter(QuadGuesserDay.date == date).get()
        if day:
            day.key.delete()
            return True
        return False