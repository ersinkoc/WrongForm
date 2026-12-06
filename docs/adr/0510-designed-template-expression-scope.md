# ADR 0510 — Tasarlanmış PDF WFX kapsamı ve genişleme

Durum: Kabul edildi

## Bağlam

Koşullu ve tekrarlı şablon blokları form kurallarıyla aynı ifadeleri ve aynı bağlam semantiğini kullanmalıdır.

## Karar

Değerlendirici çağıranın hazırladığı basılabilir kök değerleri, belge bağlamı ve etkin WFX fonksiyonlarını alır. Koşul yalnız Boolean doğru olduğunda genişler. Repeat satırları özgün sırada çözülür. İç satırın `$parent` değeri önceki satırdır. Düz alan adı kök değerlere çözülür.

İfade ayrıştırımı iş kapsamındaki önbelleği kullanır. Ortak motor bütçesi ve 2.000 blokluk genişleme sınırı aşılırsa oluşturma hata verir. Hatalar ifade metnini dışarı taşımaz.

## Sonuçlar

Değerlendirilen bloklar ve satır kapsamları HTML katmanına aktarılır. Baskı değerlerinin seçimi çağıranın kuruluş ve yanıt denetimlerine bağlıdır.
