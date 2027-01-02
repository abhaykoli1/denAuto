"""End-to-end API flow on the in-memory Mongo fallback:
register -> owner top-up -> start (lights on) -> add player -> cafe order ->
owner stop (lights off, charged once) -> tournament lifecycle."""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ["USE_INMEMORY_DB"] = "true"

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402
from app.security import sign_csrf  # noqa: E402


SEED = "s" * 43


def csrf_headers(seed=SEED):
    return {"x-csrf-token": sign_csrf(seed, "anon"), "Cookie": f"sc_csrf={seed}"}


def session_headers(resp, binding):
    cookies = "; ".join(f"{k}={v}" for k, v in resp.cookies.items())
    return {"x-csrf-token": sign_csrf(SEED, binding), "Cookie": f"{cookies}; sc_csrf={SEED}"}


def member_flow(client):
    r = client.post(
        "/api/members/auth/register",
        json={"name": "Test Player", "phone": "9876543210", "password": "password123", "confirm": "password123"},
        headers=csrf_headers(),
    )
    assert r.status_code == 200, r.text
    member = r.json()["member"]
    assert member["creditPaise"] == 0
    session_id = r.json()["sessionId"]
    return member, session_headers(r, f"member:{session_id}"), session_id


def owner_login(client):
    r = client.post("/api/owner/auth/login", json={"username": "owner", "password": "denowner123"}, headers=csrf_headers())
    assert r.status_code == 200, r.text
    return session_headers(r, f"owner:{r.json()['sessionId']}")


def member_login(client, phone):
    r = client.post("/api/members/auth/login", json={"phone": phone, "password": "password123"}, headers=csrf_headers())
    assert r.status_code == 200, r.text
    return session_headers(r, f"member:{r.json()['sessionId']}")


