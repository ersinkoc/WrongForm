# ADR 0751 — Görevi başka bir üyeye aktar

Durum: Kabul edildi

## Bağlam

Bir görev sahibi devredebilir; akış yöneticisi açık görevi yeniden atayabilir.

## Karar

Aktarım, çalışma ve görev satırlarını karar sırasıyla kilitler. Kaynak yanıta okuma yetkisi aranır. Görev sahibi yayımlanmış izinle devredebilir, akış yöneticisi yeniden atayabilir. Yeni kişi aynı çalışma alanında yanıtı okuyabilen etkin üyedir. Aynı token'ın kararını daha önce veren veya açık kişi görevi olan üye seçilemez.

## Sonuçlar

Görev kimliği ve süresi korunur. Önceki görev sahibi erişimini kaybeder. Aktarımın aktörü ve hedefi denetim olayında saklanır.
