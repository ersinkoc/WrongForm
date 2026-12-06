# ADR 0498 — Otomatik PDF'de hesaplanan ve yalnız tasarımda görünen alanlar

Durum: Kabul edildi

## Bağlam

Gizli hesaplanan hücreler, başka formüllerce kullanılabilmek için motor durumunda kalır. Yerleşim görünürlüğü, alan eklentisinin yalnız tasarımda görünme kuralıyla ayrıca belirlenir.

## Karar

Belge işçisi özgün yayındaki kilitli alan katkısının `designOnly` kuralını doğrulanmış yayın özellikleriyle değerlendirir. Böyle bir kural varsa geçersiz özellik taşıyan alan PDF'ye eklenmez. Atlanan alan baskı eki keşfine de katılmaz. Görünür hesaplanan sayı ve para için form denetiminin ortak yerel biçimlendiricisi kullanılır. Mevcut genel metin ve boş alan davranışı diğer sonuçları işler.

## Sonuçlar

Gizli hesaplamalar kullanılabilir kalır ve çıktı yerleşimi yalnız basılabilir alanları gösterir.
