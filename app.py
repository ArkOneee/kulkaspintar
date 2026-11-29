import os
import uuid
from flask import Flask, jsonify, render_template, request

from chatbot import ask_chef
from database import get_connection, init_db, seed_recipes, seed_sample_user_data
from pantry import add_item, consume_item, delete_item, get_pantry_summary
from planner import get_weekly_plan, plan_for_shopping, plan_from_pantry
from recommender import (
    recommend_from_pantry,
    recommend_from_text,
    run_kmeans_clustering,
)

app = Flask(__name__)


def bootstrap():
    """Inisialisasi database, dataset resep, klaster K-Means, dan data awal."""
    init_db()
    with get_connection() as conn:
        seed_recipes(conn)
        seed_sample_user_data(conn)
        has_kilat = conn.execute(
            "SELECT COUNT(*) FROM recipes WHERE cluster_label = 'Masakan Kilat'"
        ).fetchone()[0]
    if not has_kilat:
        run_kmeans_clustering()


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/pantry", methods=["GET"])
def api_get_pantry():
    return jsonify(get_pantry_summary())


@app.route("/api/pantry", methods=["POST"])
def api_add_pantry():
    data = request.get_json(silent=True) or {}
    try:
        item_id = add_item(
            item_name=data.get("item_name"),
            quantity=data.get("quantity", 1),
            unit=data.get("unit", "pcs"),
            category=data.get("category", "Umum"),
            expiry_date=data.get("expiry_date") or None,
            shelf_life_days=int(data.get("shelf_life_days") or 7),
        )
        return jsonify({"ok": True, "id": item_id, "summary": get_pantry_summary()}), 201
    except (ValueError, TypeError) as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400


@app.route("/api/pantry/<int:item_id>/consume", methods=["POST"])
def api_consume_pantry(item_id):
    data = request.get_json(silent=True) or {}
    try:
        amount = float(data.get("amount", 1))
        ok = consume_item(item_id, amount)
        if not ok:
            return jsonify({"ok": False, "error": "Bahan tidak ditemukan."}), 404
        return jsonify({"ok": True, "summary": get_pantry_summary()})
    except ValueError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400


@app.route("/api/pantry/<int:item_id>", methods=["DELETE"])
def api_delete_pantry(item_id):
    if not delete_item(item_id):
        return jsonify({"ok": False, "error": "Bahan tidak ditemukan."}), 404
    return jsonify({"ok": True, "summary": get_pantry_summary()})


@app.route("/api/recipes", methods=["GET"])
def api_recipes():
    cluster = (request.args.get("cluster") or "").strip() or None
    limit = min(20, max(1, int(request.args.get("limit", 8))))
    recipes = recommend_from_pantry(limit=limit, cluster=cluster)
    return jsonify({"recipes": recipes})


@app.route("/api/recipes/quick", methods=["GET"])
def api_quick_recipes():
    ingredients = (request.args.get("q") or "").strip()
    cluster = (request.args.get("cluster") or "").strip() or None
    if not ingredients:
        return jsonify({"recipes": []})
    recipes = recommend_from_text(ingredients, limit=6, cluster=cluster)
    return jsonify({"recipes": recipes})


@app.route("/api/plan", methods=["GET"])
def api_get_plan():
    mode = request.args.get("mode", "from_pantry")
    cluster = (request.args.get("cluster") or "").strip() or None
    refresh = request.args.get("refresh") == "1"

    if not refresh and not cluster:
        saved = get_weekly_plan(mode)
        if saved.get("days"):
            return jsonify(saved)

    if mode == "for_shopping":
        return jsonify(plan_for_shopping(cluster=cluster))
    return jsonify(plan_from_pantry(cluster=cluster))


@app.route("/api/chat", methods=["POST"])
def api_chat():
    data = request.get_json(silent=True) or {}
    message = (data.get("message") or "").strip()
    if not message:
        return jsonify({"ok": False, "error": "Pesan kosong."}), 400
    session_id = (data.get("session_id") or "").strip() or f"web-{uuid.uuid4().hex[:8]}"
    res = ask_chef(message, session_id=session_id)
    return jsonify({
        "ok": True,
        "session_id": session_id,
        "reply": res.get("reply", ""),
        "source": res.get("source", "rule_based"),
    })


if __name__ == "__main__":
    bootstrap()
    app.run(debug=True, port=int(os.environ.get("PORT", 5000)))