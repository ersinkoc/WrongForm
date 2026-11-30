# 0101 — Yönetim oturumu ve gezinme

Durum: Kabul edildi

## Bağlam

Yönetim kabuğu giriş sonrası derin bağlantıyı korumalı. Tenant değişiminde HTML'deki import map yeni seçime uymalı.

## Karar

Tarayıcı istemcisi oturumu sunucu cookie'siyle doğrular ve her yazımda güncel CSRF cookie'sini okur. Gezinme History API ile ve güvenli iç yollarla çalışır. Tenant seçimi başarılı olduğunda yeni belge yüklenir. `/api/v1/me` menü ve sayfa izinlerini belirler. Kimlik, TOTP ve davet kanıtı kalıcı tarayıcı depolamasına yazılmaz.

## Sonuçlar

Giriş ve tenant değişiminden sonra doğru tenant kapsamı etkinleşir. İzin değişikliği yeni belge ve profil isteklerinde güncel sunucu durumunu yansıtır.
