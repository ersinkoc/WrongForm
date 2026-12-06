# ADR 0503 — Belge doğrulamasında atanmış tema logosu

Durum: Kabul edildi

## Bağlam

Doğrulama ekranındaki marka, kuruluşun forma atadığı temadaki logodan gelir. Logo özel depoda tutulur.

## Karar

Oturumsuz doğrulama üstverisi uygun logo varsa beş dakikalık aynı kökenli imzalı yol döndürür. Ayrı imza amacı belge kodunu, logo kimliğini, kayıtlı özeti ve sona erme zamanını bağlar. Görsel ucu güncel belge kapsamını ve forma atanmış temayı yeniden okur ve aynı IP kotasını kullanır.

Yalnız aynı kuruluşun temaya ait temiz PNG, JPEG ve WebP varlığı okunur. Baskı görsellerinin bayt, piksel ve SHA-256 denetimleri uygulanır. Depolama anahtarı ve dosya adı istemciye verilmez.

## Sonuçlar

Tema değişirse önceki logo bağlantısı çalışmaz. Ekrandaki kuruluş adı logo bulunmadığında da görülür.
