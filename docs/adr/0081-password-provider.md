# 0081 — Şifre sağlayıcısı ve HTTP giriş kabulü

Durum: Kabul edildi

## Bağlam

Şifreyle giriş, Postgres kullanıcı kaydını doğrulayan birinci parti sağlayıcı ve ortak yönetim oturumunu kullanır.

## Karar

`auth-password/password` sağlayıcısı `authProviders` registry'sine kaydolur. `identity:passwords` yalnız kurulum onayı bulunan doğrulanmış çekirdek eklentilerine şifre doğrulama cephesini verir. Cephe kullanıcı kimliği veya `null` döndürür. Oturum üretimi HTTP sunucusunun kimlik servisi üzerinden gerçekleşir.

Şifre özeti `scrypt$v1$<salt>$<key>` biçimindedir. Salt 16, anahtar 32 bayttır ve iki değer dolgusuz Base64url taşır. Eksik veya okunamayan özet de aynı scrypt maliyetiyle işlenir. Tüm geçersiz kimlik yanıtları aynı Problem Details kodunu ve ayrıntısını taşır.

HTTP, 15 dakikada güvenilir istemci IP'sine 50, normalize e-postaya 10 deneme kotası uygular. IP kotası gövde okunmadan önce, e-posta kotası şifre doğrulanmadan önce çalışır. JSON gövdesi 16 KiB, parola 1.024 karakter ile sınırlıdır. Parola olduğu gibi doğrulanır.

## Sonuçlar

Başarılı birincil doğrulama oturumu ve CSRF cookie'sini üretir. MFA gerekiyorsa sadece oturum kimliği `challengeId` olarak verilir ve korumalı rota kimliği MFA tamamlanana kadar kurulmaz.
