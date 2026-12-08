# ADR 0904 — Gönderi temizliğini açık saklama kilidinde beklet

Durum: Kabul edildi

## Bağlam

Saklama işçisi anonimleştirme, özel depolama temizliği ve kayıt kaldırmayı ayrı işlemlerle tamamlar.

## Karar

İlk anonimleştirme öncesi ve tamamlanmamış her adım öncesi açık form veya gönderi kilidi denetlenir. Bekleme neden metni olmadan denetlenir. İşin mevcut dosya imleci ve çalışma kaydı korunur.

## Sonuçlar

Kilit varken iş elde kalan veriyi korur. Bırakıldıktan sonraki zamanlanmış çalışma devam edebilir.