def test_full_flow():
    with TestClient(app) as client:
        seed = "s" * 43
        # --- member + owner logins
        member, mheaders, _ = member_flow(client)
        oheaders = owner_login(client)

        # Seed a second member (for tournaments later)
        r2 = client.post(
            "/api/members/auth/register",
            json={"name": "Second Player", "phone": "9876543211", "password": "password123", "confirm": "password123"},
            headers=csrf_headers(),
        )
        assert r2.status_code == 200, r2.text
        member2 = r2.json()["member"]
        mheaders = member_login(client, "9876543210")
        me = client.get("/api/members/me").json()
        assert me["id"] == member["id"]

        # --- owner top-up ₹500 (idempotent)
        r = client.post(
            "/api/owner/credit",
            json={"memberId": member["id"], "amountRupees": "500", "requestId": "test-topup-0001"},
            headers=oheaders,
        )
        assert r.status_code == 200, r.text
        assert r.json()["balanceAfterPaise"] == 50_000
        r = client.post(
            "/api/owner/credit",
            json={"memberId": member["id"], "amountRupees": "500", "requestId": "test-topup-0001"},
            headers=oheaders,
        )
        assert r.json()["duplicate"] is True

        # --- per-table pricing: Table 1 override ₹4/min base, +₹1 extra (owner PATCH)
        r = client.patch("/api/owner/tables", json={"id": 1, "ratePerMinRupees": "4", "extraPlayerRatePerMinRupees": "1"}, headers=oheaders)
        assert r.status_code == 200, r.text
        tables = client.get("/api/tables").json()
        assert tables[0]["ratePerMinPaise"] == 400

        # --- start game with 3 players: ₹4 + ₹1 = ₹5/min ; lights ON
        r = client.post("/api/games/start", json={"tableId": 1, "playerCount": 3}, headers=mheaders)
        assert r.status_code == 200, r.text
        session_id = r.json()["sessionId"]
        tables = client.get("/api/tables/live").json()
        t1 = [t for t in tables if t["id"] == 1][0]
        assert t1["lightOn"] is True
        assert t1["game"]["playerCount"] == 3
        assert t1["game"]["ratePerMinPaise"] == 500

        # --- add a 4th player -> ₹6/min from next minute
        r = client.post(f"/api/games/{session_id}/players", json={"playerCount": 4}, headers=mheaders)
        assert r.status_code == 200, r.text
        assert r.json()["session"]["ratePerMinPaise"] == 600

        # --- cafe order to the running table (₹80 cold coffee)
        items = client.get("/api/cafe/items").json()
        coffee = [i for i in items if i["name"] == "Cold Coffee"][0]
        r = client.post("/api/cafe/orders", json={"items": [{"itemId": coffee["id"], "qty": 1}]}, headers=mheaders)
        assert r.status_code == 200, r.text
        order_id = r.json()["order"]["id"]
        assert r.json()["order"]["totalPaise"] == 8000
        assert r.json()["order"]["tableId"] == 1

        # --- owner stops: charged once, lights OFF (member or owner endpoint)
        # login as owner again for stop (cookie jar currently member)
        client.post("/api/owner/auth/login", json={"username": "owner", "password": "denowner123"}, headers=csrf_headers())
        r = client.post("/api/owner/stop", json={"sessionId": session_id}, headers=oheaders)
        assert r.status_code == 200, r.text
        first_amount = r.json()["amountPaise"]
        assert first_amount >= 500  # 1st minute bills at the rate active at its start (player joined mid-minute)
        r = client.post("/api/owner/stop", json={"sessionId": session_id}, headers=oheaders)
        assert r.json()["alreadyStopped"] is True

        tables = client.get("/api/tables/live").json()
        t1 = [t for t in tables if t["id"] == 1][0]
        assert t1["lightOn"] is False

        # Credit = 50000 - 8000 (cafe) - game charge
        member_login(client, "9876543210")
        me = client.get("/api/members/me").json()
        assert me["creditPaise"] == 50_000 - 8_000 - first_amount

        # --- tournament: create (entry ₹100), both register, bracket, play final-ish flow
        oheaders = owner_login(client)
        r = client.post(
            "/api/owner/tournaments",
            json={"name": "Sunday Snooker", "format": "knockout", "entryFeeRupees": "100", "prizeRupees": "1000", "maxPlayers": 8},
            headers=oheaders,
        )
        assert r.status_code == 200, r.text
        tid = r.json()["tournament"]["id"]

        # member1 enters
        mh = member_login(client, "9876543210")
        r = client.post(f"/api/tournaments/{tid}/register", json={}, headers=mh)
        assert r.status_code == 200, r.text

        # member2 enters (top up first)
        oheaders = owner_login(client)
        client.post("/api/owner/credit", json={"memberId": member2["id"], "amountRupees": "300", "requestId": "test-topup-0002"}, headers=oheaders)
        mh2 = member_login(client, "9876543211")
        r = client.post(f"/api/tournaments/{tid}/register", json={}, headers=mh2)
        assert r.status_code == 200, r.text

        # owner generates bracket (2 players -> 1 final match), starts it, finishes it
        oheaders = owner_login(client)
        r = client.post(f"/api/owner/tournaments/{tid}/generate-bracket", json={}, headers=oheaders)
        assert r.status_code == 200, r.text
        detail = r.json()["detail"]
        assert len(detail["matches"]) == 1
        match = detail["matches"][0]

        r = client.post(f"/api/owner/tournaments/matches/{match['id']}/start", json={"tableId": 2}, headers=oheaders)
        assert r.status_code == 200, r.text
        tables = client.get("/api/tables/live").json()
        t2 = [t for t in tables if t["id"] == 2][0]
        assert t2["lightOn"] is True

        r = client.post(
            f"/api/owner/tournaments/matches/{match['id']}/finish",
            json={"winnerId": match["player1Id"], "score1": 3, "score2": 1},
            headers=oheaders,
        )
        assert r.status_code == 200, r.text
        detail = client.get(f"/api/tournaments/{tid}").json()
        assert detail["tournament"]["status"] == "completed"
        assert detail["tournament"]["championMemberId"] == match["player1Id"]
        tables = client.get("/api/tables/live").json()
        t2 = [t for t in tables if t["id"] == 2][0]
        assert t2["lightOn"] is False

        # owner cancels the cafe order -> refund
        r = client.patch(f"/api/owner/cafe/orders/{order_id}", json={"status": "cancelled"}, headers=oheaders)
        assert r.status_code == 200, r.text


