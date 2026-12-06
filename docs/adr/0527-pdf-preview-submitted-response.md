# ADR 0527 — Kaydedilmiş yanıtla PDF önizlemesi

Durum: Kabul edildi

## Bağlam

Tasarımcı, örnek yanıtlarla birlikte formun kaydedilmiş yanıtlarını da baskı önizlemesinde açabilmeli.

## Karar

Açık tasarım tanımı, kayıtlı örnek değerler yerine aynı formdaki tek bir yanıtı seçebilir. Sunucu form, yanıt ve belge okuma yetkileriyle tasarım yönetimi yetkisini ayrı ayrı denetler. Basılabilir değerlere yanıtın yayımlandığı form sürümünden, ek dosyalara yalnız yanıtın doğrulanmış eklerinden ulaşır. Seçilen dil o sürümde varsa baskıda kullanılır.

## Sonuçlar

Önizleme yanıt veya belge dosyası oluşturmaz. Taslak görselleri mevcut çalışma alanıyla sınırlıdır. Yanıttaki gizli ve hassas alanlara normal belge baskısındaki denetimler uygulanır.
