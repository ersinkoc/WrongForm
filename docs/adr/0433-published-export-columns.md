# ADR 0433 — Yayımlanmış formdan dışa aktarma kolonları

Durum: Kabul edildi

## Bağlam

Form alanı yeniden adlandırılabilir veya başka bir alanla değiştirilebilir. Eski yanıt metnini yeni alanla yalnız veri anahtarına göre eşlemek, değerleri yanlış sütuna taşıyabilir.

## Karar

Kolon başlıkları seçilen yayından, hücrelerin değerleri her yanıtın kendi yayınından alınır. Alan kimliği ve alan tipi eski ve yeni sürümde eşleşirse, eski anahtar okunur ve aynı bileşen son ekine yazılır. Seçilen alan kendi kolonlarına genişler. Meta kolonlarında kararlı anahtarlar, tarih kolonlarında tipli biçimler kullanılır.

Hassas alan seçilemez. Eski yayındaki hassas hücre boş döner. Alan katkısı bulunmadığında tek kolon değerin JSON türünü taşır. Eksik eşleşme null olur. Yetkili veri okuma ve iş çalıştırma, kolon planından önce çekirdek servisinde yapılır.

## Sonuçlar

Yanıtlar, farklı yayın sürümlerinden aynı tabloya güvenli ve öngörülebilir biçimde yazılabilir. Seçilen kolon sırası CSV, JSON ve XLSX çıktılarında kullanılır.
