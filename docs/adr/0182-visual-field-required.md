# 0182 — Alan zorunluluğunu koşula bağla

Durum: Kabul edildi

## Bağlam

Genel ayarlardaki zorunluluk anahtarı sabit bir tercih sunuyor. Bazı alanlar yalnız başka bir yanıt belirli bir değerdeyken gerekli olmalıdır.

## Karar

- Mantık sekmesi Görünürlük ve Zorunluluk gruplarını Radix accordion ile açar. Zorunluluk isteğe bağlı, her zaman veya koşula bağlı seçilir.
- Zorunluluk görünürlükle aynı görsel ifade alt kümesini ve motor analizini kullanır. Kuralın sonucu `logic.required` hücresine tek işlemde kaydedilir.
- Genel ayarlardaki anahtar sabit tercihi gösterir. Koşullu zorunlulukta kuralın Mantık sekmesinden düzenlendiği gösterilir.

## Sonuçlar

Önizlemede zorunluluk, yanıt değiştiğinde güncellenir. Form akışının doğrulaması aynı koşulu kullanır.