def test_multi_game_flow():
    """Game types (Pool/Snooker/PlayStation/Chess…): owner-managed pricing per
    game, tables assigned to a game, start blocked when a game is off."""
    with TestClient(app) as client:
        # fresh member for this flow
        r = client.post(
            "/api/members/auth/register",
            json={"name": "Multi Game Player", "phone": "9876543999", "password": "password123", "confirm": "password123"},
            headers=csrf_headers(),
        )
        assert r.status_code == 200, r.text
        member = r.json()["member"]
        mheaders = session_headers(r, f"member:{r.json()['sessionId']}")
        oheaders = owner_login(client)

        client.post(
            "/api/owner/credit",
            json={"memberId": member["id"], "amountRupees": "500", "requestId": "test-multi-topup-0001"},
            headers=oheaders,
        )

        # seeded games with their own prices
        games_resp = client.get("/api/games")
        assert games_resp.status_code == 200, games_resp.text
        games = {g["name"]: g for g in games_resp.json()}
        assert {"Snooker", "Pool", "PlayStation", "Chess Board", "Carrom"} <= set(games)
        assert games["Pool"]["ratePerMinPaise"] == 400
        assert games["PlayStation"]["ratePerMinPaise"] == 200
        assert games["Chess Board"]["maxPlayers"] == 2
        assert games["Snooker"]["ratePerMinPaise"] == 500  # club default @seed

        # tables carry their game's name + pricing
        tables = client.get("/api/tables/live").json()
        pool_table = [t for t in tables if t["gameName"] == "Pool"][0]
        assert pool_table["ratePerMinPaise"] == 400
        assert pool_table["pricing"]["base_players"] == 2
        chess_table = [t for t in tables if t["gameName"] == "Chess Board"][0]
        assert chess_table["maxPlayers"] == 2

        # start on a Pool table -> billed at the Pool rate, game name on session
        r = client.post("/api/games/start", json={"tableId": pool_table["id"], "playerCount": 2}, headers=mheaders)
        assert r.status_code == 200, r.text
        session_id = r.json()["sessionId"]
        tables = client.get("/api/tables/live").json()
        t = [x for x in tables if x["id"] == pool_table["id"]][0]
        assert t["game"]["gameName"] == "Pool"
        assert t["game"]["ratePerMinPaise"] == 400

        # owner stop -> exactly one minute at ₹4
        r = client.post("/api/owner/stop", json={"sessionId": session_id}, headers=oheaders)
        assert r.status_code == 200, r.text
        assert r.json()["amountPaise"] == 400
        mh = member_login(client, "9876543999")
        me = client.get("/api/members/me", headers=mh).json()
        assert me["creditPaise"] == 50_000 - 400

        # the settled bill carries the game name
        rows = client.get("/api/owner/bills", headers=oheaders).json()["rows"]
        bill = [b for b in rows if b["memberId"] == member["id"]][0]
        assert bill["gameName"] == "Pool"

        # owner adds a brand-new game with its own price
        r = client.post(
            "/api/owner/games",
            json={"name": "Air Hockey", "ratePerMinRupees": "2.50", "extraPlayerRatePerMinRupees": "1", "basePlayers": 2, "maxPlayers": 4},
            headers=oheaders,
        )
        assert r.status_code == 200, r.text
        air_hockey_id = r.json()["game"]["id"]
        assert r.json()["game"]["ratePerMinPaise"] == 250

        # duplicate name rejected (case-insensitive)
        r = client.post("/api/owner/games", json={"name": "air hockey", "ratePerMinRupees": "2"}, headers=oheaders)
        assert r.status_code == 400, r.text
        assert r.json()["error"] == "name_taken"

        # owner edits the game's price
        r = client.patch(f"/api/owner/games/{air_hockey_id}", json={"ratePerMinRupees": "3"}, headers=oheaders)
        assert r.status_code == 200, r.text
        assert r.json()["game"]["ratePerMinPaise"] == 300

        # new table assigned to the new game inherits its price
        r = client.post("/api/owner/tables", json={"name": "Air Hockey 1", "gameId": air_hockey_id}, headers=oheaders)
        assert r.status_code == 200, r.text
        ah_table_id = r.json()["id"]
        tables = client.get("/api/tables/live").json()
        ah = [t for t in tables if t["id"] == ah_table_id][0]
        assert ah["gameName"] == "Air Hockey"
        assert ah["ratePerMinPaise"] == 300

        # invalid game assignment rejected
        r = client.patch("/api/owner/tables", json={"id": ah_table_id, "gameId": 9999}, headers=oheaders)
        assert r.status_code == 400, r.text
        assert r.json()["error"] == "invalid_game"

        # switching a game off blocks new starts on its tables
        r = client.patch(f"/api/owner/games/{air_hockey_id}", json={"isActive": False}, headers=oheaders)
        assert r.status_code == 200, r.text
        mh = member_login(client, "9876543999")
        r = client.post("/api/games/start", json={"tableId": ah_table_id, "playerCount": 2}, headers=mh)
        assert r.status_code == 400, r.text
        assert r.json()["error"] == "game_unavailable"


