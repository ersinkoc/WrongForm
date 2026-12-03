# ADR 0450 — Akışlı dışa aktarmada satır nesneleri

Durum: Kabul edildi

## Bağlam

500.000 yanıtlık XLSX doğrulaması sonraki paketli sürümde 200 MB bellek eşiğini iki kez aştı. Ölçüm, dışa aktarma ilerledikçe esas artışın JavaScript heap alanında oluştuğunu gösterdi.

## Karar

Dışa aktarma sayfası doğrulanmış SQL satırını alan projeksiyonuna doğrudan geçirir. Zamanı ISO biçimine dönüştürme yalnız ilgili kolon yazılırken yapılır. Kolon projeksiyonu yazılacak nesneyi tek geçişte doldurur. PostgreSQL yalnız gerekli metadata kolonlarını döndürür ve bir okumada en fazla 250 kaynak satırı getirir. Yanıt değerinin JSON nesnesi olduğu doğrulanır. Çalışan işin ilerlemesi her bin satırda bildirilir. XLSX satır metni mevcut parça eşiğine kadar birikir ve akışa birlikte yazılır.

## Sonuçlar

Meta kolon biçimi, yayın kapsamı ve akış sırası korunur. Üretim imajı karşılaştırması tam işlemin bellek tepesini ölçer.
