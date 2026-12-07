# ADR 0685 — Düzenleyici açılış görünümü

Durum: Kabul edildi

## Bağlam

Düzenleyici paketi ve çalışma zamanı eklentileri ayrı adımlarda yüklenir. İki adımda farklı konumlarda görünen genel yükleme metni, çalışma alanı açılırken sayfa görünümünü sıçratır.

## Karar

Erişim doğrulandıktan sonra React paketini ve form verisini bekleyen iki adım aynı duyarlı açılış görünümünü kullanır. Form ayrıntıları bağlantısı ve yerelleştirilmiş canlı yükleme durumu hemen görünür. Tuval ve yan panel yer tutucuları dekoratiftir.

## Sonuçlar

Çalışma alanının temel yerleşimi ilk beklemede görünür. Kullanıcı açılış sırasında form ayrıntılarına dönebilir. Geciken ve başarısız dosya yüklemeleri aynı tarayıcı senaryosunda sınanır.
