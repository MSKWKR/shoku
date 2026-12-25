from contextlib import closing

import pytest
from fastapi.testclient import TestClient

from shoku import clock, db
from shoku.main import create_app
from tests.conftest import AUTH, NEW, NEWEST, OLD, body, item, stored, sync


def test_round_trip(client):
    first = item(name="雞蛋", qty=2)
    pushed = sync(client, first)
    assert pushed["full_resync"] is False
    assert pushed["changes"]["items"] == [first]
    later = sync(client, since=pushed["cursor"], server_id=pushed["server_id"])
    assert later["changes"] == {"items": []}
    assert later["cursor"] == pushed["cursor"]


def test_different_changes_to_one_item_are_all_kept(client):
    egg = item(name="雞蛋")
    cursor = sync(client, egg)["cursor"]
    sync(client, {**egg, "qty": 3, "qty_at": NEW}, since=cursor)
    sync(client, {**egg, "name": "土雞蛋", "name_at": NEWEST}, since=cursor)
    result = sync(client, {**egg, "done": 1, "done_by": "小明", "done_at": NEW}, since=cursor)
    expected = {
        **egg,
        **{"qty": 3, "qty_at": NEW, "name": "土雞蛋", "name_at": NEWEST},
        **{"done": 1, "done_by": "小明", "done_at": NEW},
    }
    assert result["changes"]["items"] == [expected]


@pytest.mark.parametrize("stamp", [OLD, NEW])
def test_an_older_or_equal_change_loses_and_gets_the_winner_back(client, stamp):
    egg = item(qty=5, qty_at=NEW)
    cursor = sync(client, egg)["cursor"]
    result = sync(client, {**egg, "qty": 2, "qty_at": stamp}, since=cursor)
    assert result["changes"]["items"] == [egg]
    assert result["cursor"] == cursor


def test_a_removed_item_stays_removed_when_someone_else_edits_it(client):
    egg = item()
    sync(client, {**egg, "removed": 1, "removed_at": NEW})
    sync(client, {**egg, "qty": 4, "qty_at": NEWEST, "done": 1, "done_at": NEWEST})
    now = stored(client)
    assert now == {}  # NEW is more than 30 days ago
    result = sync(client, egg, since=1)["changes"]["items"]
    assert [(row["removed"], row["qty"], row["done"]) for row in result] == [(1, 4, 1)]


def test_undoing_a_removal_brings_the_item_back(client):
    egg = item()
    sync(client, {**egg, "removed": 1, "removed_at": NEW})
    sync(client, {**egg, "removed": 0, "removed_at": NEWEST})
    assert stored(client)[egg["id"]]["removed"] == 0


def test_what_never_changes_cannot_be_changed(client):
    egg = item(name="雞蛋", added_by="媽媽")
    sync(client, egg)
    sync(client, {**egg, "added_by": "別人", "created_at": NEWEST, "qty": 2, "qty_at": NEW})
    now = stored(client)[egg["id"]]
    assert (now["added_by"], now["created_at"], now["qty"]) == ("媽媽", OLD, 2)


def test_the_same_thing_added_twice_becomes_one_with_the_larger_quantity(client):
    mother, son = item(name="鮮奶", qty=1), item(name="鮮奶", qty=3, added_by="小明")
    cursor = sync(client, mother)["cursor"]
    result = {row["id"]: row for row in sync(client, son, since=cursor)["changes"]["items"]}
    assert (result[mother["id"]]["qty"], result[mother["id"]]["removed"]) == (3, 0)
    assert result[son["id"]]["removed"] == 1
    assert [row["name"] for row in stored(client).values() if not row["removed"]] == ["鮮奶"]


def test_joining_keeps_a_larger_quantity_and_survives_a_repeated_push(client):
    mother, son = item(name="鮮奶", qty=5), item(name="鮮奶", qty=3)
    sync(client, mother)
    sync(client, son)
    cursor = sync(client, son)["cursor"]
    assert sync(client, son, since=cursor)["cursor"] == cursor
    assert stored(client)[mother["id"]]["qty"] == 5


@pytest.mark.parametrize(
    "other",
    [
        {"done": 1},
        {"removed": 1, "removed_at": NEW},
        {"photo": "00000000-0000-4000-8000-000000000001"},
        {"name": "鮮奶油"},
    ],
)
def test_only_plain_unbought_items_are_joined(client, other):
    first = item(name="鮮奶")
    sync(client, first)
    second = item(**{"name": "鮮奶", **other})
    sync(client, second)
    now = sync(client, second, since=1)["changes"]["items"]
    assert [row for row in now if row["id"] == second["id"]] == [second]


def test_buying_again_after_it_was_bought_makes_a_new_item(client):
    sync(client, item(name="鮮奶", done=1))
    again = item(name="鮮奶")
    sync(client, again)
    assert stored(client)[again["id"]]["removed"] == 0


def test_photos_without_a_name_are_not_joined(client):
    first, second = item(name=""), item(name="")
    sync(client, first, second)
    assert [row["removed"] for row in stored(client).values()] == [0, 0]


def test_a_new_phone_gets_recently_removed_items_but_not_old_ones(client):
    old = item(removed=1, removed_at=clock.ago_iso(days=31))
    recent = item(removed=1, removed_at=clock.ago_iso(days=29))
    cursor = sync(client, old, recent)["cursor"]
    assert set(stored(client)) == {recent["id"]}
    assert cursor == 2


def test_a_phone_that_was_away_long_still_hears_about_old_removals(client):
    egg, milk = item(), item()
    cursor = sync(client, egg, milk)["cursor"]
    gone = {**egg, "removed": 1, "removed_at": clock.ago_iso(days=40)}
    sync(client, gone)
    assert sync(client, since=cursor)["changes"]["items"] == [gone]


def test_foreign_server_and_future_cursor_ask_for_everything(client):
    egg = item()
    pushed = sync(client, egg)
    foreign = sync(client, since=1, server_id="another")
    assert foreign["full_resync"] is True
    assert foreign["changes"]["items"] == [egg]
    assert foreign["server_id"] == pushed["server_id"]
    assert sync(client, since=99, server_id=pushed["server_id"])["full_resync"] is True


def test_lists_survive_a_restart(settings):
    egg = item()
    with TestClient(create_app(settings), headers=AUTH) as first:
        before = sync(first, egg)
    with TestClient(create_app(settings), headers=AUTH) as second:
        after = sync(second)
    assert after["changes"]["items"] == [egg]
    assert after["server_id"] == before["server_id"]


def test_a_bad_row_in_a_push_stores_none_of_them(client, settings):
    good = item()
    assert client.post("/api/v1/sync", json=body([good, {**item(), "qty": 0}])).status_code == 422
    with closing(db.connect(settings.db_path)) as conn:
        assert conn.execute("SELECT count(*) FROM items").fetchone()[0] == 0
