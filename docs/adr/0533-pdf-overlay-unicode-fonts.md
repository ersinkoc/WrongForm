# ADR 0533 — PDF yerleşiminde Unicode yazı tipi alt kümesi

Durum: Kabul edildi

## Bağlam

Standart PDF yazı tipleri Türkçe karakterleri ve birçok başka Unicode karakterini taşıyamaz.

## Karar

Yerleşim eklentisi, çağıranın sağladığı Noto yazı tipi baytlarını `pdf-lib` ve `@pdf-lib/fontkit` ile alt küme olarak gömer. Yazı tipi ailesi şablona göre seçilir. Eksik bayt ve yazı tipinde bulunmayan görünür karakter açık hata verir. [pdf-lib yazı tipi gömme](https://github.com/Hopding/pdf-lib/blob/master/README.md#embed-font-and-measure-text) · [FontKit paketi](https://www.npmjs.com/package/@pdf-lib/fontkit)

## Sonuçlar

PDF metni seçilebilir ve aranabilir. Eklenti yazı tipi için dosya sistemine veya ağa erişmez. Görsel prova, mevcut renderer imajındaki Noto verisiyle çalışır.