def _slot_member(client, phone, name, request_id):
    r = client.post(
        "/api/members/auth/register",
        json={"name": name, "phone": phone, "password": "password123", "confirm": "password123"},
        headers=csrf_headers(),
    )
    assert r.status_code == 200, r.text
    member = r.json()["member"]
    headers = session_headers(r, f"member:{r.json()['sessionId']}")
    oheaders = owner_login(client)
    r = client.post(
        "/api/owner/credit",
        json={"memberId": member["id"], "amountRupees": "500", "requestId": request_id},
        headers=oheaders,
    )
    assert r.status_code == 200, r.text
    return member, headers


def test_qr_slot_join_flow():
    """QR join: first scanner starts the timing (slot 1), later scans take the
    next slots up to the game's max; leave/remove free a slot; payer pays."""
    with TestClient(app) as client:
        oheaders = owner_login(client)
        tables = client.get("/api/tables/live").json()
        pool = [t for t in tables if t["gameName"] == "Pool"][0]
        assert pool["maxPlayers"] == 4

        members = {}
        headers = {}
        for key, phone, name in [
            ("A", "9876543881", "Slot Alpha"),
            ("B", "9876543882", "Slot Bravo"),
            ("C", "9876543883", "Slot Charlie"),
            ("D", "9876543884", "Slot Delta"),
            ("E", "9876543885", "Slot Echo"),
        ]:
            members[key], headers[key] = _slot_member(client, phone, name, f"slot-topup-{key}-1")

        def live_game():
            ts = client.get("/api/tables/live", headers=oheaders).json()
            return [t for t in ts if t["id"] == pool["id"]][0]["game"]

        # Slot 1: A scans the QR on a free table -> game starts, light on, ₹4/min
        r = client.post("/api/games/join", json={"tableId": pool["id"]}, headers=headers["A"])
        assert r.status_code == 200, r.text
        assert r.json()["status"] == "started"
        assert r.json()["slot"] == 1
        session_id = r.json()["sessionId"]
        game = live_game()
        assert game["ratePerMinPaise"] == 400
        assert [s["name"] for s in game["slots"]] == ["Slot Alpha"]
        assert game["slots"][0]["isPayer"] is True

        # Slot 2: B scans -> joined, still base rate (2 base players)
        r = client.post("/api/games/join", json={"tableId": pool["id"]}, headers=headers["B"])
        assert r.status_code == 200, r.text
        assert r.json()["status"] == "joined" and r.json()["slot"] == 2
        game = live_game()
        assert game["ratePerMinPaise"] == 400
        assert [s["name"] for s in game["slots"]] == ["Slot Alpha", "Slot Bravo"]

        # Slot 3: C scans -> extra player charge kicks in for the payer (₹5/min)
        r = client.post("/api/games/join", json={"tableId": pool["id"]}, headers=headers["C"])
        assert r.json()["slot"] == 3
        assert live_game()["ratePerMinPaise"] == 500

        # Slot 4: D scans -> table full at the game's max (4)
        r = client.post("/api/games/join", json={"tableId": pool["id"]}, headers=headers["D"])
        assert r.json()["slot"] == 4
        assert live_game()["ratePerMinPaise"] == 600

        # Slot 5: E scans -> rejected, table full
        r = client.post("/api/games/join", json={"tableId": pool["id"]}, headers=headers["E"])
        assert r.status_code == 400, r.text
        assert r.json()["error"] == "table_full"

        # B scans again -> already joined (idempotent), nothing changes
        r = client.post("/api/games/join", json={"tableId": pool["id"]}, headers=headers["B"])
        assert r.json()["status"] == "already_joined" and r.json()["slot"] == 2
        assert live_game()["playerCount"] == 4

        # B sees the game as a slot member (not the payer); A sees themselves as payer
        mine_b = client.get("/api/members/me/running-game", headers=headers["B"]).json()
        assert mine_b["isPayer"] is False
        assert [s["name"] for s in mine_b["slots"]] == ["Slot Alpha", "Slot Bravo", "Slot Charlie", "Slot Delta"]
        assert [s.get("isYou") for s in mine_b["slots"]] == [False, True, False, False]
        mine_a = client.get("/api/members/me/running-game", headers=headers["A"]).json()
        assert mine_a["isPayer"] is True

        # B leaves -> slot frees, rate drops back
        r = client.post("/api/games/leave", json={}, headers=headers["B"])
        assert r.status_code == 200, r.text
        assert r.json()["status"] == "left"
        game = live_game()
        assert game["playerCount"] == 3 and game["ratePerMinPaise"] == 500
        assert client.get("/api/members/me/running-game", headers=headers["B"]).json() is None

        # Payer A removes C from their slot
        r = client.post(f"/api/games/{session_id}/slots/remove", json={"memberId": members["C"]["id"]}, headers=headers["A"])
        assert r.status_code == 200, r.text
        assert r.json()["playerCount"] == 2
        assert live_game()["ratePerMinPaise"] == 400

        # E can now take the free slot
        r = client.post("/api/games/join", json={"tableId": pool["id"]}, headers=headers["E"])
        assert r.status_code == 200, r.text
        assert r.json()["status"] == "joined" and r.json()["slot"] == 3

        # Payer stops: only A is charged; B/C/D/E balances untouched
        r = client.post("/api/games/stop", json={"sessionId": session_id}, headers=headers["A"])
        assert r.status_code == 200, r.text
        amount = r.json()["bill"]["amountPaise"]
        assert amount >= 400
        balances = {k: client.get("/api/members/me", headers=headers[k]).json()["creditPaise"] for k in "ABCDE"}
        assert balances["A"] == 50_000 - amount
        assert balances["B"] == balances["C"] == balances["D"] == balances["E"] == 50_000

        # After the stop, the next scan starts a fresh game with that member as payer
        r = client.post("/api/games/join", json={"tableId": pool["id"]}, headers=headers["E"])
        assert r.status_code == 200, r.text
        assert r.json()["status"] == "started" and r.json()["slot"] == 1
        assert r.json()["sessionId"] != session_id
        mine_e = client.get("/api/members/me/running-game", headers=headers["E"]).json()
        assert mine_e["isPayer"] is True
        assert [s["name"] for s in mine_e["slots"]] == ["Slot Echo"]

        # clean up so other tests start from a free table
        client.post("/api/owner/stop", json={"sessionId": r.json()["sessionId"]}, headers=oheaders)
