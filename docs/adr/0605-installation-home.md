# ADR 0605 — Kurulum ana sayfası ve giriş hedefleri

Durum: Kabul edildi

## Bağlam

Kurulum adresini doğrudan açan kişi bir ürün girişi bekler. Kuruluş çalışma alanı ile kurulum yönetimi farklı izinlerle açılır. Dolduranlara verilen yayımlanmış form linkleri ayrı giriş noktalarıdır.

## Karar

Kurulumun ana adresinde `/`, WrongForm'un iki dilli giriş sayfasıdır. Ortak yönetim dağıtımından sunulur. Ana sayfa oturum sorgulamaz ve kuruluşa özel modül kayıtları yüklemez. Kuruluş bağlantısı mevcut girişe gider. Kurulum yönetimi bağlantısı izin denetimine sahip platform adresini giriş dönüş hedefi olarak kullanır.

## Sonuçlar

İlk kurulum, MFA, bağlantılı giriş, kuruluş seçimi ve platform yetkisi güncel akıştan geçer. Formun özel alan adı kuruluş girişini yayınlamaz.
