# ADR 0492 — Otomatik PDF'de matris tablosu

Durum: Kabul edildi

## Bağlam

Matris yanıtı kararlı satır ve sütun kimlikleriyle saklanır. Geniş seçim listeleri A4 üzerinde dar hücrelere sıkışabilir.

## Karar

Görünür bir alanın sunucu katkısı `fieldPrint`, özgün yayın özellikleri ve alan değeriyle tipli tablo satırları üretir. `core-fields/matrix`, satır etiketini ve seçilen sütun etiketlerini iki sütunda gösterir. Çeviri eksikse yayının varsayılan dili, ardından kararlı değer kullanılır. Satırlar ve çoklu seçimler yayın sırasını korur. Tanınmayan değerler basılmaz. `showEmpty` açıksa cevapsız satır çizgi ile işaretlenir. Katkının `null` sonucu alanı atlar.

## Sonuçlar

Statik React tablosu sayfa başlarında başlığı tekrarlar. Aynı alanın CSV, JSON ve XLSX hücreleri mevcut sözleşmeden gelir.
