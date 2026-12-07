# ADR 0684 — Toplama değerlendirmesinde tablo farkını ölç

Durum: Kabul edildi

## Bağlam

Yerel toplama ölçümünde 45 istek tablo üretti. Yalnız eşleşme bayrağı, modelin yanlış boyut seçmesini yanlış hücre değeri üretmesinden ayırmayı zorlaştırdı.

## Karar

Referans raporu tamamlanmış tablo eşleşmediğinde ilk farkı bastırma, boyut, ölçü, satır sayısı veya hücre değeri olarak kaydeder. Rapor ve ara dosya yalnız farkın türünü taşır. Kayıtlı koşunun sonuç biçimi korunur.

## Sonuçlar

Eşik aynı tablo eşleşmesini ölçer. Önceki raporlar okunabilir. Soru, model planı ve tablo değerleri rapora yazılmaz.
