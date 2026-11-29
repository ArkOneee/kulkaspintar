import uuid

from chatbot import ask_chef
from database import get_connection, init_db, seed_recipes, seed_sample_user_data
from pantry import add_item, list_pantry
from planner import plan_from_pantry
from recommender import recommend_from_pantry

CLUSTERS = {"1": "Masakan Kilat", "2": "Menu Sederhana", "3": "Menu Lengkap"}


def _status_tag(status):
    return {
        "expiring_soon": "KUNING - Segera Olah",
        "fresh": "HIJAU  - Masih Segar",
        "expired": "MERAH  - Kedaluwarsa",
    }.get(status, status)


def menu_pantry():
    items = list_pantry()
    print("\n--- STOK KULKAS & STATUS KESEGARAN ---")
    if not items:
        print("Kulkas masih kosong.")
        return
    for i in items:
        tag = _status_tag(i["status"])
        print(
            f"[{i['id']}] {i['item_name']} ({i['quantity']:g} {i['unit']}) "
            f"| Sisa: {i['days_left']} hr | {tag}"
        )


def menu_add_or_delete():
    print("\n1. Tambah Bahan   2. Hapus Bahan (by ID)")
    act = input("Pilih aksi (1/2): ").strip()
    if act == "2":
        item_id = input("Masukkan ID bahan yang dihapus: ").strip()
        if item_id.isdigit():
            with get_connection() as conn:
                conn.execute("DELETE FROM pantry_items WHERE id = ?", (int(item_id),))
            print("Bahan berhasil dihapus.")
        return

    name = input("Nama bahan (mis. Tahu Putih): ").strip()
    if not name:
        return
    try:
        qty = float((input("Jumlah (mis. 4): ").strip() or "1").replace(",", "."))
        unit = input("Satuan (butir/buah/ikat/kg/pcs): ").strip() or "pcs"
        days = int(input("Perkiraan tahan berapa hari (default 7): ").strip() or "7")
    except ValueError:
        print("Input jumlah/hari harus berupa angka.")
        return
    add_item(name.title(), qty, unit.lower(), shelf_life_days=days)
    print(f"Tersimpan: {qty:g} {unit} {name.title()} (tahan {days} hari).")


def menu_recommend():
    print("\n--- REKOMENDASI RESEP (PRIORITAS BAHAN KUNING) ---")
    recs = recommend_from_pantry(limit=5)
    if not recs:
        print("Belum ada resep cocok. Tambah bahan dulu ya.")
        return
    for idx, r in enumerate(recs, 1):
        cluster = r.get("cluster_label", "-")
        print(f"{idx}. {r['title']} [{cluster}] - Cocok {r['match_percent']}%")
        if r.get("matched_ingredients"):
            print(f"   Bahan ada   : {', '.join(r['matched_ingredients'])}")
        if r.get("missing_ingredients"):
            print(f"   Bahan kurang: {', '.join(r['missing_ingredients'])}")


def menu_filter_cluster():
    print("\n--- KATEGORI MENU HARIAN (K-MEANS) ---")
    print("1. Masakan Kilat   2. Menu Sederhana   3. Menu Lengkap")
    target = CLUSTERS.get(input("Pilih kategori (1-3): ").strip())
    if not target:
        print("Pilihan tidak valid.")
        return
    recs = [
        r for r in recommend_from_pantry(limit=30)
        if target.lower() in r.get("cluster_label", "").lower()
    ][:5]
    print(f"\nTop Resep Kategori '{target}':")
    if not recs:
        print("Belum ada yang cocok dengan stok kulkas saat ini.")
        return
    for idx, r in enumerate(recs, 1):
        mins = r.get("prep_time_mins", 20)
        print(f"{idx}. {r['title']} - Cocok {r['match_percent']}% ({mins} mnt)")


def menu_weekly_plan():
    print("\n--- RENCANA MENU & DAFTAR BELANJA MINGGUAN ---")
    plan = plan_from_pantry()
    for d in plan.get("days", []):
        rec = d["recipe"]
        print(f"- {d['day_name']:<7}: {rec['title']} (Cocok {rec['match_percent']}%)")
    shopping = plan.get("shopping_list", [])
    print(f"\nDaftar Belanja Pelengkap ({len(shopping)} item):")
    for item in shopping[:15]:
        label = item["name"] if isinstance(item, dict) else str(item)
        print(f"  * {label}")


def menu_chat():
    session_id = f"cli-{uuid.uuid4().hex[:8]}"
    print("\n--- MODE CHAT ASISTEN KOKI (ketik 'exit' untuk kembali) ---")
    print("Contoh: 'Catat beli telur 1 kilo' | 'Bahan hampir habis?' | tanya bebas")
    while True:
        msg = input("\nKamu > ").strip()
        if not msg:
            continue
        if msg.lower() in {"exit", "keluar", "kembali"}:
            break
        res = ask_chef(msg, session_id=session_id)
        print(f"Koki [{res['source']}] >\n{res['reply']}")


def main():
    init_db()
    with get_connection() as conn:
        seed_recipes(conn)
        seed_sample_user_data(conn)

    actions = {
        "1": menu_pantry,
        "2": menu_add_or_delete,
        "3": menu_recommend,
        "4": menu_filter_cluster,
        "5": menu_weekly_plan,
        "6": menu_chat,
    }
    while True:
        print("\n================ KULKASPINTAR CLI TEST ================")
        print("1. Cek Stok & Kesegaran Kulkas (Hijau/Kuning/Merah)")
        print("2. Tambah / Hapus Bahan Kulkas")
        print("3. Cari Resep Sesuai Isi Kulkas (Prioritas Kuning)")
        print("4. Filter Resep Harian (Kilat / Sederhana / Lengkap)")
        print("5. Jadwal Menu & Daftar Belanja Mingguan")
        print("6. Chat Interaktif Asisten Koki (Rule-based + Gemini)")
        print("0. Keluar")
        choice = input("Pilih menu (0-6): ").strip()
        if choice == "0":
            print("Selesai pengujian!")
            break
        if fn := actions.get(choice):
            fn()
        else:
            print("Menu tidak dikenal.")


if __name__ == "__main__":
    main()