# ADR 0832 — Korumalı değerleri gizlilik arşivinde denetle

Durum: Kabul edildi

## Bağlam

Kişisel veri arşivleri aynı kuruluşta farklı çalışma alanlarındaki eşleşen yanıtları içerebilir. Korumalı değerleri açmak `submissions:read_sensitive` izni gerektirir. Arşiv üretimi bir okuma snapshot'ında çalışır.

## Karar

Arşiv hazırlığında her korumalı çalışma alanı için güncel hassas okuma yetkisini doğrula. Açma işlemlerini, snapshot kapandıktan sonra arşiv depolanmadan önce yanıt kimlikleri ve gizlilik isteğiyle denetle. Korunan kapsamı arşiv kaydına yaz. Depolama ve indirme yetkisinde aynı kapsamı yeniden doğrula.

## Sonuçlar

Yetkili gizlilik arşivi şifreli cevapları kapsar. İzin kaybında yeni arşiv tamamlanmaz ve önceki arşiv bağlantısı kullanılamaz. Arşiv denetimi alan değerlerini taşımaz.
