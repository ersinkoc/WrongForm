# ADR 0960 — Kuruluşun etkin yanıt anahtarını sınama

Durum: Kabul edildi

## Bağlam

Kuruluş yöneticisinin, korunan yanıtlara erişmeden kurulumun etkin veri anahtarını açabildiğini doğrulaması gerekir.

## Karar

Geçerli kuruluş oturumu ve yönetim izniyle yapılan açık bir istek, ilgili kuruluşun etkin veri anahtarını yerel sağlayıcı üzerinden açar. Anahtar kopyası hemen temizlenir. Etkin anahtar yoksa işlem bu durumu bildirir. Bozuk zarf veya sağlayıcı hatası uygulama sonucuna çevrilir.

## Sonuçlar

Yanıt ve kuruluş denetimi sınama durumunu ve başarılıysa etkin sürümü taşır. Mevcut veri anahtarı sınama sırasında kullanılabilir kalır.
