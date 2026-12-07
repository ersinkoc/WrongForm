# ADR 0727 — Akış süresi ve iş takvimi

Durum: Kabul edildi

## Bağlam

Sabit süreler, yerel iş saatleri ve yaz saati geçişleri farklı sonuçlar üretebilir.

## Karar

Süreler sabit hafta, gün, saat, dakika ve saniye birimleridir. Yıl ve ay desteklenmez. İş takvimi IANA saat dilimini ve ISO hafta günü numaralarını kullanır. Tatiller takvimin yerel `YYYY-MM-DD` tarihleridir. Geçişte tekrar eden yerel saatin ilk karşılığı, atlanan saatin ise fark kadar ileri karşılığı kullanılır. Bir aralık içindeki süre gerçek geçen zaman olarak sayılır.

## Sonuçlar

Saat dilimi ve açık çalışma takvimi çağrıda verilir. Bozuk girdiler açıkça reddedilir. Aşırı uzun takvim taramaları yüz yıllık yerel gün sınırında durur.
