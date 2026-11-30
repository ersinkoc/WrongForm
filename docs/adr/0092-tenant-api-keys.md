# 0092 — Tenant API anahtarları

Durum: Kabul edildi

## Bağlam

API istemcisi bir tenant'a ait sınırlı Bearer anahtarı kullanır. Anahtar yönetimi oturum sahibinin izinlerine bağlıdır.

## Karar

32 bayt rastgele token, tenant kimliğiyle birlikte taşınır. Tenant kimliği RLS kapsamını seçer. Kimlik doğrulama token özetini, aktif sahibi, güncel rolü, son kullanma süresini ve iptali denetler. Kapsam gerçek zamanlı olarak sahibin doğrudan tenant izinleriyle kesiştirilir.

Anahtar vermek ve iptal etmek tenant oturumu ister. Başarılı idempotent tekrar için token 24 saatlik kayıtta mevcut sürümlü sır şifrelemesiyle korunur. Audit olayları gösterilebilir öneki taşır.

## Sonuçlar

Sahip izin kaybettiğinde anahtarın etkin kapsamı azalır. Askıya alma, iptal ve süre sonu erişimi durdurur. Liste yanıtı ham token içermez.
