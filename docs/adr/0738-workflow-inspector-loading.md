# ADR 0738 — Taslak adım düzenleyicisinin yüklenmesi

Durum: Kabul edildi

## Bağlam

Adım ayarları eklentiden gelir. Eksik eklenti ya da yükleme hatası tüm taslağın açılmasını engellememelidir.

## Karar

Tasarımcı seçili adımın eklentisini yetkili yönetim belgesinin import map’inden ve bütünlük kimlikli builder adresinden yükler. Adım ayarı, adı ve görünürlüğü yalnız aktif taslağa yazılır. Eklenti yoksa taslak ve kayıtlı ayar korunur, yükleme tekrar denenebilir.

## Sonuçlar

Bileşenler mevcut form alanı ve adım seçeneklerini alır. Değişiklikler taslağın mevcut ETag’i ile kaydedilir.
