# ADR 0610 — Yanıt toplamalarını gerçek yerel modelle ölç

Durum: Kabul edildi

## Bağlam

Kayıtlı planlar üretim sorgularını regresyona karşı sınar. Bir modelin gerçek plan doğruluğu için aynı soruları seçilen sağlayıcıya göndermek gerekir.

## Karar

Açıkça `ollama:` modeli seçilen değerlendirme, aynı sentetik PostgreSQL verileriyle üretim rota ve sağlayıcısını kullanır. Sağlayıcı yalnız önceki ADR 0582 loopback taşımasıyla çalışır. Kurulumda bulut devre dışı olmalıdır. Katalog model özeti başta ve sonda eşleşir. Skor boyutları, hücreleri ve gizlilik bayrağını karşılaştırır; metrik takma adı ve satır sırası değişebilir. Yayımlanan raporda yalnız vaka kimliği, durum, deneme sayısı, sonuç ve gizlilik işareti kaydedilir.

## Sonuçlar

Yüzde 85 eşleşme ve sıfır ham işaret şartı sağlanmazsa komut raporları üretip başarısız çıkış kodu döndürür. Varsayılan kayıtlı koşu CI için deterministik kalır.
