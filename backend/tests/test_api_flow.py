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
