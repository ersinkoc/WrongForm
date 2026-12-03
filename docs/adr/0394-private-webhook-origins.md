# ADR 0394 — Özel ağda webhook hedefleri

Durum: Kabul edildi

## Bağlam

Bazı self-hosted kurulumlarda webhook alıcıları özel ağdadır. Kurulum operatörü 3 Aralık 2026'da kesin HTTPS origin'i ve IP eşleşmeleriyle sınırlı erişimi onayladı.

## Karar

Kurulum operatörü `security.webhookPrivateTargets` içinde HTTPS origin'i ve izin verilen özel IPv4 veya IPv6 adreslerini tanımlar. Origin, alan adı ve bağlantı noktasını birlikte içerir. CDN veya DNS birden çok adres verirse hepsi o origin'in listesinde olmalıdır. Bağlantı seçilen IP'ye sabitlenir ve sertifika özgün hedef adıyla doğrulanır.

Yerel döngü, link-local, metadata, multicast ve ayrılmış adresler kullanılamaz. Doğrulama ve bağlantı kuralı yalnız webhook taşımasında uygulanır. Yönlendirme izlenmez. [IANA IPv6 kayıtları](https://www.iana.org/assignments/iana-ipv6-special-registry), [AWS metadata](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/instancedata-data-retrieval.html), [Google Cloud metadata](https://docs.cloud.google.com/compute/docs/metadata/overview).

## Sonuçlar

Boş liste genel HTTPS taşımasını kullanır. Tenant yöneticileri kurulum listesini değiştiremez. Bir hedefi listeden çıkarmak yeni teslimlerde genel adres politikasını uygular.
