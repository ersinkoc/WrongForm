# ADR 0436 — Export yanıtlarının okuma anı

Durum: Kabul edildi

## Bağlam

Ana yanıt tablosu ve repeat tabloları satırları ayrı akışlar halinde okur. Bir yanıtın durumu bu sırada değişirse, ayrı okuma anları aynı filtreyle farklı satırlar üretebilir.

## Karar

Tenant DB seçeneği, kapsamı kurmadan önce salt okunur `REPEATABLE READ` transaction açar. Export okuyucusu aynı SQL oturumunda her tabloyu tekrar okuyabilir. Sayfa artan yanıt numarasını izler, istekte sabitlenen üst numarayı ve kuruluş ile form kapsamını uygular. Seçili yanıt kimlikleri ve filtre parametre olarak bağlanır.

Plan güncel yayın sürümünü kullanabilir. Her hücre kendi yanıtının sürümünden okunur. Hassas alanın filtrelenmesi ve kolona yazılması engellenir. İş yetkisi ve çıktı kaydı, okuma işleminin dışındaki kısa işlemlerde değerlendirilir.

## Sonuçlar

Bir export içinde aynı filtre bütün tablolar için aynı kaynak satırlarını seçer. İşleyici, bir sayfa ve yüklenen yayın üstverisi kadar bellekte veri tutar. Güncel sayfa sınırı [ADR 0450](0450-export-projection-allocations.md) ile belirlenir.
