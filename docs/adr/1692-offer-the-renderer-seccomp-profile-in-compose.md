# ADR 1692 — PDF işleyicisinin seccomp profilini Compose'da da sun

Durum: Kabul edildi

## Bağlam

Docker'ın varsayılan seccomp profili, Chromium sandbox'ının kullandığı ad alanı çağrılarını engelleyebilir. Yayınlanan 1.0.0 işleyicisi Ubuntu üzerinde rehberdeki Compose komutuyla açılmadı. Aynı profil Helm'de operatör seçimiyle sunuluyor. Bkz. [ADR 1665](1665-offer-a-renderer-seccomp-profile-in-helm.md).

## Karar

- `deploy/docker-compose.pdf-sandbox.yml`, Helm paketindeki `renderer-seccomp.json` profilini yalnız işleyici konteynerine uygular. Dosya isteğe bağlıdır ve temel Compose dosyaları değişmez.
- `no-new-privileges`, boş yetki kümesi, salt okunur kök ve Chromium sandbox'ı korunur. AppArmor profili kapatılmaz.
- İşleyici anahtarının varsayılan yolu `deploy/renderer-token` Git tarafından yok sayılır.

## Sonuçlar

Dosyayı ekleyen kurulumda işleyici konteyneri çekirdeğin daha geniş bir bölümüne erişir. Eklemeyen kurulum Docker'ın varsayılan profilini kullanır. Rehber iki durumu ve gereken log mesajını açıklar.
