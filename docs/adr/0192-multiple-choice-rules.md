# 0192 — Çoklu seçimli alanları görsel kurala bağla

Durum: Kabul edildi

## Bağlam

Bir sorunun görünürlüğü veya zorunluluğu, başka bir sorudaki tek bir çoklu seçeneğe bağlanabilir.

## Karar

- Statik metin dizisi olarak saklanan seçimli alan, seçenek etiketlerini gösterir. Her seçeneğin kararlı değeri WFX ifadesinde `"value" in field` ya da `"value" not in field` olarak yazılır.
- Boş cevap hiçbir değeri içermez. Kaldırılan seçenek önceki kuralda korunur ve editörde işaretlenir.

## Sonuçlar

Görünürlük ve zorunluluk panelinde onay kutuları ile açılır çoklu seçim aynı koşul türünü kullanır.
