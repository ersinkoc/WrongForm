# 0115 — Başlangıç ayarı kaynakları

Durum: Kabul edildi

## Bağlam

Compose tek bir JSON dağıtım dosyası üretir. Elle yapılan kurulumlar TypeScript dosyası, ortam değişkenleri veya ikisini birlikte kullanır.

## Karar

Açık dosya tek bir kaynak olarak yüklenir. Varsayılan TypeScript dosyası isteğe bağlıdır. EnvGuard tanımlı ortam alanlarını çözer, Config dosyayı okur ve ortam alanlarını birleştirir. vld birleşik ayarı doğrular. Açık CLI modu doğrulanmış modu geçersiz kılar.

## Sonuçlar

JSON Compose kurulumu aynı girişten açılır. Geçersiz dosya ve ortam değerleri başlangıcı reddeder. Hata bağlamında yalnız ayar yolları veya değişken adları görünür.
